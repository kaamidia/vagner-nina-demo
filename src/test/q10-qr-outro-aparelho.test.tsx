import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { StrictMode, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";

import { Onboarding, SERVIDOR_ONBOARDING } from "@/features/onboarding/Onboarding";
import { SERVIDOR_CONFIGURACAO } from "@/features/plataforma/dados/configuracao";
import { servidorDaPlataforma } from "@/features/plataforma/dados/servidor.functions";
import { EtapaConexao } from "@/features/onboarding/conexao";
import { TEMPO_VOLTA_DISCO_MS, TEXTOS_QR } from "@/features/onboarding/conexao/qr/PassoQr";
import {
  CHAVE_QR_PENDENTE_ANTIGA,
  MENSAGEM_CHAVE_PARA_DESCONECTAR,
  TETO_APAGAR_NO_SAIR_MS,
  acompanharGravacaoQr,
  apagarQrPendenteAntesDeSair,
  gravacoesQrParadas,
  liberarGravacoesQr,
  TEXTO_SEM_PENDENTE,
  TITULO_SEM_PENDENTE,
} from "@/features/onboarding/conexao/qr/qrPendente";
import { CHAVE_SESSION_STORAGE, limparEstadoOnboarding, lerEstadoOnboarding } from "@/features/onboarding/estado";
import { consumirDesdobra } from "@/features/onboarding/lista";
import { PalcoContexto } from "@/features/onboarding/palco";
import type { ResultadoSalvarConexao } from "@/features/mensageria/configuracao.functions";
import { MENSAGEM_SEM_CHAVE_AQUI } from "@/features/mensageria/qr.server";
import type {
  EntradaDesconectarCelularTela,
  EntradaQr,
  ResultadoDesconectarCelularConexao,
  ResultadoPedirQr,
  ResultadoPedirQrRetomada,
  ResultadoSalvarRetomada,
} from "@/features/mensageria/qr.functions";
import { CHAVES } from "@/features/plataforma/dados/chaves";
import {
  NADA_GRAVADO,
  ProvedorDadosOnboarding,
  criarDadosOnboardingMemoria,
  useDadosOnboardingBanco,
  type MarcarQrPendenteOnboarding,
  type ServidorOnboarding,
} from "@/features/plataforma/dados/onboarding";
import { criarClienteFalso } from "@/features/plataforma/dados/testes/clienteFalso";
import type { ConexaoSalvaEmOutraTela, GravacaoQr, QrPendente } from "@/features/servidor/qr-pendente";

// Q10: o QR da Evolution em outro aparelho, no onboarding (spec-qr-whatsapp, seção 10). A aba que
// clicou em "Conectar" grava no banco (pelo servidor) só o que não é segredo; outro aparelho (ou
// outra aba, ou a mesma recarregada) lê o registro junto com o que já foi gravado e abre direto no
// QR, acompanha e salva pela retomada, só com a tentativa. A retomada nunca desconecta; a aba que
// colou a chave só tira sozinha o celular de outro número se o servidor ainda acha o registro da
// tentativa dela. O "servidor" e o "banco" daqui são de mentira, em memória: um "outro aparelho" é
// desmontar e montar de novo com o navegador inteiro limpo (sessionStorage e localStorage), lendo o
// registro do banco de mentira.

const getSession = vi.fn();
const signOut = vi.fn(async () => ({ error: null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: () => getSession(), signOut: (...a: unknown[]) => signOut(...(a as [])) },
  },
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

const voo = {
  ativo: false,
  pousar: vi.fn(),
  voar: vi.fn(() => Promise.resolve()),
  mudarEstado: vi.fn(),
  legenda: vi.fn(),
  soltar: vi.fn(),
};
const reduzido = { sim: false };
vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return {
    ...real,
    useVooNina: () => voo,
    movimentoReduzido: () => reduzido.sim || real.movimentoReduzido(),
    rolarAteEMedir: (...a: Parameters<typeof real.rolarAteEMedir>) =>
      reduzido.sim ? Promise.resolve(null) : real.rolarAteEMedir(...a),
  };
});

const DONO = "9d1c7a20-0000-4000-8000-000000000001";
const OUTRO = "9d1c7a20-0000-4000-8000-000000000002";
const CHAVE_COLADA = "evoChaveGlobalSecretaQ10-0011223344";
const CAMPOS = {
  numero: "11 98765-4321",
  serverUrl: "https://evo.exemplo.com.br",
  instanceName: "",
  apiKey: CHAVE_COLADA,
};
const DESCONECTADA: ResultadoSalvarConexao = {
  ok: false,
  erro: "instancia_desconectada",
  mensagem: "A instância existe, mas o WhatsApp não está conectado nela.",
};
const SALVA: ResultadoSalvarConexao = {
  ok: true,
  conexao_id: "conexao-q10",
  nome: "+55 11 98765-4321",
  gateway: "evolution",
  url_webhook: "https://ref.supabase.co/functions/v1/nina-whatsapp/evolution/conexao-q10",
  avisos: [],
};
const CONECTADO = "+55 21 99876-5432";
const INFORMADO = "+55 11 98765-4321";
const DIFERENTE: ResultadoSalvarConexao = {
  ok: false,
  erro: "numero_diferente",
  numero_conectado: CONECTADO,
  numero_informado: INFORMADO,
  mensagem: `Este celular é do ${CONECTADO}, não do ${INFORMADO} que você informou.`,
};
/** A conexão ativa do banco de mentira: a instância e o servidor dela. */
type ConexaoDoBanco = ConexaoSalvaEmOutraTela & { instanceName: string; serverUrl: string };
/** A conexão que outra tela salvou com esta instância. */
const SALVA_EM_OUTRA_TELA: ConexaoDoBanco = {
  id: "conexao-outra-tela",
  nome: "+55 11 98765-4321",
  instanceName: "nina",
  serverUrl: "https://evo.exemplo.com.br",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * O banco e o servidor de mentira: o registro do QR pendente (um por membro; aqui, o do membro da
 * sessão), a conexão ativa e quem está logado. As funções abaixo fazem o que o servidor faria.
 */
const banco = {
  registro: null as (QrPendente & { dono: string }) | null,
  sessao: DONO as string | null,
  conexao: null as ConexaoDoBanco | null,
  /** quantos celulares o servidor tirou da instância de verdade */
  desconectados: 0,
};

/** O celular do teste: enquanto `leu` for falso, a instância fica esperando o QR. */
const celular = { leu: false };
let nImagem = 0;
function respostaQr(pedir: string): ResultadoPedirQrRetomada {
  if (celular.leu) return { ok: true, conectado: true, rotulo: "+55 11 98765-4321" };
  if (pedir === "situacao") return { ok: true, conectado: false, qr: null, passkey: false };
  return { ok: true, conectado: false, qr: `data:image/png;base64,UTlR${++nImagem}`, passkey: false };
}

/** O registro existe, é do membro da sessão e desta tentativa. */
const registroDa = (tentativa: string) =>
  !!banco.registro && banco.registro.dono === banco.sessao && banco.registro.tentativa === tentativa;

const anunciar = vi.fn();
const salvarConexao = vi.fn<(e: { gateway: string; campos: Record<string, string> }) => Promise<ResultadoSalvarConexao>>();
const pedirQr = vi.fn<(e: EntradaQr) => Promise<ResultadoPedirQr>>();
const desconectarCelular = vi.fn<(e: EntradaDesconectarCelularTela) => Promise<ResultadoDesconectarCelularConexao>>();
const pedirQrRetomada = vi.fn<(e: { tentativa: string; pedir: "qr" | "situacao" }) => Promise<ResultadoPedirQrRetomada>>();
const salvarRetomada = vi.fn<(e: { tentativa: string; numero: string }) => Promise<ResultadoSalvarRetomada>>();
/** O que o salvar da retomada devolve quando o registro existe. */
const respostaSalvarRetomada = vi.fn<() => Promise<ResultadoSalvarRetomada>>();
const marcarQrPendente = vi.fn<(e: MarcarQrPendenteOnboarding) => Promise<GravacaoQr>>();
const apagarQrPendente = vi.fn<(tentativa?: string) => Promise<void>>();
const conexaoDaTentativa = vi.fn<(e: { serverUrl: string; instanceName: string }) => Promise<ConexaoSalvaEmOutraTela | null>>();

function servidorDeMentira() {
  marcarQrPendente.mockImplementation(async (e) => {
    // o servidor recusa outra conta na sessão; o registro guarda só o que não é segredo
    if (!banco.sessao || e.dono !== banco.sessao) return "recusada";
    banco.registro = {
      tentativa: e.tentativa,
      serverUrl: e.serverUrl,
      instanceName: e.instanceName || "nina",
      numero: e.numero,
      dono: e.dono,
    };
    return "gravada";
  });
  apagarQrPendente.mockImplementation(async (tentativa) => {
    if (banco.registro && banco.registro.dono === banco.sessao && (!tentativa || banco.registro.tentativa === tentativa))
      banco.registro = null;
  });
  pedirQrRetomada.mockImplementation(async (e) =>
    registroDa(e.tentativa) ? respostaQr(e.pedir) : { ok: false, erro: "sem_pendente" },
  );
  salvarRetomada.mockImplementation(async (e) => {
    if (!registroDa(e.tentativa)) return { ok: false, erro: "sem_pendente" };
    const r = await respostaSalvarRetomada();
    if (r.ok) banco.registro = null;
    return r;
  });
  respostaSalvarRetomada.mockResolvedValue(SALVA);
  desconectarCelular.mockImplementation(async (e) => {
    if (e.tentativa && !registroDa(e.tentativa)) return { ok: true, ficou: true };
    banco.desconectados += 1;
    return { ok: true };
  });
  // o servidor confere a instância e o servidor da tentativa (seção 10, decisão 7)
  conexaoDaTentativa.mockImplementation(async (e) => {
    const c = banco.conexao;
    return c && c.instanceName === (e.instanceName || "nina") && c.serverUrl === e.serverUrl ? { id: c.id, nome: c.nome } : null;
  });
}

/** O registro como o servidor devolve à tela (o lerQrPendente do membro da sessão). */
function lerDoBanco(): QrPendente | null {
  const r = banco.registro;
  if (!r || r.dono !== banco.sessao) return null;
  return { tentativa: r.tentativa, serverUrl: r.serverUrl, instanceName: r.instanceName, numero: r.numero };
}

function montarOnboarding(o: { dono?: string | null; estrito?: boolean } = {}) {
  const dono = o.dono === undefined ? DONO : o.dono;
  const dados = criarDadosOnboardingMemoria({
    dono,
    gravado: { ...NADA_GRAVADO, qrPendente: lerDoBanco() },
    salvarConexao,
    pedirQr,
    desconectarCelular,
    pedirQrRetomada,
    salvarRetomada,
    marcarQrPendente,
    apagarQrPendente,
    conexaoDaTentativa,
  });
  const arvore = (
    <ProvedorDadosOnboarding dados={dados}>
      <PalcoContexto.Provider value={{ ninaNoPalco: vi.fn(), anunciar, recolherBarra: vi.fn() }}>
        <EtapaConexao avancar={vi.fn()} voltar={() => {}} />
      </PalcoContexto.Provider>
    </ProvedorDadosOnboarding>
  );
  // o StrictMode na raiz (como no app): passado como wrapper do render, ele não repete os efeitos
  return render(o.estrito ? <StrictMode>{arvore}</StrictMode> : arvore);
}

async function passar(ms: number, passo = 20) {
  for (let feito = 0; feito < ms; feito += passo) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(passo, ms - feito));
    });
  }
}

const campo = (id: string) => document.getElementById(`f-evolution-${id}`) as HTMLInputElement;
const fase = () => document.getElementById("lista-cartao")?.getAttribute("data-fase");
const tituloQr = () => screen.queryByRole("heading", { level: 2, name: TEXTOS_QR.titulo });
const tituloDiferente = () => screen.queryByRole("heading", { level: 2, name: TEXTOS_QR.diferenteTitulo });
const imagemQr = () => screen.queryByRole("img", { name: TEXTOS_QR.alt }) as HTMLImageElement | null;
const clicar = (nome: string | RegExp) => fireEvent.click(screen.getByRole("button", { name: nome }));

/** A aba A: escolhe a Evolution, cola tudo e clica em Conectar; o servidor responde "desconectada". */
async function abaQueConectou(o: { dono?: string | null; estrito?: boolean } = {}) {
  if (salvarConexao.getMockImplementation() === undefined) salvarConexao.mockResolvedValue(DESCONECTADA);
  pedirQr.mockImplementation(async (e) => respostaQr(e.pedir) as ResultadoPedirQr);
  montarOnboarding(o);
  fireEvent.click(screen.getByRole("button", { name: /^Não oficial/ }));
  await passar(10);
  fireEvent.click(screen.getByRole("button", { name: /^Evolution/ }));
  await passar(500);
  for (const [id, v] of Object.entries(CAMPOS)) fireEvent.change(campo(id), { target: { value: v } });
  fireEvent.click(document.getElementById("btn-conectar-evolution")!);
  await passar(4500);
}

/** Outro aparelho (ou outra aba, ou a mesma recarregada): o navegador inteiro começa vazio. */
function abrirOutroAparelho(o: { dono?: string | null; estrito?: boolean } = {}) {
  cleanup();
  window.sessionStorage.clear();
  window.localStorage.clear();
  return montarOnboarding(o);
}

/** Recomeça do zero no mesmo teste: nenhuma tela aberta, nada no navegador nem no banco. */
function navegadorLimpo() {
  cleanup();
  window.sessionStorage.clear();
  window.localStorage.clear();
  limparEstadoOnboarding();
  banco.registro = null;
  celular.leu = false;
}

/** Na aba A, do QR ao "outro número": o celular errado lê, e o salvar volta numero_diferente. */
async function abaQueConectouNoDiferente() {
  salvarConexao.mockResolvedValueOnce(DESCONECTADA).mockResolvedValueOnce(DIFERENTE).mockResolvedValue(SALVA);
  await abaQueConectou();
  celular.leu = true;
  await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
  expect(tituloDiferente()).toBeInTheDocument();
}

beforeEach(() => {
  vi.useFakeTimers();
  limparEstadoOnboarding();
  window.localStorage.clear();
  for (const f of [
    salvarConexao,
    pedirQr,
    desconectarCelular,
    pedirQrRetomada,
    salvarRetomada,
    respostaSalvarRetomada,
    marcarQrPendente,
    apagarQrPendente,
    conexaoDaTentativa,
    anunciar,
  ])
    f.mockReset();
  banco.registro = null;
  banco.sessao = DONO;
  banco.conexao = null;
  banco.desconectados = 0;
  servidorDeMentira();
  celular.leu = false;
  nImagem = 0;
  reduzido.sim = false;
  voo.ativo = false;
  getSession.mockReset();
  getSession.mockResolvedValue({ data: { session: { access_token: "x" } }, error: null });
  signOut.mockClear();
  consumirDesdobra();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe("o que fica no banco, e nada no navegador", () => {
  it("o Conectar da Evolution grava pelo servidor só a base, o nome, o número, o dono e a tentativa; nunca a chave", async () => {
    window.localStorage.setItem(CHAVE_QR_PENDENTE_ANTIGA, JSON.stringify({ serverUrl: "https://velho.exemplo" }));
    await abaQueConectou();
    expect(tituloQr()).toBeInTheDocument();
    expect(marcarQrPendente).toHaveBeenCalledTimes(1);
    const gravado = marcarQrPendente.mock.calls[0]![0];
    expect(Object.keys(gravado).sort()).toEqual(["dono", "iniciadaEm", "instanceName", "numero", "serverUrl", "tentativa"]);
    expect(Number.isFinite(Date.parse(gravado.iniciadaEm))).toBe(true);
    expect(gravado).toMatchObject({ dono: DONO, serverUrl: CAMPOS.serverUrl, instanceName: "nina", numero: CAMPOS.numero });
    expect(gravado.tentativa).toMatch(UUID);
    expect(JSON.stringify(marcarQrPendente.mock.calls)).not.toContain(CHAVE_COLADA);
    // o navegador não guarda o registro (a sobra da seção 9 saiu na abertura da etapa), nem a chave
    expect(window.localStorage.getItem(CHAVE_QR_PENDENTE_ANTIGA)).toBeNull();
    for (const armazem of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < armazem.length; i++) expect(armazem.getItem(armazem.key(i)!)).not.toContain(CHAVE_COLADA);
    }
    expect(window.sessionStorage.getItem(CHAVE_SESSION_STORAGE) ?? "").not.toContain("evo.exemplo");
  });

  // até 01/12/2026, este teste também conferia a Z-API (que não grava o QR pendente); ela saiu das
  // conexões novas, e o QR do onboarding é só o da Evolution
  it("sem membro conhecido, a Evolution no passo do QR não grava nada", async () => {
    await abaQueConectou({ dono: null });
    expect(tituloQr()).toBeInTheDocument();
    expect(marcarQrPendente).not.toHaveBeenCalled();
    expect(banco.registro).toBeNull();
  });

  it("a gravação que o servidor recusa (outra conta na sessão) não vira registro", async () => {
    banco.sessao = OUTRO;
    await abaQueConectou();
    expect(tituloQr()).toBeInTheDocument();
    expect(marcarQrPendente).toHaveBeenCalledTimes(1);
    expect(banco.registro).toBeNull();
  });
});

describe("outro aparelho abre direto no QR", () => {
  it("o outro aparelho abre no QR pela retomada, só com a tentativa; os campos ficam com o que não é segredo", async () => {
    await abaQueConectou();
    expect(imagemQr()?.src).toBe("data:image/png;base64,UTlR1");
    const tentativa = banco.registro!.tentativa;

    abrirOutroAparelho();
    await passar(200);
    expect(fase()).toBe("qr");
    expect(tituloQr()).toHaveFocus();
    expect(imagemQr()?.src).toBe("data:image/png;base64,UTlR2");
    expect(anunciar).toHaveBeenCalledWith("Falta ler o QR code com o WhatsApp do celular.");
    expect(pedirQrRetomada).toHaveBeenCalledWith({ tentativa, pedir: "qr" });
    expect(JSON.stringify(pedirQrRetomada.mock.calls)).not.toContain(CHAVE_COLADA);
    expect(campo("serverUrl").value).toBe(CAMPOS.serverUrl);
    expect(campo("instanceName").value).toBe("nina");
    expect(campo("numero").value).toBe(CAMPOS.numero);
    expect(campo("apiKey").value).toBe("");
    expect(document.body.textContent).toContain("+55 11 98765-4321");
    expect(lerEstadoOnboarding().conexao).toMatchObject({ modo: "naooficial", gateway: "evolution", rotulo: null });
    // a retomada não grava de novo: o registro é o da aba que colou
    expect(marcarQrPendente).toHaveBeenCalledTimes(1);
  });

  it("a retomada acompanha até conectar, salva sem a chave e mostra 'Tudo certo'; o servidor apagou o registro", async () => {
    await abaQueConectou();
    const tentativa = banco.registro!.tentativa;
    abrirOutroAparelho();
    await passar(3300);
    expect(pedirQrRetomada).toHaveBeenLastCalledWith({ tentativa, pedir: "situacao" });

    celular.leu = true;
    for (let i = 0; i < 80 && salvarRetomada.mock.calls.length === 0; i++) await passar(50);
    expect(salvarRetomada).toHaveBeenCalledWith({ tentativa, numero: CAMPOS.numero });
    expect(banco.registro).toBeNull();
    await passar(4600);
    expect(screen.getByText("Tudo certo, WhatsApp conectado.")).toBeInTheDocument();
    expect(lerEstadoOnboarding().conexao).toMatchObject({ gateway: "evolution", rotulo: "+55 11 98765-4321" });
    // o salvarConexao (com a chave) só foi chamado na aba que colou; o apagar de novo não sai
    expect(salvarConexao).toHaveBeenCalledTimes(1);
    expect(apagarQrPendente).not.toHaveBeenCalled();
    expect(desconectarCelular).not.toHaveBeenCalled();
  });

  it("o registro vencido (o servidor não devolve) não abre o QR", async () => {
    montarOnboarding();
    await passar(200);
    expect(tituloQr()).toBeNull();
    expect(pedirQrRetomada).not.toHaveBeenCalled();
  });

  it("o QR expira no outro aparelho como na primeira aba, e 'Gerar outro QR code' pede de novo pela retomada", async () => {
    await abaQueConectou();
    const tentativa = banco.registro!.tentativa;
    abrirOutroAparelho();
    await passar(60_700);
    expect(screen.getByText(TEXTOS_QR.expirado)).toBeInTheDocument();
    const antes = pedirQrRetomada.mock.calls.length;
    clicar(TEXTOS_QR.gerarOutro);
    await passar(200);
    expect(pedirQrRetomada.mock.calls.length).toBeGreaterThan(antes);
    expect(pedirQrRetomada).toHaveBeenLastCalledWith({ tentativa, pedir: "qr" });
    expect(banco.registro).not.toBeNull();
  });

  it("a instância que não é da Nina recusa o token: o passo pede a chave, e 'Corrigir os dados' foca a chave e apaga o registro", async () => {
    await abaQueConectou();
    pedirQrRetomada.mockResolvedValue({ ok: false, erro: "credencial_invalida", campo: "apiKey", mensagem: MENSAGEM_SEM_CHAVE_AQUI });
    reduzido.sim = true;
    abrirOutroAparelho();
    await passar(300);
    expect(screen.getAllByText(/cole a chave de API de novo/).length).toBeGreaterThan(0);
    clicar("Corrigir os dados");
    await passar(300);
    expect(fase()).toBe("form");
    expect(campo("apiKey")).toHaveFocus();
    expect(campo("instanceName").value).toBe("nina");
    expect(banco.registro).toBeNull();
  });

  it("'Corrigir os dados' na aba que colou apaga o registro: o outro aparelho abre nos campos", async () => {
    await abaQueConectou();
    const tentativa = banco.registro!.tentativa;
    clicar("Corrigir os dados");
    await passar(400);
    expect(apagarQrPendente).toHaveBeenCalledWith(tentativa);
    expect(banco.registro).toBeNull();
    abrirOutroAparelho();
    await passar(200);
    expect(tituloQr()).toBeNull();
    expect(pedirQrRetomada).not.toHaveBeenCalled();
  });

  it("a gravação que chega depois do 'Corrigir os dados' é apagada (nenhum registro de tentativa encerrada fica)", async () => {
    let gravar!: () => void;
    marcarQrPendente.mockImplementationOnce(
      (e) =>
        new Promise<GravacaoQr>((ok) => {
          gravar = () => {
            banco.registro = { ...e, instanceName: e.instanceName || "nina" };
            ok("gravada");
          };
        }),
    );
    await abaQueConectou();
    clicar("Corrigir os dados");
    await passar(400);
    expect(banco.registro).toBeNull();
    // a gravação chega agora, com a tentativa já encerrada
    await act(async () => gravar());
    await passar(50);
    expect(banco.registro).toBeNull();
  });
});

describe("sem_pendente: a leitura terminou em outra tela", () => {
  it("na consulta: outra tela salvou com esta instância; o aparelho termina em 'Tudo certo' com o número salvo", async () => {
    await abaQueConectou();
    abrirOutroAparelho();
    await passar(300);
    expect(tituloQr()).toBeInTheDocument();
    // a aba que colou a chave salvou e apagou o registro
    banco.registro = null;
    banco.conexao = SALVA_EM_OUTRA_TELA;
    await passar(3300);
    // só o que a tela já tinha do registro, e a tentativa (a leitura guardada dela é esquecida)
    expect(conexaoDaTentativa).toHaveBeenCalledWith({ serverUrl: CAMPOS.serverUrl, instanceName: "nina" }, expect.stringMatching(UUID));
    expect(screen.getByText("Tudo certo, WhatsApp conectado.")).toBeInTheDocument();
    expect(lerEstadoOnboarding().conexao).toMatchObject({ gateway: "evolution", rotulo: "+55 11 98765-4321" });
    expect(salvarRetomada).not.toHaveBeenCalled();
    const pedidos = pedirQrRetomada.mock.calls.length;
    await passar(10_000);
    expect(pedirQrRetomada.mock.calls.length).toBe(pedidos);
  });

  it("na consulta, sem a conexão salva (cancelado em outra tela, vencido ou outra conta): o aviso e só 'Corrigir os dados', que volta à chave", async () => {
    await abaQueConectou();
    abrirOutroAparelho();
    await passar(300);
    banco.registro = null;
    // a conexão ativa é a mesma "nina", mas em outro servidor da Evolution: não conta
    banco.conexao = { ...SALVA_EM_OUTRA_TELA, serverUrl: "https://outra-evolution.exemplo.com" };
    await passar(3300);
    expect(fase()).toBe("erro");
    expect(screen.getByRole("heading", { name: TITULO_SEM_PENDENTE })).toBeInTheDocument();
    expect(screen.getByText(TEXTO_SEM_PENDENTE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    clicar("Corrigir os dados");
    await passar(400);
    expect(fase()).toBe("form");
    expect(campo("apiKey")).toHaveFocus();
    expect(campo("apiKey")).toHaveAttribute("aria-invalid", "true");
    expect(campo("serverUrl").value).toBe(CAMPOS.serverUrl);
    // com a chave colada, vale o fluxo de sempre, com outra tentativa
    salvarConexao.mockResolvedValue(DESCONECTADA);
    fireEvent.change(campo("apiKey"), { target: { value: CHAVE_COLADA } });
    fireEvent.click(document.getElementById("btn-conectar-evolution")!);
    await passar(4500);
    expect(tituloQr()).toBeInTheDocument();
    expect(marcarQrPendente).toHaveBeenCalledTimes(2);
  });

  it("no salvar: o celular leu, mas a outra tela salvou antes; o aparelho termina em 'Tudo certo'", async () => {
    await abaQueConectou();
    abrirOutroAparelho();
    await passar(300);
    // a consulta vê o celular; antes do salvar daqui, a outra tela salvou e o registro saiu
    pedirQrRetomada.mockImplementation(async (e) => {
      const r = registroDa(e.tentativa) ? respostaQr(e.pedir) : ({ ok: false, erro: "sem_pendente" } as const);
      if (celular.leu) {
        banco.registro = null;
        banco.conexao = SALVA_EM_OUTRA_TELA;
      }
      return r;
    });
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(salvarRetomada).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Tudo certo, WhatsApp conectado.")).toBeInTheDocument();
  });
});

describe("a retomada não tem como desconectar o celular", () => {
  /** Outro aparelho no QR; o celular de outro número lê, e o salvar da retomada volta numero_diferente. */
  async function retomadaNoDiferente() {
    respostaSalvarRetomada.mockResolvedValueOnce(DIFERENTE).mockResolvedValue(SALVA);
    await abaQueConectou();
    abrirOutroAparelho();
    await passar(200);
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(tituloDiferente()).toBeInTheDocument();
  }

  it("'Desconectar e ler de novo' volta ao formulário com a chave marcada; nada é desconectado e o registro sai", async () => {
    await retomadaNoDiferente();
    clicar(TEXTOS_QR.desconectar);
    await passar(400);
    expect(fase()).toBe("form");
    expect(campo("apiKey")).toHaveFocus();
    expect(campo("apiKey")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(MENSAGEM_CHAVE_PARA_DESCONECTAR)).toBeInTheDocument();
    expect(desconectarCelular).not.toHaveBeenCalled();
    expect(banco.registro).toBeNull();
  });

  it("'Corrigir os dados' e sair da etapa não desconectam", async () => {
    await retomadaNoDiferente();
    clicar("Corrigir os dados");
    await passar(400);
    expect(fase()).toBe("form");
    expect(desconectarCelular).not.toHaveBeenCalled();

    navegadorLimpo();
    salvarConexao.mockReset();
    await retomadaNoDiferente();
    cleanup();
    await passar(100);
    expect(desconectarCelular).not.toHaveBeenCalled();
  });

  it("'Usar o …' salva pela retomada com o número que leu", async () => {
    await retomadaNoDiferente();
    const tentativa = salvarRetomada.mock.calls[0]![0].tentativa;
    clicar(TEXTOS_QR.usarConectado(CONECTADO));
    await passar(4600);
    expect(salvarRetomada).toHaveBeenLastCalledWith({ tentativa, numero: CONECTADO });
    expect(screen.getByText("Tudo certo, WhatsApp conectado.")).toBeInTheDocument();
    expect(banco.registro).toBeNull();
  });
});

describe("a aba que colou a chave só tira sozinha o celular de outro número se o servidor ainda acha o registro", () => {
  it("o registro sumiu (o outro aparelho salvou com este celular): 'Corrigir os dados' pede com a tentativa, e o servidor não desconecta", async () => {
    await abaQueConectouNoDiferente();
    const tentativa = banco.registro!.tentativa;
    banco.registro = null;
    clicar("Corrigir os dados");
    await passar(400);
    expect(fase()).toBe("form");
    expect(desconectarCelular).toHaveBeenCalledWith(expect.objectContaining({ gateway: "evolution", tentativa }));
    expect(banco.desconectados).toBe(0);
  });

  it("o registro existe (ninguém salvou): 'Corrigir os dados' desconecta, como na seção 8, e o registro sai", async () => {
    await abaQueConectouNoDiferente();
    const tentativa = banco.registro!.tentativa;
    clicar("Corrigir os dados");
    await passar(400);
    expect(banco.desconectados).toBe(1);
    // o nome vazio não vai nos campos colados (o servidor usa a "nina")
    const { instanceName: _vazio, ...colados } = CAMPOS;
    expect(desconectarCelular).toHaveBeenCalledWith({ gateway: "evolution", campos: colados, tentativa });
    expect(apagarQrPendente).toHaveBeenCalledWith(tentativa);
    expect(banco.registro).toBeNull();
  });

  it("sair da etapa com o aviso na tela segue a mesma regra", async () => {
    await abaQueConectouNoDiferente();
    banco.registro = null;
    cleanup();
    await passar(100);
    expect(banco.desconectados).toBe(0);

    navegadorLimpo();
    await abaQueConectouNoDiferente();
    cleanup();
    await passar(100);
    expect(banco.desconectados).toBe(1);
  });

  it("a gravação ainda no ar: o desconectar sozinho espera por ela e vai com a tentativa (o outro aparelho salvou nesse meio-tempo)", async () => {
    // o banco gravou, mas a resposta ainda não chegou a esta aba
    let responder!: (g: GravacaoQr) => void;
    marcarQrPendente.mockImplementationOnce(
      (e) =>
        new Promise<GravacaoQr>((ok) => {
          banco.registro = { ...e, instanceName: e.instanceName || "nina" };
          responder = ok;
        }),
    );
    await abaQueConectouNoDiferente();
    const tentativa = banco.registro!.tentativa;
    clicar("Corrigir os dados");
    await passar(400);
    expect(desconectarCelular).not.toHaveBeenCalled();
    // o outro aparelho salvou com este celular (o registro saiu) antes de a resposta chegar
    banco.registro = null;
    await act(async () => responder("gravada"));
    await passar(100);
    expect(desconectarCelular).toHaveBeenCalledWith(expect.objectContaining({ tentativa }));
    expect(banco.desconectados).toBe(0);
  });

  it("todas as gravações contam: a primeira ainda no ar e a segunda recusada, o desconectar espera as duas e vai com a tentativa", async () => {
    let responder!: (g: GravacaoQr) => void;
    marcarQrPendente
      .mockImplementationOnce(
        (e) =>
          new Promise<GravacaoQr>((ok) => {
            banco.registro = { ...e, instanceName: e.instanceName || "nina" };
            responder = ok;
          }),
      )
      .mockImplementationOnce(async () => "recusada");
    // a instância já estava com outro número: o aviso direto, e o "Desconectar e ler de novo" regrava
    salvarConexao.mockResolvedValueOnce(DESCONECTADA).mockResolvedValueOnce(DIFERENTE).mockResolvedValueOnce(DIFERENTE);
    await abaQueConectou();
    const tentativa = banco.registro!.tentativa;
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(tituloDiferente()).toBeInTheDocument();
    clicar(/Desconectar e ler de novo/);
    await passar(500);
    expect(marcarQrPendente).toHaveBeenCalledTimes(2);
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(tituloDiferente()).toBeInTheDocument();
    const antes = desconectarCelular.mock.calls.length;
    clicar("Corrigir os dados");
    await passar(400);
    expect(desconectarCelular.mock.calls.length).toBe(antes);
    await act(async () => responder("gravada"));
    await passar(100);
    expect(desconectarCelular.mock.calls.at(-1)![0]).toMatchObject({ tentativa });
  });

  it("a gravação que chega depois do 'Corrigir os dados' também espera o desconectar: o servidor ainda acha o registro, desconecta, e só então ele sai", async () => {
    const ordem: string[] = [];
    let responder!: (g: GravacaoQr) => void;
    marcarQrPendente.mockImplementationOnce(
      (e) =>
        new Promise<GravacaoQr>((ok) => {
          banco.registro = { ...e, instanceName: e.instanceName || "nina" };
          responder = ok;
        }),
    );
    desconectarCelular.mockImplementation(async (e) => {
      const achou = !!e.tentativa && registroDa(e.tentativa);
      ordem.push(achou ? "desconectou" : "ficou");
      if (achou) banco.desconectados += 1;
      return achou ? { ok: true } : { ok: true, ficou: true };
    });
    apagarQrPendente.mockImplementation(async (t) => {
      ordem.push("apagar");
      if (banco.registro && (!t || banco.registro.tentativa === t)) banco.registro = null;
    });
    await abaQueConectouNoDiferente();
    clicar("Corrigir os dados");
    await passar(400);
    await act(async () => responder("gravada"));
    await passar(200);
    expect(ordem[0]).toBe("desconectou");
    expect(ordem.slice(1).every((x) => x === "apagar")).toBe(true);
    expect(banco.desconectados).toBe(1);
    expect(banco.registro).toBeNull();
  });

  it("a gravação que falhou no caminho (pode ter chegado): o desconectar sozinho vai com a tentativa", async () => {
    marcarQrPendente.mockImplementationOnce(async (e) => {
      banco.registro = { ...e, instanceName: e.instanceName || "nina" };
      return "incerta";
    });
    await abaQueConectouNoDiferente();
    const tentativa = banco.registro!.tentativa;
    banco.registro = null;
    clicar("Corrigir os dados");
    await passar(400);
    expect(desconectarCelular).toHaveBeenCalledWith(expect.objectContaining({ tentativa }));
    expect(banco.desconectados).toBe(0);
  });

  it("'Corrigir os dados': o apagar do registro só sai depois que o desconectar responde (senão o servidor não acharia a tentativa)", async () => {
    const ordem: string[] = [];
    let soltar!: () => void;
    desconectarCelular.mockImplementationOnce(
      (e) =>
        new Promise((ok) => {
          ordem.push("desconectar:pedido");
          soltar = () => {
            const achou = !!e.tentativa && registroDa(e.tentativa);
            if (achou) banco.desconectados += 1;
            ordem.push(`desconectar:${achou ? "desconectou" : "ficou"}`);
            ok(achou ? { ok: true } : { ok: true, ficou: true });
          };
        }),
    );
    apagarQrPendente.mockImplementation(async (t) => {
      ordem.push("apagar");
      if (banco.registro && (!t || banco.registro.tentativa === t)) banco.registro = null;
    });
    await abaQueConectouNoDiferente();
    clicar("Corrigir os dados");
    await passar(400);
    expect(ordem).toEqual(["desconectar:pedido"]);
    await act(async () => soltar());
    await passar(100);
    expect(ordem).toEqual(["desconectar:pedido", "desconectar:desconectou", "apagar"]);
    expect(banco.desconectados).toBe(1);
    expect(banco.registro).toBeNull();
  });

  it("sem o registro gravado (sem membro conhecido), vale a seção 8 inteira: desconecta sem a tentativa", async () => {
    salvarConexao.mockResolvedValueOnce(DESCONECTADA).mockResolvedValueOnce(DIFERENTE).mockResolvedValue(SALVA);
    await abaQueConectou({ dono: null });
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(tituloDiferente()).toBeInTheDocument();
    clicar("Corrigir os dados");
    await passar(400);
    expect(desconectarCelular).toHaveBeenCalledTimes(1);
    expect(desconectarCelular.mock.calls[0]![0]).not.toHaveProperty("tentativa");
    expect(banco.desconectados).toBe(1);
  });

  it("a instância já estava conectada a outro número: depois de 'Desconectar e ler de novo', o QR novo fica gravado para outro aparelho", async () => {
    salvarConexao.mockResolvedValueOnce(DIFERENTE);
    await abaQueConectou();
    expect(tituloDiferente()).toBeInTheDocument();
    expect(banco.registro).toBeNull();
    clicar(/Desconectar e ler de novo/);
    await passar(500);
    expect(desconectarCelular).toHaveBeenCalledTimes(1);
    expect(banco.registro).toMatchObject({ serverUrl: CAMPOS.serverUrl, dono: DONO, instanceName: "nina" });
  });
});

describe("um id por tentativa, do Conectar até o fim", () => {
  it("o 'Tentar de novo' que volta ao QR regrava o mesmo id; um Conectar novo, do formulário, ganha outro", async () => {
    salvarConexao
      .mockResolvedValueOnce(DESCONECTADA)
      .mockRejectedValueOnce(new Error("rede"))
      .mockResolvedValueOnce(DESCONECTADA)
      .mockResolvedValue(DESCONECTADA);
    await abaQueConectou();
    const id = banco.registro!.tentativa;
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(fase()).toBe("erro");
    celular.leu = false;
    clicar("Tentar de novo");
    await passar(4500);
    expect(tituloQr()).toBeInTheDocument();
    expect(marcarQrPendente).toHaveBeenCalledTimes(2);
    expect(marcarQrPendente.mock.calls[1]![0].tentativa).toBe(id);

    clicar("Corrigir os dados");
    await passar(400);
    expect(banco.registro).toBeNull();
    fireEvent.click(document.getElementById("btn-conectar-evolution")!);
    await passar(4500);
    expect(banco.registro!.tentativa).not.toBe(id);
  });

  it("o salvar que deu certo na aba que colou apaga o registro desta tentativa", async () => {
    salvarConexao.mockResolvedValueOnce(DESCONECTADA).mockResolvedValue(SALVA);
    await abaQueConectou();
    const id = banco.registro!.tentativa;
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 200);
    expect(apagarQrPendente).toHaveBeenCalledWith(id);
    expect(banco.registro).toBeNull();
    await passar(4500);
    expect(screen.getByText("Tudo certo, WhatsApp conectado.")).toBeInTheDocument();
  });
});

describe("o StrictMode (a desmontagem de mentira) não apaga o registro", () => {
  it("a aba que colou grava uma vez, e o outro aparelho abre o QR com um anúncio só", async () => {
    await abaQueConectou({ estrito: true });
    expect(tituloQr()).toBeInTheDocument();
    expect(marcarQrPendente).toHaveBeenCalledTimes(1);
    const id = banco.registro!.tentativa;

    anunciar.mockClear();
    abrirOutroAparelho({ estrito: true });
    await passar(200);
    expect(tituloQr()).toBeInTheDocument();
    expect(imagemQr()).not.toBeNull();
    expect(pedirQrRetomada).toHaveBeenCalledWith({ tentativa: id, pedir: "qr" });
    expect(screen.queryByText(TEXTOS_QR.expirado)).toBeNull();
    expect(anunciar.mock.calls.filter(([t]) => t === "Falta ler o QR code com o WhatsApp do celular.")).toHaveLength(1);
    await passar(3300);
    expect(banco.registro?.tentativa).toBe(id);
    expect(apagarQrPendente).not.toHaveBeenCalled();
  });
});

describe("o Sair e as gravações ainda no ar", () => {
  it("o Sair espera a gravação no ar antes de apagar, para ela não fazer o registro voltar", async () => {
    const ordem: string[] = [];
    let responder!: () => void;
    acompanharGravacaoQr(
      new Promise<void>((ok) => {
        responder = () => {
          ordem.push("gravou");
          ok();
        };
      }),
    );
    const sair = apagarQrPendenteAntesDeSair(async () => {
      ordem.push("apagou");
    });
    await passar(300);
    expect(ordem).toEqual([]);
    await act(async () => responder());
    await act(async () => sair);
    expect(ordem).toEqual(["gravou", "apagou"]);
    liberarGravacoesQr();
  });

  it("do começo do Sair ao fim do signOut, nenhuma gravação nova vai ao servidor (a validação que termina no meio não faz o registro voltar)", async () => {
    vi.useRealTimers();
    const marcar = vi.fn(async () => ({ ok: true as const }));
    const f = criarClienteFalso({ consulta: () => ({ data: null, error: null }) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    const servidor = {
      salvarConexao: vi.fn(),
      salvarChaveIA: vi.fn(),
      pedirQr: vi.fn(),
      listarVozes: vi.fn(),
      escolherVoz: vi.fn(),
      desconectarCelular: vi.fn(),
      usarChaveElevenLabs: vi.fn(),
      marcarQrPendente: marcar,
    } as unknown as ServidorOnboarding;
    const { result } = renderHook(() => useDadosOnboardingBanco(f.cliente, servidor), { wrapper });
    const pedido = {
      tentativa: "11111111-1111-4111-8111-111111111111",
      serverUrl: "https://evo.exemplo.com.br",
      instanceName: "nina",
      numero: "11 9",
      dono: DONO,
      iniciadaEm: "2026-11-30T18:00:00.000Z",
    };
    await apagarQrPendenteAntesDeSair(async () => {});
    expect(gravacoesQrParadas()).toBe(true);
    expect(await result.current.marcarQrPendente(pedido)).toBe("recusada");
    expect(marcar).not.toHaveBeenCalled();
    liberarGravacoesQr();
    expect(gravacoesQrParadas()).toBe(false);
    expect(await result.current.marcarQrPendente(pedido)).toBe("gravada");
    expect(marcar).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });

  it("uma gravação presa não impede o apagar, e o Sair não passa do teto de 2 s", async () => {
    let soltarPresa!: () => void;
    acompanharGravacaoQr(new Promise<void>((ok) => (soltarPresa = ok)));
    const apagar = vi.fn(async () => {});
    let fim = false;
    void apagarQrPendenteAntesDeSair(apagar).then(() => {
      fim = true;
    });
    await passar(1400);
    expect(apagar).not.toHaveBeenCalled();
    await passar(200);
    expect(apagar).toHaveBeenCalledTimes(1);
    const preso = vi.fn(() => new Promise<void>(() => {}));
    let fim2 = false;
    void apagarQrPendenteAntesDeSair(preso).then(() => {
      fim2 = true;
    });
    await passar(TETO_APAGAR_NO_SAIR_MS + 100);
    expect(fim).toBe(true);
    expect(fim2).toBe(true);
    liberarGravacoesQr();
    liberarGravacoesQr();
    expect(gravacoesQrParadas()).toBe(false);
    // a presa responde no fim: nada fica no registro das gravações para os outros testes
    await act(async () => soltarPresa());
  });

  it("a resposta do sem_pendente que chega com a etapa já desmontada não mexe no onboarding", async () => {
    await abaQueConectou();
    abrirOutroAparelho();
    await passar(300);
    let responder!: (c: ConexaoSalvaEmOutraTela | null) => void;
    conexaoDaTentativa.mockImplementationOnce(() => new Promise((ok) => (responder = ok)));
    banco.registro = null;
    await passar(3300);
    expect(conexaoDaTentativa).toHaveBeenCalled();
    cleanup();
    await act(async () => responder({ id: "c-1", nome: "+55 11 98765-4321" }));
    await passar(100);
    expect(lerEstadoOnboarding().conexao).toMatchObject({ gateway: "evolution", rotulo: null });
  });
});

describe("o Sair", () => {
  it("o Sair do onboarding apaga o registro no servidor antes de encerrar a sessão, e a sobra do navegador", async () => {
    await abaQueConectou();
    cleanup();
    window.localStorage.setItem(CHAVE_QR_PENDENTE_ANTIGA, "{}");
    const ordem: string[] = [];
    apagarQrPendente.mockImplementation(async (t) => {
      ordem.push(`apagar:${t ?? "todos"}`);
      banco.registro = null;
    });
    signOut.mockImplementation(async () => {
      ordem.push("signOut");
      return { error: null };
    });
    const dados = criarDadosOnboardingMemoria({
      dono: DONO,
      gravado: { ...NADA_GRAVADO, qrPendente: lerDoBanco() },
      pedirQrRetomada,
      apagarQrPendente,
    });
    const raiz = createRootRoute({ component: () => <Outlet /> });
    const router = createRouter({
      routeTree: raiz.addChildren([
        createRoute({ getParentRoute: () => raiz, path: "/onboarding", component: () => <Onboarding aoConcluir={() => {}} dados={dados} /> }),
        createRoute({ getParentRoute: () => raiz, path: "/entrar", component: () => <p>tela entrar</p> }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/onboarding"] }),
    });
    render(<RouterProvider router={router} />);
    await passar(400);
    expect(tituloQr()).toBeInTheDocument();
    clicar("Sair da conta");
    await passar(400);
    expect(ordem).toEqual(["apagar:todos", "signOut"]);
    // o apagar do Sair leva o membro que sai (o servidor confere com a sessão)
    expect(apagarQrPendente).toHaveBeenCalledWith(undefined, DONO);
    expect(router.state.location.pathname).toBe("/entrar");
    expect(banco.registro).toBeNull();
    expect(window.localStorage.getItem(CHAVE_QR_PENDENTE_ANTIGA)).toBeNull();
  });

  it("o apagar que não responde não segura o Sair por mais de 2 s", async () => {
    apagarQrPendente.mockImplementation(() => new Promise(() => {}));
    const dados = criarDadosOnboardingMemoria({ dono: DONO, apagarQrPendente });
    const raiz = createRootRoute({ component: () => <Outlet /> });
    const router = createRouter({
      routeTree: raiz.addChildren([
        createRoute({ getParentRoute: () => raiz, path: "/onboarding", component: () => <Onboarding aoConcluir={() => {}} dados={dados} /> }),
        createRoute({ getParentRoute: () => raiz, path: "/entrar", component: () => <p>tela entrar</p> }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/onboarding"] }),
    });
    render(<RouterProvider router={router} />);
    await passar(400);
    clicar("Sair da conta");
    await passar(1500);
    expect(signOut).not.toHaveBeenCalled();
    await passar(700);
    expect(signOut).toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/entrar");
  });
});

describe("as funções de verdade estão ligadas", () => {
  it("o onboarding, a Configuração e a casca da plataforma ligam as funções do QR pendente", () => {
    for (const nome of ["lerQrPendente", "marcarQrPendente", "apagarQrPendente", "conexaoDaTentativa", "pedirQrRetomada", "salvarRetomada"] as const)
      expect(SERVIDOR_ONBOARDING[nome], nome).toBeTypeOf("function");
    for (const nome of [
      "lerQrPendente",
      "marcarQrPendente",
      "apagarQrPendente",
      "conexaoDaTentativa",
      "pedirQrEvolutionRetomada",
      "salvarEvolutionRetomada",
    ] as const)
      expect(SERVIDOR_CONFIGURACAO[nome], nome).toBeTypeOf("function");
    expect(servidorDaPlataforma.apagarQrPendente).toBeTypeOf("function");
  });
});

describe("a camada de dados do onboarding no banco", () => {
  const base = (): ServidorOnboarding => ({
    salvarConexao: vi.fn(),
    salvarChaveIA: vi.fn(),
    pedirQr: vi.fn(),
    listarVozes: vi.fn(),
    escolherVoz: vi.fn(),
    desconectarCelular: vi.fn(),
    usarChaveElevenLabs: vi.fn(),
  });
  const INICIO = "2026-11-30T18:00:00.000Z";
  const PENDENTE: QrPendente = {
    tentativa: "11111111-1111-4111-8111-111111111111",
    serverUrl: "https://evo.exemplo.com.br",
    instanceName: "nina",
    numero: "11 98765-4321",
  };

  function montarCamada(servidor: ServidorOnboarding) {
    const f = criarClienteFalso({ consulta: () => ({ data: null, error: null }) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    return { ...renderHook(() => useDadosOnboardingBanco(f.cliente, servidor), { wrapper }), queryClient, f };
  }

  it("o gravado espera a leitura do QR pendente do onboarding e o traz; a falha vale nenhum", async () => {
    vi.useRealTimers();
    const lerQrPendente = vi.fn(async () => ({ ok: true as const, pendente: PENDENTE }));
    const { result, queryClient } = montarCamada({ ...base(), lerQrPendente });
    await waitFor(() => expect(result.current.gravado.dados).toBeDefined());
    expect(result.current.gravado.dados?.qrPendente).toEqual(PENDENTE);
    expect(lerQrPendente).toHaveBeenCalledWith({ lugar: "onboarding" });
    queryClient.clear();

    const falha = montarCamada({ ...base(), lerQrPendente: vi.fn(async () => Promise.reject(new Error("rede"))) });
    await waitFor(() => expect(falha.result.current.gravado.dados).toBeDefined());
    expect(falha.result.current.gravado.dados?.qrPendente).toBeNull();
    expect(falha.result.current.gravado.erro).toBeNull();
    falha.queryClient.clear();

    const sem = montarCamada(base());
    await waitFor(() => expect(sem.result.current.gravado.dados).toBeDefined());
    expect(sem.result.current.gravado.dados?.qrPendente).toBeNull();
    sem.queryClient.clear();
  });

  it("marcar, apagar, pedir e salvar levam o lugar do onboarding; só o salvar que deu certo relê a conexão; sem as funções, marcar dá false e a retomada rejeita", async () => {
    vi.useRealTimers();
    const marcar = vi.fn(async () => ({ ok: true as const }));
    const apagar = vi.fn(async () => ({ ok: true as const, apagou: true }));
    const pedir = vi.fn(async () => ({ ok: true as const, conectado: false as const, qr: null, passkey: false }));
    const salvar = vi.fn(async () => SALVA);
    const { result, queryClient } = montarCamada({
      ...base(),
      marcarQrPendente: marcar,
      apagarQrPendente: apagar,
      pedirQrRetomada: pedir,
      salvarRetomada: salvar,
    });
    const espia = vi.spyOn(queryClient, "invalidateQueries");
    const { tentativa, ...resto } = PENDENTE;
    expect(await result.current.marcarQrPendente({ ...resto, tentativa, dono: DONO, iniciadaEm: INICIO })).toBe("gravada");
    expect(marcar).toHaveBeenCalledWith({ ...PENDENTE, dono: DONO, iniciadaEm: INICIO, lugar: "onboarding" });
    await result.current.apagarQrPendente(tentativa);
    expect(apagar).toHaveBeenLastCalledWith({ tentativa });
    await result.current.apagarQrPendente(undefined, DONO);
    expect(apagar).toHaveBeenLastCalledWith({ dono: DONO });
    // sem a tentativa e sem o membro, nada é pedido (o servidor não saberia de quem apagar)
    const pedidos = apagar.mock.calls.length;
    await result.current.apagarQrPendente();
    expect(apagar.mock.calls.length).toBe(pedidos);
    await result.current.pedirQrRetomada({ tentativa, pedir: "qr" });
    expect(pedir).toHaveBeenCalledWith({ tentativa, pedir: "qr", lugar: "onboarding" });
    // a gravação relê só o pendente; a conexão, só o salvar que deu certo
    expect(espia).toHaveBeenCalledWith({ queryKey: ["qr-pendente", "onboarding"] });
    expect(espia).not.toHaveBeenCalledWith({ queryKey: CHAVES.conexao });
    await result.current.salvarRetomada({ tentativa, numero: "11 9" });
    expect(salvar).toHaveBeenCalledWith({ tentativa, numero: "11 9", lugar: "onboarding" });
    expect(espia).toHaveBeenCalledWith({ queryKey: CHAVES.conexao });
    queryClient.clear();

    const sem = montarCamada(base());
    expect(await sem.result.current.marcarQrPendente({ ...resto, tentativa, dono: DONO, iniciadaEm: INICIO })).toBe("recusada");
    await expect(sem.result.current.apagarQrPendente(tentativa)).resolves.toBeUndefined();
    await expect(sem.result.current.pedirQrRetomada({ tentativa, pedir: "qr" })).rejects.toThrow(/pedirQrRetomada/);
    sem.queryClient.clear();
  });

  it("o marcar e o apagar nunca rejeitam: recusada, obsoleta e a falha no caminho viram recusada e incerta; o recusado (sem_acesso) relê o Eu", async () => {
    vi.useRealTimers();
    const marcar = vi.fn<NonNullable<ServidorOnboarding["marcarQrPendente"]>>();
    const { result, queryClient } = montarCamada({
      ...base(),
      marcarQrPendente: marcar,
      apagarQrPendente: vi.fn(async () => Promise.reject(new Error("rede"))),
    });
    const espia = vi.spyOn(queryClient, "invalidateQueries");
    const { tentativa, ...resto } = PENDENTE;
    const pedido = { ...resto, tentativa, dono: DONO, iniciadaEm: INICIO };
    marcar.mockResolvedValueOnce({ ok: false, erro: "sem_acesso" });
    expect(await result.current.marcarQrPendente(pedido)).toBe("recusada");
    expect(espia).toHaveBeenCalledWith({ queryKey: CHAVES.eu });
    marcar.mockResolvedValueOnce({ ok: false, erro: "dados_invalidos" });
    expect(await result.current.marcarQrPendente(pedido)).toBe("recusada");
    // o erro_ao_gravar pode ter gravado (a resposta do banco se perdeu)
    marcar.mockResolvedValueOnce({ ok: false, erro: "erro_ao_gravar" });
    expect(await result.current.marcarQrPendente(pedido)).toBe("incerta");
    // uma tentativa mais nova tem o lugar: esta pode não existir, mas a outra existe
    marcar.mockResolvedValueOnce({ ok: false, erro: "obsoleta" });
    expect(await result.current.marcarQrPendente(pedido)).toBe("incerta");
    // a chamada falhou no caminho: pode ter gravado
    marcar.mockRejectedValueOnce(new Error("rede"));
    expect(await result.current.marcarQrPendente(pedido)).toBe("incerta");
    await expect(result.current.apagarQrPendente()).resolves.toBeUndefined();
    queryClient.clear();
  });

  it("a leitura guardada do pendente é esquecida no apagar e no salvar da retomada (uma montagem nova não reabre o QR)", async () => {
    vi.useRealTimers();
    const lerQrPendente = vi.fn(async () => ({ ok: true as const, pendente: PENDENTE }));
    const { result, queryClient } = montarCamada({
      ...base(),
      lerQrPendente,
      apagarQrPendente: vi.fn(async () => ({ ok: true as const, apagou: true })),
      salvarRetomada: vi.fn(async () => SALVA),
    });
    await waitFor(() => expect(result.current.gravado.dados?.qrPendente).toEqual(PENDENTE));
    await act(async () => {
      await result.current.apagarQrPendente(PENDENTE.tentativa);
    });
    await waitFor(() => expect(result.current.gravado.dados?.qrPendente).toBeNull());
    queryClient.setQueriesData({ queryKey: ["qr-pendente", "onboarding"] }, PENDENTE);
    await waitFor(() => expect(result.current.gravado.dados?.qrPendente).toEqual(PENDENTE));
    await act(async () => {
      await result.current.salvarRetomada({ tentativa: PENDENTE.tentativa, numero: "11 9" });
    });
    await waitFor(() => expect(result.current.gravado.dados?.qrPendente).toBeNull());
    queryClient.clear();
  });

  it("a etapa espera uma leitura nova do pendente a cada montagem (nunca a guardada de antes), e a leitura é de cada membro", async () => {
    vi.useRealTimers();
    const OUTRO_PENDENTE = { ...PENDENTE, tentativa: "22222222-2222-4222-8222-222222222222" };
    let devolver: QrPendente | null = PENDENTE;
    let soltar: (() => void) | null = null;
    const lerQrPendente = vi.fn(async () => {
      const valor = devolver;
      if (soltar === null) return { ok: true as const, pendente: valor };
      await new Promise<void>((ok) => (soltar = ok));
      return { ok: true as const, pendente: valor };
    });
    const f = criarClienteFalso({ consulta: () => ({ data: null, error: null }) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(CHAVES.eu, { id: "m-1", user_id: "u-1" });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    const servidor = { ...base(), lerQrPendente };
    const primeira = renderHook(() => useDadosOnboardingBanco(f.cliente, servidor), { wrapper });
    await waitFor(() => expect(primeira.result.current.gravado.dados?.qrPendente).toEqual(PENDENTE));
    primeira.unmount();
    // outro aparelho começou outra tentativa: a montagem nova não abre com a guardada
    devolver = OUTRO_PENDENTE;
    soltar = () => {};
    const segunda = renderHook(() => useDadosOnboardingBanco(f.cliente, servidor), { wrapper });
    await waitFor(() => expect(lerQrPendente).toHaveBeenCalledTimes(2));
    expect(segunda.result.current.gravado.dados).toBeUndefined();
    expect(segunda.result.current.gravado.carregando).toBe(true);
    await act(async () => (soltar as () => void)());
    await waitFor(() => expect(segunda.result.current.gravado.dados?.qrPendente).toEqual(OUTRO_PENDENTE));
    // a leitura é do membro e da montagem: a chave leva o Eu, e a da montagem de antes já saiu
    const chaves = queryClient.getQueriesData({ queryKey: ["qr-pendente", "onboarding"] }).map(([chave]) => chave);
    expect(chaves).toHaveLength(1);
    expect(chaves[0]![2]).toBe("m-1");
    segunda.unmount();
    queryClient.clear();
  });

  it("a montagem nova não aproveita a leitura que a anterior deixou no ar: lê de novo e espera a sua", async () => {
    vi.useRealTimers();
    const NOVO = { ...PENDENTE, tentativa: "44444444-4444-4444-8444-444444444444" };
    let soltarVelha: () => void = () => {};
    let primeiraLeitura = true;
    const lerQrPendente = vi.fn(async () => {
      if (primeiraLeitura) {
        primeiraLeitura = false;
        // a leitura da montagem que vai sair: fica no ar e responde a tentativa velha
        await new Promise<void>((ok) => (soltarVelha = ok));
        return { ok: true as const, pendente: PENDENTE };
      }
      return { ok: true as const, pendente: NOVO };
    });
    const f = criarClienteFalso({ consulta: () => ({ data: null, error: null }) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(CHAVES.eu, { id: "m-1", user_id: "u-1" });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    const servidor = { ...base(), lerQrPendente };
    const primeira = renderHook(() => useDadosOnboardingBanco(f.cliente, servidor), { wrapper });
    await waitFor(() => expect(lerQrPendente).toHaveBeenCalledTimes(1));
    primeira.unmount();
    const segunda = renderHook(() => useDadosOnboardingBanco(f.cliente, servidor), { wrapper });
    await waitFor(() => expect(segunda.result.current.gravado.dados?.qrPendente).toEqual(NOVO));
    expect(lerQrPendente).toHaveBeenCalledTimes(2);
    // a velha responde agora: não muda nada
    await act(async () => soltarVelha());
    await new Promise((ok) => setTimeout(ok, 20));
    expect(segunda.result.current.gravado.dados?.qrPendente).toEqual(NOVO);
    segunda.unmount();
    queryClient.clear();
  });

  it("o apagar atrasado de uma tentativa velha, no meio da leitura nova, não abre o onboarding antes de ela terminar", async () => {
    vi.useRealTimers();
    const NOVO = { ...PENDENTE, tentativa: "33333333-3333-4333-8333-333333333333" };
    let devolver: QrPendente | null = PENDENTE;
    let segurar = false;
    let soltar: () => void = () => {};
    const lerQrPendente = vi.fn(async () => {
      const valor = devolver;
      if (segurar) await new Promise<void>((ok) => (soltar = ok));
      return { ok: true as const, pendente: valor };
    });
    const f = criarClienteFalso({ consulta: () => ({ data: null, error: null }) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(CHAVES.eu, { id: "m-1", user_id: "u-1" });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    const servidor = { ...base(), lerQrPendente, apagarQrPendente: vi.fn(async () => ({ ok: true as const, apagou: true })) };
    const primeira = renderHook(() => useDadosOnboardingBanco(f.cliente, servidor), { wrapper });
    await waitFor(() => expect(primeira.result.current.gravado.dados?.qrPendente).toEqual(PENDENTE));
    const acoesVelhas = primeira.result.current;
    primeira.unmount();
    // a montagem nova lê de novo (outro aparelho começou outra tentativa)
    devolver = NOVO;
    segurar = true;
    const segunda = renderHook(() => useDadosOnboardingBanco(f.cliente, servidor), { wrapper });
    await waitFor(() => expect(lerQrPendente).toHaveBeenCalledTimes(2));
    // o apagar da tentativa velha chega no meio da leitura
    await act(async () => {
      await acoesVelhas.apagarQrPendente(PENDENTE.tentativa);
    });
    await new Promise((ok) => setTimeout(ok, 50));
    expect(segunda.result.current.gravado.dados).toBeUndefined();
    expect(segunda.result.current.gravado.carregando).toBe(true);
    await act(async () => soltar());
    await waitFor(() => expect(segunda.result.current.gravado.dados?.qrPendente).toEqual(NOVO));
    // o apagar de outra tentativa não esquece a leitura desta
    await act(async () => {
      await segunda.result.current.apagarQrPendente(PENDENTE.tentativa);
    });
    await new Promise((ok) => setTimeout(ok, 20));
    expect(segunda.result.current.gravado.dados?.qrPendente).toEqual(NOVO);
    segunda.unmount();
    queryClient.clear();
  });

  it("o membro é o Eu em cache; a conferência do sem_pendente vai ao servidor (a falha e a função ausente rejeitam)", async () => {
    vi.useRealTimers();
    const conferir = vi.fn<NonNullable<ServidorOnboarding["conexaoDaTentativa"]>>();
    const f = criarClienteFalso({ consulta: () => ({ data: null, error: null }) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(CHAVES.eu, { id: "m-1", user_id: "u-1" });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    const { result } = renderHook(() => useDadosOnboardingBanco(f.cliente, { ...base(), conexaoDaTentativa: conferir }), { wrapper });
    await waitFor(() => expect(result.current.gravado.dados).toBeDefined());
    expect(result.current.membro.emCache()).toBe("m-1");
    const pedido = { serverUrl: PENDENTE.serverUrl, instanceName: "nina" };
    conferir.mockResolvedValueOnce({ ok: true, conexao: { id: "c1", nome: "+55 11 98765-4321" } });
    expect(await result.current.conexaoDaTentativa(pedido)).toEqual({ id: "c1", nome: "+55 11 98765-4321" });
    expect(conferir).toHaveBeenCalledWith(pedido);
    conferir.mockResolvedValueOnce({ ok: true, conexao: null });
    expect(await result.current.conexaoDaTentativa(pedido)).toBeNull();
    conferir.mockResolvedValueOnce({ ok: false, erro: "erro_ao_ler" });
    await expect(result.current.conexaoDaTentativa(pedido)).rejects.toThrow();
    queryClient.clear();
    const sem = montarCamada(base());
    await expect(sem.result.current.conexaoDaTentativa(pedido)).rejects.toThrow(/conexaoDaTentativa/);
    sem.queryClient.clear();
  });
});
