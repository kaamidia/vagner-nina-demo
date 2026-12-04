import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TEXTO_CLIPE, nomeDoLink, type ClipeOnboarding } from "@/features/onboarding/clipes";
import { EtapaConexao } from "@/features/onboarding/conexao";
import { limparEstadoOnboarding } from "@/features/onboarding/estado";
import { consumirDesdobra } from "@/features/onboarding/lista";
import { PalcoContexto } from "@/features/onboarding/palco";
import type { ResultadoSalvarConexao } from "@/features/mensageria/configuracao.functions";
import { TelaConfiguracao } from "@/features/plataforma/configuracao";
import {
  ServidorConfiguracaoContexto,
  type ServidorConfiguracao,
} from "@/features/plataforma/dados/configuracao";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import {
  ProvedorDadosOnboarding,
  criarDadosOnboardingMemoria,
} from "@/features/plataforma/dados/onboarding";
import { criarClienteFalso, type Consulta } from "@/features/plataforma/dados/testes/clienteFalso";
import { criarEstadoInicial, type ChaveIA } from "@/features/plataforma/exemplo";
import { ProvedorPapel } from "@/features/plataforma/papel";

// CL5: o clipe do webhook (`clipeWebhook` do provedor, em lista/dados.ts). Os valores que o app gera
// (o endereço e o verify token da Meta) não são campos, então o clipe deles fica no provedor e o link
// aparece em todo lugar que manda colar no painel: o bloco "Gerado por nós" do formulário (onboarding
// e troca da Configuração), o "Falta 1 passo" depois de conectar (os dois) e o cartão do WhatsApp. O
// catálogo de teste só tem o `meta-webhook` (o "Ver onde colar", com o assunto escondido): os campos
// da Meta, sem os clipes deles aqui, ficam sem link.

const { CATALOGO } = vi.hoisted(() => {
  const CATALOGO: ClipeOnboarding[] = [
    {
      id: "meta-webhook",
      video: "/clipes/meta-webhook.mp4?v=2026-12-01",
      cartaz: "/clipes/meta-webhook.jpg?v=2026-12-01",
      descricao:
        "No app da Meta, o Webhook: o endereço e o verify token colados e o campo messages assinado.",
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
const URL_META = "https://abcdefghij0123456789.supabase.co/functions/v1/nina-whatsapp/meta/cx-2";
const NOME = nomeDoLink("meta-webhook");
const TEXTO = TEXTO_CLIPE["meta-webhook"];

async function andar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(20, ms - feito));
    });
  }
}

/** Os links do clipe do webhook (num pedaço da tela). */
const linksWebhook = (dentro: HTMLElement) =>
  within(dentro).queryAllByRole("button", { name: NOME });

/** O link abre a janela do clipe do webhook, e o Esc fecha e devolve o foco. */
function abreOWebhook(link: HTMLElement) {
  expect(NOME).toBe("Ver onde colar o webhook na Meta");
  expect(link.textContent).toBe(NOME);
  fireEvent.click(link);
  const janela = screen.getByRole("dialog", { name: TEXTO.titulo });
  expect(janela.querySelector("video")).toHaveAttribute("src", CATALOGO[0]!.video);
  fireEvent.keyDown(janela, { key: "Escape" });
  expect(link).toHaveFocus();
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

/* ---------- onboarding ---------- */

function montarOnboarding(salvar: () => Promise<ResultadoSalvarConexao>) {
  render(
    <ProvedorDadosOnboarding dados={criarDadosOnboardingMemoria({ salvarConexao: salvar })}>
      <PalcoContexto.Provider
        value={{ ninaNoPalco: vi.fn(), anunciar: vi.fn(), recolherBarra: vi.fn() }}
      >
        <EtapaConexao avancar={vi.fn()} voltar={vi.fn()} />
      </PalcoContexto.Provider>
    </ProvedorDadosOnboarding>,
  );
}

async function abrirNoOnboarding(modo: RegExp, nome: RegExp) {
  fireEvent.click(screen.getByRole("button", { name: modo }));
  await andar(20);
  fireEvent.click(screen.getByRole("button", { name: nome }));
  await andar(500);
}

const preencher = (id: string, valor: string) =>
  fireEvent.change(document.getElementById(id)!, { target: { value: valor } });

describe("No onboarding", () => {
  it("a Meta: o link no bloco 'Gerado por nós', antes de conectar, e no 'Falta 1 passo', depois", async () => {
    montarOnboarding(async () => ({
      ok: true,
      conexao_id: "cx-2",
      nome: "+55 11 91234-5678",
      gateway: "meta",
      url_webhook: URL_META,
      verifyToken: "vt-123",
      avisos: [],
    }));
    await abrirNoOnboarding(/^Oficial/, /^API oficial da Meta/);
    const form = screen.getByRole("group", { name: "API oficial da Meta" });
    const gerado = within(form)
      .getByText("URL do webhook")
      .closest<HTMLElement>("[class*='bloco']")!;
    expect(linksWebhook(gerado)).toHaveLength(1);
    // um link só no formulário: os clipes dos 4 campos e o de criar o app não estão neste catálogo
    expect(within(form).queryAllByRole("button", { name: /^Ver / })).toHaveLength(1);
    abreOWebhook(linksWebhook(gerado)[0]!);

    preencher("f-meta-phoneId", "123456789012");
    preencher("f-meta-wabaId", "998877");
    preencher("f-meta-token", "EAAtokenSecreto123");
    preencher("f-meta-appSecret", "segredoDoApp99");
    fireEvent.click(document.getElementById("btn-conectar-meta")!);
    await andar(4500);
    const quadro = screen.getByRole("group", { name: "Falta 1 passo: cole no painel da Meta" });
    expect(quadro).toHaveTextContent("vt-123");
    expect(linksWebhook(quadro)).toHaveLength(1);
    abreOWebhook(linksWebhook(quadro)[0]!);
  });

  it("a Zernio com o webhook de outro dono: o 'Falta 1 passo' dela, sem o clipe da Meta", async () => {
    montarOnboarding(async () => ({
      ok: true,
      conexao_id: "c-zn",
      nome: "+55 11 95555-0000",
      gateway: "zernio",
      url_webhook:
        "https://abcdefghij0123456789.supabase.co/functions/v1/nina-whatsapp/zernio/c-zn",
      avisos: ["webhook_em_conflito"],
    }));
    await abrirNoOnboarding(/^Oficial/, /^Zernio/);
    preencher("f-zernio-apiKey", "zn_chave_secreta_777");
    fireEvent.click(document.getElementById("btn-conectar-zernio")!);
    await andar(4500);
    const quadro = screen.getByRole("group", {
      name: "Falta 1 passo: confira o webhook no painel da Zernio",
    });
    expect(within(quadro).queryAllByRole("button", { name: /^Ver onde/ })).toHaveLength(0);
  });
});

/* ---------- Configuração ---------- */

const fluxo = () => document.getElementById("cfg-fluxo")!;
const cartaoWhats = () => document.getElementById("cfg-card-whats")!;
const botao = (nome: string | RegExp, dentro: HTMLElement = document.body) =>
  within(dentro).getByRole("button", { name: nome });

async function abrirMetaNaTroca() {
  fireEvent.click(botao(/^Trocar de WhatsApp/, cartaoWhats()));
  await andar(200);
  fireEvent.click(botao(/^Oficial/, fluxo()));
  await andar(50);
  fireEvent.click(botao(/^API oficial da Meta/, fluxo()));
  await andar(200);
}

describe("Na troca da Configuração (exemplo)", () => {
  it("a Meta: o link no bloco 'Gerado por nós', antes de conectar", async () => {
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
    await abrirMetaNaTroca();
    const gerado = within(fluxo()).getByText(
      "Gerado por nós. Depois de conectar, cole no painel da Meta.",
    ).parentElement!;
    expect(linksWebhook(gerado)).toHaveLength(1);
    abreOWebhook(linksWebhook(gerado)[0]!);
    expect(fluxo()).toBeInTheDocument();
  });
});

// o banco falso (o mesmo jeito do lr10-trocar): a conexão guardada e as funções de servidor
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EU = {
  id: "mb-1",
  nome: "Ana",
  email: "ana@teste.com",
  papel: "admin",
  ativo: true,
  user_id: UID,
  criado_em: "2026-10-01T12:00:00.000Z",
  vistos: {},
};
const minAtras = (m: number) => new Date(AGORA.getTime() - m * 60_000).toISOString();
const CONEXAO = {
  id: "cx-1",
  nome: "(11) 91234-5678",
  gateway: "zapi",
  status: "conectada",
  ativa: true,
  oficial: false,
  id_externo: null,
  ultimo_erro: null,
  criado_em: "2026-10-20T12:00:00.000Z",
  atualizado_em: "2026-10-20T12:00:00.000Z",
};
const CHAVE = {
  id: "k-1",
  finalidade: "resposta",
  provedor: "anthropic",
  modelo: "claude-haiku-5-5",
  status: "ativa",
  ultimos4: "TSTE",
  ultimo_erro: null,
  validada_em: minAtras(60),
  atualizada_em: minAtras(60),
  atualizada_por: null,
} as ChaveIA;
const CONFIG = {
  id: 1,
  espera_lote_s: 8,
  espera_lote_max_s: 60,
  onboarding_concluido_em: "2026-10-21T12:00:00.000Z",
  atualizado_em: minAtras(1),
  worker_visto_em: minAtras(0.5),
};

function servidorFalso() {
  const ok = (extra: Record<string, unknown> = {}) => vi.fn(async () => ({ ok: true, ...extra }));
  return {
    salvarConexao: ok({
      conexao_id: "cx-2",
      nome: "(11) 95555-0000",
      gateway: "meta",
      url_webhook: URL_META,
      verifyToken: "vt-gerado-xyz",
      avisos: [],
    }),
    verSegredoGerado: ok({ valor: "verify-guardado-123" }),
    desconectarConexao: ok({ conexao_id: "cx-1" }),
    conferirConexao: ok({
      conexao_id: "cx-1",
      gateway: "zapi",
      nome: "(11) 91234-5678",
      status: "conectada",
    }),
  } as unknown as ServidorConfiguracao & Record<string, ReturnType<typeof vi.fn>>;
}

async function montarBanco(conexao: Record<string, unknown>) {
  const servidor = servidorFalso();
  const f = criarClienteFalso({
    uid: UID,
    consulta: (c: Consulta) => {
      switch (c.tabela) {
        case "membros":
          return { data: EU, error: null };
        case "conexoes":
          return { data: conexao, error: null };
        case "conexao_eventos":
        case "auditoria":
          return { data: null, error: null };
        case "ia_chaves":
          return { data: [CHAVE], error: null };
        case "configuracao":
          return { data: CONFIG, error: null };
        default:
          return undefined;
      }
    },
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ProvedorPapel papel="admin">
        <Suspense fallback={<p>suspenso</p>}>
          <ProvedorDados fonte="banco" cliente={f.cliente}>
            <ServidorConfiguracaoContexto.Provider value={servidor}>
              <TelaConfiguracao />
            </ServidorConfiguracaoContexto.Provider>
          </ProvedorDados>
        </Suspense>
      </ProvedorPapel>
    </QueryClientProvider>,
  );
  for (let i = 0; i < 6; i++) await andar(5);
  return servidor;
}

describe("Na Configuração com o banco", () => {
  it("trocar para a Meta: o link junto do endereço e do token gravados", async () => {
    const servidor = await montarBanco(CONEXAO);
    await abrirMetaNaTroca();
    fireEvent.change(within(fluxo()).getByLabelText("Phone Number ID"), {
      target: { value: "123" },
    });
    fireEvent.change(within(fluxo()).getByLabelText("ID da conta do WhatsApp Business"), {
      target: { value: "456" },
    });
    fireEvent.change(within(fluxo()).getByLabelText("Token de acesso permanente"), {
      target: { value: "EAAG-token" },
    });
    fireEvent.change(within(fluxo()).getByLabelText("App Secret"), {
      target: { value: "segredo-app" },
    });
    fireEvent.click(botao("Conectar", fluxo()));
    await andar(1500);
    expect(servidor.salvarConexao).toHaveBeenCalledTimes(1);
    const fim = within(fluxo()).getByTestId("cfg-ok-conexao");
    expect(fim).toHaveTextContent("vt-gerado-xyz");
    expect(linksWebhook(fim)).toHaveLength(1);
    abreOWebhook(linksWebhook(fim)[0]!);
  });

  it("o cartão do WhatsApp da Meta: o link no endereço do webhook aberto; na Z-API, não há webhook nem link", async () => {
    await montarBanco({ ...CONEXAO, gateway: "meta", oficial: true });
    fireEvent.click(botao("Ver o endereço do webhook", cartaoWhats()));
    const bloco = document.getElementById("cfg-webhook")!;
    expect(linksWebhook(bloco)).toHaveLength(1);
    abreOWebhook(linksWebhook(bloco)[0]!);
    cleanup();
    await montarBanco(CONEXAO);
    expect(
      within(cartaoWhats()).queryByRole("button", { name: "Ver o endereço do webhook" }),
    ).toBeNull();
    expect(linksWebhook(cartaoWhats())).toHaveLength(0);
  });
});
