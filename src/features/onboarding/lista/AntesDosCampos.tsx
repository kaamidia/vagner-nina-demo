import { cx } from "@/components/subido";
import type { Classes } from "@/components/subido/cx";
import { CLIPES_ONBOARDING, clipeDe } from "@/features/onboarding/clipes";

import { IC, type Provedor } from "./dados";
import { s } from "./estilos";
import { Icone } from "./pecas";
import { VerOndeAchar } from "./VerOndeAchar";
import estilos from "./AntesDosCampos.module.css";

const a = estilos as Classes<"texto" | "link" | "externo" | "preparo" | "varios" | "opcoes" | "opcao" | "estreito">;

/** O site da Cloudfy, a hospedagem com a Evolution já instalada que a Nina recomenda. */
export const CLOUDFY_URL = "https://cloudfy.space";

/**
 * O que vem antes dos campos no formulário do gateway, no onboarding e na troca da Configuração (no
 * conserto de um campo, não: a conta já existe). Na Evolution, a recomendação da Cloudfy; no provedor
 * com `preparo`, a pergunta com os clipes que a respondem: na Meta, "Ainda não tem o app? ▶ Ver como
 * criar"; na Zernio, "Ainda não conectou o número na Zernio?" com um link por caminho.
 */
export function AntesDosCampos({ provedor }: { provedor: Provedor }) {
  return (
    <>
      {provedor.id === "evolution" && <RecomendacaoEvolution frase={provedor.linha} />}
      {provedor.preparo && <Preparo {...provedor.preparo} />}
    </>
  );
}

/**
 * A recomendação da Cloudfy, com o link para o site dela, e o "Ver como contratar na Cloudfy" para
 * quem ainda não tem servidor (o clipe `evolution-contratar`, que só aparece com o clipe no
 * catálogo). O que a Evolution é fica na frase do provedor (`linha` em dados.ts), no cartão e no
 * cabeçalho do formulário; no celular, o cabeçalho esconde a frase, e ela vem aqui (`frase`, só
 * abaixo de 600 px: cada largura mostra a frase uma vez).
 */
function RecomendacaoEvolution({ frase }: { frase: string }) {
  return (
    <div className={cx(s.aviso, s.avisoInfo)} data-antes="evolution">
      <Icone d={IC.info} />
      <div className={a.texto}>
        <p className={a.estreito}>{frase}</p>
        <p>
          A nossa recomendação é a{" "}
          <a className={a.link} href={CLOUDFY_URL} target="_blank" rel="noopener noreferrer">
            Cloudfy
            <Icone d={IC.externo} tamanho="p" className={a.externo} />
            <span className={s.sr}> (abre em outra aba)</span>
          </a>
          , que entrega o servidor com a Evolution já instalada.
        </p>
        <VerOndeAchar id="evolution-contratar" linhaPropria />
      </div>
    </div>
  );
}

/**
 * A pergunta de quem ainda não tem a conta, com os clipes que respondem; só os que estão no catálogo,
 * e sem nenhum, nada. Um link vai na linha da pergunta; vários (um por caminho, na Zernio) vão juntos
 * na linha de baixo, para não ficar um ao lado da pergunta e os outros quebrados embaixo.
 */
function Preparo({ pergunta, clipes }: NonNullable<Provedor["preparo"]>) {
  const prontos = clipes.filter((id) => clipeDe(id, CLIPES_ONBOARDING));
  if (prontos.length === 0) return null;
  return (
    <p className={cx(a.preparo, prontos.length > 1 && a.varios)} data-antes="preparo">
      {/* o espaço fica no texto (o leitor de tela e a cópia); na tela, quem separa é o vão do flex */}
      <span>{pergunta}</span>{" "}
      <span className={a.opcoes}>
        {prontos.map((id, i) => (
          <span key={id} className={a.opcao}>
            {i > 0 ? " " : null}
            <VerOndeAchar id={id} />
          </span>
        ))}
      </span>
    </p>
  );
}
