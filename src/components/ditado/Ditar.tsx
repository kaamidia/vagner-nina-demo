// O ditado num campo de texto qualquer: o botão Ditar, a faixa do estado (liberando o microfone,
// gravando com o tempo, transcrevendo, com o Cancelar) e o aviso quando não deu. O texto ditado entra
// onde está o cursor do campo (ou no fim), sem apagar nada e sem passar do limite, como se a pessoa
// tivesse digitado: o onChange da tela roda, e o Ctrl+Z desfaz onde o navegador deixa.
//
// Uso: `const d = useDitarCampo({ campo: ref })`, e a tela põe `<BotaoDitar ditado={d} />` e
// `<FaixaDitado ditado={d} />` onde couber. O botão só aparece com um ProvedorDitado em volta e num
// navegador que grava áudio. O `AreaTexto` já faz isso com a prop `ditar`.
import { AudioLines, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { Aviso } from "@/components/subido/Aviso";
import { Botao, ConteudoBotao, classesBotao, dadosBotao } from "@/components/subido/Botao";
import { Giro } from "@/components/subido/Giro";
import { cx, type Classes } from "@/components/subido/cx";
import { podeGravarAudio } from "@/lib/audio";
import { useTelaDeToque } from "@/lib/teclado";

import {
  inserirDitado,
  minutosSegundos,
  textoErroDitado,
  useDitado,
  type ChaveDitado,
  type FaseDitado,
  type FimDitado,
  type Insercao,
} from "./ditado";
import { useProvedorDitado } from "./ProvedorDitado";
import estilos from "./Ditar.module.css";

const s = estilos as Classes<
  "sr" | "icone" | "texto" | "faixa" | "ponto" | "estado" | "tempo" | "dica" | "cancelar"
>;

export type CampoDeTexto = HTMLTextAreaElement | HTMLInputElement;

export const ROTULO_DITAR = "Ditar";
export const AVISO_DITADO_CORTADO =
  "O texto ditado passou do limite do campo: entrou só o começo. Confira antes de salvar.";
export const AVISO_DITADO_NAO_COUBE = "O campo já está no limite: o texto ditado não entrou.";
export const AVISO_CAMPO_FECHADO = "O campo não aceita texto agora: o texto ditado não entrou.";

export interface OpcoesDitarCampo {
  /** O campo que recebe o texto. */
  campo: RefObject<CampoDeTexto | null>;
  /**
   * O limite que a tela confere, quando ele não é o `maxLength` do campo (que já vale sozinho).
   * Sem ele e sem `maxLength`, o texto entra inteiro.
   */
  limite?: number | undefined;
  /**
   * De quem é o campo (a conversa, o contato, o campo do Contexto): trocar no meio da gravação para
   * o ditado, e o texto não entra no campo do outro.
   */
  chave?: ChaveDitado | undefined;
  /** O campo desligado ou só de leitura: o botão fica apagado, e o ditado em curso para. */
  desligado?: boolean | undefined;
  /** Depois de o texto ditado entrar, com o valor novo do campo (a gaveta do Kanban grava as notas). */
  aoInserir?: ((valor: string) => void) | undefined;
}

export interface DitadoDoCampo {
  /** Há quem transcreva (ProvedorDitado) e o navegador grava: o botão aparece. */
  disponivel: boolean;
  fase: FaseDitado;
  /** Os segundos da gravação em andamento. */
  segundos: number;
  desligado: boolean;
  aviso: { tom: "erro" | "info"; texto: string } | null;
  /** O que o leitor de tela ouve a cada fase. */
  anuncio: string;
  /** O botão: começa; gravando, para e transcreve; pedindo o microfone, desiste. */
  tocar: () => void;
  /** Desiste em qualquer fase (o Cancelar e o Esc). */
  cancelar: () => void;
  fecharAviso: () => void;
  botao: RefObject<HTMLButtonElement | null>;
}

const TIPOS_DE_ESCREVER = ["text", "search", "email", "url", "tel", "password", "number"];
/** O que mostra que a pessoa pôs o cursor no campo: o clique, a digitação e as teclas que andam. */
const EVENTOS_DO_CURSOR = ["pointerup", "mouseup", "keyup", "input"] as const;
const TECLAS_DO_CURSOR = /^(Arrow|Home$|End$|Page)/;

/** Algum campo de escrever, fora este, está com o foco: a pessoa foi escrever em outro lugar. */
function outroCampoComFoco(el: CampoDeTexto): boolean {
  const ativo = typeof document !== "undefined" ? document.activeElement : null;
  if (!ativo || ativo === el || ativo === document.body) return false;
  return (
    ativo instanceof HTMLTextAreaElement ||
    (ativo instanceof HTMLInputElement && TIPOS_DE_ESCREVER.includes(ativo.type)) ||
    (ativo as HTMLElement).isContentEditable === true
  );
}

/** O valor pelo setter do próprio elemento, com o evento de digitar: o onChange do React roda. */
function definirValor(el: CampoDeTexto, valor: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, valor);
  else el.value = valor;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Põe o ditado no campo. Com o foco livre, o campo recebe o foco e o texto entra pelo "insertText" do
 * navegador (como a digitação: o onChange roda e o Ctrl+Z desfaz); onde ele não existe (ou recusa),
 * pelo setter com o evento de digitar. Com a pessoa escrevendo em outro campo, o foco não muda.
 */
export function colocarNoCampo(
  el: CampoDeTexto,
  falado: string,
  { limite, usarCursor }: { limite?: number | undefined; usarCursor: boolean },
): Insercao {
  const teto = Math.min(limite ?? Number.POSITIVE_INFINITY, el.maxLength > 0 ? el.maxLength : Number.POSITIVE_INFINITY);
  const ins = inserirDitado(el.value, falado, {
    posicao: usarCursor ? el.selectionEnd : null,
    limite: teto,
  });
  if (!ins.pedaco) return ins;
  if (!outroCampoComFoco(el)) {
    el.focus({ preventScroll: true });
    if (document.activeElement === el) {
      el.setSelectionRange(ins.em, ins.em);
      let foi = false;
      try {
        foi = typeof document.execCommand === "function" && document.execCommand("insertText", false, ins.pedaco);
      } catch {
        foi = false;
      }
      if (foi) {
        el.setSelectionRange(ins.fim, ins.fim);
        return ins;
      }
    }
  }
  definirValor(el, ins.texto);
  if (document.activeElement === el) el.setSelectionRange(ins.fim, ins.fim);
  return ins;
}

export function useDitarCampo({
  campo,
  limite,
  chave,
  desligado = false,
  aoInserir,
}: OpcoesDitarCampo): DitadoDoCampo {
  const provedor = useProvedorDitado();
  // o navegador se confere depois de montar: o servidor não o conhece (sem erro de hidratação)
  const [navegadorGrava, setNavegadorGrava] = useState(false);
  useEffect(() => setNavegadorGrava(podeGravarAudio()), []);
  const disponivel = !!provedor && navegadorGrava;

  const [aviso, setAviso] = useState<DitadoDoCampo["aviso"]>(null);
  const [anuncio, setAnuncio] = useState("");
  const botao = useRef<HTMLButtonElement>(null);
  const [dono] = useState(() => ({}));
  // O cursor só vale onde a pessoa o pôs: clicando no campo, digitando nele ou andando com as setas.
  // O foco que a tela dá sozinha (abrir o "Editar texto") deixa o cursor no começo, e ali o ditado
  // não entraria onde a pessoa espera: sem escolha, o texto vai para o fim. O campo escolhido fica
  // guardado também depois de o foco sair dele (o navegador guarda a seleção).
  const escolhido = useRef<Element | null>(null);
  useEffect(() => {
    const marcar = (ev: Event) => {
      const el = campo.current;
      if (!el || ev.target !== el) return;
      if (ev.type === "keyup" && !TECLAS_DO_CURSOR.test((ev as KeyboardEvent).key)) return;
      escolhido.current = el;
    };
    for (const tipo of EVENTOS_DO_CURSOR) document.addEventListener(tipo, marcar, true);
    return () => {
      for (const tipo of EVENTOS_DO_CURSOR) document.removeEventListener(tipo, marcar, true);
    };
  }, [campo]);

  const limiteRef = useRef(limite);
  limiteRef.current = limite;
  const aoInserirRef = useRef(aoInserir);
  aoInserirRef.current = aoInserir;
  const provedorRef = useRef(provedor);
  provedorRef.current = provedor;

  const aoTerminar = (fim: FimDitado) => {
    provedorRef.current?.soltarVez(dono);
    setAnuncio("");
    if (!fim.ok) {
      const texto = textoErroDitado(fim.erro);
      setAviso({ tom: fim.erro === "outra_pergunta" ? "info" : "erro", texto });
      if (fim.erro === "outra_pergunta") setAnuncio(texto);
      return;
    }
    const el = campo.current;
    if (!el || !el.isConnected || el.disabled || el.readOnly) {
      setAviso({ tom: "info", texto: AVISO_CAMPO_FECHADO });
      setAnuncio(AVISO_CAMPO_FECHADO);
      return;
    }
    const r = colocarNoCampo(el, fim.texto, {
      limite: limiteRef.current,
      usarCursor: escolhido.current === el,
    });
    if (r.pedaco) aoInserirRef.current?.(el.value);
    if (r.situacao === "inteiro") {
      setAviso(null);
      setAnuncio(r.pedaco ? "O texto ditado entrou no campo. Confira antes de salvar ou enviar." : "");
      return;
    }
    const texto = r.situacao === "cortado" ? AVISO_DITADO_CORTADO : AVISO_DITADO_NAO_COUBE;
    setAviso({ tom: "info", texto });
    setAnuncio(texto);
  };

  const ditadoRef = useRef<ReturnType<typeof useDitado> | null>(null);
  const ditado = useDitado({
    chave,
    transcrever: provedor?.transcrever,
    aoTerminar,
    // um ditado por vez: o que estava em curso em outro campo para (sem anúncio: este já anuncia)
    aoIniciar: () => provedorRef.current?.tomarVez(dono, () => ditadoRef.current?.cancelar()),
  });
  ditadoRef.current = ditado;
  const ativo = ditado.fase !== "parado";

  useEffect(() => {
    if (ditado.fase === "pedindo") setAnuncio("Pedindo o microfone.");
    else if (ditado.fase === "gravando")
      setAnuncio("Gravando. Para terminar, aperte Ditar de novo. Esc cancela.");
    else if (ditado.fase === "transcrevendo") setAnuncio("Transcrevendo o áudio.");
  }, [ditado.fase]);

  const cancelar = useCallback(() => {
    const antes = typeof document !== "undefined" ? document.activeElement : null;
    ditadoRef.current?.cancelar();
    provedorRef.current?.soltarVez(dono);
    setAnuncio("Ditado cancelado.");
    // o Cancelar some com a faixa: o foco volta para o botão Ditar
    if (!antes || antes === document.body || antes.closest?.("[data-ditado-faixa]")) botao.current?.focus();
  }, [dono]);
  const cancelarRef = useRef(cancelar);
  cancelarRef.current = cancelar;

  // Esc cancela em qualquer fase, com o foco onde estiver, e só isso: a escuta na janela, antes de
  // todas, não deixa o mesmo Esc fechar o diálogo, a gaveta ou o balão em volta do campo.
  useEffect(() => {
    if (!ativo) return;
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.isComposing) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      cancelarRef.current();
    };
    window.addEventListener("keydown", tecla, true);
    return () => window.removeEventListener("keydown", tecla, true);
  }, [ativo]);

  // o campo ficou desligado (enviando, salvando) ou saiu da tela (o "Terminar edição") no meio: o
  // ditado para, sem mexer no texto e sem deixar o microfone ligado escondido
  // (sem lista de dependências: o ref do campo só se lê depois do commit em que ele saiu)
  const cancelarQuieto = ditado.cancelar;
  useEffect(() => {
    if (ativo && (desligado || !campo.current)) {
      cancelarQuieto();
      provedorRef.current?.soltarVez(dono);
    }
  });

  // ao sair da tela, a vez fica livre (o useDitado já solta o microfone)
  useEffect(() => () => provedorRef.current?.soltarVez(dono), [dono]);

  const tocar = () => {
    if (ditado.fase === "parado") {
      if (desligado || !disponivel) return;
      setAviso(null);
      ditado.iniciar();
    } else if (ditado.fase === "pedindo") cancelar();
    else if (ditado.fase === "gravando") ditado.parar();
    // transcrevendo: o botão fica ocupado (o Cancelar desiste)
  };

  const fecharAviso = () => {
    setAviso(null);
    botao.current?.focus();
  };

  return {
    disponivel,
    fase: ditado.fase,
    segundos: ditado.segundos,
    desligado,
    aviso,
    anuncio,
    tocar,
    cancelar,
    fecharAviso,
    botao,
  };
}

/**
 * O botão Ditar. `texto` é o botão discreto com o ícone e a palavra (nos campos de formulário e na
 * caixa do Chat); `icone` é o redondo das caixas de mandar, ao lado do enviar. O nome é sempre
 * "Ditar"; gravando, ele fica pressionado (o ícone vira o quadrado de parar), e transcrevendo, ocupado.
 */
export function BotaoDitar({
  ditado: d,
  forma = "texto",
  className,
}: {
  ditado: DitadoDoCampo;
  forma?: "texto" | "icone" | undefined;
  className?: string | undefined;
}) {
  if (!d.disponivel && d.fase === "parado") return null;
  const gravando = d.fase === "pedindo" || d.fase === "gravando";
  const ocupado = d.fase === "transcrevendo";
  const tamanho = forma === "icone" ? 20 : 18;
  const icone = ocupado ? (
    <Giro tamanho={forma === "icone" ? 18 : 16} />
  ) : gravando ? (
    <Square size={tamanho - 4} fill="currentColor" strokeWidth={0} aria-hidden="true" />
  ) : (
    <AudioLines size={tamanho} strokeWidth={2} aria-hidden="true" />
  );
  const comum = {
    ref: d.botao,
    type: "button" as const,
    "aria-pressed": gravando,
    // transcrevendo, o botão fica ocupado, mas com o foco (disabled o jogaria fora)
    "aria-busy": ocupado || undefined,
    "aria-disabled": ocupado || (d.fase === "parado" && d.desligado) || undefined,
    "data-ditar": "",
    onClick: d.tocar,
  };
  if (forma === "icone") {
    return (
      <button {...comum} className={cx(s.icone, className)} aria-label={ROTULO_DITAR} title={ROTULO_DITAR}>
        {icone}
      </button>
    );
  }
  const visual = { variante: "discreto", tamanho: "compacto" } as const;
  return (
    <button {...comum} className={cx(classesBotao(visual), s.texto, className)} {...dadosBotao(visual)}>
      <ConteudoBotao icone={icone}>{ROTULO_DITAR}</ConteudoBotao>
    </button>
  );
}

/**
 * O estado do ditado, perto do campo: a faixa enquanto grava ou transcreve (com o Cancelar), ou o aviso
 * quando não deu. Leva também a região que o leitor de tela ouve a cada fase, que já existe antes da
 * 1ª gravação (senão a 1ª fase não seria anunciada).
 */
export function FaixaDitado({ ditado: d, className }: { ditado: DitadoDoCampo; className?: string | undefined }) {
  const toque = useTelaDeToque();
  const ativo = d.fase !== "parado";
  if (!d.disponivel && !ativo && !d.aviso) return null;
  return (
    <>
      <p role="status" className={s.sr}>
        {d.anuncio}
      </p>
      {ativo ? (
        <div className={cx(s.faixa, className)} data-fase={d.fase} data-ditado-faixa="">
          {d.fase === "gravando" ? <span className={s.ponto} aria-hidden="true" /> : <Giro tamanho={16} />}
          <span className={s.estado}>
            {d.fase === "pedindo" ? (
              "Liberando o microfone…"
            ) : d.fase === "gravando" ? (
              <>
                Gravando <span className={s.tempo}>{minutosSegundos(d.segundos)}</span>
              </>
            ) : (
              "Transcrevendo…"
            )}
          </span>
          {/* a dica do teclado só no computador; o leitor de tela já ouviu no anúncio */}
          {d.fase === "gravando" && !toque ? (
            <span className={s.dica} aria-hidden="true">
              Aperte Ditar para terminar · Esc cancela
            </span>
          ) : null}
          <Botao
            variante="discreto"
            tamanho="compacto"
            className={s.cancelar}
            // o nome diz o que cancela: o campo pode ter outro Cancelar ao lado (o do formulário)
            aria-label="Cancelar o ditado"
            aria-keyshortcuts="Escape"
            onClick={d.cancelar}
          >
            Cancelar
          </Botao>
        </div>
      ) : d.aviso ? (
        <Aviso tom={d.aviso.tom} compacto aoFechar={d.fecharAviso} className={className}>
          {d.aviso.texto}
        </Aviso>
      ) : null}
    </>
  );
}
