import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { JanelaClipe } from "@/components/nina/JanelaClipe";
import { TEXTO_CLIPE, nomeDoLink, type ClipeOnboarding } from "@/features/onboarding/clipes";
import { VerOndeAchar } from "@/features/onboarding/lista/VerOndeAchar";

// CL1: o "▶ Ver onde achar" (a peça) e a janela do clipe (JanelaClipe, a mesma das Ligações): abrir,
// fechar pelo x, pelo véu e pelo Esc, o foco (vai ao fechar e volta ao link), o fundo inert enquanto
// ela está aberta, as teclas que não sobem para a tela de baixo, os passos em texto, o vídeo que não
// carrega e o movimento reduzido. O catálogo de verdade só tem a OpenAI: aqui ele tem duas
// entradas de teste, a da Zernio e a de contratar a Evolution na Cloudfy (a que troca o "Ver onde
// achar" pela chamada dela), apontando para um clipe das Ligações.

const { ZERNIO, CONTRATAR } = vi.hoisted(() => {
  const ZERNIO: ClipeOnboarding = {
    id: "zernio",
    video: "/ligacoes-meta/limites.mp4?v=2026-11-23",
    cartaz: "/ligacoes-meta/limites.jpg?v=2026-11-23",
    descricao: "No painel da Zernio, o menu da conta e a chave de API copiada.",
    gravadoEm: "2026-11-23",
  };
  const CONTRATAR: ClipeOnboarding = { ...ZERNIO, id: "evolution-contratar", descricao: "Na Cloudfy, o plano com a Evolution e o servidor pronto." };
  return { ZERNIO, CONTRATAR };
});

vi.mock("@/features/onboarding/clipes", async (original) => {
  const real = await original<typeof import("@/features/onboarding/clipes")>();
  return { ...real, CLIPES_ONBOARDING: [ZERNIO, CONTRATAR] };
});

function movimento(reduzido: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: reduzido && query.includes("reduce"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

async function andar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const NOME_LINK = `Ver onde achar ${TEXTO_CLIPE.zernio.assunto}`;
const link = () => screen.getByRole("button", { name: NOME_LINK });
const janela = () => screen.getByRole("dialog", { name: TEXTO_CLIPE.zernio.titulo });

beforeEach(() => {
  vi.useFakeTimers();
  movimento(false);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  movimento(false);
});

describe("O link Ver onde achar", () => {
  it("sem clipe do provedor no catálogo, não mostra nada", () => {
    const { container } = render(
      <>
        <VerOndeAchar id="openai" />
        <VerOndeAchar id="zapi" />
        <VerOndeAchar id="anthropic" />
        <VerOndeAchar id="openrouter" />
        <VerOndeAchar id="groq" />
        <VerOndeAchar id="evolution" />
        <VerOndeAchar id="lovable" />
        <VerOndeAchar id={undefined} />
        <VerOndeAchar id={null} />
        {/* em linha própria, sem o clipe, também não deixa nada (nem a caixa vazia) */}
        <VerOndeAchar id="evolution" linhaPropria />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("o nome do link: o 'Ver onde achar' e o assunto, ou a chamada (com o assunto, se houver)", () => {
    expect(nomeDoLink("openai")).toBe("Ver onde achar a chave da OpenAI");
    expect(nomeDoLink("groq")).toBe("Ver onde achar a chave da Groq");
    expect(nomeDoLink("evolution")).toBe("Ver onde achar o endereço do servidor e a chave da Evolution");
    expect(nomeDoLink("evolution-contratar")).toBe("Ver como contratar na Cloudfy");
  });

  it("o clipe com chamada: o link mostra a chamada inteira, sem resto escondido, e abre a janela dele", async () => {
    render(<VerOndeAchar id="evolution-contratar" />);
    const contratar = screen.getByRole("button", { name: "Ver como contratar na Cloudfy" });
    expect(contratar.textContent).toBe("Ver como contratar na Cloudfy");
    expect(contratar).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(contratar);
    const j = screen.getByRole("dialog", { name: "Como contratar a Evolution API na Cloudfy" });
    expect(within(j).getByText("Ler os passos em texto").closest("details")).toHaveTextContent(CONTRATAR.descricao);
    fireEvent.keyDown(j, { key: "Escape" });
    await andar(300);
    expect(contratar).toHaveFocus();
  });

  it("em linha própria: o mesmo botão, numa caixa só dele", () => {
    const { container } = render(<VerOndeAchar id="zernio" linhaPropria />);
    const caixa = container.firstElementChild!;
    expect(caixa.tagName).toBe("SPAN");
    expect(caixa.children).toHaveLength(1);
    expect(caixa.firstElementChild).toBe(link());
  });

  it("com o clipe, é um botão que abre a janela: o nome visível e o assunto para o leitor de tela", () => {
    render(<VerOndeAchar id="zernio" />);
    expect(link()).toHaveAttribute("type", "button");
    expect(link()).toHaveAttribute("aria-haspopup", "dialog");
    // o texto visível é o começo do nome (o resto é só para o leitor de tela)
    expect(link().textContent).toBe(`Ver onde achar ${TEXTO_CLIPE.zernio.assunto}`);
    expect(link().querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    // a janela só monta quando abre: nada de vídeo baixando antes
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("video")).toBeNull();
  });
});

describe("A janela do clipe", () => {
  it("abre com o título, o vídeo mudo em loop e o foco no fechar", () => {
    render(<VerOndeAchar id="zernio" />);
    fireEvent.click(link());
    const j = janela();
    expect(j).toHaveAttribute("aria-modal", "true");
    // no body, por cima de tudo, com a identidade das peças
    expect(j.parentElement?.parentElement).toBe(document.body);
    expect(j.parentElement).toHaveAttribute("data-identidade", "subido");
    const video = j.querySelector("video")!;
    expect(video).toHaveAttribute("src", ZERNIO.video);
    expect(video).toHaveAttribute("poster", ZERNIO.cartaz);
    expect(video).toHaveAttribute("aria-label", ZERNIO.descricao);
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.controls).toBe(true);
    expect(video.autoplay).toBe(true);
    expect(video).toHaveAttribute("playsinline");
    expect(within(j).getByRole("button", { name: "Fechar o vídeo" })).toHaveFocus();
  });

  it("é modal: o resto da página fica inert e a rolagem trava; ao fechar, voltam antes do foco no link", async () => {
    document.body.style.overflow = "auto";
    const jaInerte = document.createElement("div");
    jaInerte.setAttribute("inert", "");
    document.body.appendChild(jaInerte);
    try {
      const { container } = render(
        <div>
          <VerOndeAchar id="zernio" />
          <input aria-label="Campo de baixo" />
        </div>,
      );
      fireEvent.click(link());
      const veu = janela().parentElement!;
      // a página (o contêiner do teste) fica inert; a janela, não. O foco atrasado da tela de baixo
      // (o campo que o fluxo foca depois de abrir) não atravessa: o navegador não foca o que é inert.
      expect(container).toHaveAttribute("inert");
      expect(screen.getByLabelText("Campo de baixo").closest("[inert]")).not.toBeNull();
      expect(veu).not.toHaveAttribute("inert");
      expect(document.body.style.overflow).toBe("hidden");
      // sem prender o Tab à mão: os controles do vídeo ficam com o navegador
      const tab = fireEvent.keyDown(within(janela()).getByRole("button", { name: "Fechar o vídeo" }), { key: "Tab" });
      expect(tab).toBe(true);
      fireEvent.keyDown(janela(), { key: "Escape" });
      await andar(300);
      expect(container).not.toHaveAttribute("inert");
      expect(document.body.style.overflow).toBe("auto");
      expect(link()).toHaveFocus();
      // o que já era inert antes continua inert
      expect(jaInerte).toHaveAttribute("inert");
    } finally {
      jaInerte.remove();
      document.body.style.overflow = "";
    }
  });

  it("os passos em texto: fechados embaixo do vídeo, com a descrição do catálogo", () => {
    render(<VerOndeAchar id="zernio" />);
    fireEvent.click(link());
    const passos = within(janela()).getByText("Ler os passos em texto").closest("details")!;
    expect(passos).not.toHaveAttribute("open");
    expect(passos).toHaveTextContent(ZERNIO.descricao);
    expect(within(janela()).queryByRole("status")).toBeNull();
  });

  it("o vídeo que não carrega: avisa e abre os passos em texto", () => {
    render(<VerOndeAchar id="zernio" />);
    fireEvent.click(link());
    fireEvent.error(janela().querySelector("video")!);
    expect(within(janela()).getByRole("status")).toHaveTextContent(
      "O vídeo não carregou agora. Os passos estão no texto abaixo.",
    );
    expect(within(janela()).getByText("Ler os passos em texto").closest("details")).toHaveAttribute("open");
  });

  it("sem os passos em texto (as Ligações), a janela é só o título e o vídeo", () => {
    render(<JanelaClipe clipe={ZERNIO} titulo="Passo 2 · Limites" aoFechar={() => {}} />);
    const j = screen.getByRole("dialog", { name: "Passo 2 · Limites" });
    expect(j.querySelector("details")).toBeNull();
    fireEvent.error(j.querySelector("video")!);
    expect(within(j).getByRole("status")).toHaveTextContent("O vídeo não carregou agora.");
  });

  it("o Esc sai com animação, só depois desmonta e devolve o foco ao link; a tecla não sobe", async () => {
    const teclaDeBaixo = vi.fn();
    render(
      <div onKeyDown={teclaDeBaixo}>
        <VerOndeAchar id="zernio" />
      </div>,
    );
    fireEvent.click(link());
    const j = janela();
    fireEvent.keyDown(j, { key: "Escape" });
    // a janela fica até a saída terminar (aqui, pelo tempo-limite: o jsdom não anima)
    expect(j.parentElement).toHaveAttribute("data-saindo");
    expect(janela()).toBe(j);
    await andar(300);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(link()).toHaveFocus();
    // nem o Esc nem o Tab chegam à tela de baixo (o fluxo da Configuração fecharia junto)
    expect(teclaDeBaixo).not.toHaveBeenCalled();
  });

  it("o Esc com o foco fora da janela (no body, depois de um clique no título) também fecha", async () => {
    const teclaDeBaixo = vi.fn();
    render(
      <div onKeyDown={teclaDeBaixo}>
        <VerOndeAchar id="zernio" />
      </div>,
    );
    fireEvent.click(link());
    const j = janela();
    // o clique numa área sem foco (o título) tira o foco de tudo: ele cai no body
    fireEvent.click(within(j).getByText(TEXTO_CLIPE.zernio.titulo));
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    // uma tecla qualquer não fecha
    fireEvent.keyDown(document.body, { key: "a" });
    expect(j.parentElement).not.toHaveAttribute("data-saindo");
    const esc = fireEvent.keyDown(document.body, { key: "Escape" });
    expect(esc).toBe(false);
    expect(j.parentElement).toHaveAttribute("data-saindo");
    await andar(300);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(link()).toHaveFocus();
    expect(teclaDeBaixo).not.toHaveBeenCalled();
    // fechada, o Esc no body não é mais dela
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
  });

  it("o Esc que alguém já tratou (preventDefault) não fecha a janela", () => {
    render(<VerOndeAchar id="zernio" />);
    fireEvent.click(link());
    const j = janela();
    (document.activeElement as HTMLElement).blur();
    const tratado = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    tratado.preventDefault();
    document.body.dispatchEvent(tratado);
    expect(j.parentElement).not.toHaveAttribute("data-saindo");
    expect(janela()).toBe(j);
  });

  it("o fim da animação de saída desmonta na hora, sem esperar o tempo-limite", () => {
    render(<VerOndeAchar id="zernio" />);
    fireEvent.click(link());
    const veu = janela().parentElement!;
    fireEvent.click(within(janela()).getByRole("button", { name: "Fechar o vídeo" }));
    expect(veu).toHaveAttribute("data-saindo");
    fireEvent.animationEnd(veu);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(link()).toHaveFocus();
  });

  it("o clique no véu fecha; o clique dentro da janela, não", async () => {
    render(<VerOndeAchar id="zernio" />);
    fireEvent.click(link());
    const j = janela();
    fireEvent.click(j.querySelector("video")!);
    await andar(300);
    expect(janela()).toBe(j);
    fireEvent.click(j.parentElement!);
    await andar(300);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(link()).toHaveFocus();
  });

  it("abre de novo depois de fechar", async () => {
    render(<VerOndeAchar id="zernio" />);
    fireEvent.click(link());
    fireEvent.keyDown(janela(), { key: "Escape" });
    await andar(300);
    fireEvent.click(link());
    expect(janela()).not.toHaveAttribute("data-saindo");
    expect(within(janela()).getByRole("button", { name: "Fechar o vídeo" })).toHaveFocus();
  });

  it("com movimento reduzido, o vídeo espera o play e a janela fecha na hora", () => {
    movimento(true);
    render(<VerOndeAchar id="zernio" />);
    fireEvent.click(link());
    const video = janela().querySelector("video")!;
    expect(video.autoplay).toBe(false);
    expect(video.controls).toBe(true);
    fireEvent.keyDown(janela(), { key: "Escape" });
    // sem animação de saída: some no mesmo instante, sem passar pelo "saindo"
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(link()).toHaveFocus();
  });
});
