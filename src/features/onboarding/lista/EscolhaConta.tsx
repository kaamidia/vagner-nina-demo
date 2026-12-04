import "@/components/subido/caixa-via.css";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, Info, Search } from "lucide-react";

import { Botao, Campo, Estado, cx } from "@/components/subido";
import type { Classes } from "@/components/subido/cx";
import type { ContaZernio } from "@/features/servidor/conexao";
import type { ContaZernioEscolha } from "@/features/servidor/contrato-zernio";

import estilos from "./EscolhaConta.module.css";
import {
  LIMITE_SEM_BUSCA,
  agruparPorPerfil,
  estadoNaTela,
  filtrarContas,
  lerContasZernio,
  podeEscolher,
  textoConta,
} from "./escolhaConta";

const e = estilos as Classes<
  | "escolha"
  | "nota"
  | "grupos"
  | "grupo"
  | "perfil"
  | "lista"
  | "linha"
  | "numero"
  | "nome"
  | "detalhe"
  | "estado"
  | "vazio"
  | "confirma"
  | "confirmaTexto"
  | "confirmaAcoes"
  | "rodape"
>;

/**
 * A escolha do número da Zernio (escolher_conta; spec, 4.12), no lugar das
 * ações do palco do erro, no onboarding e na Configuração. Sempre explícita, mesmo com um número só
 * (F5): os números vêm agrupados por perfil, com o nome do perfil como título (F6), e cada linha diz
 * o estado. Só o conectado se escolhe; desconectado, bloqueado na Meta (F18) e fora do plano (F17)
 * ficam na lista, desabilitados, com o motivo. O número que outra Nina recebe (F9) pede a confirmação
 * "Já desliguei a outra" antes de conectar. Com mais de 8 números, a busca no topo.
 *
 * O 1º controle (a busca, ou o 1º número que se escolhe) leva o id `val-pri`, para o foco do palco
 * cair nele quando a escolha aparece. As contas chegam com o tipo de conexao.ts (o de antes) e são
 * lidas aqui com o contrato novo (lerContasZernio, contrato-zernio.ts): o que vier fora do formato
 * não vira um número que se escolhe.
 */
export function EscolhaConta({
  contas,
  aoEscolher,
  aoCorrigir,
  className,
}: {
  contas: readonly ContaZernio[];
  aoEscolher: (conta: ContaZernio) => void;
  aoCorrigir: () => void;
  className?: string | undefined;
}) {
  const base = useId();
  const lidas = useMemo(() => lerContasZernio(contas), [contas]);
  const [busca, setBusca] = useState("");
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [desliguei, setDesliguei] = useState(false);
  const caixa = useRef<HTMLInputElement | null>(null);
  const linhas = useRef(new Map<string, HTMLButtonElement>());

  // outra lista (outra chave, ou a mesma lida de novo): a busca e a confirmação recomeçam
  useEffect(() => {
    setBusca("");
    setConfirmando(null);
    setDesliguei(false);
  }, [lidas]);

  const comBusca = lidas.length > LIMITE_SEM_BUSCA;
  const filtradas = comBusca ? filtrarContas(lidas, busca) : lidas;
  const grupos = agruparPorPerfil(filtradas);
  const primeira = filtradas.find(podeEscolher)?.id ?? null;
  const naoConferido = lidas.some((c) => podeEscolher(c) && c.outraNina === "nao_conferido");
  const emConfirmacao = confirmando && filtradas.some((c) => c.id === confirmando) ? confirmando : null;

  useEffect(() => {
    if (emConfirmacao) caixa.current?.focus();
  }, [emConfirmacao]);

  const escolher = (conta: ContaZernioEscolha) => {
    if (!podeEscolher(conta)) return;
    if (conta.outraNina === "sim") {
      setDesliguei(false);
      setConfirmando(conta.id);
      return;
    }
    aoEscolher(conta);
  };
  const cancelar = (id: string) => {
    setConfirmando(null);
    setDesliguei(false);
    linhas.current.get(id)?.focus();
  };

  return (
    <div className={cx(e.escolha, className)} role="group" aria-label="Números de WhatsApp desta chave da Zernio">
      {comBusca ? (
        <Campo
          id="val-pri"
          rotulo="Procurar o número"
          type="search"
          autoComplete="off"
          placeholder="Número, nome ou perfil"
          prefixo={<Search size={16} aria-hidden="true" />}
          value={busca}
          onChange={(ev) => setBusca(ev.target.value)}
        />
      ) : null}
      {naoConferido ? (
        <p className={e.nota}>
          <Info size={16} aria-hidden="true" />
          <span>Não deu para conferir se algum destes números já está em outra Nina.</span>
        </p>
      ) : null}
      <div className={e.grupos}>
        {grupos.map((grupo, g) => {
          const idTitulo = `${base}-perfil-${g}`;
          return (
            <div key={grupo.chave || "-"} className={e.grupo} role="group" aria-labelledby={idTitulo}>
              <p id={idTitulo} className={e.perfil}>
                {grupo.titulo}
              </p>
              <ul className={e.lista}>
                {grupo.contas.map((conta) => {
                  const estado = estadoNaTela(conta);
                  const idDetalhe = `${base}-${conta.id}-detalhe`;
                  const miolo = (
                    <>
                      <span className={e.numero}>{conta.rotulo}</span>
                      {conta.nome ? <span className={e.nome}>{conta.nome}</span> : null}
                      <Estado className={e.estado} tom={estado.tom} rotulo={estado.rotulo} tamanho="meta" />
                      {estado.detalhe ? (
                        <span id={idDetalhe} className={e.detalhe}>
                          {estado.detalhe}
                        </span>
                      ) : null}
                    </>
                  );
                  const aberta = emConfirmacao === conta.id;
                  return (
                    <li key={conta.id}>
                      {podeEscolher(conta) ? (
                        <button
                          type="button"
                          ref={(el) => {
                            if (el) linhas.current.set(conta.id, el);
                            else linhas.current.delete(conta.id);
                          }}
                          {...(!comBusca && conta.id === primeira ? { id: "val-pri" } : {})}
                          className={e.linha}
                          aria-label={`Usar o ${textoConta(conta)}${estado.rotulo === "Conectado" ? "" : `, ${estado.rotulo.toLowerCase()}`}`}
                          {...(estado.detalhe ? { "aria-describedby": idDetalhe } : {})}
                          aria-expanded={conta.outraNina === "sim" ? aberta : undefined}
                          onClick={() => escolher(conta)}
                        >
                          {miolo}
                        </button>
                      ) : (
                        <div className={e.linha} data-desabilitada="">
                          {miolo}
                        </div>
                      )}
                      {aberta ? (
                        <div
                          className={e.confirma}
                          role="group"
                          aria-labelledby={`${base}-confirma`}
                          onKeyDown={(ev) => {
                            if (ev.key === "Escape") {
                              ev.stopPropagation();
                              cancelar(conta.id);
                            }
                          }}
                        >
                          <p id={`${base}-confirma`} className={e.confirmaTexto}>
                            Este número pode estar em outra Nina. Se as duas atenderem, o lead recebe duas
                            respostas. Desligue o WhatsApp na outra Nina antes de continuar.
                          </p>
                          <label className="via-checkbox" htmlFor={`${base}-desliguei`}>
                            <input
                              ref={caixa}
                              id={`${base}-desliguei`}
                              type="checkbox"
                              className="via-checkbox__input"
                              checked={desliguei}
                              onChange={(ev) => setDesliguei(ev.target.checked)}
                            />
                            <span className="via-checkbox__box" aria-hidden="true">
                              <Check className="via-checkbox__icon" size={11} strokeWidth={3} />
                            </span>
                            <span className="via-checkbox__copy">
                              <span className="via-checkbox__label">Já desliguei a outra</span>
                            </span>
                          </label>
                          <div className={e.confirmaAcoes}>
                            <Botao disabled={!desliguei} onClick={() => desliguei && aoEscolher(conta)}>
                              Usar este número
                            </Botao>
                            <Botao variante="discreto" onClick={() => cancelar(conta.id)}>
                              Cancelar
                            </Botao>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        {comBusca && filtradas.length === 0 ? (
          <p className={e.vazio} role="status">
            Nenhum número com “{busca.trim()}”.
          </p>
        ) : null}
      </div>
      <div className={e.rodape}>
        <Botao variante="discreto" onClick={aoCorrigir}>
          Corrigir os dados
        </Botao>
      </div>
    </div>
  );
}
