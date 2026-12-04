import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import type { Classes } from "@/components/subido/cx";
import { entrarNaPilha, noTopo, type CamadaModal } from "@/features/plataforma/comum/pilhaModal";

import estilos from "./JanelaClipe.module.css";
import { movimentoReduzido } from "./VooNina";

const s = estilos as Classes<
  | "janelaVeu"
  | "janela"
  | "janelaCab"
  | "janelaTitulo"
  | "janelaFechar"
  | "janelaVideo"
  | "ic"
  | "falhou"
  | "passos"
  | "passosSeta"
  | "passosTexto"
>;

/** O vídeo da janela: o MP4 mudo, a capa (o primeiro quadro, enquanto ele carrega) e o que ele mostra. */
export interface VideoClipe {
  video: string;
  cartaz: string;
  /** O que o vídeo mostra, em texto: é o nome do vídeo para o leitor de tela. */
  descricao: string;
}

/** O x do fechar (lucide x) e a seta dos passos (lucide chevron-right). */
const IC_FECHAR = "M18 6 6 18M6 6l12 12";
const IC_SETA = "m9 18 6-6-6-6";
/** A saída da janela (o --via-dur-quick das keyframes de saída do CSS). */
const SAIDA_MS = 160;

/**
 * Um clipe curto, grande, numa janela por cima da tela (portal no body): o título no alto e o vídeo
 * na largura da janela, para a tela do provedor ficar legível. Monta só quando abre. Toca sozinho,
 * sem som e em loop, com os controles; com movimento reduzido, espera o play.
 *
 * A janela é modal: entra na pilha dos modais (comum/pilhaModal.ts), que deixa o resto da página
 * inert e trava a rolagem. Por isso o Tab só anda dentro dela, inclusive pelos controles do vídeo (o
 * navegador cuida deles; prender o Tab à mão os pularia), e um foco atrasado da tela de baixo (o
 * campo que o fluxo da Configuração foca depois de abrir) não a atravessa. O Esc fecha só a janela:
 * a tecla não sobe pelo portal até uma gaveta ou o fluxo. Com o foco fora dela (no body, depois de um
 * clique no título), o documento ouve o Esc, como na Gaveta. Ao sair, o fundo volta antes do
 * `aoFechar`, e quem abriu devolve o foco nele.
 *
 * `passosEmTexto`: a descrição também aparece na janela, para ler (fechada, num "Ler os passos em
 * texto"; aberta se o vídeo não carregar). As Ligações não usam: o texto do passo já está ao lado do
 * "Ver onde clicar".
 *
 * Usada pelos passos do limite da Meta (Ligações) e pelo "Ver onde achar" das chaves.
 */
export function JanelaClipe({
  clipe,
  titulo,
  aoFechar,
  passosEmTexto = false,
}: {
  clipe: VideoClipe;
  titulo: string;
  aoFechar: () => void;
  passosEmTexto?: boolean;
}) {
  const idTitulo = useId();
  const veu = useRef<HTMLDivElement>(null);
  const fechar = useRef<HTMLButtonElement>(null);
  const parado = movimentoReduzido();
  const [falhou, setFalhou] = useState(false);
  // a saída anima (o véu some e a janela encolhe) e só então desmonta; com movimento reduzido, na hora.
  // O fim da animação desmonta; o tempo-limite garante a saída onde ela não dispara (jsdom, aba oculta).
  const [saindo, setSaindo] = useState(false);
  const fechou = useRef(false);
  const sairDaPilha = useRef<(() => void) | null>(null);
  // a camada na pilha: o véu (com a janela); o foco vai ao fechar; o resto da página fica inert
  const [camada] = useState<CamadaModal>(() => ({
    elementos: () => [veu.current],
    focar: () => fechar.current?.focus({ preventScroll: true }),
    inertarFundo: true,
  }));
  useEffect(() => {
    const sair = entrarNaPilha(camada);
    sairDaPilha.current = sair;
    return sair;
  }, [camada]);
  const concluir = () => {
    if (fechou.current) return;
    fechou.current = true;
    // o fundo deixa de ser inert antes: quem abriu consegue receber o foco de volta no aoFechar
    sairDaPilha.current?.();
    aoFechar();
  };
  const sair = () => {
    if (parado) return concluir();
    setSaindo(true);
    window.setTimeout(concluir, SAIDA_MS + 80);
  };
  // o Esc com o foco fora da janela (um clique no título ou no véu tira o foco de tudo): o documento
  // ouve, enquanto a janela está no topo da pilha; com o foco dentro, quem cuida é o `tecla`
  const sairAgora = useRef(sair);
  useEffect(() => {
    sairAgora.current = sair;
  });
  useEffect(() => {
    const ouvir = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.defaultPrevented || !noTopo(camada)) return;
      const alvo = ev.target instanceof Node ? ev.target : null;
      if (alvo && veu.current?.contains(alvo)) return;
      ev.preventDefault();
      sairAgora.current();
    };
    document.addEventListener("keydown", ouvir);
    return () => document.removeEventListener("keydown", ouvir);
  }, [camada]);
  const tecla = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key !== "Escape") return;
    e.preventDefault();
    sair();
  };
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={veu}
      className={s.janelaVeu}
      data-identidade="subido"
      data-saindo={saindo || undefined}
      onClick={(e) => {
        e.stopPropagation();
        sair();
      }}
      onAnimationEnd={(e) => {
        if (saindo && e.target === e.currentTarget) concluir();
      }}
    >
      <div
        className={s.janela}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        onKeyDown={tecla}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={s.janelaCab}>
          <p id={idTitulo} className={s.janelaTitulo}>
            {titulo}
          </p>
          <button ref={fechar} type="button" className={s.janelaFechar} aria-label="Fechar o vídeo" onClick={sair}>
            <svg className={s.ic} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d={IC_FECHAR} />
            </svg>
          </button>
        </div>
        <video
          className={s.janelaVideo}
          src={clipe.video}
          poster={clipe.cartaz}
          muted
          loop
          playsInline
          autoPlay={!parado}
          controls
          preload="auto"
          aria-label={clipe.descricao}
          onError={() => setFalhou(true)}
        />
        {falhou ? (
          <p className={s.falhou} role="status">
            {passosEmTexto ? "O vídeo não carregou agora. Os passos estão no texto abaixo." : "O vídeo não carregou agora."}
          </p>
        ) : null}
        {passosEmTexto ? (
          <details className={s.passos} open={falhou || undefined}>
            <summary>
              <svg className={s.passosSeta} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d={IC_SETA} />
              </svg>
              Ler os passos em texto
            </summary>
            <p className={s.passosTexto}>{clipe.descricao}</p>
          </details>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
