import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EtapaCerebro } from "@/features/onboarding/cerebro";
import { TEXTO_CLIPE, nomeDoLink, type ClipeOnboarding, type IdClipe } from "@/features/onboarding/clipes";
import { EtapaConexao } from "@/features/onboarding/conexao";
import { limparEstadoOnboarding } from "@/features/onboarding/estado";
import { consumirDesdobra } from "@/features/onboarding/lista";
import { PalcoContexto } from "@/features/onboarding/palco";
import { EtapaVoz } from "@/features/onboarding/voz";
import { TelaConfiguracao } from "@/features/plataforma/configuracao";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { ProvedorDadosOnboarding, criarDadosOnboardingMemoria } from "@/features/plataforma/dados/onboarding";
import { criarEstadoInicial } from "@/features/plataforma/exemplo";
import { ProvedorPapel } from "@/features/plataforma/papel";

// CL3: onde o "Ver onde achar" aparece, com um catálogo de teste que tem todos os clipes (o de
// verdade só tem a OpenAI). Em cada tela que pede a chave, o link fica na linha do rótulo do campo
// certo: no onboarding (o cérebro com a OpenAI, a Anthropic e o OpenRouter, a voz, a Meta, a Zernio
// e a Evolution) e na troca da Configuração (cérebro, escuta com a Groq, voz e WhatsApp). Sem o clipe
// no catálogo (`semClipe`), o link some do campo. O clipe do webhook está no cl5. A Z-API saiu das
// conexões novas (01/12/2026): o id dela fica, sem uso, só para a conexão que já existe.

const { CATALOGO, TODOS } = vi.hoisted(() => {
  const ids = [
    "openai",
    "anthropic",
    "openrouter",
    "groq",
    "elevenlabs",
    "zernio",
    "zernio-numero",
    "zernio-coexistencia",
    "zernio-outro-provedor",
    "zapi",
    "evolution",
    "evolution-contratar",
    "meta-app",
    "meta-ids",
    "meta-token",
    "meta-segredo",
    "meta-webhook",
  ] as const;
  const TODOS: ClipeOnboarding[] = ids.map((id) => ({
    id,
    video: `/clipes/${id}.mp4?v=2026-12-01`,
    cartaz: `/clipes/${id}.jpg?v=2026-12-01`,
    descricao: `O painel do provedor ${id}, até a chave copiada.`,
    gravadoEm: "2026-12-01",
  }));
  // o mesmo array que o módulo exporta: os testes tiram entradas dele (semClipe) e o beforeEach repõe
  const CATALOGO: ClipeOnboarding[] = [...TODOS];
  return { CATALOGO, TODOS };
});

/** Tira clipes do catálogo de teste (até o próximo teste). */
function semClipe(...ids: IdClipe[]) {
  CATALOGO.splice(0, CATALOGO.length, ...TODOS.filter((c) => !ids.includes(c.id)));
}

vi.mock("@/features/onboarding/clipes", async (original) => {
  const real = await original<typeof import("@/features/onboarding/clipes")>();
  return { ...real, CLIPES_ONBOARDING: CATALOGO };
});

const getSession = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: () => getSession() } } }));

const voo = {
  ativo: false,
  pousar: vi.fn(),
  voar: vi.fn(() => Promise.resolve()),
  mudarEstado: vi.fn(),
  legenda: vi.fn(),
  soltar: vi.fn(),
};
vi.mock("@/components/nina/VooNina", async (original) => ({
  ...(await original<typeof import("@/components/nina/VooNina")>()),
  useVooNina: () => voo,
  rolarAteEMedir: () => Promise.resolve(null),
  medirNina: () => null,
  movimentoReduzido: () => true,
}));

vi.mock("@/features/onboarding/fusao", () => ({ FusaoNina: () => <div data-testid="fusao" /> }));

const AGORA = new Date("2026-11-03T15:00:00-03:00");

async function andar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(20, ms - feito));
    });
  }
}

/** Os links "Ver onde achar" na tela (ou dentro de um pedaço dela). */
const links = (dentro: HTMLElement = document.body) => within(dentro).queryAllByRole("button", { name: /^Ver onde achar/ });

/** O link do campo: na linha do rótulo, no mesmo grupo do campo. */
function linkDoCampo(campo: HTMLElement) {
  const grupo = campo.closest<HTMLElement>("[data-campo]")!;
  return within(grupo).getByRole("button", { name: /^Ver onde achar/ });
}

/** O link certo abre a janela do clipe certo, e o Esc fecha. */
function abreOClipe(link: HTMLElement, id: IdClipe) {
  expect(link).toHaveAccessibleName(nomeDoLink(id));
  fireEvent.click(link);
  const janela = screen.getByRole("dialog", { name: TEXTO_CLIPE[id].titulo });
  expect(janela.querySelector("video")).toHaveAttribute("src", `/clipes/${id}.mp4?v=2026-12-01`);
  fireEvent.keyDown(janela, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: TEXTO_CLIPE[id].titulo })).toBeNull();
  expect(link).toHaveFocus();
}

const palco = { ninaNoPalco: vi.fn(), anunciar: vi.fn(), recolherBarra: vi.fn() };

function montarOnboarding(etapa: ReactNode) {
  const dados = criarDadosOnboardingMemoria({});
  render(
    <ProvedorDadosOnboarding dados={dados}>
      <PalcoContexto.Provider value={palco}>{etapa}</PalcoContexto.Provider>
    </ProvedorDadosOnboarding>,
  );
}

function montarConfiguracao() {
  render(
    <ProvedorPapel inicial="admin">
      <ProvedorDados exemplo={criarEstadoInicial(AGORA)} progredirEnvios={false} relogio={() => new Date(AGORA)}>
        <TelaConfiguracao />
      </ProvedorDados>
    </ProvedorPapel>,
  );
}

const fluxo = () => document.getElementById("cfg-fluxo")!;
const cartao = (peca: "whats" | "cerebro" | "escuta" | "voz") => document.getElementById(`cfg-card-${peca}`)!;

beforeEach(() => {
  semClipe();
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

describe("No onboarding", () => {
  it("o cérebro: o link na chave da OpenAI, da Anthropic e do OpenRouter, cada um com o seu clipe", async () => {
    montarOnboarding(<EtapaCerebro avancar={vi.fn()} voltar={vi.fn()} />);
    const abrir = async (nome: RegExp, rotulo: string, id: IdClipe) => {
      fireEvent.click(screen.getByRole("button", { name: nome }));
      await andar(500);
      abreOClipe(linkDoCampo(screen.getByLabelText(rotulo)), id);
      expect(links()).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: /^Voltar/ }));
      await andar(500);
    };
    await abrir(/^OpenAI/, "Chave de API da OpenAI", "openai");
    await abrir(/^Anthropic/, "Chave de API da Anthropic", "anthropic");
    await abrir(/^OpenRouter/, "Chave de API do OpenRouter", "openrouter");
    // a IA do Lovable não pede chave: nada para achar
    fireEvent.click(screen.getByRole("button", { name: /^IA do Lovable/ }));
    await andar(500);
    expect(links()).toHaveLength(0);
  });

  it("o cérebro sem o clipe da Anthropic no catálogo: o campo fica como sempre foi", async () => {
    semClipe("anthropic");
    montarOnboarding(<EtapaCerebro avancar={vi.fn()} voltar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Anthropic/ }));
    await andar(500);
    expect(screen.getByLabelText("Chave de API da Anthropic")).toBeInTheDocument();
    expect(links()).toHaveLength(0);
  });

  it("a voz: o link na chave da ElevenLabs", async () => {
    montarOnboarding(<EtapaVoz avancar={vi.fn()} voltar={vi.fn()} />);
    await andar(200);
    abreOClipe(linkDoCampo(screen.getByLabelText("Chave de API da ElevenLabs")), "elevenlabs");
    expect(links()).toHaveLength(1);
  });

  it("o WhatsApp: a Meta em cada campo, a Zernio na chave, a Evolution no endereço e na chave", async () => {
    montarOnboarding(<EtapaConexao avancar={vi.fn()} voltar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Oficial/ }));
    await andar(20);
    fireEvent.click(screen.getByRole("button", { name: /^API oficial da Meta/ }));
    await andar(500);
    const meta = screen.getByRole("group", { name: "API oficial da Meta" });
    // os dois IDs com o mesmo clipe; o token e o App Secret com o seu
    expect(links(meta)).toHaveLength(4);
    abreOClipe(linkDoCampo(within(meta).getByLabelText("Phone Number ID")), "meta-ids");
    abreOClipe(linkDoCampo(within(meta).getByLabelText("ID da conta do WhatsApp Business")), "meta-ids");
    abreOClipe(linkDoCampo(within(meta).getByLabelText("Token de acesso permanente")), "meta-token");
    abreOClipe(linkDoCampo(within(meta).getByLabelText("App Secret")), "meta-segredo");
    // antes dos campos, a pergunta com o clipe de criar o app
    const preparo = meta.querySelector<HTMLElement>("[data-antes='preparo']")!;
    expect(preparo).toHaveTextContent("Ainda não tem o app? Ver como criar");
    expect(preparo.compareDocumentPosition(within(meta).getByLabelText("Phone Number ID")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    abreOClipe(within(preparo).getByRole("button"), "meta-app");
    fireEvent.click(within(meta).getByRole("button", { name: /^Voltar/ }));
    await andar(500);
    fireEvent.click(screen.getByRole("button", { name: /^Zernio/ }));
    await andar(500);
    const zernio = screen.getByRole("group", { name: "Zernio" });
    abreOClipe(linkDoCampo(within(zernio).getByLabelText("Chave de API")), "zernio");
    expect(links(zernio)).toHaveLength(1);
    // antes da chave, a pergunta de quem ainda não conectou o número, com um link por caminho
    const preparoZ = zernio.querySelector<HTMLElement>("[data-antes='preparo']")!;
    // o texto da tela (a chamada) e, escondido, o assunto de cada link para o leitor de tela
    expect(preparoZ).toHaveTextContent(
      /^Ainda não conectou o número na Zernio\? Número fora do WhatsApp \(.+\) Número no WhatsApp Business \(.+\) Vindo de outro provedor \(.+\)$/,
    );
    expect(preparoZ.compareDocumentPosition(within(zernio).getByLabelText("Chave de API")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const id of ["zernio-numero", "zernio-coexistencia", "zernio-outro-provedor"] as const)
      abreOClipe(within(preparoZ).getByRole("button", { name: nomeDoLink(id) }), id);

    fireEvent.click(within(zernio).getByRole("button", { name: /^Voltar/ }));
    await andar(500);
    fireEvent.click(screen.getByRole("button", { name: /^Trocar modo/ }));
    await andar(500);
    fireEvent.click(screen.getByRole("button", { name: /^Não oficial/ }));
    await andar(20);
    fireEvent.click(screen.getByRole("button", { name: /^Evolution/ }));
    await andar(500);
    const evolution = screen.getByRole("group", { name: "Evolution" });
    // o mesmo clipe (a conta já contratada) nos dois campos que ele mostra
    expect(links(evolution)).toHaveLength(2);
    abreOClipe(linkDoCampo(within(evolution).getByLabelText("URL do servidor")), "evolution");
    abreOClipe(linkDoCampo(within(evolution).getByLabelText("Chave de API")), "evolution");
    // e o de contratar, na recomendação da Cloudfy
    abreOClipe(within(evolution).getByRole("button", { name: "Ver como contratar na Cloudfy" }), "evolution-contratar");
  });

  it("a Meta sem os clipes dela no catálogo: os campos sem link e nenhuma pergunta antes deles", async () => {
    semClipe("meta-app", "meta-ids", "meta-token", "meta-segredo", "meta-webhook");
    montarOnboarding(<EtapaConexao avancar={vi.fn()} voltar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Oficial/ }));
    await andar(20);
    fireEvent.click(screen.getByRole("button", { name: /^API oficial da Meta/ }));
    await andar(500);
    const meta = screen.getByRole("group", { name: "API oficial da Meta" });
    expect(within(meta).queryAllByRole("button", { name: /^Ver / })).toHaveLength(0);
    expect(meta).not.toHaveTextContent("Ainda não tem o app?");
    expect(meta.querySelector("[data-antes]")).toBeNull();
  });

  it("a Zernio: a pergunta mostra só os caminhos com clipe no catálogo, e some sem nenhum", async () => {
    const abrirZernio = async () => {
      montarOnboarding(<EtapaConexao avancar={vi.fn()} voltar={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: /^Oficial/ }));
      await andar(20);
      fireEvent.click(screen.getByRole("button", { name: /^Zernio/ }));
      await andar(500);
      return screen.getByRole("group", { name: "Zernio" });
    };
    semClipe("zernio-coexistencia");
    let zernio = await abrirZernio();
    const preparo = zernio.querySelector<HTMLElement>("[data-antes='preparo']")!;
    expect(within(preparo).getAllByRole("button").map((b) => b.textContent!.split(" (")[0])).toEqual(["Número fora do WhatsApp", "Vindo de outro provedor"]);
    cleanup();
    limparEstadoOnboarding();
    consumirDesdobra();
    semClipe("zernio-numero", "zernio-coexistencia", "zernio-outro-provedor");
    zernio = await abrirZernio();
    expect(zernio).not.toHaveTextContent("Ainda não conectou o número na Zernio?");
    expect(zernio.querySelector("[data-antes]")).toBeNull();
  });

  it("a Evolution sem os clipes dela no catálogo: nenhum link, e a recomendação continua", async () => {
    semClipe("evolution", "evolution-contratar");
    montarOnboarding(<EtapaConexao avancar={vi.fn()} voltar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Não oficial/ }));
    await andar(20);
    fireEvent.click(screen.getByRole("button", { name: /^Evolution/ }));
    await andar(500);
    const evolution = screen.getByRole("group", { name: "Evolution" });
    expect(within(evolution).queryAllByRole("button", { name: /^Ver (onde achar|como contratar)/ })).toHaveLength(0);
    expect(evolution).toHaveTextContent("A nossa recomendação é a Cloudfy");
  });
});

describe("Na troca da Configuração", () => {
  it("a escuta: o link na chave da Groq, da OpenAI e da ElevenLabs", async () => {
    montarConfiguracao();
    fireEvent.click(document.getElementById("cfg-conectar-escuta")!);
    await andar(200);
    fireEvent.click(within(fluxo()).getByRole("button", { name: /^Groq/ }));
    await andar(200);
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("Chave da Groq")), "groq");
    expect(links(fluxo())).toHaveLength(1);
    fireEvent.click(within(fluxo()).getByRole("button", { name: "Cancelar" }));
    await andar(200);

    fireEvent.click(document.getElementById("cfg-conectar-escuta")!);
    await andar(200);
    fireEvent.click(within(fluxo()).getByRole("button", { name: /^OpenAI/ }));
    await andar(200);
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("Chave da OpenAI")), "openai");
    // o Esc da janela fechou só a janela: o fluxo continua aberto
    expect(fluxo()).toBeInTheDocument();
    fireEvent.click(within(fluxo()).getByRole("button", { name: "Cancelar" }));
    await andar(200);

    fireEvent.click(document.getElementById("cfg-conectar-escuta")!);
    await andar(200);
    fireEvent.click(within(fluxo()).getByRole("button", { name: /^ElevenLabs/ }));
    await andar(200);
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("Chave da ElevenLabs")), "elevenlabs");
  });

  it("a voz: o link na chave da ElevenLabs", async () => {
    montarConfiguracao();
    fireEvent.click(document.getElementById("cfg-conectar-voz") ?? document.getElementById("cfg-trocar-voz")!);
    await andar(200);
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("Chave da ElevenLabs")), "elevenlabs");
    expect(fluxo()).toBeInTheDocument();
  });

  it("o cérebro: o link na chave da OpenAI, da Anthropic e do OpenRouter", async () => {
    montarConfiguracao();
    const abrir = async (nome: RegExp, rotulo: string, id: IdClipe) => {
      fireEvent.click(within(cartao("cerebro")).getByRole("button", { name: /^Trocar de provedor/ }));
      await andar(200);
      fireEvent.click(within(fluxo()).getByRole("button", { name: nome }));
      await andar(200);
      abreOClipe(linkDoCampo(within(fluxo()).getByLabelText(rotulo)), id);
      expect(links(fluxo())).toHaveLength(1);
      fireEvent.click(within(fluxo()).getByRole("button", { name: "Cancelar" }));
      await andar(200);
    };
    await abrir(/^OpenAI/, "Chave da OpenAI", "openai");
    await abrir(/^Anthropic/, "Chave da Anthropic", "anthropic");
    await abrir(/^OpenRouter/, "Chave do OpenRouter", "openrouter");
  });

  it("a escuta sem o clipe da Groq no catálogo: o campo fica sem link", async () => {
    semClipe("groq");
    montarConfiguracao();
    fireEvent.click(document.getElementById("cfg-conectar-escuta")!);
    await andar(200);
    fireEvent.click(within(fluxo()).getByRole("button", { name: /^Groq/ }));
    await andar(200);
    expect(within(fluxo()).getByLabelText("Chave da Groq")).toBeInTheDocument();
    expect(links(fluxo())).toHaveLength(0);
  });

  it("o WhatsApp: a Meta em cada campo, a Zernio na chave, a Evolution no endereço e na chave", async () => {
    montarConfiguracao();
    const abrir = async (modo: RegExp, nome: RegExp) => {
      fireEvent.click(within(cartao("whats")).getByRole("button", { name: /^Trocar de WhatsApp/ }));
      await andar(200);
      fireEvent.click(within(fluxo()).getByRole("button", { name: modo }));
      await andar(50);
      fireEvent.click(within(fluxo()).getByRole("button", { name: nome }));
      await andar(200);
    };
    const cancelar = async () => {
      fireEvent.click(within(fluxo()).getByRole("button", { name: "Cancelar" }));
      await andar(200);
    };
    await abrir(/^Oficial/, /^Zernio/);
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("Chave de API")), "zernio");
    expect(links(fluxo())).toHaveLength(1);
    for (const id of ["zernio-numero", "zernio-coexistencia", "zernio-outro-provedor"] as const)
      abreOClipe(within(fluxo()).getByRole("button", { name: nomeDoLink(id) }), id);
    await cancelar();
    await abrir(/^Oficial/, /^API oficial da Meta/);
    // os 4 campos e o "Ver onde colar" do webhook (o "Ver onde achar" é só dos campos)
    expect(links(fluxo())).toHaveLength(4);
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("Phone Number ID")), "meta-ids");
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("ID da conta do WhatsApp Business")), "meta-ids");
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("Token de acesso permanente")), "meta-token");
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("App Secret")), "meta-segredo");
    abreOClipe(within(fluxo()).getByRole("button", { name: nomeDoLink("meta-app") }), "meta-app");
    abreOClipe(within(fluxo()).getByRole("button", { name: nomeDoLink("meta-webhook") }), "meta-webhook");
    await cancelar();
    await abrir(/^Não oficial/, /^Evolution/);
    expect(links(fluxo())).toHaveLength(2);
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("URL do servidor")), "evolution");
    abreOClipe(linkDoCampo(within(fluxo()).getByLabelText("Chave de API")), "evolution");
    abreOClipe(within(fluxo()).getByRole("button", { name: "Ver como contratar na Cloudfy" }), "evolution-contratar");
  });
});
