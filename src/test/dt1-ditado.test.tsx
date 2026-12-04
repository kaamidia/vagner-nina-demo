import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AVISO_DITADO_CORTADO,
  AVISO_DITADO_NAO_COUBE,
  ProvedorDitado,
  inserirDitado,
  textoErroDitado,
  type ResultadoDitado,
  type TranscreverDitado,
} from "@/components/ditado";
import type { ErroDitado } from "@/components/ditado/ditado";
import { textoErroDitado as textoErroOnboarding } from "@/features/onboarding/conversa/ditado";
import { AreaTexto } from "@/components/subido";

import { instalarMicrofone, tirarMicrofone } from "./microfone-falso";

// O ditado nos campos de texto (spec): o botão Ditar, a faixa, o Esc, o texto no cursor
// e o limite, com o microfone e o gravador falsos e uma transcrição falsa no ProvedorDitado.

let transcrever: ReturnType<typeof vi.fn<TranscreverDitado>>;

beforeEach(() => {
  vi.useFakeTimers();
  transcrever = vi.fn<TranscreverDitado>(async () => ({ ok: true, texto: "bem" }));
  instalarMicrofone();
});

afterEach(() => {
  cleanup();
  tirarMicrofone();
  vi.useRealTimers();
});

/** Deixa as promessas (o getUserMedia, a transcrição) andarem. */
async function esvaziar() {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

async function passar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Começa a gravar pelo botão (o microfone libera na hora). */
async function comecar(botao: HTMLElement) {
  fireEvent.pointerDown(botao);
  fireEvent.click(botao);
  await esvaziar();
}

/** Dita pelo botão: começa, grava 1,5 s, para, e a transcrição falsa responde. */
async function ditarPor(botao: HTMLElement) {
  await comecar(botao);
  await passar(1500);
  fireEvent.click(botao);
  await esvaziar();
}

function Campo({
  inicial = "",
  max,
  ditar = true,
  rotulo = "Notas",
  desligado = false,
}: {
  inicial?: string;
  max?: number;
  ditar?: boolean | { limite?: number; chave?: string };
  rotulo?: string;
  desligado?: boolean;
}) {
  const [valor, setValor] = useState(inicial);
  return (
    <AreaTexto
      id={`campo-${rotulo}`}
      rotulo={rotulo}
      value={valor}
      maxCaracteres={max}
      disabled={desligado}
      ditar={ditar}
      onChange={(e) => setValor(e.target.value)}
    />
  );
}

function comDitado(ui: ReactNode, t: TranscreverDitado | undefined = transcrever) {
  return render(<ProvedorDitado transcrever={t}>{ui}</ProvedorDitado>);
}

const botaoDitar = (dentro: HTMLElement = document.body) => within(dentro).getByRole("button", { name: "Ditar" });
const area = (nome = "Notas") => screen.getByRole("textbox", { name: nome }) as HTMLTextAreaElement;
/** O aviso visível do ditado (o de informação não é alert: o leitor de tela ouve pela região viva). */
const aviso = () => document.querySelector<HTMLElement>("[data-tom][data-compacto]");

/* ---------------- a inserção (pura) ---------------- */

describe("inserirDitado: o texto falado no cursor, sem apagar nada", () => {
  it("no campo vazio, o texto entra limpo (espaços repetidos viram um)", () => {
    expect(inserirDitado("", "  olá   mundo ")).toMatchObject({ texto: "olá mundo", inicio: 0, fim: 9, situacao: "inteiro" });
  });

  it("sem cursor, no fim: com um espaço, ou sem ele depois de espaço ou quebra", () => {
    expect(inserirDitado("Oi", "tudo bem").texto).toBe("Oi tudo bem");
    expect(inserirDitado("Oi ", "tudo").texto).toBe("Oi tudo");
    expect(inserirDitado("Oi\n", "tudo").texto).toBe("Oi\ntudo");
  });

  it("no cursor: espaço dos dois lados onde falta; nada antes de pontuação nem depois de parêntese aberto", () => {
    expect(inserirDitado("Oi tudo", "bem", { posicao: 2 })).toMatchObject({ texto: "Oi bem tudo", inicio: 3, fim: 6 });
    expect(inserirDitado("Oi tudo", "bem", { posicao: 3 })).toMatchObject({ texto: "Oi bem tudo", inicio: 3, fim: 6 });
    expect(inserirDitado("Oi, tudo.", "meu bem", { posicao: 8 }).texto).toBe("Oi, tudo meu bem.");
    expect(inserirDitado("Ligue ()", "amanhã", { posicao: 7 }).texto).toBe("Ligue (amanhã)");
    expect(inserirDitado("fim", "começo", { posicao: 0 }).texto).toBe("começo fim");
  });

  it("o cursor fora do texto vai para a ponta; nunca no meio de um emoji", () => {
    expect(inserirDitado("abc", "x", { posicao: 99 }).texto).toBe("abc x");
    expect(inserirDitado("abc", "x", { posicao: -4 }).texto).toBe("x abc");
    // "😀" tem 2 unidades: a posição 1 cai no meio, e o ditado vai para depois dele
    expect(inserirDitado("😀ok", "x", { posicao: 1 }).texto).toBe("😀 x ok");
  });

  it("o limite: entra o começo, até a última palavra que cabe; cheio, nada entra", () => {
    expect(inserirDitado("abc", "um dois", { limite: 11 })).toMatchObject({ texto: "abc um dois", situacao: "inteiro" });
    expect(inserirDitado("abc", "um dois três", { limite: 11 })).toMatchObject({ texto: "abc um dois", situacao: "cortado" });
    // só palavras inteiras: uma palavra maior que o espaço não entra pela metade
    expect(inserirDitado("abc", "palavralonga", { limite: 8 })).toMatchObject({ texto: "abc", situacao: "nao_coube" });
    expect(inserirDitado("abc", "um palavralonga", { limite: 9 })).toMatchObject({ texto: "abc um", situacao: "cortado" });
    expect(inserirDitado("abc", "x", { limite: 4 })).toMatchObject({ texto: "abc", situacao: "nao_coube" });
    // no meio, o espaço que falta conta (o que já existe depois do cursor serve)
    expect(inserirDitado("ab cd", "x", { posicao: 2, limite: 7 })).toMatchObject({ texto: "ab x cd", situacao: "inteiro" });
    expect(inserirDitado("ab cd", "xy", { posicao: 2, limite: 6 })).toMatchObject({ texto: "ab cd", situacao: "nao_coube" });
    expect(inserirDitado("abcd", "x", { posicao: 2, limite: 7 })).toMatchObject({ texto: "ab x cd", situacao: "inteiro" });
    expect(inserirDitado("abcd", "x", { posicao: 2, limite: 6 })).toMatchObject({ texto: "abcd", situacao: "nao_coube" });
  });

  it("texto falado vazio não muda nada", () => {
    expect(inserirDitado("abc", "   ", { posicao: 1 })).toMatchObject({ texto: "abc", pedaco: "", situacao: "inteiro" });
  });
});

/* ---------------- as mensagens ---------------- */

describe("as mensagens de erro", () => {
  const CODIGOS: ErroDitado[] = [
    "permissao",
    "sem_microfone",
    "microfone",
    "gravador",
    "interrompida",
    "vazio",
    "curto",
    "outra_pergunta",
    "rede",
    "sem_acesso",
    "sem_chave",
    "fora_do_lovable",
    "grande",
    "formato",
    "ocupado",
    "chave_recusada",
    "sem_credito",
    "nao_entendi",
    "demorou",
    "falha",
  ];

  it("as do ditado servem em qualquer campo: nada de resposta, pergunta nem só o admin", () => {
    for (const c of CODIGOS) {
      const t = textoErroDitado(c);
      expect(t.length, c).toBeGreaterThan(20);
      expect(t, c).not.toMatch(/resposta|pergunta|Só o admin|responder falando/i);
    }
    expect(textoErroDitado("sem_acesso")).toBe("Só quem é da equipe desta Nina pode ditar. Escreva o texto.");
  });

  it("o onboarding continua com as dele (falam da resposta e do admin)", () => {
    expect(textoErroOnboarding("sem_acesso")).toBe("Só o admin da empresa pode responder falando. Escreva a resposta.");
    expect(textoErroOnboarding("permissao")).toMatch(/escreva a resposta\.$/);
    expect(textoErroOnboarding("outra_pergunta")).toBe("A resposta falada era da pergunta anterior e não entrou na caixa.");
    // as que já eram neutras são as mesmas
    for (const c of ["rede", "ocupado", "nao_entendi", "demorou"] as const) {
      expect(textoErroOnboarding(c)).toBe(textoErroDitado(c));
    }
  });
});

/* ---------------- o botão no AreaTexto ---------------- */

describe("o botão Ditar", () => {
  it("aparece com quem transcreve e num navegador que grava; sem um dos dois, ou sem a prop, não", async () => {
    const { unmount } = comDitado(<Campo />);
    await esvaziar();
    expect(botaoDitar()).toBeInTheDocument();
    unmount();

    // sem provedor
    const r2 = render(<Campo />);
    await esvaziar();
    expect(screen.queryByRole("button", { name: "Ditar" })).toBeNull();
    r2.unmount();

    // o provedor sem a função (a tela de exemplo sem servidor)
    const r3 = render(
      <ProvedorDitado transcrever={undefined}>
        <Campo />
      </ProvedorDitado>,
    );
    await esvaziar();
    expect(screen.queryByRole("button", { name: "Ditar" })).toBeNull();
    r3.unmount();

    // o AreaTexto sem a prop
    const r4 = comDitado(<Campo ditar={false} />);
    await esvaziar();
    expect(screen.queryByRole("button", { name: "Ditar" })).toBeNull();
    r4.unmount();

    // um navegador que não grava
    tirarMicrofone();
    comDitado(<Campo />);
    await esvaziar();
    expect(screen.queryByRole("button", { name: "Ditar" })).toBeNull();
  });

  it("acessível: alternância pressionada gravando, ocupada transcrevendo, a faixa com o tempo e o Cancelar, e os anúncios", async () => {
    let responder!: (r: ResultadoDitado) => void;
    transcrever.mockImplementation(() => new Promise((ok) => (responder = ok)));
    comDitado(<Campo />);
    await esvaziar();
    const b = botaoDitar();
    expect(b).toHaveAttribute("aria-pressed", "false");
    expect(b).not.toHaveAttribute("aria-busy");
    // a região viva já existe antes da 1ª gravação, vazia
    const status = screen.getAllByRole("status").find((s) => s.textContent === "")!;
    expect(status).toBeInTheDocument();

    await comecar(b);
    expect(b).toHaveAttribute("aria-pressed", "true");
    expect(status).toHaveTextContent("Gravando. Para terminar, aperte Ditar de novo. Esc cancela.");
    await passar(2100);
    expect(screen.getByText("0:02")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelar o ditado" })).toHaveAttribute("aria-keyshortcuts", "Escape");

    fireEvent.click(b);
    await esvaziar();
    expect(b).toHaveAttribute("aria-busy", "true");
    expect(b).toHaveAttribute("aria-disabled", "true");
    expect(b).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Transcrevendo…")).toBeInTheDocument();
    expect(status).toHaveTextContent("Transcrevendo o áudio.");
    // ocupado: outro clique não faz nada
    fireEvent.click(b);
    expect(transcrever).toHaveBeenCalledTimes(1);

    await act(async () => responder({ ok: true, texto: "pronto" }));
    await esvaziar();
    expect(area()).toHaveValue("pronto");
    expect(b).not.toHaveAttribute("aria-busy");
    expect(screen.queryByText("Transcrevendo…")).toBeNull();
    expect(status).toHaveTextContent("O texto ditado entrou no campo.");
  });

  it("o áudio vai ao servidor com a duração, e o microfone é solto", async () => {
    comDitado(<Campo />);
    await esvaziar();
    await ditarPor(botaoDitar());
    expect(transcrever).toHaveBeenCalledTimes(1);
    const [e] = transcrever.mock.calls[0]!;
    expect(e.audio).toBeInstanceOf(Blob);
    expect(e.duracaoMs).toBe(1500);
  });

  it("o texto entra no cursor, sem apagar nada, e o foco volta para o campo com o cursor no fim do ditado", async () => {
    comDitado(<Campo inicial="Oi tudo" />);
    await esvaziar();
    const a = area();
    // a pessoa clica no meio do texto
    act(() => {
      a.focus();
      a.setSelectionRange(2, 2);
    });
    fireEvent.pointerUp(a);
    const b = botaoDitar();
    act(() => b.focus());
    await ditarPor(b);
    expect(a).toHaveValue("Oi bem tudo");
    expect(a).toHaveFocus();
    expect(a.selectionStart).toBe(6);
    expect(a.selectionEnd).toBe(6);
  });

  it("com um trecho selecionado, o ditado entra no fim dele e o trecho fica", async () => {
    comDitado(<Campo inicial="Oi tudo certo" />);
    await esvaziar();
    const a = area();
    act(() => {
      a.focus();
      a.setSelectionRange(3, 7); // "tudo"
    });
    fireEvent.pointerUp(a);
    await ditarPor(botaoDitar());
    expect(a).toHaveValue("Oi tudo bem certo");
  });

  it("sem a pessoa ter posto o cursor no campo, o texto entra no fim (o foco que a tela dá sozinha não conta)", async () => {
    const r1 = comDitado(<Campo inicial="Oi tudo" />);
    await esvaziar();
    await ditarPor(botaoDitar());
    expect(area()).toHaveValue("Oi tudo bem");
    r1.unmount();

    // a tela pôs o foco no campo, com o cursor no começo: continua no fim
    const r2 = comDitado(<Campo inicial="Oi tudo" />);
    await esvaziar();
    act(() => {
      area().focus();
      area().setSelectionRange(0, 0);
    });
    fireEvent.keyUp(area(), { key: "Tab" });
    await ditarPor(botaoDitar());
    expect(area()).toHaveValue("Oi tudo bem");
    r2.unmount();

    // as setas contam: a pessoa andou com o cursor
    comDitado(<Campo inicial="Oi tudo" />);
    await esvaziar();
    act(() => {
      area().focus();
      area().setSelectionRange(2, 2);
    });
    fireEvent.keyUp(area(), { key: "ArrowLeft" });
    await ditarPor(botaoDitar());
    expect(area()).toHaveValue("Oi bem tudo");

    // e o próximo ditado continua depois do que entrou
    await ditarPor(botaoDitar());
    expect(area()).toHaveValue("Oi bem bem tudo");
  });

  it("com o insertText do navegador, o texto entra por ele (o Ctrl+Z desfaz)", async () => {
    const exec = vi.fn((comando: string, _ui: boolean, valor: string) => {
      const el = document.activeElement as HTMLTextAreaElement;
      el.setRangeText(valor, el.selectionStart, el.selectionEnd, "end");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return comando === "insertText";
    });
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    try {
      comDitado(<Campo inicial="Oi tudo" />);
      await esvaziar();
      const a = area();
      act(() => {
        a.focus();
        a.setSelectionRange(2, 2);
      });
      fireEvent.pointerUp(a);
      await ditarPor(botaoDitar());
      expect(exec).toHaveBeenCalledWith("insertText", false, " bem");
      expect(a).toHaveValue("Oi bem tudo");
    } finally {
      delete (document as { execCommand?: unknown }).execCommand;
    }
  });

  it("com a pessoa escrevendo em outro campo, o texto entra sem tirar o foco de lá", async () => {
    comDitado(
      <>
        <Campo rotulo="Notas" />
        <Campo rotulo="Outro" ditar={false} />
      </>,
    );
    await esvaziar();
    await comecar(botaoDitar());
    await passar(1500);
    fireEvent.click(botaoDitar());
    // a transcrição ainda não voltou: a pessoa foi escrever no outro
    act(() => area("Outro").focus());
    await esvaziar();
    expect(area("Notas")).toHaveValue("bem");
    expect(area("Outro")).toHaveFocus();
  });

  it("respeita o limite do campo: entra só o começo, com o aviso; no limite, nada entra", async () => {
    transcrever.mockResolvedValue({ ok: true, texto: "um dois três quatro" });
    comDitado(<Campo inicial="abc" max={11} />);
    await esvaziar();
    await ditarPor(botaoDitar());
    expect(area()).toHaveValue("abc um dois");
    expect(aviso()).toHaveTextContent(AVISO_DITADO_CORTADO);

    await ditarPor(botaoDitar());
    expect(area()).toHaveValue("abc um dois");
    expect(aviso()).toHaveTextContent(AVISO_DITADO_NAO_COUBE);
  });

  it("o limite dado (sem maxLength no campo) também vale", async () => {
    transcrever.mockResolvedValue({ ok: true, texto: "um dois três" });
    comDitado(<Campo inicial="abc" ditar={{ limite: 11 }} />);
    await esvaziar();
    await ditarPor(botaoDitar());
    expect(area()).toHaveValue("abc um dois");
  });

  it("os erros viram aviso com a mensagem neutra, e o botão continua", async () => {
    for (const [r, codigo] of [
      [{ ok: false, erro: "sem_acesso" }, "sem_acesso"],
      [{ ok: false, erro: "falha", mensagem: "fora_do_lovable" }, "fora_do_lovable"],
      [{ ok: false, erro: "falha", mensagem: "sem_credito" }, "sem_credito"],
      [{ ok: false, erro: "falha", mensagem: "codigo_estranho" }, "falha"],
    ] as const) {
      transcrever.mockResolvedValueOnce(r as ResultadoDitado);
      const { unmount } = comDitado(<Campo inicial="Oi" />);
      await esvaziar();
      await ditarPor(botaoDitar());
      expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado(codigo));
      expect(area()).toHaveValue("Oi");
      expect(botaoDitar()).toBeInTheDocument();
      unmount();
    }
    // a rede caiu (o pedido lançou)
    transcrever.mockRejectedValueOnce(new Error("rede"));
    comDitado(<Campo />);
    await esvaziar();
    await ditarPor(botaoDitar());
    expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado("rede"));
  });

  it("gravação curta (menos de 1 s) não vai ao servidor", async () => {
    comDitado(<Campo />);
    await esvaziar();
    await comecar(botaoDitar());
    await passar(400);
    fireEvent.click(botaoDitar());
    await esvaziar();
    expect(transcrever).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado("curto"));
  });

  it("o Cancelar desiste: nada vai ao servidor, o microfone é solto e o foco volta para o Ditar", async () => {
    comDitado(<Campo />);
    await esvaziar();
    await comecar(botaoDitar());
    const cancelar = screen.getByRole("button", { name: "Cancelar o ditado" });
    act(() => cancelar.focus());
    fireEvent.click(cancelar);
    await esvaziar();
    expect(transcrever).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Cancelar o ditado" })).toBeNull();
    expect(botaoDitar()).toHaveFocus();
    expect(botaoDitar()).toHaveAttribute("aria-pressed", "false");
  });

  it("campo desligado: o botão fica apagado e não grava; desligar no meio para o ditado", async () => {
    function Alternavel() {
      const [off, setOff] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOff((x) => !x)}>
            alternar
          </button>
          <Campo desligado={off} />
        </>
      );
    }
    comDitado(<Alternavel />);
    await esvaziar();
    await comecar(botaoDitar());
    expect(botaoDitar()).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "alternar" }));
    await esvaziar();
    expect(botaoDitar()).toHaveAttribute("aria-pressed", "false");
    expect(botaoDitar()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(botaoDitar());
    await esvaziar();
    expect(botaoDitar()).toHaveAttribute("aria-pressed", "false");
    expect(transcrever).not.toHaveBeenCalled();
  });

  it("um ditado por vez: começar em outro campo para o primeiro", async () => {
    comDitado(
      <>
        <Campo rotulo="Um" />
        <Campo rotulo="Dois" />
      </>,
    );
    await esvaziar();
    const [um, dois] = screen.getAllByRole("button", { name: "Ditar" });
    await comecar(um!);
    expect(um).toHaveAttribute("aria-pressed", "true");
    await comecar(dois!);
    expect(um).toHaveAttribute("aria-pressed", "false");
    expect(dois).toHaveAttribute("aria-pressed", "true");
    await passar(1500);
    fireEvent.click(dois!);
    await esvaziar();
    expect(area("Um")).toHaveValue("");
    expect(area("Dois")).toHaveValue("bem");
  });

  it("o campo trocou de dono no meio (outro contato): o texto não entra, com o aviso", async () => {
    function Dono() {
      const [chave, setChave] = useState("a");
      return (
        <>
          <button type="button" onClick={() => setChave("b")}>
            outro
          </button>
          <Campo ditar={{ chave }} />
        </>
      );
    }
    comDitado(<Dono />);
    await esvaziar();
    await comecar(botaoDitar());
    await passar(1500);
    fireEvent.click(screen.getByRole("button", { name: "outro" }));
    await esvaziar();
    expect(transcrever).not.toHaveBeenCalled();
    expect(area()).toHaveValue("");
    expect(aviso()).toHaveTextContent(textoErroDitado("outra_pergunta"));
  });

  it("Esc cancela com o foco onde estiver, e o mesmo Esc não chega a quem está em volta", async () => {
    const fora = vi.fn();
    function ComEsc() {
      return (
        <div
          onKeyDown={(e) => {
            if (e.key === "Escape") fora();
          }}
        >
          <Campo />
        </div>
      );
    }
    const doc = vi.fn();
    document.addEventListener("keydown", doc, true);
    try {
      comDitado(<ComEsc />);
      await esvaziar();
      await comecar(botaoDitar());
      fireEvent.keyDown(area(), { key: "Escape" });
      await esvaziar();
      expect(botaoDitar()).toHaveAttribute("aria-pressed", "false");
      expect(fora).not.toHaveBeenCalled();
      expect(doc).not.toHaveBeenCalled();
      expect(transcrever).not.toHaveBeenCalled();
      // parado, o Esc volta a ser de quem está em volta
      fireEvent.keyDown(area(), { key: "Escape" });
      expect(fora).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("keydown", doc, true);
    }
  });
});
