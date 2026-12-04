import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ClipeOnboarding } from "@/features/onboarding/clipes";
import { EtapaConexao } from "@/features/onboarding/conexao";
import { limparEstadoOnboarding } from "@/features/onboarding/estado";
import { PROVS, consumirDesdobra } from "@/features/onboarding/lista";
import { CLOUDFY_URL } from "@/features/onboarding/lista/AntesDosCampos";
import { PalcoContexto } from "@/features/onboarding/palco";
import { TelaConfiguracao } from "@/features/plataforma/configuracao";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import {
  ProvedorDadosOnboarding,
  criarDadosOnboardingMemoria,
} from "@/features/plataforma/dados/onboarding";
import { criarEstadoInicial } from "@/features/plataforma/exemplo";
import { ProvedorPapel } from "@/features/plataforma/papel";

// CL4: a Evolution pela Cloudfy (decisão do usuário, 01/12/2026). O cartão e o cabeçalho do
// formulário dizem o que a Evolution é (servidor próprio, não oficial, QR code, sempre no ar); o
// formulário recomenda a Cloudfy, com o link para o site (outra aba) e, com o clipe no catálogo, o
// "Ver como contratar na Cloudfy". O mesmo no onboarding e na troca da Configuração; nos outros
// provedores, nada disso. O catálogo de teste tem o clipe de contratar; o de verdade, ainda não.

const { CATALOGO } = vi.hoisted(() => {
  const CATALOGO: ClipeOnboarding[] = [
    {
      id: "evolution-contratar",
      video: "/clipes/evolution-contratar.mp4?v=2026-12-01",
      cartaz: "/clipes/evolution-contratar.jpg?v=2026-12-01",
      descricao: "Na Cloudfy, o plano com a Evolution, o pagamento e o servidor pronto.",
      gravadoEm: "2026-12-01",
    },
  ];
  return { CATALOGO };
});

vi.mock("@/features/onboarding/clipes", async (original) => {
  const real = await original<typeof import("@/features/onboarding/clipes")>();
  return { ...real, CLIPES_ONBOARDING: CATALOGO };
});

const getSession = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: () => getSession() } },
}));

vi.mock("@/components/nina/VooNina", async (original) => ({
  ...(await original<typeof import("@/components/nina/VooNina")>()),
  useVooNina: () => ({
    ativo: false,
    pousar: vi.fn(),
    voar: vi.fn(() => Promise.resolve()),
    mudarEstado: vi.fn(),
    legenda: vi.fn(),
    soltar: vi.fn(),
  }),
  rolarAteEMedir: () => Promise.resolve(null),
  medirNina: () => null,
  movimentoReduzido: () => true,
}));

vi.mock("@/features/onboarding/fusao", () => ({ FusaoNina: () => <div data-testid="fusao" /> }));

const AGORA = new Date("2026-11-03T15:00:00-03:00");
const FRASE =
  "Um servidor de WhatsApp só seu, não oficial. Conecta pelo QR code e precisa ficar sempre no ar.";
const RECOMENDACAO =
  "A nossa recomendação é a Cloudfy (abre em outra aba), que entrega o servidor com a Evolution já instalada.";

async function andar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(20, ms - feito));
    });
  }
}

function montarOnboarding() {
  render(
    <ProvedorDadosOnboarding dados={criarDadosOnboardingMemoria({})}>
      <PalcoContexto.Provider
        value={{ ninaNoPalco: vi.fn(), anunciar: vi.fn(), recolherBarra: vi.fn() }}
      >
        <EtapaConexao avancar={vi.fn()} voltar={vi.fn()} />
      </PalcoContexto.Provider>
    </ProvedorDadosOnboarding>,
  );
}

function montarConfiguracao() {
  render(
    <ProvedorPapel inicial="admin">
      <ProvedorDados
        exemplo={criarEstadoInicial(AGORA)}
        progredirEnvios={false}
        relogio={() => new Date(AGORA)}
      >
        <TelaConfiguracao />
      </ProvedorDados>
    </ProvedorPapel>,
  );
}

const fluxo = () => document.getElementById("cfg-fluxo")!;

/** A recomendação inteira: a frase com o link da Cloudfy e o "Ver como contratar na Cloudfy". */
function confereRecomendacao(dentro: HTMLElement) {
  const nota = dentro.querySelector<HTMLElement>("[data-antes='evolution']")!;
  expect(nota).not.toBeNull();
  // a frase do provedor (só no celular, onde o cabeçalho a esconde) e a recomendação
  const [frase, recomendacao] = nota.querySelectorAll("p");
  expect(frase).toHaveTextContent(FRASE);
  expect(recomendacao).toHaveTextContent(RECOMENDACAO);
  const site = within(nota).getByRole("link", { name: "Cloudfy (abre em outra aba)" });
  expect(site).toHaveAttribute("href", CLOUDFY_URL);
  expect(CLOUDFY_URL).toBe("https://cloudfy.space");
  expect(site).toHaveAttribute("target", "_blank");
  expect(site).toHaveAttribute("rel", "noopener noreferrer");
  // o clipe de contratar abre a janela dele, e o Esc devolve o foco
  const contratar = within(nota).getByRole("button", { name: "Ver como contratar na Cloudfy" });
  fireEvent.click(contratar);
  const janela = screen.getByRole("dialog", { name: "Como contratar a Evolution API na Cloudfy" });
  expect(janela.querySelector("video")).toHaveAttribute("src", CATALOGO[0]!.video);
  fireEvent.keyDown(janela, { key: "Escape" });
  expect(contratar).toHaveFocus();
  return nota;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
  limparEstadoOnboarding();
  consumirDesdobra();
  getSession.mockResolvedValue({ data: { session: { access_token: "x" } }, error: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.sessionStorage.clear();
});

describe("O que a Evolution é", () => {
  it("a frase do provedor: duas frases curtas, com o servidor próprio, o não oficial, o QR code e o no ar", () => {
    expect(PROVS.evolution.linha).toBe(FRASE);
    expect(PROVS.evolution.linha.split(". ")).toHaveLength(2);
  });
});

describe("No onboarding", () => {
  it("o cartão diz o que a Evolution é; o formulário repete no cabeçalho e recomenda a Cloudfy", async () => {
    montarOnboarding();
    fireEvent.click(screen.getByRole("button", { name: /^Não oficial/ }));
    await andar(20);
    const cartao = screen.getByRole("button", { name: /^Evolution/ });
    expect(cartao).toHaveTextContent(FRASE);
    fireEvent.click(cartao);
    await andar(500);
    const form = screen.getByRole("group", { name: "Evolution" });
    expect(form).toHaveTextContent(FRASE);
    const nota = confereRecomendacao(form);
    // a recomendação vem antes dos campos
    const servidor = within(form).getByLabelText("URL do servidor");
    expect(nota.compareDocumentPosition(servidor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("sem o clipe de contratar no catálogo: a recomendação e o link do site continuam, sem o botão", async () => {
    const guardado = CATALOGO.splice(0);
    try {
      montarOnboarding();
      fireEvent.click(screen.getByRole("button", { name: /^Não oficial/ }));
      await andar(20);
      fireEvent.click(screen.getByRole("button", { name: /^Evolution/ }));
      await andar(500);
      const nota = screen
        .getByRole("group", { name: "Evolution" })
        .querySelector<HTMLElement>("[data-antes='evolution']")!;
      // a frase do provedor (só no celular, onde o cabeçalho a esconde) e a recomendação
  const [frase, recomendacao] = nota.querySelectorAll("p");
  expect(frase).toHaveTextContent(FRASE);
  expect(recomendacao).toHaveTextContent(RECOMENDACAO);
      expect(
        within(nota).getByRole("link", { name: "Cloudfy (abre em outra aba)" }),
      ).toBeInTheDocument();
      expect(within(nota).queryByRole("button")).toBeNull();
    } finally {
      CATALOGO.push(...guardado);
    }
  });

  it("os outros provedores não falam da Cloudfy", async () => {
    montarOnboarding();
    fireEvent.click(screen.getByRole("button", { name: /^Oficial/ }));
    await andar(20);
    fireEvent.click(screen.getByRole("button", { name: /^Zernio/ }));
    await andar(500);
    expect(screen.getByRole("group", { name: "Zernio" })).not.toHaveTextContent("Cloudfy");
    expect(document.querySelector("[data-antes='evolution']")).toBeNull();
  });
});

describe("Na troca da Configuração", () => {
  it("Trocar de WhatsApp para a Evolution: a mesma frase e a mesma recomendação; na Zernio, nada", async () => {
    montarConfiguracao();
    const abrir = async (modo: RegExp, nome: RegExp) => {
      fireEvent.click(
        within(document.getElementById("cfg-card-whats")!).getByRole("button", {
          name: /^Trocar de WhatsApp/,
        }),
      );
      await andar(200);
      fireEvent.click(within(fluxo()).getByRole("button", { name: modo }));
      await andar(50);
      const cartao = within(fluxo()).getByRole("button", { name: nome });
      fireEvent.click(cartao);
      await andar(200);
      return cartao;
    };
    const cartao = await abrir(/^Não oficial/, /^Evolution/);
    expect(cartao).toHaveTextContent(FRASE);
    const painel = within(fluxo()).getByRole("group", { name: "Evolution" });
    expect(painel).toHaveTextContent(FRASE);
    confereRecomendacao(painel);
    // o Esc da janela fechou só a janela: o fluxo continua aberto
    expect(fluxo()).toBeInTheDocument();
    fireEvent.click(within(fluxo()).getByRole("button", { name: "Cancelar" }));
    await andar(200);
    await abrir(/^Oficial/, /^Zernio/);
    expect(fluxo()).not.toHaveTextContent("Cloudfy");
  });
});
