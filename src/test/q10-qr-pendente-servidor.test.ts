import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AdaptadorGateway } from "@/features/mensageria/nucleo/tipos";
import type { Fetch } from "@/features/servidor/http";
import type { LugarQr, QrPendente } from "@/features/servidor/qr-pendente";

// Q10: o QR da Evolution pendente no banco (spec-qr-whatsapp, seção 10), no servidor. A tela que
// colou a chave grava o registro (só o que não é segredo); qualquer aba ou aparelho do mesmo admin
// retoma: o servidor lê o registro do membro da sessão, refaz o token da instância
// (token-evolution.server) e pede o QR ou salva com ele. A retomada manda só o lugar e a tentativa,
// e não há desconectar por ela. O desconectar sozinho da tela que colou a chave só sai se o registro
// ainda é da tentativa dela. O fetch, a tabela e a conexão são falsos: nada vai à rede nem ao banco.

type Linha = QrPendente & { lugar: LugarQr };

const dubles = vi.hoisted(() => ({
  conexaoAtiva: vi.fn(),
  gravarConexao: vi.fn(),
  lerParametrosPorExterno: vi.fn(),
  adaptadorDe: vi.fn(),
  real: null as null | ((g: string) => AdaptadorGateway | null),
  /** a tabela qr_pendentes de mentira: uma linha por membro */
  linhas: new Map<string, Linha>(),
  falhaLer: false,
  falhaGravar: false,
  falhaApagar: false,
  /** a próxima gravação perde para uma tentativa mais nova */
  obsoleta: false,
  /** o que a conferência do sem_pendente acha */
  conexaoDaInstancia: null as null | { id: string; nome: string },
  falhaConexao: false,
  rpcAdmin: vi.fn(),
  /** a leitura de conexoes pelo supabaseAdmin (o módulo de verdade) */
  conexaoAtivaAdmin: { data: null as unknown, error: null as unknown },
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: (...a: unknown[]) => dubles.rpcAdmin(...a),
    from: () => {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => dubles.conexaoAtivaAdmin };
      return q;
    },
  },
}));
vi.mock("@/features/mensageria/qr-pendente.server", () => ({
  gravarRegistroQr: vi.fn(async (membro: string, lugar: LugarQr, p: QrPendente & { iniciadaEm: string }) => {
    if (dubles.falhaGravar) throw new Error("erro_ao_gravar");
    if (dubles.obsoleta) return "obsoleta";
    const { iniciadaEm: _inicio, ...resto } = p;
    dubles.linhas.set(membro, { ...resto, lugar });
    return "gravada";
  }),
  conexaoAtivaDaInstancia: vi.fn(async () => {
    if (dubles.falhaConexao) throw new Error("erro_ao_ler");
    return dubles.conexaoDaInstancia;
  }),
  lerRegistroQr: vi.fn(async (membro: string, lugar: LugarQr | null) => {
    if (dubles.falhaLer) throw new Error("erro_ao_ler");
    const r = dubles.linhas.get(membro);
    return r && (lugar === null || r.lugar === lugar) ? { ...r } : null;
  }),
  apagarRegistroQr: vi.fn(async (membro: string, tentativa?: string | null) => {
    if (dubles.falhaApagar) throw new Error("erro_ao_gravar");
    const r = dubles.linhas.get(membro);
    if (!r || (tentativa && r.tentativa !== tentativa)) return false;
    dubles.linhas.delete(membro);
    return true;
  }),
}));
vi.mock("@/features/mensageria/nucleo/conexoes.server", () => ({
  gravarConexao: dubles.gravarConexao,
  gravarChaveIA: vi.fn(),
  carregarConexao: vi.fn(),
  conexaoAtiva: dubles.conexaoAtiva,
  lerParametrosPorExterno: dubles.lerParametrosPorExterno,
  confirmarGerados: vi.fn(async () => {}),
}));
// o endereço do motor na edge, que o salvar registra antes de tudo (spec, §3)
vi.mock("@/features/mensageria/nucleo/motor.server", async (original) => ({
  ...(await original<typeof import("@/features/mensageria/nucleo/motor.server")>()),
  garantirEnderecoEdge: vi.fn(async () => true),
}));
vi.mock("@/features/mensageria/gateways", async (original) => {
  const real = await original<typeof import("@/features/mensageria/gateways")>();
  dubles.real = real.adaptadorDe;
  return { ...real, adaptadorDe: dubles.adaptadorDe };
});

import type { ClienteUsuario, ContextoUsuario } from "@/features/mensageria/configuracao.server";
import { tokenDaInstanciaEvolution } from "@/features/mensageria/nucleo/token-evolution.server";
import * as funcoesQr from "@/features/mensageria/qr.functions";
import {
  lerEntradaApagarQrPendente,
  lerEntradaConexaoDaTentativa,
  lerEntradaDesconectarCelular,
  lerEntradaLerQrPendente,
  lerEntradaMarcarQrPendente,
  lerEntradaPedirQrRetomada,
  lerEntradaSalvarRetomada,
} from "@/features/mensageria/qr.functions";
import {
  MENSAGEM_SEM_CHAVE_AQUI,
  apagarQrPendenteLogica,
  conexaoDaTentativaLogica,
  desconectarCelularConexaoLogica,
  lerQrPendenteLogica,
  marcarQrPendenteLogica,
  pedirQrRetomadaLogica,
  salvarRetomadaLogica,
} from "@/features/mensageria/qr.server";
import { lerQrPendenteDe, novaTentativa } from "@/features/servidor/qr-pendente";

const SERVIDOR = "https://evolution.suaempresa.com.br";
const CHAVE_SERVICO = "service-role-de-teste-q10-0123456789abcdef";
const BASE64_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PNG = `data:image/png;base64,${BASE64_PNG}`;
const MEMBRO = "9d1c7a20-0000-4000-8000-000000000001";
const OUTRO_MEMBRO = "9d1c7a20-0000-4000-8000-000000000002";
const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const INICIO = "2026-11-30T18:00:00.000Z";

type Chamada = { url: string; init: RequestInit };
type Resposta = { status: number; corpo?: unknown } | "rede";

function fetchFalso(...respostas: Resposta[]): { fetch: Fetch; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  let i = 0;
  const fetch: Fetch = async (url, init) => {
    chamadas.push({ url, init: init ?? {} });
    const r = respostas[Math.min(i, respostas.length - 1)];
    i += 1;
    if (!r) throw new Error("sem resposta configurada");
    if (r === "rede") throw new TypeError(`fetch failed ${url}`);
    const texto =
      r.corpo === undefined ? "" : typeof r.corpo === "string" ? r.corpo : JSON.stringify(r.corpo);
    return { status: r.status, text: async () => texto } as unknown as Response;
  };
  return { fetch, chamadas };
}

const apikey = (c: Chamada) => (c.init.headers as Record<string, string>)["apikey"];

const FECHADA: Resposta = { status: 200, corpo: { instance: { instanceName: "nina", state: "close" } } };
const ABERTA: Resposta = { status: 200, corpo: { instance: { instanceName: "nina", state: "open" } } };
const QR: Resposta = { status: 200, corpo: { pairingCode: null, code: "2@abc", base64: PNG, count: 1 } };
const RECUSADA: Resposta = {
  status: 401,
  corpo: { status: 401, error: "Unauthorized", response: { message: "Unauthorized" } },
};
/** O fetchInstances sem o dono (o número fica o digitado; seção 8). */
const SEM_DONO: Resposta = { status: 200, corpo: [] };
const SAIU: Resposta = { status: 200, corpo: { status: "SUCCESS" } };

function contexto(o: { admin?: boolean; membro?: string } = {}) {
  const { admin = true, membro = MEMBRO } = o;
  const rpc = vi.fn(async () => ({ data: admin, error: null }));
  const consulta = {
    select: () => consulta,
    eq: () => consulta,
    maybeSingle: async () => ({ data: { id: membro }, error: null }),
  };
  const supabase = { rpc, from: vi.fn(() => consulta) } as unknown as ClienteUsuario;
  const ctx: ContextoUsuario = { supabase, userId: "00000000-0000-4000-8000-000000000001" };
  return { ctx, rpc };
}

/** O registro que a tela que colou a chave gravou (no membro da sessão, por padrão). */
function registro(o: Partial<Linha> & { membro?: string } = {}) {
  const { membro = MEMBRO, ...resto } = o;
  dubles.linhas.set(membro, {
    tentativa: T1,
    lugar: "onboarding",
    serverUrl: SERVIDOR,
    instanceName: "nina",
    numero: "11 98765-4321",
    ...resto,
  });
}

let envAntes: string | undefined;
beforeEach(() => {
  envAntes = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  process.env["SUPABASE_SERVICE_ROLE_KEY"] = CHAVE_SERVICO;
  vi.clearAllMocks();
  dubles.linhas.clear();
  dubles.falhaLer = false;
  dubles.falhaGravar = false;
  dubles.falhaApagar = false;
  dubles.obsoleta = false;
  dubles.conexaoDaInstancia = null;
  dubles.falhaConexao = false;
  dubles.conexaoAtivaAdmin = { data: null, error: null };
  dubles.conexaoAtiva.mockResolvedValue(null);
  dubles.lerParametrosPorExterno.mockResolvedValue(null);
  const configurarWebhook = vi.fn(async () => {});
  dubles.adaptadorDe.mockImplementation((g: string) => {
    const real = dubles.real?.(g) ?? null;
    return real ? { ...real, configurarWebhook } : null;
  });
  dubles.gravarConexao.mockResolvedValue({ id: "c0ffee00-0000-4000-8000-0000000000aa" });
});
afterEach(() => {
  if (envAntes === undefined) delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
  else process.env["SUPABASE_SERVICE_ROLE_KEY"] = envAntes;
});

/* ---------- entradas ---------- */

describe("as entradas só aceitam o que não é segredo", () => {
  it("pedir da retomada: lugar, tentativa e pedir; nunca o endereço, o nome nem a chave", () => {
    expect(lerEntradaPedirQrRetomada({ lugar: "troca", tentativa: T1, pedir: "qr" })).toEqual({
      lugar: "troca",
      tentativa: T1,
      pedir: "qr",
    });
    for (const ruim of [
      null,
      [],
      "x",
      { lugar: "troca", tentativa: T1 },
      { lugar: "troca", tentativa: T1, pedir: "outro" },
      { lugar: "conserto", tentativa: T1, pedir: "qr" },
      { lugar: "troca", tentativa: "t-1", pedir: "qr" },
      { lugar: "troca", pedir: "qr" },
      // o endereço e o nome saem do registro, nunca do pedido; a chave nunca é aceita por aqui
      { lugar: "troca", tentativa: T1, pedir: "qr", serverUrl: SERVIDOR },
      { lugar: "troca", tentativa: T1, pedir: "qr", instanceName: "nina" },
      { lugar: "troca", tentativa: T1, pedir: "qr", apiKey: "chave" },
      { lugar: "troca", tentativa: T1, pedir: "qr", gateway: "evolution" },
    ]) {
      expect(() => lerEntradaPedirQrRetomada(ruim)).toThrow(/Pedido inválido/);
    }
  });

  it("salvar da retomada: lugar, tentativa e número (até 40); nada mais", () => {
    expect(lerEntradaSalvarRetomada({ lugar: "onboarding", tentativa: T1, numero: "11 98765-4321" })).toEqual({
      lugar: "onboarding",
      tentativa: T1,
      numero: "11 98765-4321",
    });
    for (const ruim of [
      { lugar: "onboarding", tentativa: T1, numero: "1".repeat(41) },
      { lugar: "onboarding", tentativa: T1, numero: "11", apiKey: "x" },
      { lugar: "onboarding", tentativa: T1, numero: "11", serverUrl: SERVIDOR },
      { lugar: "onboarding", numero: "11" },
    ]) {
      expect(() => lerEntradaSalvarRetomada(ruim)).toThrow(/Pedido inválido/);
    }
  });

  it("marcar: lugar, dono, tentativa, início, endereço, nome e número; os ids são uuid, o início uma data; sem a chave", () => {
    const certo = {
      lugar: "troca",
      dono: MEMBRO,
      tentativa: T1,
      iniciadaEm: INICIO,
      serverUrl: SERVIDOR,
      instanceName: "",
      numero: "11 98765-4321",
    };
    expect(lerEntradaMarcarQrPendente(certo)).toEqual(certo);
    for (const ruim of [
      { ...certo, apiKey: "segredo" },
      { ...certo, dono: "membro-a" },
      { ...certo, tentativa: "x" },
      { ...certo, lugar: "conserto" },
      { ...certo, serverUrl: "h".repeat(2001) },
      { ...certo, instanceName: "n".repeat(101) },
      { ...certo, numero: 5 },
      { ...certo, iniciadaEm: "ontem" },
      { ...certo, iniciadaEm: 5 },
      { ...certo, iniciadaEm: undefined },
    ]) {
      expect(() => lerEntradaMarcarQrPendente(ruim)).toThrow(/Pedido inválido/);
    }
  });

  it("a conferência do sem_pendente: só o endereço e o nome que a tela já tinha", () => {
    expect(lerEntradaConexaoDaTentativa({ serverUrl: SERVIDOR, instanceName: "nina" })).toEqual({
      serverUrl: SERVIDOR,
      instanceName: "nina",
    });
    expect(() => lerEntradaConexaoDaTentativa({ serverUrl: SERVIDOR, instanceName: "nina", apiKey: "x" })).toThrow(
      /Pedido inválido/,
    );
    expect(() => lerEntradaConexaoDaTentativa({ serverUrl: "h".repeat(2001) })).toThrow(/Pedido inválido/);
  });

  it("apagar: a tentativa ou nada (o Sair); ler: só o lugar", () => {
    expect(lerEntradaApagarQrPendente({ tentativa: T1 })).toEqual({ tentativa: T1 });
    expect(lerEntradaApagarQrPendente({ dono: MEMBRO })).toEqual({ dono: MEMBRO });
    // um dos dois, sempre: sem nada, o Sair apagaria o registro de quem estivesse na sessão
    for (const ruim of [{}, undefined, { tentativa: T1, dono: MEMBRO }, { tentativa: "x" }, { dono: "m" }, { membro: MEMBRO }])
      expect(() => lerEntradaApagarQrPendente(ruim)).toThrow(/Pedido inválido/);
    expect(lerEntradaLerQrPendente({ lugar: "onboarding" })).toEqual({ lugar: "onboarding" });
    expect(() => lerEntradaLerQrPendente({ lugar: "onboarding", membro: MEMBRO })).toThrow(/Pedido inválido/);
    expect(() => lerEntradaLerQrPendente({})).toThrow(/Pedido inválido/);
  });

  it("o desconectarCelular aceita a tentativa (uuid) e nada mais além do gateway e dos campos", () => {
    const campos = { serverUrl: SERVIDOR, instanceName: "nina", apiKey: "k" };
    expect(lerEntradaDesconectarCelular({ gateway: "evolution", campos })).toEqual({ gateway: "evolution", campos });
    expect(lerEntradaDesconectarCelular({ gateway: "evolution", campos, tentativa: T1 })).toEqual({
      gateway: "evolution",
      campos,
      tentativa: T1,
    });
    expect(() => lerEntradaDesconectarCelular({ gateway: "evolution", campos, tentativa: "t" })).toThrow(
      /Pedido inválido/,
    );
    expect(() => lerEntradaDesconectarCelular({ gateway: "evolution", campos, jaConectada: true })).toThrow(
      /Pedido inválido/,
    );
  });

  it("o erro não leva nenhum valor da entrada", () => {
    try {
      lerEntradaMarcarQrPendente({
        lugar: "troca",
        dono: MEMBRO,
        tentativa: T1,
        iniciadaEm: INICIO,
        serverUrl: `${SERVIDOR}/${"segredo".repeat(400)}`,
        instanceName: "",
        numero: "1",
      });
      expect.unreachable();
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("segredo");
    }
  });

  it("as funções do QR pendente: ler, marcar, apagar, pedir e salvar; nenhuma desconecta pela retomada", () => {
    expect(
      Object.keys(funcoesQr)
        .filter((n) => /retomada|pendente/i.test(n))
        .sort(),
    ).toEqual([
      "apagarQrPendente",
      "lerEntradaApagarQrPendente",
      "lerEntradaLerQrPendente",
      "lerEntradaMarcarQrPendente",
      "lerEntradaPedirQrRetomada",
      "lerEntradaSalvarRetomada",
      "lerQrPendente",
      "marcarQrPendente",
      "pedirQrEvolutionRetomada",
      "salvarEvolutionRetomada",
    ]);
  });

  it("a tentativa nova é um uuid v4, e a leitura copia só os campos permitidos", () => {
    const a = novaTentativa();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(novaTentativa()).not.toBe(a);
    const sem = globalThis.crypto.randomUUID;
    try {
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
      expect(novaTentativa()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: sem, configurable: true });
    }
    expect(
      lerQrPendenteDe({ tentativa: T1.toUpperCase(), serverUrl: SERVIDOR, instanceName: "nina", numero: "1", apiKey: "x" }),
    ).toEqual({ tentativa: T1, serverUrl: SERVIDOR, instanceName: "nina", numero: "1" });
    expect(lerQrPendenteDe({ tentativa: "t", serverUrl: SERVIDOR, instanceName: "nina", numero: "1" })).toBeNull();
    expect(lerQrPendenteDe(null)).toBeNull();
  });
});

/* ---------- gravar, ler e apagar ---------- */

describe("marcar, ler e apagar o registro", () => {
  it("marcar: só admin, e só o membro da sessão (outra conta não herda a tentativa)", async () => {
    const entrada = { lugar: "onboarding" as const, dono: MEMBRO, tentativa: T1, iniciadaEm: INICIO, serverUrl: SERVIDOR, instanceName: "", numero: "11 9" };
    expect(await marcarQrPendenteLogica(contexto({ admin: false }).ctx, entrada)).toEqual({ ok: false, erro: "sem_acesso" });
    expect(await marcarQrPendenteLogica(contexto({ membro: OUTRO_MEMBRO }).ctx, entrada)).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
    expect(dubles.linhas.size).toBe(0);
  });

  it("marcar: fica a base do servidor, o nome efetivo, o número sem espaço nas pontas e a tentativa", async () => {
    const r = await marcarQrPendenteLogica(contexto().ctx, {
      lugar: "troca",
      dono: MEMBRO,
      tentativa: T1.toUpperCase(),
      iniciadaEm: INICIO,
      serverUrl: `${SERVIDOR}/?x=1#y`,
      instanceName: "",
      numero: "  11 98765-4321 ",
    });
    expect(r).toEqual({ ok: true });
    expect(dubles.linhas.get(MEMBRO)).toEqual({
      tentativa: T1,
      lugar: "troca",
      serverUrl: SERVIDOR,
      instanceName: "nina",
      numero: "11 98765-4321",
    });
  });

  it("marcar: o endereço passa pela regra de sempre, e o número vazio não serve; nada é gravado", async () => {
    for (const url of ["http://evo.exemplo.com", "https://localhost:8080", "https://10.0.0.5", "https://u:s@evo.exemplo.com", ""]) {
      expect(
        await marcarQrPendenteLogica(contexto().ctx, {
          lugar: "troca",
          dono: MEMBRO,
          tentativa: T1,
          iniciadaEm: INICIO,
          serverUrl: url,
          instanceName: "",
          numero: "11 9",
        }),
      ).toEqual({ ok: false, erro: "dados_invalidos" });
    }
    expect(
      await marcarQrPendenteLogica(contexto().ctx, {
        lugar: "troca",
        dono: MEMBRO,
        tentativa: T1,
        iniciadaEm: INICIO,
        serverUrl: SERVIDOR,
        instanceName: "",
        numero: "   ",
      }),
    ).toEqual({ ok: false, erro: "dados_invalidos" });
    expect(dubles.linhas.size).toBe(0);
    dubles.falhaGravar = true;
    expect(
      await marcarQrPendenteLogica(contexto().ctx, {
        lugar: "troca",
        dono: MEMBRO,
        tentativa: T1,
        iniciadaEm: INICIO,
        serverUrl: SERVIDOR,
        instanceName: "",
        numero: "11 9",
      }),
    ).toEqual({ ok: false, erro: "erro_ao_gravar" });
  });

  it("marcar: o início vai ao banco; a tentativa mais nova no lugar dá 'obsoleta'; a data que não serve vira o agora", async () => {
    const { gravarRegistroQr } = await import("@/features/mensageria/qr-pendente.server");
    const entrada = { lugar: "troca" as const, dono: MEMBRO, tentativa: T1, iniciadaEm: INICIO, serverUrl: SERVIDOR, instanceName: "", numero: "11 9" };
    expect(await marcarQrPendenteLogica(contexto().ctx, entrada)).toEqual({ ok: true });
    expect(vi.mocked(gravarRegistroQr).mock.calls.at(-1)![2]).toMatchObject({ iniciadaEm: INICIO });
    dubles.obsoleta = true;
    expect(await marcarQrPendenteLogica(contexto().ctx, { ...entrada, tentativa: T2 })).toEqual({ ok: false, erro: "obsoleta" });
    dubles.obsoleta = false;
    const antes = Date.now();
    await marcarQrPendenteLogica(contexto().ctx, { ...entrada, iniciadaEm: "x" });
    const usado = Date.parse((vi.mocked(gravarRegistroQr).mock.calls.at(-1)![2] as { iniciadaEm: string }).iniciadaEm);
    expect(usado).toBeGreaterThanOrEqual(antes - 1000);
  });

  it("a conferência do sem_pendente: só admin; a conexão desta instância, ou nada; a falha vira erro_ao_ler", async () => {
    expect(await conexaoDaTentativaLogica(contexto({ admin: false }).ctx, { serverUrl: SERVIDOR, instanceName: "nina" })).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
    expect(await conexaoDaTentativaLogica(contexto().ctx, { serverUrl: SERVIDOR, instanceName: "" })).toEqual({ ok: true, conexao: null });
    dubles.conexaoDaInstancia = { id: "cx-9", nome: "+55 11 98765-4321" };
    expect(await conexaoDaTentativaLogica(contexto().ctx, { serverUrl: SERVIDOR, instanceName: "nina" })).toEqual({
      ok: true,
      conexao: { id: "cx-9", nome: "+55 11 98765-4321" },
    });
    const { conexaoAtivaDaInstancia } = await import("@/features/mensageria/qr-pendente.server");
    // o nome vazio vira a "nina", como em toda a Evolution
    expect(vi.mocked(conexaoAtivaDaInstancia).mock.calls[0]).toEqual([SERVIDOR, "nina"]);
    dubles.falhaConexao = true;
    expect(await conexaoDaTentativaLogica(contexto().ctx, { serverUrl: SERVIDOR, instanceName: "nina" })).toEqual({
      ok: false,
      erro: "erro_ao_ler",
    });
  });

  it("ler: o registro do membro naquele lugar, sem o lugar na resposta; outro lugar ou outro membro, nada", async () => {
    registro({ lugar: "troca" });
    registro({ membro: OUTRO_MEMBRO, lugar: "onboarding", tentativa: T2 });
    expect(await lerQrPendenteLogica(contexto().ctx, { lugar: "troca" })).toEqual({
      ok: true,
      pendente: { tentativa: T1, serverUrl: SERVIDOR, instanceName: "nina", numero: "11 98765-4321" },
    });
    expect(await lerQrPendenteLogica(contexto().ctx, { lugar: "onboarding" })).toEqual({ ok: true, pendente: null });
    expect(await lerQrPendenteLogica(contexto({ admin: false }).ctx, { lugar: "troca" })).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
    dubles.falhaLer = true;
    expect(await lerQrPendenteLogica(contexto().ctx, { lugar: "troca" })).toEqual({ ok: false, erro: "erro_ao_ler" });
  });

  it("apagar: a tentativa dada (a de outra fica), ou a do membro que sai (o dono); a falha vira erro_ao_gravar", async () => {
    registro();
    expect(await apagarQrPendenteLogica(contexto().ctx, { tentativa: T2 })).toEqual({ ok: true, apagou: false });
    expect(dubles.linhas.has(MEMBRO)).toBe(true);
    expect(await apagarQrPendenteLogica(contexto().ctx, { tentativa: T1 })).toEqual({ ok: true, apagou: true });
    registro();
    expect(await apagarQrPendenteLogica(contexto().ctx, { dono: MEMBRO })).toEqual({ ok: true, apagou: true });
    expect(await apagarQrPendenteLogica(contexto({ admin: false }).ctx, { dono: MEMBRO })).toEqual({ ok: false, erro: "sem_acesso" });
    dubles.falhaApagar = true;
    expect(await apagarQrPendenteLogica(contexto().ctx, { dono: MEMBRO })).toEqual({ ok: false, erro: "erro_ao_gravar" });
  });

  it("o Sair de uma conta não apaga o registro de outra que entrou no meio (a sessão já é dela)", async () => {
    registro({ membro: OUTRO_MEMBRO });
    // quem saiu foi o MEMBRO; a sessão agora é do OUTRO_MEMBRO
    expect(await apagarQrPendenteLogica(contexto({ membro: OUTRO_MEMBRO }).ctx, { dono: MEMBRO })).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
    expect(dubles.linhas.has(OUTRO_MEMBRO)).toBe(true);
  });
});

/* ---------- o QR da retomada ---------- */

describe("pedirQrRetomadaLogica", () => {
  it("sem admin: sem_acesso, sem ler o registro nem chamar a Evolution", async () => {
    registro();
    const { fetch, chamadas } = fetchFalso(FECHADA, QR);
    expect(
      await pedirQrRetomadaLogica(contexto({ admin: false }).ctx, { lugar: "onboarding", tentativa: T1, pedir: "qr" }, { fetch }),
    ).toEqual({ ok: false, erro: "sem_acesso" });
    expect(chamadas).toHaveLength(0);
  });

  it("sem o registro daquela tentativa (outra tentativa, outro lugar, outro membro, ou nenhum): sem_pendente, sem chamar nada", async () => {
    const pedir = (lugar: LugarQr, tentativa = T1) =>
      pedirQrRetomadaLogica(contexto().ctx, { lugar, tentativa, pedir: "qr" }, { fetch: fetchFalso(QR).fetch });
    expect(await pedir("onboarding")).toEqual({ ok: false, erro: "sem_pendente" });
    registro({ membro: OUTRO_MEMBRO });
    expect(await pedir("onboarding")).toEqual({ ok: false, erro: "sem_pendente" });
    registro({ tentativa: T2 });
    expect(await pedir("onboarding")).toEqual({ ok: false, erro: "sem_pendente" });
    registro({ lugar: "troca" });
    expect(await pedir("onboarding")).toEqual({ ok: false, erro: "sem_pendente" });
    dubles.falhaLer = true;
    expect(await pedir("troca")).toEqual({ ok: false, erro: "erro_ao_ler" });
  });

  it("com o registro: confere a situação e pede o QR com o token da instância do registro; o token não volta", async () => {
    registro({ lugar: "troca", instanceName: "vendas" });
    const token = await tokenDaInstanciaEvolution(SERVIDOR, "vendas");
    const { fetch, chamadas } = fetchFalso(FECHADA, QR);
    const r = await pedirQrRetomadaLogica(contexto().ctx, { lugar: "troca", tentativa: T1.toUpperCase(), pedir: "qr" }, { fetch });
    expect(r).toEqual({ ok: true, conectado: false, qr: PNG, passkey: false });
    expect(chamadas.map((c) => c.url)).toEqual([
      `${SERVIDOR}/instance/connectionState/vendas`,
      `${SERVIDOR}/instance/connect/vendas`,
    ]);
    for (const c of chamadas) expect(apikey(c)).toBe(token);
    expect(JSON.stringify(r)).not.toContain(token);
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });

  it("'situacao' faz 1 chamada só; a instância conectada devolve conectado", async () => {
    registro();
    let f = fetchFalso(FECHADA);
    expect(
      await pedirQrRetomadaLogica(contexto().ctx, { lugar: "onboarding", tentativa: T1, pedir: "situacao" }, { fetch: f.fetch }),
    ).toEqual({ ok: true, conectado: false, qr: null, passkey: false });
    expect(f.chamadas).toHaveLength(1);
    f = fetchFalso(ABERTA, SEM_DONO);
    expect(
      await pedirQrRetomadaLogica(contexto().ctx, { lugar: "onboarding", tentativa: T1, pedir: "qr" }, { fetch: f.fetch }),
    ).toMatchObject({ ok: true, conectado: true });
  });

  it("a instância que não é da Nina recusa o token: pede a chave de novo", async () => {
    registro();
    const { fetch } = fetchFalso(RECUSADA);
    expect(
      await pedirQrRetomadaLogica(contexto().ctx, { lugar: "onboarding", tentativa: T1, pedir: "qr" }, { fetch }),
    ).toEqual({ ok: false, erro: "credencial_invalida", campo: "apiKey", mensagem: MENSAGEM_SEM_CHAVE_AQUI });
  });

  it("o endereço do registro também passa pela regra de sempre; sem a cifra, cifra_indisponivel; a rede caída não leva o token", async () => {
    registro({ serverUrl: "https://10.0.0.5" });
    let f = fetchFalso(QR);
    expect(
      await pedirQrRetomadaLogica(contexto().ctx, { lugar: "onboarding", tentativa: T1, pedir: "qr" }, { fetch: f.fetch }),
    ).toMatchObject({ ok: false, erro: "servidor_inacessivel", campo: "serverUrl" });
    expect(f.chamadas).toHaveLength(0);

    registro();
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
    f = fetchFalso(QR);
    expect(
      await pedirQrRetomadaLogica(contexto().ctx, { lugar: "onboarding", tentativa: T1, pedir: "qr" }, { fetch: f.fetch }),
    ).toEqual({ ok: false, erro: "cifra_indisponivel" });
    expect(f.chamadas).toHaveLength(0);

    process.env["SUPABASE_SERVICE_ROLE_KEY"] = CHAVE_SERVICO;
    const token = await tokenDaInstanciaEvolution(SERVIDOR, "nina");
    const r = await pedirQrRetomadaLogica(
      contexto().ctx,
      { lugar: "onboarding", tentativa: T1, pedir: "qr" },
      { fetch: fetchFalso("rede").fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
    expect(JSON.stringify(r)).not.toContain(token);
  });
});

/* ---------- o salvar da retomada ---------- */

describe("salvarRetomadaLogica", () => {
  it("sem admin, ou sem o registro: nada é chamado nem gravado", async () => {
    const { fetch, chamadas } = fetchFalso(ABERTA, SEM_DONO);
    registro();
    expect(
      await salvarRetomadaLogica(contexto({ admin: false }).ctx, { lugar: "onboarding", tentativa: T1, numero: "11 98765-4321" }, { fetch }),
    ).toEqual({ ok: false, erro: "sem_acesso" });
    expect(
      await salvarRetomadaLogica(contexto().ctx, { lugar: "onboarding", tentativa: T2, numero: "11 98765-4321" }, { fetch }),
    ).toEqual({ ok: false, erro: "sem_pendente" });
    expect(chamadas).toHaveLength(0);
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
    expect(dubles.linhas.has(MEMBRO)).toBe(true);
  });

  it("o celular leu: grava com o token da instância e o número da tela, e o registro sai na mesma chamada", async () => {
    registro({ lugar: "troca" });
    const token = await tokenDaInstanciaEvolution(SERVIDOR, "nina");
    const { fetch, chamadas } = fetchFalso(ABERTA, SEM_DONO);
    const r = await salvarRetomadaLogica(contexto().ctx, { lugar: "troca", tentativa: T1, numero: "21 99876-5432" }, { fetch });
    expect(r).toMatchObject({ ok: true, gateway: "evolution", nome: "+55 21 99876-5432" });
    for (const c of chamadas) expect(apikey(c)).toBe(token);
    const gravada = dubles.gravarConexao.mock.calls[0]![0] as {
      id_externo: string;
      segredos: Record<string, string>;
      parametros: Record<string, unknown>;
    };
    expect(gravada.id_externo).toBe("nina");
    expect(gravada.segredos["apiKey"]).toBe(token);
    expect(gravada.parametros["serverUrl"]).toBe(SERVIDOR);
    expect(JSON.stringify(r)).not.toContain(token);
    expect(dubles.linhas.has(MEMBRO)).toBe(false);
  });

  it("o salvo continua salvo se o apagar do registro falhar", async () => {
    registro();
    dubles.falhaApagar = true;
    const r = await salvarRetomadaLogica(
      contexto().ctx,
      { lugar: "onboarding", tentativa: T1, numero: "11 98765-4321" },
      { fetch: fetchFalso(ABERTA, SEM_DONO).fetch },
    );
    expect(r).toMatchObject({ ok: true });
  });

  it("as recusas deixam o registro: a instância que não é da Nina, o número inválido e a instância desconectada", async () => {
    registro();
    expect(
      await salvarRetomadaLogica(
        contexto().ctx,
        { lugar: "onboarding", tentativa: T1, numero: "11 98765-4321" },
        { fetch: fetchFalso(RECUSADA).fetch },
      ),
    ).toEqual({ ok: false, erro: "credencial_invalida", campo: "apiKey", mensagem: MENSAGEM_SEM_CHAVE_AQUI });
    const f = fetchFalso(ABERTA);
    expect(
      await salvarRetomadaLogica(contexto().ctx, { lugar: "onboarding", tentativa: T1, numero: "12" }, { fetch: f.fetch }),
    ).toMatchObject({ ok: false, erro: "numero_invalido", campo: "numero" });
    expect(f.chamadas).toHaveLength(0);
    expect(
      await salvarRetomadaLogica(
        contexto().ctx,
        { lugar: "onboarding", tentativa: T1, numero: "11 98765-4321" },
        { fetch: fetchFalso(FECHADA).fetch },
      ),
    ).toMatchObject({ ok: false, erro: "instancia_desconectada" });
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
    expect(dubles.linhas.get(MEMBRO)?.tentativa).toBe(T1);
  });
});

/* ---------- o desconectar da tela que colou a chave ---------- */

describe("desconectarCelularConexaoLogica com a tentativa", () => {
  const campos = { numero: "11 98765-4321", serverUrl: SERVIDOR, instanceName: "nina", apiKey: "chave-colada-0123456789" };

  it("sem a tentativa (o botão): desconecta como antes", async () => {
    const { fetch, chamadas } = fetchFalso(SAIU);
    expect(await desconectarCelularConexaoLogica(contexto().ctx, { gateway: "evolution", campos }, { fetch })).toEqual({ ok: true });
    expect(chamadas.map((c) => c.url)).toEqual([`${SERVIDOR}/instance/logout/nina`]);
  });

  it("com a tentativa do registro: desconecta", async () => {
    registro({ lugar: "troca" });
    const { fetch, chamadas } = fetchFalso(SAIU);
    expect(
      await desconectarCelularConexaoLogica(contexto().ctx, { gateway: "evolution", campos, tentativa: T1 }, { fetch }),
    ).toEqual({ ok: true });
    expect(chamadas).toHaveLength(1);
  });

  it("o registro saiu, é de outra tentativa ou a leitura falhou: o celular fica, sem chamar a Evolution", async () => {
    const { fetch, chamadas } = fetchFalso(SAIU);
    const desconectar = () =>
      desconectarCelularConexaoLogica(contexto().ctx, { gateway: "evolution", campos, tentativa: T1 }, { fetch });
    expect(await desconectar()).toEqual({ ok: true, ficou: true });
    registro({ tentativa: T2 });
    expect(await desconectar()).toEqual({ ok: true, ficou: true });
    registro();
    dubles.falhaLer = true;
    expect(await desconectar()).toEqual({ ok: true, ficou: true });
    expect(chamadas).toHaveLength(0);
    expect(
      await desconectarCelularConexaoLogica(contexto({ admin: false }).ctx, { gateway: "evolution", campos, tentativa: T1 }, { fetch }),
    ).toEqual({ ok: false, erro: "sem_acesso" });
  });
});

/* ---------- o módulo que fala com a tabela ---------- */

describe("qr-pendente.server (o supabaseAdmin com as 3 funções)", () => {
  type Modulo = typeof import("@/features/mensageria/qr-pendente.server");
  const real = () => vi.importActual<Modulo>("@/features/mensageria/qr-pendente.server");

  it("gravar chama qr_pendente_gravar com o membro, o início e os campos; devolve gravada ou obsoleta; o erro do banco vira erro_ao_gravar", async () => {
    const m = await real();
    const p = { tentativa: T1, iniciadaEm: INICIO, serverUrl: SERVIDOR, instanceName: "nina", numero: "11 9" };
    dubles.rpcAdmin.mockResolvedValueOnce({ data: "gravada", error: null });
    expect(await m.gravarRegistroQr(MEMBRO, "troca", p)).toBe("gravada");
    expect(dubles.rpcAdmin).toHaveBeenCalledWith("qr_pendente_gravar", {
      p_membro: MEMBRO,
      p_lugar: "troca",
      p_tentativa: T1,
      p_iniciada_em: INICIO,
      p_server_url: SERVIDOR,
      p_instancia: "nina",
      p_numero: "11 9",
    });
    dubles.rpcAdmin.mockResolvedValueOnce({ data: "obsoleta", error: null });
    expect(await m.gravarRegistroQr(MEMBRO, "troca", p)).toBe("obsoleta");
    dubles.rpcAdmin.mockResolvedValueOnce({ data: "outra coisa", error: null });
    await expect(m.gravarRegistroQr(MEMBRO, "troca", p)).rejects.toThrow(/^erro_ao_gravar$/);
    dubles.rpcAdmin.mockResolvedValueOnce({ data: null, error: { message: "detalhe interno do banco" } });
    await expect(m.gravarRegistroQr(MEMBRO, "troca", p)).rejects.toThrow(/^erro_ao_gravar$/);
  });

  it("a conexão ativa só conta se é esta instância: Evolution, o mesmo nome, a mesma base e não desconectada", async () => {
    const m = await real();
    const linha = {
      id: "cx-9",
      nome: "+55 11 98765-4321",
      gateway: "evolution",
      status: "conectada",
      id_externo: "nina",
      parametros: { serverUrl: `${SERVIDOR}/`, numero: "5511987654321" },
    };
    dubles.conexaoAtivaAdmin = { data: linha, error: null };
    expect(await m.conexaoAtivaDaInstancia(SERVIDOR, "nina")).toEqual({ id: "cx-9", nome: "+55 11 98765-4321" });
    for (const outra of [
      { ...linha, gateway: "zapi" },
      { ...linha, status: "desconectada" },
      { ...linha, id_externo: "vendas" },
      // o mesmo nome em outro servidor da Evolution não é esta tentativa
      { ...linha, parametros: { serverUrl: "https://outra-evolution.exemplo.com" } },
      { ...linha, parametros: {} },
    ]) {
      dubles.conexaoAtivaAdmin = { data: outra, error: null };
      expect(await m.conexaoAtivaDaInstancia(SERVIDOR, "nina")).toBeNull();
    }
    dubles.conexaoAtivaAdmin = { data: null, error: null };
    expect(await m.conexaoAtivaDaInstancia(SERVIDOR, "nina")).toBeNull();
    expect(await m.conexaoAtivaDaInstancia("http://inseguro.exemplo.com", "nina")).toBeNull();
    dubles.conexaoAtivaAdmin = { data: null, error: { message: "x" } };
    await expect(m.conexaoAtivaDaInstancia(SERVIDOR, "nina")).rejects.toThrow(/^erro_ao_ler$/);
  });

  it("ler confere o formato do que o banco devolve; fora dele, null; o erro vira erro_ao_ler", async () => {
    const m = await real();
    const linha = { tentativa: T1, lugar: "troca", serverUrl: SERVIDOR, instanceName: "nina", numero: "11 9" };
    dubles.rpcAdmin.mockResolvedValueOnce({ data: linha, error: null });
    expect(await m.lerRegistroQr(MEMBRO, null)).toEqual(linha);
    expect(dubles.rpcAdmin).toHaveBeenLastCalledWith("qr_pendente_ler", { p_membro: MEMBRO });
    for (const ruim of [null, { ...linha, lugar: "conserto" }, { ...linha, tentativa: "x" }, { ...linha, numero: "" }, "texto"]) {
      dubles.rpcAdmin.mockResolvedValueOnce({ data: ruim, error: null });
      expect(await m.lerRegistroQr(MEMBRO, "troca")).toBeNull();
    }
    dubles.rpcAdmin.mockResolvedValueOnce({ data: null, error: { message: "x" } });
    await expect(m.lerRegistroQr(MEMBRO, "troca")).rejects.toThrow(/^erro_ao_ler$/);
  });

  it("apagar devolve se apagou; sem a tentativa, manda null", async () => {
    const m = await real();
    dubles.rpcAdmin.mockResolvedValueOnce({ data: true, error: null });
    expect(await m.apagarRegistroQr(MEMBRO)).toBe(true);
    expect(dubles.rpcAdmin).toHaveBeenLastCalledWith("qr_pendente_apagar", { p_membro: MEMBRO });
    dubles.rpcAdmin.mockResolvedValueOnce({ data: false, error: null });
    expect(await m.apagarRegistroQr(MEMBRO, T1)).toBe(false);
    dubles.rpcAdmin.mockResolvedValueOnce({ data: null, error: { message: "x" } });
    await expect(m.apagarRegistroQr(MEMBRO, T1)).rejects.toThrow(/^erro_ao_gravar$/);
  });
});
