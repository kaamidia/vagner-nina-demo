import { useRef, useState } from "react";

import { JanelaClipe } from "@/components/nina/JanelaClipe";
import type { Classes } from "@/components/subido/cx";
import { CLIPES_ONBOARDING, TEXTO_CLIPE, clipeDe } from "@/features/onboarding/clipes";

import estilos from "./VerOndeAchar.module.css";

const s = estilos as Classes<"link" | "play" | "sr" | "linhaPropria">;

/** O triângulo do play (lucide play). */
const IC_PLAY = "m6 3 14 9-14 9z";

/**
 * O "▶ Ver onde achar" de um campo de chave: abre o clipe do provedor numa janela, com os passos
 * também em texto (a descrição do catálogo, para quem não acompanha o vídeo). Vai na linha do
 * rótulo do campo (`acaoRotulo` do `Campo`), em todo lugar que pede a chave: no onboarding e na
 * troca da Configuração. `id` é o do provedor (o motor, o transcritor, a voz ou o gateway) ou o do
 * clipe; sem clipe dele no catálogo (src/features/onboarding/clipes.ts), não mostra nada. O clipe
 * com `chamada` (o "Ver como contratar na Cloudfy") mostra a chamada no lugar do "Ver onde achar".
 * `linhaPropria` é para fora da linha do rótulo, num bloco em coluna (o webhook, a recomendação da
 * Evolution): o link ganha a linha dele, na margem do texto.
 */
export function VerOndeAchar({ id, linhaPropria = false }: { id: string | null | undefined; linhaPropria?: boolean }) {
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  const clipe = clipeDe(id, CLIPES_ONBOARDING);
  if (!clipe) return null;
  const texto = TEXTO_CLIPE[clipe.id];
  const link = (
    <button ref={botao} type="button" className={s.link} aria-haspopup="dialog" onClick={() => setAberto(true)}>
      <svg className={s.play} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d={IC_PLAY} />
      </svg>
      {texto.chamada ?? "Ver onde achar"}
      {texto.assunto ? <span className={s.sr}> {texto.assunto}</span> : null}
    </button>
  );
  return (
    <>
      {linhaPropria ? <span className={s.linhaPropria}>{link}</span> : link}
      {aberto ? (
        <JanelaClipe
          clipe={clipe}
          titulo={texto.titulo}
          passosEmTexto
          aoFechar={() => {
            setAberto(false);
            botao.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}
