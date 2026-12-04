import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  criarDadosOnboardingMemoria,
  type GravadoOnboarding,
} from "@/features/plataforma/dados/onboarding";

import { instalarIndexedDbFalso } from "./indexeddb-falso";
import { instalarMicrofone, tirarMicrofone } from "./microfone-falso";

// O navegador encerrado à força no meio da Conversa (o teste real de 01/12/2026): a pessoa respondeu
// pelo microfone, o Chrome foi fechado e aberto de novo (o robô do teste o reinicia para trocar o
// áudio do microfone falso). A aba nova não tem sessionStorage e recomeça da cópia do localStorage,
// mas o Chrome só grava o localStorage no disco depois de um tempo: ela voltava com a cópia de antes
// da resposta, a conversa recomeçava da pergunta 1, e a próxima resposta (a da pergunta 2) ficava
// gravada em "Empresa e oferta". O espelho durável da cópia (IndexedDB) guarda a resposta.
//
// Aqui, "encerrar o navegador" é: desmontar a página, apagar o sessionStorage e voltar o localStorage
// ao que estava no disco (a cópia de quando a conversa abriu). O IndexedDB fica como estava.

vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signOut: vi.fn() } } }));
const ponto = vi.hoisted(() => ({ x: 60, y: 120, tamanho: 40 }));
const voo = vi.hoisted(() => ({
  ativo: false,
  pousar: vi.fn(),
  voar: vi.fn(() => Promise.resolve()),
  mudarEstado: vi.fn(),
  legenda: vi.fn(),
  soltar: vi.fn(),
}));
vi.mock("@/components/nina/VooNina", async (original) => ({
  ...(await original<typeof import("@/components/nina/VooNina")>()),
  useVooNina: () => voo,
  medirNina: vi.fn(() => ponto),
  rolarAteEMedir: vi.fn(() => Promise.resolve(ponto)),
  movimentoReduzido: () => false,
}));

import { Onboarding } from "@/features/onboarding/Onboarding";
import {
  CHAVE_DONO_ONBOARDING,
  ESTADO_INICIAL,
  abrirProgresso,
  chaveDaCopia,
  gravarEstadoOnboarding,
  lerEstadoOnboarding,
  limparEstadoOnboarding,
} from "@/features/onboarding/estado";
import { ROTEIRO } from "@/features/onboarding/roteiro";

const GRAVADO: GravadoOnboarding = {
  conexao: { gateway: "evolution", nome: "+55 11 90000-0000" },
  cerebro: { provedor: "openai", modelo: "gpt-teste", ultimos4: "abcd" },
  voz: null,
  escuta: false,
  contexto: null,
};
const P = ROTEIRO.map((p) => p.campo);
const idb = instalarIndexedDbFalso();

/** O estado da aba quando a pessoa chegou à Conversa (e a cópia que o navegador já tinha no disco). */
const NA_CONVERSA = {
  ...ESTADO_INICIAL,
  etapa: "conversa" as const,
  conexao: { modo: "naooficial" as const, gateway: "evolution" as const, rotulo: "+55 11 90000-0000" },
  cerebro: { provedor: "openai" as const, modelo: "gpt-teste", ultimos4: "abcd" },
  voz: { ultimos4: null, pulou: true },
};

let falas: string[];
const transcrever = vi.fn(async () => ({ ok: true as const, texto: falas.shift() ?? "?" }));

function abrirPagina() {
  const dados = criarDadosOnboardingMemoria({ gravado: GRAVADO, dono: "u1", transcreverResposta: transcrever });
  return render(<Onboarding aoConcluir={vi.fn()} dados={dados} dono="u1" />);
}

async function passar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(20, ms - feito));
    });
  }
}
const esvaziar = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });

const entrada = () =>
  screen.getByRole("textbox", { name: "Sua resposta para a Nina" }) as HTMLTextAreaElement;
const contador = () => screen.getByText(/^(Pergunta \d de 8|Conversa completa)$/).textContent;

/** Responde pelo microfone: grava, para, o texto falado entra na caixa e a pessoa envia. */
async function responderFalando() {
  fireEvent.click(screen.getByRole("button", { name: "Responder falando" }));
  await esvaziar();
  await passar(3000);
  fireEvent.click(screen.getByRole("button", { name: "Responder falando" }));
  await esvaziar();
  await passar(200);
  expect(entrada().value).not.toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Enviar resposta" }));
  await passar(20000);
}

async function responderDigitando(texto: string) {
  fireEvent.change(entrada(), { target: { value: texto } });
  fireEvent.keyDown(entrada(), { key: "Enter" });
  await passar(20000);
}

/** O navegador fechado à força: a aba some, e o localStorage volta ao que estava no disco. */
function encerrarNavegador(discoLocalStorage: string) {
  cleanup();
  window.sessionStorage.clear();
  window.localStorage.setItem(chaveDaCopia("u1"), discoLocalStorage);
}

beforeEach(() => {
  vi.useFakeTimers();
  limparEstadoOnboarding();
  window.localStorage.clear();
  idb.limpar();
  instalarMicrofone();
  idb.reinstalar();
  falas = [
    "Somos a Clínica Sorriso Teste, uma clínica odontológica em São Paulo.",
    "Atendemos adultos de trinta a sessenta anos.",
  ];
  transcrever.mockClear();
  // a pessoa entrou nesta aba e chegou à Conversa com um clique (a cópia foi gravada): o disco do
  // navegador já tem essa cópia
  window.sessionStorage.setItem(CHAVE_DONO_ONBOARDING, "u1");
  abrirProgresso("u1");
  fireEvent.click(document.body);
  gravarEstadoOnboarding(NA_CONVERSA);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  tirarMicrofone();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe("o navegador encerrado à força no meio da Conversa", () => {
  it("1 resposta pelo microfone: a aba nova continua na pergunta 2, e a próxima resposta vai para o campo dela", async () => {
    const disco = window.localStorage.getItem(chaveDaCopia("u1"))!;
    abrirPagina();
    await passar(20000);
    expect(contador()).toBe("Pergunta 1 de 8");
    await responderFalando();
    expect(lerEstadoOnboarding().conversa.respostas[P[0]!]).toBe(
      "Somos a Clínica Sorriso Teste, uma clínica odontológica em São Paulo.",
    );

    encerrarNavegador(disco);
    abrirPagina();
    await passar(20000);
    expect(contador()).toBe("Pergunta 2 de 8");
    expect(screen.getByText("1 de 8")).toBeInTheDocument();
    expect(screen.getByText(ROTEIRO[1]!.pergunta)).toBeInTheDocument();

    // a resposta seguinte (pelo microfone) é a da pergunta 2, e a 1 continua
    await responderFalando();
    expect(lerEstadoOnboarding().conversa.respostas).toEqual({
      [P[0]!]: "Somos a Clínica Sorriso Teste, uma clínica odontológica em São Paulo.",
      [P[1]!]: "Atendemos adultos de trinta a sessenta anos.",
    });
    expect(transcrever).toHaveBeenCalledTimes(2);
  });

  it("2 respostas digitadas: a aba nova continua na pergunta 3, com as duas", async () => {
    const disco = window.localStorage.getItem(chaveDaCopia("u1"))!;
    abrirPagina();
    await passar(20000);
    await responderDigitando("Loja de móveis planejados");
    await responderDigitando("Famílias reformando a casa");
    expect(contador()).toBe("Pergunta 3 de 8");

    encerrarNavegador(disco);
    abrirPagina();
    await passar(20000);
    expect(contador()).toBe("Pergunta 3 de 8");
    expect(screen.getByText("2 de 8")).toBeInTheDocument();
    await responderDigitando("De R$ 3 mil a R$ 40 mil");
    expect(lerEstadoOnboarding().conversa.respostas).toEqual({
      [P[0]!]: "Loja de móveis planejados",
      [P[1]!]: "Famílias reformando a casa",
      [P[2]!]: "De R$ 3 mil a R$ 40 mil",
    });
  });

  it("o texto ainda não enviado também volta para a caixa da pergunta da vez", async () => {
    const disco = window.localStorage.getItem(chaveDaCopia("u1"))!;
    abrirPagina();
    await passar(20000);
    await responderDigitando("Loja de móveis planejados");
    fireEvent.change(entrada(), { target: { value: "Famílias que estão reformando" } });
    // um instante depois (a gravação do espelho termina em milissegundos), o navegador cai
    await passar(100);

    encerrarNavegador(disco);
    abrirPagina();
    await passar(20000);
    expect(contador()).toBe("Pergunta 2 de 8");
    expect(entrada().value).toBe("Famílias que estão reformando");
  });

  it("recarregar na mesma aba (o sessionStorage fica) continua igual", async () => {
    abrirPagina();
    await passar(20000);
    await responderFalando();
    // recarregar: a página some e volta, a aba guarda o estado; o localStorage nem é lido
    cleanup();
    window.localStorage.removeItem(chaveDaCopia("u1"));
    abrirPagina();
    await passar(20000);
    expect(contador()).toBe("Pergunta 2 de 8");
  });
});
