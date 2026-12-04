import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  baseEvolution,
  lerEntradaConexao,
  META_GRAPH,
  validarConexaoLogica,
  type ErroConexao,
  type Gateway,
} from "@/features/servidor/conexao";
import type { ContaZernioEscolha } from "@/features/servidor/contrato-zernio";
import type { Fetch } from "@/features/servidor/http";

// Credenciais falsas, longas e únicas, para provar que nunca aparecem em nada que sai.
const TOKEN_META = "EAAGTESTEmetaTOKEN1234567890abcdefMETA";
const APP_SECRET = "appsecretTESTE0987654321fedcbaSEGREDO";
const CHAVE_ZERNIO = "sk_TESTEzernio0123456789abcdef0123456789abcdef0123456789abcdefZRN";
const TOKEN_ZAPI = "TOKENinstanciaTESTE0A1B2C3D4E5F6ZAPI";
const CLIENT_TOKEN = "CLIENTtokenTESTEf9e8d7c6b5a4CLNT";
const CHAVE_EVOLUTION = "EVOapikeyTESTE5566778899aabbccEVO";

const SEGREDOS = [TOKEN_META, APP_SECRET, CHAVE_ZERNIO, TOKEN_ZAPI, CLIENT_TOKEN, CHAVE_EVOLUTION];

const CAMPOS: Record<Exclude<Gateway, "lovable">, Record<string, string>> = {
  // o ID da conta (WABA), opcional, tem os casos dele (achado 7 da revisão do Sol, PR #40)
  meta: { phoneId: "106540352242922", token: TOKEN_META, appSecret: APP_SECRET },
  zernio: { apiKey: CHAVE_ZERNIO },
  zapi: { instanceId: "3C2A0B1C2D3E4F", instanceToken: TOKEN_ZAPI, clientToken: CLIENT_TOKEN },
  evolution: { serverUrl: "https://evolution.suaempresa.com.br/", instanceName: "vendas", apiKey: CHAVE_EVOLUTION },
};

type Chamada = { url: string; init: RequestInit };
type Resposta = { status: number; corpo?: unknown };

function resposta(r: Resposta): Response {
  const texto = r.corpo === undefined ? "" : typeof r.corpo === "string" ? r.corpo : JSON.stringify(r.corpo);
  return { status: r.status, text: async () => texto } as unknown as Response;
}

function fetchFalso(...respostas: Resposta[]): { fetch: Fetch; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  let i = 0;
  const fetch: Fetch = async (url, init) => {
    chamadas.push({ url, init: init ?? {} });
    const r = respostas[Math.min(i, respostas.length - 1)];
    i += 1;
    if (!r) throw new Error("sem resposta configurada");
    return resposta(r);
  };
  return { fetch, chamadas };
}

function fetchPendurado(): Fetch {
  return (url, init) =>
    new Promise<Response>((_ok, falhar) => {
      init?.signal?.addEventListener("abort", () => falhar(new Error(`abortado ${url} ${SEGREDOS.join(" ")}`)));
    });
}

function cabecalhos(init: RequestInit): Record<string, string> {
  return init.headers as Record<string, string>;
}

function semSegredo(resultado: unknown) {
  const json = JSON.stringify(resultado);
  for (const s of SEGREDOS) {
    expect(json).not.toContain(s);
    expect(json).not.toContain(s.slice(4, -4));
  }
}

function validar(gateway: Gateway, campos?: Record<string, string>, fetch?: Fetch, prazoMs?: number) {
  const opcoes: { fetch?: Fetch; prazoMs?: number } = {};
  if (fetch) opcoes.fetch = fetch;
  if (prazoMs !== undefined) opcoes.prazoMs = prazoMs;
  const c = campos ?? (gateway === "lovable" ? {} : CAMPOS[gateway]);
  return validarConexaoLogica({ gateway, campos: c }, opcoes);
}

type Caso = [string, Resposta, ErroConexao | "ok", string | undefined];

function rodarCasos(gateway: Exclude<Gateway, "lovable">, casos: Caso[]) {
  for (const [nome, r, esperado, campo] of casos) {
    it(`${nome} vira ${esperado}${campo ? ` (${campo})` : ""}`, async () => {
      const { fetch } = fetchFalso(r);
      const res = await validar(gateway, undefined, fetch);
      if (esperado === "ok") {
        expect(res.ok).toBe(true);
      } else {
        expect(res).toMatchObject({ ok: false, erro: esperado });
        if (!res.ok) {
          expect(res.campo).toBe(campo);
          expect(res.mensagem.length).toBeGreaterThan(20);
        }
      }
      semSegredo(res);
    });
  }
  it("tempo esgotado vira tempo_esgotado", async () => {
    const res = await validar(gateway, undefined, fetchPendurado(), 20);
    expect(res).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    semSegredo(res);
  });
}

let espioes: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
  espioes = [
    vi.spyOn(console, "log").mockImplementation(() => {}),
    vi.spyOn(console, "error").mockImplementation(() => {}),
    vi.spyOn(console, "warn").mockImplementation(() => {}),
    vi.spyOn(console, "info").mockImplementation(() => {}),
    vi.spyOn(console, "debug").mockImplementation(() => {}),
  ];
});
afterEach(() => {
  for (const e of espioes) expect(e).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe("validarConexao: Meta", () => {
  it("chama a Graph API v26.0 no phone_number_id com Bearer", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { display_phone_number: "+55 11 90000-0000", verified_name: "Casa Verde", id: "106540352242922" } });
    const res = await validar("meta", undefined, fetch);
    expect(res).toEqual({ ok: true, rotulo: "+55 11 90000-0000 · Casa Verde" });
    expect(chamadas).toHaveLength(1);
    const url = new URL(chamadas[0]!.url);
    expect(url.origin + url.pathname).toBe("https://graph.facebook.com/v26.0/106540352242922");
    expect(url.searchParams.get("fields")).toBe("display_phone_number,verified_name");
    expect(chamadas[0]!.init.method).toBe("GET");
    expect(cabecalhos(chamadas[0]!.init)["Authorization"]).toBe(`Bearer ${TOKEN_META}`);
    expect(chamadas[0]!.url).not.toContain(TOKEN_META);
    expect(chamadas[0]!.init.redirect).toBe("manual");
    expect(chamadas[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  rodarCasos("meta", [
    ["200", { status: 200, corpo: { display_phone_number: "5511900000000" } }, "ok", undefined],
    ["401", { status: 401, corpo: { error: { message: "Invalid OAuth access token", type: "OAuthException", code: 190 } } }, "credencial_invalida", "token"],
    ["400 com código 190", { status: 400, corpo: { error: { message: "Error validating access token", type: "OAuthException", code: 190 } } }, "credencial_invalida", "token"],
    ["403", { status: 403, corpo: { error: { message: "x", code: 200 } } }, "credencial_invalida", "token"],
    ["404", { status: 404, corpo: { error: { message: "x" } } }, "nao_encontrado", "phoneId"],
    ["400 com código 100", { status: 400, corpo: { error: { message: "Unsupported get request. Object with ID does not exist", type: "GraphMethodException", code: 100, error_subcode: 33 } } }, "nao_encontrado", "phoneId"],
    ["429", { status: 429, corpo: { error: { message: "x", code: 4 } } }, "servidor_inacessivel", undefined],
    ["500", { status: 500, corpo: { error: { message: "x", code: 1 } } }, "servidor_inacessivel", undefined],
    ["503", { status: 503, corpo: "Service Unavailable" }, "servidor_inacessivel", undefined],
  ]);

  it("Phone Number ID que não é número não chama a Meta", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200 });
    const res = await validar("meta", { ...CAMPOS.meta, phoneId: "../me" }, fetch);
    expect(res).toMatchObject({ ok: false, erro: "nao_encontrado", campo: "phoneId" });
    expect(chamadas).toHaveLength(0);
  });

  it("token vazio não chama a Meta", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200 });
    const res = await validar("meta", { ...CAMPOS.meta, token: " " }, fetch);
    expect(res).toMatchObject({ ok: false, erro: "credencial_invalida", campo: "token" });
    expect(chamadas).toHaveLength(0);
  });
});

// O ID da conta do WhatsApp Business (WABA) tem de ser a conta do número: o modelo do pedido de
// permissão é criado nela, e o webhook filtra os eventos por ela (achado 7 da revisão do Sol, PR #40;
// GET /<WABA>/phone_numbers, a referência Phone Number Management API da Meta)
describe("validarConexao: Meta, o ID da conta (WABA)", () => {
  const WABA = "102290129340398";
  const COM_WABA = { ...CAMPOS.meta, wabaId: WABA };
  const NUMERO_OK: Resposta = {
    status: 200,
    corpo: { display_phone_number: "+55 11 90000-0000", verified_name: "Casa Verde", id: "106540352242922" },
  };

  it("confere que o número está na conta, com o mesmo token", async () => {
    const { fetch, chamadas } = fetchFalso(NUMERO_OK, {
      status: 200,
      corpo: { data: [{ id: "999" }, { id: "106540352242922" }] },
    });
    const res = await validar("meta", COM_WABA, fetch);
    expect(res).toMatchObject({ ok: true });
    expect(chamadas).toHaveLength(2);
    const url = new URL(chamadas[1]!.url);
    expect(url.origin + url.pathname).toBe(`https://graph.facebook.com/v26.0/${WABA}/phone_numbers`);
    expect(url.searchParams.get("fields")).toBe("id");
    expect(cabecalhos(chamadas[1]!.init)["Authorization"]).toBe(`Bearer ${TOKEN_META}`);
  });

  it("a conta de outro número: recusa no campo do WABA, e nada é salvo", async () => {
    const { fetch } = fetchFalso(NUMERO_OK, { status: 200, corpo: { data: [{ id: "999" }] } });
    const res = await validar("meta", COM_WABA, fetch);
    expect(res).toMatchObject({ ok: false, erro: "nao_encontrado", campo: "wabaId" });
    if (!res.ok) expect(res.mensagem).toContain("não é a conta deste número");
    semSegredo(res);
  });

  it("o número na 2ª página da lista", async () => {
    const proxima = `https://graph.facebook.com/v26.0/${WABA}/phone_numbers?fields=id&limit=100&after=X`;
    const { fetch, chamadas } = fetchFalso(
      NUMERO_OK,
      { status: 200, corpo: { data: [{ id: "999" }], paging: { next: proxima } } },
      { status: 200, corpo: { data: [{ id: "106540352242922" }] } },
    );
    expect(await validar("meta", COM_WABA, fetch)).toMatchObject({ ok: true });
    expect(chamadas[2]!.url).toBe(proxima);
  });

  it("a Meta não acha a conta: recusa no campo do WABA", async () => {
    const { fetch } = fetchFalso(NUMERO_OK, {
      status: 400,
      corpo: { error: { message: "x", code: 100, error_subcode: 33 } },
    });
    expect(await validar("meta", COM_WABA, fetch)).toMatchObject({
      ok: false,
      erro: "nao_encontrado",
      campo: "wabaId",
    });
  });

  it("o token sem a permissão de ler a conta: não dá para conferir, e o WABA é aceito (risco aceito na spec)", async () => {
    const { fetch } = fetchFalso(NUMERO_OK, { status: 403, corpo: { error: { message: "x", code: 200 } } });
    expect(await validar("meta", COM_WABA, fetch)).toMatchObject({ ok: true });
  });

  it("a Meta fora na conferência da conta, trocando o WABA (rigoroso): servidor_inacessivel (tente de novo)", async () => {
    const { fetch } = fetchFalso(NUMERO_OK, { status: 500, corpo: { error: { message: "x", code: 1 } } });
    expect(await validar("meta", COM_WABA, fetch)).toMatchObject({
      ok: false,
      erro: "servidor_inacessivel",
    });
  });

  // Conectar e Trocar de WhatsApp: o que não deu para conferir agora não barra, porque o número já
  // conferiu (regressão achada em 25/11/2026)
  describe("conectando (waba: conectar)", () => {
    const conectar = (fetch: Fetch) =>
      validarConexaoLogica({ gateway: "meta", campos: COM_WABA }, { fetch, waba: "conectar" });

    it.each([
      ["fora (500)", { status: 500, corpo: { error: { message: "x", code: 1 } } }],
      ["fora (503)", { status: 503, corpo: {} }],
      ["limitando (429)", { status: 429, corpo: { error: { message: "x", code: 4 } } }],
      ["com erro passageiro num 400", { status: 400, corpo: { error: { message: "x", code: 100, is_transient: true } } }],
      ["com o serviço instável num 400 (código 2)", { status: 400, corpo: { error: { message: "x", code: 2 } } }],
      ["com a resposta torta", { status: 200, corpo: { outro: 1 } }],
    ])("a Meta %s na conferência da conta: conecta, com o aviso do WABA", async (_nome, resposta) => {
      const { fetch } = fetchFalso(NUMERO_OK, resposta);
      const r = await conectar(fetch);
      expect(r).toMatchObject({ ok: true });
      expect(r.ok && r.avisoWaba).toMatch(/Não deu para conferir agora/);
      // e o motivo vai junto (10ª conferência do Sol)
      expect(r.ok && r.avisoWaba).toMatch(/A Meta (não respondeu|recebeu tentativas)/);
    });

    it("a rede caindo só na conferência da conta: conecta, com o aviso do WABA", async () => {
      const base = fetchFalso(NUMERO_OK).fetch;
      let n = 0;
      const fetch = (async (...a: Parameters<typeof base>) => {
        if (n++ === 0) return base(...a);
        throw new TypeError("fetch failed");
      }) as typeof base;
      expect(await conectar(fetch)).toMatchObject({ ok: true, avisoWaba: expect.any(String) });
    });

    it.each([
      ["conta de outro número", { status: 200, corpo: { data: [{ id: "999999999999999" }] } }, "nao_encontrado"],
      ["token recusado", { status: 401, corpo: { error: { message: "x", code: 190 } } }, "credencial_invalida"],
    ] as const)("%s continua barrando", async (_nome, resposta, erro) => {
      const { fetch } = fetchFalso(NUMERO_OK, resposta as Resposta);
      expect(await conectar(fetch)).toMatchObject({ ok: false, erro });
    });

    it("a lista lida até o fim sem o número barra; a que não deu para ler inteira, avisa", async () => {
      const pagina = (n: number, proxima: boolean): Resposta => ({
        status: 200,
        corpo: {
          data: [{ id: `99999999999999${n}` }],
          ...(proxima ? { paging: { next: `${META_GRAPH}/${WABA}/phone_numbers?after=${n}` } } : {}),
        },
      });
      // 2 páginas, a última sem próxima: lida inteira, sem o número
      expect(await conectar(fetchFalso(NUMERO_OK, pagina(1, true), pagina(2, false)).fetch)).toMatchObject({
        ok: false,
        erro: "nao_encontrado",
        campo: "wabaId",
      });
      // mais de 5 páginas: o número pode estar na 6ª
      const seis = [1, 2, 3, 4, 5].map((n) => pagina(n, true));
      const r = await conectar(fetchFalso(NUMERO_OK, ...seis).fetch);
      expect(r).toMatchObject({ ok: true });
      expect(r.ok && r.avisoWaba).toMatch(/Não deu para conferir na lista/);
      // a próxima fora da Graph API não é lida
      const fora: Resposta = { status: 200, corpo: { data: [{ id: "111111111111111" }], paging: { next: "https://outro.exemplo/x" } } };
      expect(await conectar(fetchFalso(NUMERO_OK, fora).fetch)).toMatchObject({ ok: true, avisoWaba: expect.any(String) });
      // o ID que não é número: sem prova de outra conta, avisa (8ª conferência)
      const torto = await validarConexaoLogica(
        { gateway: "meta", campos: { ...COM_WABA, wabaId: "conta-abc" } },
        { fetch: fetchFalso(NUMERO_OK).fetch, waba: "conectar" },
      );
      expect(torto).toMatchObject({ ok: true, avisoWaba: expect.stringMatching(/só números/) });
      // o id certo com espaços confere
      const espacos: Resposta = { status: 200, corpo: { data: [{ id: ` ${CAMPOS.meta["phoneId"]} ` }] } };
      const conferido = await conectar(fetchFalso(NUMERO_OK, espacos).fetch);
      expect(conferido).toMatchObject({ ok: true });
      expect(conferido).not.toHaveProperty("avisoWaba");
      // um item sem id, ou com o id vazio, e um "next" que não é endereço (7ª conferência)
      for (const corpo of [
        { data: [{ id: "111111111111111" }, { nome: "sem id" }] },
        { data: [{ id: "111111111111111" }, { id: " " }] },
        { data: [{ id: "não é um id" }] },
        { data: [{ id: "111111111111111" }], paging: { next: 123 } },
        { data: [{ id: "111111111111111" }], paging: { next: "" } },
        { data: [{ id: "111111111111111" }], paging: { next: { url: "x" } } },
        { data: [{ id: "111111111111111" }], paging: "depois" },
        { data: [{ id: "111111111111111" }], paging: ["x"] },
      ]) {
        const r = await conectar(fetchFalso(NUMERO_OK, { status: 200, corpo }).fetch);
        expect(r, JSON.stringify(corpo)).toMatchObject({ ok: true, avisoWaba: expect.any(String) });
      }
    });

    it.each([
      ["400 (100/33: conta inexistente ou sem permissão de ler)", { status: 400, corpo: { error: { message: "x", code: 100, error_subcode: 33 } } }],
      ["404", { status: 404, corpo: { error: { message: "x", code: 803 } } }],
    ])("a dúvida na conferência da conta (%s): conecta, com o aviso do WABA", async (_nome, resposta) => {
      const { fetch } = fetchFalso(NUMERO_OK, resposta);
      const r = await conectar(fetch);
      expect(r).toMatchObject({ ok: true });
      expect(r.ok && r.avisoWaba).toMatch(/token não tem permissão de ler a conta/);
    });

    it("a conta que confere e o token sem permissão de ler a conta: sem aviso", async () => {
      expect(await conectar(fetchFalso(NUMERO_OK, { status: 200, corpo: { data: [{ id: CAMPOS.meta["phoneId"] }] } }).fetch)).not.toHaveProperty("avisoWaba");
      expect(await conectar(fetchFalso(NUMERO_OK, { status: 403, corpo: { error: { message: "x", code: 200 } } }).fetch)).not.toHaveProperty("avisoWaba");
    });
  });
});

describe("validarConexao: Zernio", () => {
  /** Uma conta no formato real de GET /v1/accounts?platform=whatsapp (conferido em 27/11/2026; valores inventados). */
  function contaReal(
    id: string,
    telefone: string,
    nome: string,
    estado: Record<string, unknown> = {},
    perfil: { _id: string; name: string } = PERFIL_PADRAO,
  ) {
    return {
      _id: id,
      profileId: { ...perfil, externalId: null },
      platform: "whatsapp",
      platformUserId: "1046433824661021:1284322364774811",
      username: telefone,
      displayName: nome,
      isActive: true,
      enabled: true,
      needsReconnection: false,
      intentionalDisconnectAt: null,
      platformStatus: "active",
      messagingRestriction: null,
      notificationOnly: false,
      metadata: {
        wabaId: "1046433824661021",
        phoneNumberId: "1284322364774811",
        displayPhoneNumber: telefone,
        verifiedName: nome,
        metaStatus: "CONNECTED",
        platformType: "CLOUD_API",
        metaSendBlocked: false,
      },
      ...estado,
    };
  }
  const PERFIL_PADRAO = { _id: "6a8ca72e48ba2c4cc12291b5", name: "Default" };
  const PERFIL_A = { _id: "6a8ca72e48ba2c4cc12291aa", name: "Implementação 01" };
  const PERFIL_B = { _id: "6a8ca72e48ba2c4cc12291bb", name: "Agência Beta" };
  const LOJA = contaReal("6a8cb2ed77555aae011c6521", "+55 47 9999-0000", "Loja Exemplo");
  const FILIAL = contaReal("6a8cb2ed77555aae011c6522", "+55 47 8888-0000", "Filial Exemplo");
  // a chave geral com 2 perfis: A1 e A2 no A, B1 no B
  const A1 = contaReal("6a8cb2ed77555aae011c65a1", "+55 11 4000-0001", "Empresa A Matriz", {}, PERFIL_A);
  const A2 = contaReal("6a8cb2ed77555aae011c65a2", "+55 11 4000-0002", "Empresa A Filial", {}, PERFIL_A);
  const B1 = contaReal("6a8cb2ed77555aae011c65b1", "+55 21 5000-0001", "Empresa B", {}, PERFIL_B);
  const lista = (...contas: unknown[]) => ({ status: 200, corpo: { accounts: contas, hasAnalyticsAccess: true } });
  /** As quatro marcas de conta desconectada que a lista traz, com o motivo que a tela mostra. */
  const DESCONECTADA: Array<[string, Record<string, unknown>, string]> = [
    ["isActive false", { isActive: false }, "desativado"],
    ["enabled false", { enabled: false }, "desativado"],
    ["needsReconnection", { needsReconnection: true }, "reconectar"],
    ["intentionalDisconnectAt", { intentionalDisconnectAt: "2026-11-20T10:00:00.000Z" }, "desligado"],
  ];
  const contas = { accounts: [{ _id: "acc_1", platform: "whatsapp", phoneNumber: "5511900000000", displayName: "Casa Verde" }] };
  const REF = "abcdefghij0123456789";
  const OUTRO_REF = "zzzzzzzzzz9876543210";
  const MINHA = "11111111-2222-4333-8444-555555555555";
  const ALHEIA = "99999999-8888-4777-8666-555555555555";

  /**
   * A Zernio simulada por rota: a lista do plano (páginas), a acima do plano (com includeOverLimit;
   * por padrão, a mesma) e a lista dos webhooks. Cada página leva o cursor da seguinte.
   */
  function zernio(cfg: {
    plano?: unknown[][] | Resposta;
    acima?: unknown[][] | Resposta;
    webhooks?: unknown[] | Resposta;
    cursorFixo?: string;
    /** o cursor repetido só na lista do plano */
    cursorFixoPlano?: string;
    /** a última página do plano aponta de volta para a 1ª (um ciclo de cursores) */
    cicloPlano?: boolean;
  }) {
    const chamadas: Chamada[] = [];
    const pagina = (fonte: unknown[][] | Resposta, cursor: string | null, doPlano: boolean): Resposta => {
      if (!Array.isArray(fonte)) return fonte;
      const i = cursor ? Number(cursor.replace("c", "")) : 0;
      const fixo = cfg.cursorFixo ?? (doPlano ? cfg.cursorFixoPlano : undefined);
      const volta = doPlano && cfg.cicloPlano ? "c0" : null;
      const proximo = fixo ?? (i + 1 < fonte.length ? `c${i + 1}` : volta);
      return {
        status: 200,
        corpo: { accounts: fonte[i] ?? [], hasAnalyticsAccess: true, pagination: { limit: 500, nextCursor: proximo } },
      };
    };
    const plano = cfg.plano ?? [[]];
    const fetch: Fetch = async (url, init) => {
      chamadas.push({ url, init: init ?? {} });
      const u = new URL(url);
      if (u.pathname === "/api/v1/webhooks/settings") {
        const w = cfg.webhooks ?? [];
        return resposta(Array.isArray(w) ? { status: 200, corpo: { webhooks: w } } : w);
      }
      const acima = u.searchParams.get("includeOverLimit") === "true";
      return resposta(pagina(acima ? (cfg.acima ?? plano) : plano, u.searchParams.get("cursor"), !acima));
    };
    return { fetch, chamadas };
  }

  /** As opções do salvar: o ref desta cópia e os ids das conexões dela. */
  function opcoesZernio(ids: readonly string[] | null | Error = [MINHA]) {
    const lidas = vi.fn(async () => {
      if (ids instanceof Error) throw ids;
      return ids;
    });
    return { opcoes: { zernio: { ref: REF, conexoesProprias: lidas } }, lidas };
  }

  function listar(fetch: Fetch, opcoes: Record<string, unknown> = {}, campos: Record<string, string> = CAMPOS.zernio) {
    return validarConexaoLogica({ gateway: "zernio", campos }, { fetch, ...opcoes });
  }

  function webhook(url: string, extra: Record<string, unknown> = {}) {
    return { _id: `w_${Math.random().toString(36).slice(2, 8)}`, name: "Nina 12345678", url, secret: "segredo-de-outro", isActive: true, accountIds: [], ...extra };
  }

  const URL_PLANO = "https://zernio.com/api/v1/accounts?platform=whatsapp&limit=500";
  const URL_ACIMA = "https://zernio.com/api/v1/accounts?platform=whatsapp&limit=500&includeOverLimit=true";

  describe("a escolha é sempre explícita (F5)", () => {
    it("um número só, conectado: a pergunta com ele, sem conectar sozinho", async () => {
      const { fetch, chamadas } = zernio({ plano: [[LOJA]] });
      const res = await listar(fetch);
      expect(res).toEqual({
        ok: false,
        erro: "escolher_conta",
        mensagem:
          "Qual número a Nina vai atender? Essa chave da Zernio tem 1 número de WhatsApp. Confira se ele é o desta empresa antes de conectar.",
        contas: [
          {
            id: LOJA._id,
            rotulo: "+55 47 9999-0000",
            nome: "Loja Exemplo",
            perfil: { id: PERFIL_PADRAO._id, nome: "Default" },
            phoneNumberId: "1284322364774811",
            wabaId: "1046433824661021",
            estado: "conectado",
            outraNina: "nao_conferido",
          },
        ],
      });
      // a lista do plano e a acima dele, com Bearer; sem as opções do salvar, os webhooks não são lidos
      expect(chamadas.map((c) => c.url).sort()).toEqual([URL_PLANO, URL_ACIMA].sort());
      for (const c of chamadas) {
        expect(c.init.method).toBe("GET");
        expect(cabecalhos(c.init)["Authorization"]).toBe(`Bearer ${CHAVE_ZERNIO}`);
      }
    });

    it("só B1 conectado (A1 e A2 caíram): a Nina pergunta, com A1 e A2 na lista e desabilitados", async () => {
      const { fetch } = zernio({
        plano: [[{ ...A1, needsReconnection: true }, { ...A2, intentionalDisconnectAt: "2026-11-30T10:00:00Z" }, B1]],
      });
      const res = await listar(fetch, opcoesZernio().opcoes);
      expect(res).toMatchObject({ ok: false, erro: "escolher_conta" });
      if (res.ok || res.erro !== "escolher_conta") return;
      expect((res.contas as ContaZernioEscolha[]).map((c) => [c.id, c.estado, c.motivo ?? null])).toEqual([
        // o perfil "Agência Beta" vem antes de "Implementação 01", na ordem do nome
        [B1._id, "conectado", null],
        [A1._id, "desconectado", "reconectar"],
        [A2._id, "desconectado", "desligado"],
      ]);
      expect(res.mensagem).toContain("3 números de WhatsApp, em 2 perfis. Escolha o desta empresa.");
      expect(res.mensagem).toContain("Os que não podem ser usados agora aparecem com o motivo.");
    });

    it("a chave geral com A1, A2 e B1: a lista vem agrupada por perfil, com o nome do perfil, e nunca escolhe", async () => {
      const { fetch } = zernio({ plano: [[A2, B1, A1]] });
      const res = await listar(fetch, opcoesZernio().opcoes);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      expect((res.contas as ContaZernioEscolha[]).map((c) => [c.perfil?.nome, c.rotulo])).toEqual([
        ["Agência Beta", "+55 21 5000-0001"],
        ["Implementação 01", "+55 11 4000-0002"],
        ["Implementação 01", "+55 11 4000-0001"],
      ]);
      expect((res.contas as ContaZernioEscolha[]).every((c) => c.estado === "conectado" && c.outraNina === undefined)).toBe(true);
    });

    it("o formato antigo (accountId ou id, phoneNumber só com dígitos, profileId como texto) ainda é lido", async () => {
      const antigo = [
        { accountId: "acc_2", platform: "whatsapp", phoneNumber: "5511911112222", profileId: "perfil_texto" },
        ...contas.accounts,
      ];
      const res = await listar(zernio({ plano: [antigo] }).fetch);
      expect(res).toMatchObject({
        erro: "escolher_conta",
        contas: [
          { id: "acc_1", rotulo: "+5511900000000", nome: "Casa Verde", estado: "conectado" },
          { id: "acc_2", rotulo: "+5511911112222", perfil: { id: "perfil_texto" }, estado: "conectado" },
        ],
      });
    });

    it("sem telefone, o rótulo é o nome (sem repetir o nome); sem nada, o id", async () => {
      const soNome = { _id: "acc_nome", platform: "whatsapp", displayName: "Só Nome" };
      const nada = { _id: "acc_nada", platform: "whatsapp" };
      const res = await listar(zernio({ plano: [[soNome, nada]] }).fetch);
      expect(res).toMatchObject({
        erro: "escolher_conta",
        contas: [
          { id: "acc_nome", rotulo: "Só Nome" },
          { id: "acc_nada", rotulo: "Conta acc_nada" },
        ],
      });
      if (!res.ok && res.erro === "escolher_conta") expect((res.contas as ContaZernioEscolha[])[0]).not.toHaveProperty("nome");
    });
  });

  describe("o estado de cada número", () => {
    it.each(DESCONECTADA)("uma conectada e uma desconectada (%s): a pergunta, com a desconectada desabilitada", async (_nome, estado, motivo) => {
      const desligada = contaReal("6a8cb2ed77555aae011c6599", "+55 47 7777-0000", "Desligada", estado);
      const res = await listar(zernio({ plano: [[desligada, LOJA]] }).fetch);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      expect((res.contas as ContaZernioEscolha[]).map((c) => [c.id, c.estado, c.motivo ?? null])).toEqual([
        [LOJA._id, "conectado", null],
        [desligada._id, "desconectado", motivo],
      ]);
    });

    it.each(DESCONECTADA)("só a desconectada (%s): diz que o número está desconectado", async (_nome, estado) => {
      const res = await listar(zernio({ plano: [[contaReal(LOJA._id, "+55 47 9999-0000", "Loja", estado)]] }).fetch);
      expect(res).toEqual({
        ok: false,
        erro: "instancia_desconectada",
        mensagem: "O número +55 47 9999-0000 está desconectado na Zernio. Reconecte no painel da Zernio e tente de novo.",
      });
    });

    it("duas desconectadas e nenhuma conectada: diz que os números estão desconectados", async () => {
      const res = await listar(zernio({ plano: [[{ ...LOJA, isActive: false }, { ...FILIAL, needsReconnection: true }]] }).fetch);
      expect(res).toMatchObject({ ok: false, erro: "instancia_desconectada" });
      if (!res.ok) expect(res.mensagem).toMatch(/^Os números de WhatsApp dessa chave estão desconectados na Zernio\./);
    });

    // F18: a Nina receberia e não conseguiria responder
    const BLOQUEIO: Array<[string, Record<string, unknown>]> = [
      ["metaSendBlocked", { metadata: { ...LOJA.metadata, metaSendBlocked: true } }],
      ["metaStatus BANNED", { metadata: { ...LOJA.metadata, metaStatus: "BANNED" } }],
      ["metaStatus DELETED", { metadata: { ...LOJA.metadata, metaStatus: "DELETED" } }],
      ["restrição da conversa iniciada pelo cliente", { messagingRestriction: { type: "RESTRICTED_CUSTOMER_INITIATED_MESSAGING" } }],
      ["restrição em lista, com as duas", { messagingRestriction: [{ type: "RESTRICTED_BIZ_INITIATED_MESSAGING" }, { type: "RESTRICTED_CUSTOMER_INITIATED_MESSAGING" }] }],
    ];
    it.each(BLOQUEIO)("bloqueado na Meta (%s): na lista, desabilitado", async (_nome, estado) => {
      const bloqueada = { ...FILIAL, ...estado };
      const res = await listar(zernio({ plano: [[LOJA, bloqueada]] }).fetch);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      expect((res.contas as ContaZernioEscolha[]).find((c) => c.id === FILIAL._id)).toMatchObject({ estado: "bloqueado" });
      expect((res.contas as ContaZernioEscolha[]).find((c) => c.id === FILIAL._id)).not.toHaveProperty("outraNina");
    });

    it.each(BLOQUEIO)("só o bloqueado (%s): numero_bloqueado, com o motivo", async (_nome, estado) => {
      const res = await listar(zernio({ plano: [[{ ...LOJA, ...estado }]] }).fetch);
      expect(res).toMatchObject({ ok: false, erro: "numero_bloqueado" });
      if (!res.ok) expect(res.mensagem).toMatch(/^O envio de mensagens do número \+55 47 9999-0000 está bloqueado na Meta\./);
    });

    const RESTRICAO: Array<[string, Record<string, unknown>]> = [
      ["platformStatus restricted", { platformStatus: "restricted" }],
      ["só a conversa iniciada pela empresa", { messagingRestriction: { type: "RESTRICTED_BIZ_INITIATED_MESSAGING" } }],
      ["metaStatus RESTRICTED", { metadata: { ...LOJA.metadata, metaStatus: "RESTRICTED" } }],
      ["metaStatus FLAGGED", { metadata: { ...LOJA.metadata, metaStatus: "FLAGGED" } }],
    ];
    it.each(RESTRICAO)("restrição parcial (%s): conectado e escolhível, com o aviso", async (_nome, estado) => {
      const res = await listar(zernio({ plano: [[{ ...LOJA, ...estado }]] }).fetch);
      expect(res).toMatchObject({ erro: "escolher_conta", contas: [{ id: LOJA._id, estado: "conectado", restrito: true }] });
    });

    // rodada 1 do Sol, achado 2: só a restrição comprovada; a inativa, a vencida e o texto solto não
    it.each([
      ["inativa (active false)", { type: "RESTRICTED_CUSTOMER_INITIATED_MESSAGING", active: false }],
      ["inativa (restricted false)", { type: "RESTRICTED_CUSTOMER_INITIATED_MESSAGING", restricted: false }],
      ["vencida", { type: "RESTRICTED_CUSTOMER_INITIATED_MESSAGING", expiresAt: "2020-01-01T00:00:00Z" }],
      ["dentro de uma lista, inativa", { restrictions: [{ type: "RESTRICTED_CUSTOMER_INITIATED_MESSAGING", isActive: false }] }],
      ["texto solto que só cita o tipo", { nota: "RESTRICTED_CUSTOMER_INITIATED_MESSAGING foi removida" }],
    ])("a restrição %s não bloqueia nem avisa", async (_n, messagingRestriction) => {
      const res = await listar(zernio({ plano: [[{ ...LOJA, messagingRestriction }]] }).fetch);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      expect(res.contas[0]).toMatchObject({ estado: "conectado" });
      expect(res.contas[0]).not.toHaveProperty("restrito");
    });

    it.each([
      ["com o fim no futuro", { type: "RESTRICTED_CUSTOMER_INITIATED_MESSAGING", expiresAt: "2999-01-01T00:00:00Z" }, "bloqueado"],
      ["em texto", "RESTRICTED_CUSTOMER_INITIATED_MESSAGING", "bloqueado"],
      ["dentro de restrictions", { restrictions: [{ type: "RESTRICTED_CUSTOMER_INITIATED_MESSAGING" }] }, "bloqueado"],
      ["restricted true, sem tipo", { restricted: true }, "restrito"],
    ])("a restrição %s vale", async (_n, messagingRestriction, esperado) => {
      const res = await listar(zernio({ plano: [[LOJA, { ...FILIAL, messagingRestriction }]] }).fetch);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      const filial = (res.contas as ContaZernioEscolha[]).find((c) => c.id === FILIAL._id);
      expect(filial).toMatchObject(esperado === "bloqueado" ? { estado: "bloqueado" } : { estado: "conectado", restrito: true });
    });

    // rodada 1 do Sol, achado 3: o nome é o verificado na Meta; sem ele, o da conta
    it("o nome mostrado é o verificado na Meta, antes do displayName", async () => {
      const res = await listar(
        zernio({ plano: [[{ ...LOJA, displayName: "Apelido no painel", metadata: { ...LOJA.metadata, verifiedName: "Loja Verificada" } }]] }).fetch,
      );
      expect(res).toMatchObject({ erro: "escolher_conta", contas: [{ nome: "Loja Verificada" }] });
    });

    it("restrição vazia, nula ou 'none' não é restrição", async () => {
      for (const messagingRestriction of [null, {}, [], "", "none", { type: null, restricted: false }]) {
        const res = await listar(zernio({ plano: [[{ ...LOJA, messagingRestriction }]] }).fetch);
        if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
        expect((res.contas as ContaZernioEscolha[])[0]).toMatchObject({ estado: "conectado" });
        expect((res.contas as ContaZernioEscolha[])[0]).not.toHaveProperty("restrito");
      }
    });

    it("desconectado vale sobre bloqueado (o primeiro a resolver é reconectar)", async () => {
      const res = await listar(
        zernio({ plano: [[LOJA, { ...FILIAL, needsReconnection: true, metadata: { ...FILIAL.metadata, metaSendBlocked: true } }]] }).fetch,
      );
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      expect((res.contas as ContaZernioEscolha[])[1]).toMatchObject({ id: FILIAL._id, estado: "desconectado", motivo: "reconectar" });
    });

    it("vários e nenhum escolhível por motivos diferentes: diz quantos de cada", async () => {
      const res = await listar(
        zernio({
          plano: [[{ ...LOJA, isActive: false }, { ...FILIAL, metadata: { ...FILIAL.metadata, metaSendBlocked: true } }]],
          acima: [[{ ...LOJA, isActive: false }, { ...FILIAL, metadata: { ...FILIAL.metadata, metaSendBlocked: true } }, A1]],
        }).fetch,
      );
      expect(res).toEqual({
        ok: false,
        erro: "numero_bloqueado",
        mensagem:
          "Nenhum número de WhatsApp dessa chave pode ser usado agora: 1 desconectado na Zernio, 1 com o envio bloqueado na Meta, 1 fora do plano da Zernio. Resolva no painel da Zernio e tente de novo.",
      });
    });
  });

  describe("fora do plano (F17)", () => {
    it("o número que só aparece com includeOverLimit vem fora do plano, desabilitado", async () => {
      const { fetch } = zernio({ plano: [[LOJA]], acima: [[LOJA, FILIAL]] });
      const res = await listar(fetch);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      expect((res.contas as ContaZernioEscolha[]).map((c) => [c.id, c.estado])).toEqual([
        [LOJA._id, "conectado"],
        [FILIAL._id, "fora_do_plano"],
      ]);
      expect((res.contas as ContaZernioEscolha[])[1]).not.toHaveProperty("outraNina");
    });

    it("só o número fora do plano: fora_do_plano, com o motivo", async () => {
      const res = await listar(zernio({ plano: [[]], acima: [[FILIAL]] }).fetch);
      expect(res).toEqual({
        ok: false,
        erro: "fora_do_plano",
        mensagem:
          "O número +55 47 8888-0000 está num perfil que passou do limite do plano da Zernio. Aumente o plano ou libere o perfil no painel da Zernio e tente de novo.",
      });
    });

    it("a leitura acima do plano que falha não derruba a lista: os do plano vêm, como antes", async () => {
      for (const acima of [{ status: 500, corpo: {} }, { status: 429, corpo: {} }]) {
        const res = await listar(zernio({ plano: [[LOJA, FILIAL]], acima }).fetch);
        expect(res).toMatchObject({ erro: "escolher_conta", contas: [{ id: LOJA._id }, { id: FILIAL._id }] });
      }
    });

    it("a leitura do plano que falha é o erro, mesmo com a outra certa", async () => {
      const res = await listar(zernio({ plano: { status: 401, corpo: {} }, acima: [[LOJA]] }).fetch);
      expect(res).toMatchObject({ ok: false, erro: "credencial_invalida", campo: "apiKey" });
    });
  });

  describe("a paginação", () => {
    it("lê as páginas pelo nextCursor, e o número da 2ª página aparece", async () => {
      const { fetch, chamadas } = zernio({ plano: [[LOJA], [FILIAL]] });
      const res = await listar(fetch);
      expect(res).toMatchObject({ erro: "escolher_conta", contas: [{ id: LOJA._id }, { id: FILIAL._id }] });
      expect(chamadas.map((c) => c.url)).toContain(`${URL_PLANO}&cursor=c1`);
      expect(chamadas.map((c) => c.url)).toContain(`${URL_ACIMA}&cursor=c1`);
    });

    it("para em 4 páginas (2.000 números) e diz que a lista foi cortada", async () => {
      const paginas = [0, 1, 2, 3, 4].map((i) => [contaReal(`acc_p${i}`, `+55 11 4000-000${i}`, `N${i}`)]);
      const { fetch, chamadas } = zernio({ plano: paginas });
      const res = await listar(fetch);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      expect((res.contas as ContaZernioEscolha[])).toHaveLength(4);
      expect(res.mensagem).toMatch(/A lista passou do limite que a Nina lê de uma vez \(até 2\.000 números\): os que vêm depois não aparecem\.$/);
      expect(chamadas.filter((c) => !c.url.includes("includeOverLimit"))).toHaveLength(4);
    });

    it("o cursor repetido não dá volta sem fim, e a lista que não foi até o fim é instabilidade (pode esconder o número)", async () => {
      const { fetch, chamadas } = zernio({ plano: [[LOJA], [FILIAL]], cursorFixo: "c1" });
      expect(await listar(fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
      expect(chamadas.filter((c) => !c.url.includes("includeOverLimit")).length).toBeLessThanOrEqual(2);
    });

    // rodada 1 do Sol, achado 1: só a lista do plano lida inteira prova que um número está fora dele
    it("a lista do plano cortada em 2.000: o número que só aparece na outra vem com o próprio estado, não fora do plano", async () => {
      const paginas = [0, 1, 2, 3, 4].map((i) => [contaReal(`acc_p${i}`, `+55 11 4000-000${i}`, `N${i}`)]);
      const res = await listar(zernio({ plano: paginas, acima: [[...paginas.slice(0, 4).flat(), FILIAL]] }).fetch);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      expect((res.contas as ContaZernioEscolha[]).find((c) => c.id === FILIAL._id)).toMatchObject({ estado: "conectado" });
    });

    // rodada 2 do Sol, achado 1: a página sem lista e o ciclo de cursores não provam que a lista acabou
    it.each([
      ["sem accounts", { status: 200, corpo: { outra: 1 } }],
      ["accounts que não é lista", { status: 200, corpo: { accounts: { total: 3 } } }],
      ["corpo nulo", { status: 200, corpo: null }],
    ] as Array<[string, Resposta]>)("a página 200 %s é instabilidade, nunca lista vazia", async (_n, r) => {
      expect(await listar(zernio({ plano: r }).fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
      // na conta escolhida, também: nem "não enxerga", nem fora do plano
      const res = await listar(zernio({ plano: r, acima: [[FILIAL]] }).fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id });
      expect(res).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
    });

    it("a 2ª página sem lista, com o número escolhido depois: tente de novo, nunca fora do plano", async () => {
      const chamadas: string[] = [];
      const fetch: Fetch = async (url) => {
        chamadas.push(url);
        const u = new URL(url);
        const acima = u.searchParams.get("includeOverLimit") === "true";
        const corpo = acima
          ? { accounts: [LOJA, FILIAL], pagination: { nextCursor: null } }
          : u.searchParams.get("cursor")
            ? { erro: "página quebrada" }
            : { accounts: [LOJA], pagination: { nextCursor: "c1" } };
        return resposta({ status: 200, corpo });
      };
      expect(await listar(fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id })).toMatchObject({
        ok: false,
        erro: "servidor_inacessivel",
      });
      expect(await listar(fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
    });

    it("o ciclo de cursores (A, B, A) para e é instabilidade, na lista e na conta escolhida", async () => {
      const { fetch, chamadas } = zernio({ plano: [[LOJA], [contaReal("acc_meio", "+55 11 4000-0009", "Meio")]], acima: [[LOJA, FILIAL]], cicloPlano: true });
      expect(await listar(fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
      expect(chamadas.filter((c) => !c.url.includes("includeOverLimit")).length).toBeLessThanOrEqual(3);
      const outra = zernio({ plano: [[LOJA], [contaReal("acc_meio", "+55 11 4000-0009", "Meio")]], acima: [[LOJA, FILIAL]], cicloPlano: true });
      expect(await listar(outra.fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id })).toMatchObject({
        ok: false,
        erro: "servidor_inacessivel",
      });
    });

    // rodada 3 do Sol: o cursor fora do formato não prova o fim; o número sem id não prova ausência
    it.each([
      ["número", 123],
      ["objeto", { proximo: "c1" }],
      ["texto vazio", "  "],
    ])("o nextCursor %s é instabilidade, na lista e na conta escolhida (nunca fora do plano)", async (_n, nextCursor) => {
      const fetch: Fetch = async (url) => {
        const acima = new URL(url).searchParams.get("includeOverLimit") === "true";
        const corpo = acima
          ? { accounts: [LOJA, FILIAL], pagination: { nextCursor: null } }
          : { accounts: [LOJA], pagination: { nextCursor } };
        return resposta({ status: 200, corpo });
      };
      expect(await listar(fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
      expect(await listar(fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id })).toMatchObject({
        ok: false,
        erro: "servidor_inacessivel",
      });
    });

    it("um número de WhatsApp sem id na lista do plano: o que só aparece na outra vale pelo próprio estado", async () => {
      const semId = { ...LOJA, _id: undefined, username: "+55 47 0000-0000" };
      const { fetch } = zernio({ plano: [[LOJA, semId]], acima: [[LOJA, FILIAL]] });
      const res = await listar(fetch);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      expect((res.contas as ContaZernioEscolha[]).find((c) => c.id === FILIAL._id)).toMatchObject({ estado: "conectado" });
      const outra = zernio({ plano: [[LOJA, semId]], acima: [[LOJA, FILIAL]] });
      expect(await listar(outra.fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id })).toEqual({
        ok: true,
        rotulo: "+55 47 8888-0000",
        idExterno: FILIAL._id,
      });
    });

    // rodada 4 do Sol (e a 5, que fechou a família): sem prova nenhuma de quem era o número sem id,
    // a lista não sai incompleta como se fosse inteira: tente de novo
    it("o plano sem prova (um número sem id) e a outra lista parada no meio: tente de novo, nunca uma lista sem o número", async () => {
      const semId = { ...FILIAL, _id: undefined };
      const fetch: Fetch = async (url) => {
        const acima = new URL(url).searchParams.get("includeOverLimit") === "true";
        const corpo = acima
          ? { accounts: [LOJA, FILIAL], pagination: { nextCursor: 42 } }
          : { accounts: [LOJA, semId], pagination: { nextCursor: null } };
        return resposta({ status: 200, corpo });
      };
      expect(await listar(fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
      // a conta escolhida pelo id é achada na outra lista e vale pelo estado dela
      expect(await listar(fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id })).toMatchObject({ ok: true });
    });

    it("o plano inteiro e a outra lista parada no meio: o que só ela traz está fora do plano (a do plano prova a ausência)", async () => {
      const fetch: Fetch = async (url) => {
        const acima = new URL(url).searchParams.get("includeOverLimit") === "true";
        const corpo = acima
          ? { accounts: [LOJA, FILIAL], pagination: { nextCursor: "" } }
          : { accounts: [LOJA], pagination: { nextCursor: null } };
        return resposta({ status: 200, corpo });
      };
      const res = await listar(fetch);
      expect(res).toMatchObject({
        erro: "escolher_conta",
        contas: [{ id: LOJA._id, estado: "conectado" }, { id: FILIAL._id, estado: "fora_do_plano" }],
      });
    });

    // rodada 5 do Sol: a família das leituras parciais, de uma vez. O que se achou fica; só a leitura
    // inteira prova ausência; sem prova, tente de novo
    describe("as leituras parciais (rodada 5 do Sol)", () => {
      /** A Zernio por página: plano e acima, cada um uma lista de respostas, na ordem das páginas. */
      function porPagina(plano: Array<Resposta | "rede">, acima: Array<Resposta | "rede">): Fetch {
        return async (url) => {
          const u = new URL(url);
          const fonte = u.searchParams.get("includeOverLimit") === "true" ? acima : plano;
          const i = Number((u.searchParams.get("cursor") ?? "c0").replace("c", ""));
          const r = fonte[Math.min(i, fonte.length - 1)]!;
          if (r === "rede") throw new Error("caiu a rede");
          return resposta(r);
        };
      }
      const pagina = (contas: unknown[], proximo: unknown = null): Resposta => ({
        status: 200,
        corpo: { accounts: contas, pagination: { nextCursor: proximo } },
      });

      it.each([
        ["404", { status: 404, corpo: {} }],
        ["401", { status: 401, corpo: {} }],
        ["403", { status: 403, corpo: {} }],
      ] as Array<[string, Resposta]>)("a 2ª página do plano com %s: tente de novo (nem 'sem número', nem 'chave recusada')", async (_n, r) => {
        const fetch = porPagina([pagina([LOJA], "c1"), r], [pagina([LOJA, FILIAL])]);
        expect(await listar(fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
        expect(await listar(fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id })).toMatchObject({
          ok: false,
          erro: "servidor_inacessivel",
        });
        // o número já lido na 1ª página vale
        expect(await listar(fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: LOJA._id })).toMatchObject({ ok: true });
      });

      it("a rede que cai na 2ª página do plano: tente de novo, e o número da 1ª continua valendo", async () => {
        const fetch = porPagina([pagina([LOJA], "c1"), "rede"], [pagina([LOJA])]);
        expect(await listar(fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
        expect(await listar(fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: LOJA._id })).toMatchObject({ ok: true });
      });

      it("o plano cortado e a outra lista que falha na 2ª página: o que ela leu na 1ª aparece, com o próprio estado", async () => {
        const cinco = [0, 1, 2, 3, 4].map((i) => pagina([contaReal(`acc_p${i}`, `+55 11 4000-000${i}`, `N${i}`)], `c${i + 1}`));
        const fetch = porPagina(cinco, [pagina([FILIAL], "c1"), { status: 503, corpo: {} }]);
        const res = await listar(fetch);
        if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
        expect((res.contas as ContaZernioEscolha[]).find((c) => c.id === FILIAL._id)).toMatchObject({ estado: "conectado" });
        expect(res.mensagem).toMatch(/os que vêm depois não aparecem/);
      });

      it("o plano cortado sem nenhum número que se escolhe: diz que pode haver depois do corte", async () => {
        const cinco = [0, 1, 2, 3, 4].map((i) =>
          pagina([contaReal(`acc_p${i}`, `+55 11 4000-000${i}`, `N${i}`, { isActive: false })], `c${i + 1}`),
        );
        const res = await listar(porPagina(cinco, [{ status: 503, corpo: {} }]));
        expect(res).toMatchObject({ ok: false, erro: "nao_encontrado" });
        if (!res.ok) expect(res.mensagem).toMatch(/mais números do que a Nina lê de uma vez.*nenhum dos lidos pode ser usado agora\./);
      });

      // rodada 6 do Sol: o corte com um número sem id nas páginas lidas
      it.each([
        ["falhou na 1ª página", [{ status: 503, corpo: {} }]],
        ["parada no meio", [pagina([FILIAL], 7)]],
        ["também cortada", [0, 1, 2, 3, 4].map((i) => pagina([FILIAL], `c${i + 1}`))],
      ] as Array<[string, Resposta[]]>)("o plano cortado com um número sem id e a outra lista sem prova (%s): tente de novo", async (_n, acima) => {
        const cinco = [0, 1, 2, 3, 4].map((i) =>
          pagina(i === 1 ? [{ ...FILIAL, _id: undefined }] : [contaReal(`acc_p${i}`, `+55 11 4000-000${i}`, `N${i}`)], `c${i + 1}`),
        );
        expect(await listar(porPagina(cinco, acima))).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
      });

      it("o plano cortado sem nenhum número identificado: a mensagem do corte, não 'sem número'", async () => {
        const cinco = [0, 1, 2, 3, 4].map((i) => pagina([{ platform: "instagram", _id: `ig${i}` }], `c${i + 1}`));
        const res = await listar(porPagina(cinco, [{ status: 503, corpo: {} }]));
        expect(res).toMatchObject({ ok: false, erro: "nao_encontrado" });
        if (!res.ok) expect(res.mensagem).toMatch(/mais números do que a Nina lê de uma vez/);
      });

      const SEM_ID = { ...FILIAL, _id: undefined };
      it.each([
        ["falhou na 1ª página", [{ status: 503, corpo: {} }]],
        ["falhou na 2ª página", [pagina([LOJA, FILIAL], "c1"), { status: 503, corpo: {} }]],
        ["também com um sem id", [pagina([LOJA, SEM_ID])]],
      ] as Array<[string, Resposta[]]>)("o plano com um número sem id e a outra lista sem prova (%s): tente de novo", async (_n, acima) => {
        const fetch = porPagina([pagina([LOJA, SEM_ID])], acima);
        expect(await listar(fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
      });

      it("o plano com um número sem id, e o escolhido que não aparece: só a lista de todos inteira prova que a chave não o enxerga", async () => {
        const semProva = porPagina([pagina([LOJA, SEM_ID])], [pagina([LOJA, SEM_ID])]);
        expect(await listar(semProva, {}, { apiKey: CHAVE_ZERNIO, accountId: "acc_x" })).toMatchObject({
          ok: false,
          erro: "servidor_inacessivel",
        });
        const comProva = porPagina([pagina([LOJA, SEM_ID])], [pagina([LOJA, FILIAL])]);
        expect(await listar(comProva, {}, { apiKey: CHAVE_ZERNIO, accountId: "acc_x" })).toMatchObject({
          ok: false,
          erro: "nao_encontrado",
          campo: "apiKey",
        });
      });

      it.each([
        ["número", 42],
        ["texto", "c1"],
        ["lista", []],
      ])("o pagination %s (não é objeto) não prova o fim", async (_n, pagination) => {
        const fetch = porPagina([{ status: 200, corpo: { accounts: [LOJA], pagination } }], [pagina([LOJA, FILIAL])]);
        expect(await listar(fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
        expect(await listar(fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id })).toMatchObject({
          ok: false,
          erro: "servidor_inacessivel",
        });
      });

      it("o pagination nulo ou ausente é a lista de uma vez (o formato antigo)", async () => {
        for (const corpo of [{ accounts: [LOJA], pagination: null }, { accounts: [LOJA] }]) {
          const fetch = porPagina([{ status: 200, corpo }], [pagina([LOJA, FILIAL])]);
          expect(await listar(fetch)).toMatchObject({
            erro: "escolher_conta",
            contas: [{ id: LOJA._id, estado: "conectado" }, { id: FILIAL._id, estado: "fora_do_plano" }],
          });
        }
      });
    });

    it("a página que cai no meio (corpo ilegível) é instabilidade, não lista vazia", async () => {
      const fetch: Fetch = async () =>
        ({ status: 200, text: async () => Promise.reject(new Error("caiu")) }) as unknown as Response;
      expect(await listar(fetch)).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
    });
  });

  describe("com accountId: aquele número, nunca outro", () => {
    it("achado e conectado é ok com ele, mesmo com outro conectado (sem pergunta), sem ler mais nada", async () => {
      const { fetch, chamadas } = zernio({ plano: [[LOJA, FILIAL]] });
      expect(await listar(fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id })).toEqual({
        ok: true,
        rotulo: "+55 47 8888-0000",
        idExterno: FILIAL._id,
      });
      expect(chamadas.map((c) => c.url)).toEqual([URL_PLANO]);
    });

    it("achado na 1ª página: não pede a 2ª; na 2ª: pede", async () => {
      const a = zernio({ plano: [[LOJA], [FILIAL]] });
      expect(await listar(a.fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: LOJA._id })).toMatchObject({ ok: true });
      expect(a.chamadas).toHaveLength(1);
      const b = zernio({ plano: [[LOJA], [FILIAL]] });
      expect(await listar(b.fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id })).toMatchObject({ ok: true, idExterno: FILIAL._id });
      expect(b.chamadas.map((c) => c.url)).toEqual([URL_PLANO, `${URL_PLANO}&cursor=c1`]);
    });

    it("com accountId que a chave não enxerga (o id do perfil, o WABA…): nao_encontrado na chave, com o texto claro", async () => {
      for (const outro of ["6a8ca72e48ba2c4cc12291b5", "1046433824661021", "1284322364774811", "acc_9"]) {
        const res = await listar(zernio({ plano: [[LOJA, FILIAL]] }).fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: outro });
        expect(res).toEqual({
          ok: false,
          erro: "nao_encontrado",
          campo: "apiKey",
          mensagem:
            "Essa chave da Zernio não enxerga o número escolhido. Confira se a chave é da mesma conta da Zernio desse número.",
        });
      }
    });

    it("com accountId de um número desconectado: diz que ele está desconectado, sem trocar por outro", async () => {
      const res = await listar(
        zernio({ plano: [[LOJA, { ...FILIAL, needsReconnection: true }]] }).fetch,
        {},
        { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id },
      );
      expect(res).toEqual({
        ok: false,
        erro: "instancia_desconectada",
        mensagem: "O número +55 47 8888-0000 está desconectado na Zernio. Reconecte no painel da Zernio e tente de novo.",
      });
    });

    it("com accountId de um número bloqueado na Meta: numero_bloqueado (o servidor recusa, não só a tela)", async () => {
      const res = await listar(
        zernio({ plano: [[LOJA, { ...FILIAL, metadata: { ...FILIAL.metadata, metaSendBlocked: true } }]] }).fetch,
        {},
        { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id },
      );
      expect(res).toMatchObject({ ok: false, erro: "numero_bloqueado" });
    });

    it("com accountId de um número fora do plano: fora_do_plano, lido só depois de não achar no plano", async () => {
      const { fetch, chamadas } = zernio({ plano: [[LOJA]], acima: [[LOJA, FILIAL]] });
      const res = await listar(fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id });
      expect(res).toMatchObject({ ok: false, erro: "fora_do_plano" });
      expect(chamadas.map((c) => c.url)).toEqual([URL_PLANO, URL_ACIMA]);
    });

    // rodada 1 do Sol, achado 1: a leitura incompleta não vira "fora do plano" (nem no Conferir)
    it("o plano com o cursor repetido, sem o número, e o número na outra lista: tente de novo, nunca fora_do_plano", async () => {
      const { fetch } = zernio({ plano: [[LOJA], [LOJA]], acima: [[LOJA, FILIAL]], cursorFixoPlano: "c1" });
      const res = await listar(fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id });
      expect(res).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
    });

    it("o plano cortado em 2.000 sem o número, e o número na outra lista: vale o estado dele (ok), não fora_do_plano", async () => {
      const paginas = [0, 1, 2, 3, 4].map((i) => [contaReal(`acc_p${i}`, `+55 11 4000-000${i}`, `N${i}`)]);
      const res = await listar(
        zernio({ plano: paginas, acima: [[FILIAL]] }).fetch,
        {},
        { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id },
      );
      expect(res).toEqual({ ok: true, rotulo: "+55 47 8888-0000", idExterno: FILIAL._id });
    });

    it("não achado no plano e a leitura acima dele fora do ar: tente de novo, sem culpar a chave", async () => {
      const res = await listar(zernio({ plano: [[LOJA]], acima: { status: 503, corpo: {} } }).fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id });
      expect(res).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
    });

    it("a lista cortada em 2.000 sem o número: diz isso, sem culpar a chave e sem erro definitivo (o Conferir não grava)", async () => {
      const paginas = [0, 1, 2, 3, 4].map((i) => [contaReal(`acc_p${i}`, `+55 11 4000-000${i}`, `N${i}`)]);
      const res = await listar(zernio({ plano: paginas }).fetch, {}, { apiKey: CHAVE_ZERNIO, accountId: "acc_longe" });
      expect(res).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
      if (!res.ok) {
        expect(res.mensagem).toMatch(/mais números do que a Nina lê de uma vez \(até 2\.000\), e o número escolhido não está entre os lidos\./);
        expect(res).not.toHaveProperty("campo");
      }
    });
  });

  describe("pode estar em outra Nina (F9)", () => {
    const EDGE_MINHA = `https://${REF}.supabase.co/functions/v1/nina-whatsapp/zernio/${MINHA}`;
    const EDGE_ALHEIA = `https://${OUTRO_REF}.supabase.co/functions/v1/nina-whatsapp/zernio/${ALHEIA}`;
    const LEGADO_MINHA = `https://nina-da-empresa.lovable.app/api/public/whatsapp/zernio/${MINHA}`;
    const LEGADO_ALHEIA = `https://copia-b.lovable.app/api/public/whatsapp/zernio/${ALHEIA}`;

    async function outras(webhooks: unknown[] | Resposta, ids: readonly string[] | null | Error = [MINHA]) {
      const { fetch, chamadas } = zernio({ plano: [[A1, A2, B1]], webhooks });
      const { opcoes, lidas } = opcoesZernio(ids);
      const res = await listar(fetch, opcoes);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      const marca = Object.fromEntries((res.contas as ContaZernioEscolha[]).map((c) => [c.rotulo, c.outraNina ?? "-"]));
      return { marca, lidas, chamadas };
    }

    it("o webhook da edge de outra cópia, filtrado por B1: só B1 leva o selo", async () => {
      const { marca, lidas, chamadas } = await outras([webhook(EDGE_ALHEIA, { accountIds: [B1._id] })]);
      expect(marca).toEqual({ "+55 21 5000-0001": "sim", "+55 11 4000-0001": "-", "+55 11 4000-0002": "-" });
      // nenhum webhook no caminho antigo: as conexões desta cópia nem são lidas
      expect(lidas).not.toHaveBeenCalled();
      expect(chamadas.map((c) => c.url)).toContain("https://zernio.com/api/v1/webhooks/settings");
    });

    it("sem filtro de conta e com o perfil A: A1 e A2 levam o selo, B1 não", async () => {
      const { marca } = await outras([webhook(EDGE_ALHEIA, { accountIds: null, profileIds: [PERFIL_A._id] })]);
      expect(marca).toEqual({ "+55 21 5000-0001": "-", "+55 11 4000-0001": "sim", "+55 11 4000-0002": "sim" });
    });

    it("sem filtro nenhum: todos levam o selo", async () => {
      const { marca } = await outras([webhook(EDGE_ALHEIA, { accountIds: undefined })]);
      expect(Object.values(marca)).toEqual(["sim", "sim", "sim"]);
    });

    it("o filtro fora do formato conta como 'recebe' (perguntar é o lado seguro)", async () => {
      const { marca } = await outras([webhook(EDGE_ALHEIA, { accountIds: "todas" })]);
      expect(Object.values(marca)).toEqual(["sim", "sim", "sim"]);
    });

    // rodada 2 do Sol, achado 2: um item que não é id em texto deixa o filtro indeterminado
    it.each([
      ["accountIds com null", { accountIds: [null] }],
      ["accountIds com número", { accountIds: [123] }],
      ["profileIds com objeto", { accountIds: [], profileIds: [{ _id: "x" }] }],
      ["accountIds com texto vazio", { accountIds: [""] }],
    ])("o filtro com item inválido (%s) conta como 'recebe'", async (_n, filtro) => {
      const { marca } = await outras([webhook(EDGE_ALHEIA, filtro)]);
      expect(Object.values(marca)).toEqual(["sim", "sim", "sim"]);
    });

    it("o webhook desta cópia (a edge com o ref próprio, ou o caminho antigo com uma conexão dela) não conta", async () => {
      const { marca, lidas } = await outras([
        webhook(EDGE_MINHA, { accountIds: [B1._id] }),
        webhook(LEGADO_MINHA, { accountIds: [A1._id] }),
      ]);
      expect(Object.values(marca)).toEqual(["-", "-", "-"]);
      expect(lidas).toHaveBeenCalledTimes(1);
    });

    it("o caminho antigo de outra cópia conta; desligado (isActive false) não", async () => {
      const { marca } = await outras([
        webhook(LEGADO_ALHEIA, { accountIds: [A1._id] }),
        webhook(EDGE_ALHEIA, { accountIds: [A2._id], isActive: false }),
      ]);
      expect(marca).toEqual({ "+55 21 5000-0001": "-", "+55 11 4000-0001": "sim", "+55 11 4000-0002": "-" });
    });

    it("sem conseguir ler as conexões desta cópia, o caminho antigo conta como de outra (com a confirmação)", async () => {
      for (const ids of [null, new Error("banco fora")]) {
        const { marca } = await outras([webhook(LEGADO_MINHA, { accountIds: [A1._id] })], ids);
        expect(marca["+55 11 4000-0001"]).toBe("sim");
      }
    });

    it("webhook de outro sistema (FlowCRM, Disparo) ou de outro gateway não é outra Nina", async () => {
      const { marca } = await outras([
        webhook("https://flowcrm.exemplo.com/functions/v1/zernio-webhook", { accountIds: [] }),
        webhook(`https://${OUTRO_REF}.supabase.co/functions/v1/nina-whatsapp/meta/${ALHEIA}`, { accountIds: [] }),
        webhook(`https://${OUTRO_REF}.supabase.co/functions/v1/nina-whatsapp/zernio/nao-e-uuid`, { accountIds: [] }),
      ]);
      expect(Object.values(marca)).toEqual(["-", "-", "-"]);
    });

    it.each([
      ["403 (chave só de perfil)", { status: 403, corpo: { error: "Forbidden" } }],
      ["500", { status: 500, corpo: {} }],
      ["corpo fora do formato", { status: 200, corpo: { outra: 1 } }],
    ] as Array<[string, Resposta]>)("a lista dos webhooks que não vem (%s): cada número sai 'nao_conferido', e a escolha segue", async (_n, r) => {
      const { marca } = await outras(r);
      expect(Object.values(marca)).toEqual(["nao_conferido", "nao_conferido", "nao_conferido"]);
    });

    it("os números que não se escolhem não levam o selo", async () => {
      const { fetch } = zernio({ plano: [[A1, { ...B1, isActive: false }]], webhooks: [webhook(EDGE_ALHEIA, { accountIds: [] })] });
      const res = await listar(fetch, opcoesZernio().opcoes);
      if (res.ok || res.erro !== "escolher_conta") throw new Error("esperava a escolha");
      expect((res.contas as ContaZernioEscolha[]).map((c) => [c.id, c.outraNina ?? "-"])).toEqual([
        [B1._id, "-"],
        [A1._id, "sim"],
      ]);
    });

    it("o segredo dos webhooks dos outros nunca sai na resposta", async () => {
      const { fetch } = zernio({ plano: [[A1]], webhooks: [webhook(EDGE_ALHEIA, { secret: "SEGREDO-DO-FLOWCRM-123456" })] });
      const res = await listar(fetch, opcoesZernio().opcoes);
      expect(JSON.stringify(res)).not.toContain("SEGREDO-DO-FLOWCRM-123456");
      expect(JSON.stringify(res)).not.toContain(OUTRO_REF);
    });
  });

  it("os textos da lista (rótulo, nome e o nome do perfil, aninhado) passam pela blindagem da chave", async () => {
    const eco = {
      ...FILIAL,
      displayName: `eco ${CHAVE_ZERNIO}`,
      username: CHAVE_ZERNIO,
      metadata: {},
      profileId: { _id: "perfil_eco", name: `perfil ${CHAVE_ZERNIO}` },
    };
    const res = await listar(zernio({ plano: [[LOJA, eco]] }).fetch);
    expect(res).toMatchObject({ ok: false, erro: "escolher_conta" });
    semSegredo(res);
  });

  rodarCasos("zernio", [
    ["200", { status: 200, corpo: contas }, "escolher_conta", undefined],
    ["200 sem número de WhatsApp", { status: 200, corpo: { accounts: [{ _id: "acc_2", platform: "instagram", username: "x" }] } }, "nao_encontrado", undefined],
    ["200 com a lista vazia", { status: 200, corpo: { accounts: [], hasAnalyticsAccess: true } }, "nao_encontrado", undefined],
    ["401", { status: 401, corpo: { error: "Unauthorized" } }, "credencial_invalida", "apiKey"],
    ["403", { status: 403, corpo: { error: "Forbidden" } }, "credencial_invalida", "apiKey"],
    ["404", { status: 404, corpo: { error: "Not found" } }, "nao_encontrado", undefined],
    ["429", { status: 429, corpo: { error: "Too many requests", details: { retryAfterSeconds: 30 } } }, "servidor_inacessivel", undefined],
    ["500", { status: 500, corpo: { error: "x" } }, "servidor_inacessivel", undefined],
  ]);
});

describe("validarConexao: Z-API", () => {
  it("chama GET /status da instância com o cabeçalho Client-Token", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { connected: true, error: "You are already connected.", smartphoneConnected: true } });
    const res = await validar("zapi", undefined, fetch);
    expect(res).toEqual({ ok: true, rotulo: "Instância 3C2A0B1C2D3E4F" });
    expect(chamadas[0]!.url).toBe(`https://api.z-api.io/instances/3C2A0B1C2D3E4F/token/${TOKEN_ZAPI}/status`);
    expect(chamadas[0]!.init.method).toBe("GET");
    expect(cabecalhos(chamadas[0]!.init)["Client-Token"]).toBe(CLIENT_TOKEN);
  });

  rodarCasos("zapi", [
    ["200 conectada", { status: 200, corpo: { connected: true, smartphoneConnected: true } }, "ok", undefined],
    ["200 desconectada", { status: 200, corpo: { connected: false, error: "You are not connected.", smartphoneConnected: false } }, "instancia_desconectada", undefined],
    ["200 sem sessão", { status: 200, corpo: { connected: false, error: "You need to restore the session." } }, "instancia_desconectada", undefined],
    ["200 sem Client-Token", { status: 200, corpo: { error: "null not allowed" } }, "credencial_invalida", "clientToken"],
    ["400 sem Client-Token", { status: 400, corpo: { error: "Client-Token null not allowed" } }, "credencial_invalida", "clientToken"],
    ["401", { status: 401, corpo: { error: "Unauthorized" } }, "credencial_invalida", "instanceToken"],
    ["403 do Client-Token", { status: 403, corpo: { error: "Client-Token is not valid" } }, "credencial_invalida", "clientToken"],
    ["404", { status: 404, corpo: { error: "Instance not found" } }, "nao_encontrado", "instanceId"],
    ["429", { status: 429, corpo: {} }, "servidor_inacessivel", undefined],
    ["500", { status: 500, corpo: {} }, "servidor_inacessivel", undefined],
  ]);
});

describe("validarConexao: Evolution", () => {
  it("chama GET /instance/connectionState/{instância} com o cabeçalho apikey", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { instance: { instanceName: "vendas", state: "open" } } });
    const res = await validar("evolution", undefined, fetch);
    expect(res).toEqual({ ok: true, rotulo: "Instância “vendas” em evolution.suaempresa.com.br" });
    expect(chamadas[0]!.url).toBe("https://evolution.suaempresa.com.br/instance/connectionState/vendas");
    expect(chamadas[0]!.init.method).toBe("GET");
    expect(cabecalhos(chamadas[0]!.init)["apikey"]).toBe(CHAVE_EVOLUTION);
  });

  rodarCasos("evolution", [
    ["200 aberta", { status: 200, corpo: { instance: { instanceName: "vendas", state: "open" } } }, "ok", undefined],
    ["200 fechada", { status: 200, corpo: { instance: { instanceName: "vendas", state: "close" } } }, "instancia_desconectada", undefined],
    ["200 conectando", { status: 200, corpo: { instance: { state: "connecting" } } }, "instancia_desconectada", undefined],
    ["200 que não é Evolution", { status: 200, corpo: "<html>ok</html>" }, "servidor_inacessivel", "serverUrl"],
    ["401", { status: 401, corpo: { status: 401, error: "Unauthorized", response: { message: "Unauthorized" } } }, "credencial_invalida", "apiKey"],
    ["403", { status: 403, corpo: { status: 403, error: "Forbidden", response: { message: "Forbidden" } } }, "credencial_invalida", "apiKey"],
    ["404", { status: 404, corpo: { status: 404, error: "Not Found", response: { message: ["The \"vendas\" instance does not exist"] } } }, "nao_encontrado", "instanceName"],
    ["429", { status: 429, corpo: {} }, "servidor_inacessivel", undefined],
    ["500", { status: 500, corpo: { status: 500, error: "Internal Server Error" } }, "servidor_inacessivel", "serverUrl"],
    ["503 de licença", { status: 503, corpo: { success: false, error: { code: "LICENSE_REQUIRED", message: "x" } } }, "servidor_inacessivel", "serverUrl"],
  ]);

  it("servidor fora do ar vira servidor_inacessivel no campo da URL", async () => {
    const fetch: Fetch = async (url) => {
      throw new TypeError(`fetch failed ${url} ${CHAVE_EVOLUTION}`);
    };
    const res = await validar("evolution", undefined, fetch);
    expect(res).toMatchObject({ ok: false, erro: "servidor_inacessivel", campo: "serverUrl" });
    semSegredo(res);
  });

  it("URL sem https, com senha ou de rede interna não é chamada", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200 });
    for (const serverUrl of [
      "http://evolution.suaempresa.com.br",
      "evolution.suaempresa.com.br",
      "https://usuario:senha@evolution.suaempresa.com.br",
      "https://localhost:8080",
      "https://127.0.0.1",
      "https://10.0.0.5",
      "https://192.168.0.10",
      "https://172.20.1.1",
      "https://169.254.169.254",
      "https://[::1]",
    ]) {
      const res = await validar("evolution", { ...CAMPOS.evolution, serverUrl }, fetch);
      expect(res).toMatchObject({ ok: false, erro: "servidor_inacessivel", campo: "serverUrl" });
    }
    expect(chamadas).toHaveLength(0);
  });

  it("aceita servidor com caminho e tira a barra do fim", () => {
    expect(baseEvolution("https://api.empresa.com/evolution/")).toEqual({
      base: "https://api.empresa.com/evolution",
      host: "api.empresa.com",
    });
    expect(baseEvolution("https://evo.empresa.com/")?.base).toBe("https://evo.empresa.com");
  });
});

describe("validarConexao: Lovable", () => {
  it("devolve nao_suportado sem chamar nada", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200 });
    const res = await validar("lovable", {}, fetch);
    expect(res).toMatchObject({ ok: false, erro: "nao_suportado" });
    if (!res.ok) expect(res.mensagem).toMatch(/Lovable/);
    expect(chamadas).toHaveLength(0);
  });
});

describe("validarConexao: a credencial nunca sai", () => {
  const gateways: Array<Exclude<Gateway, "lovable">> = ["meta", "zernio", "zapi", "evolution"];

  // cada gateway só conhece as credenciais dele: é isso que ele poderia ecoar
  const doGateway: Record<Exclude<Gateway, "lovable">, string[]> = {
    meta: [TOKEN_META, APP_SECRET],
    zernio: [CHAVE_ZERNIO],
    zapi: [TOKEN_ZAPI, CLIENT_TOKEN],
    evolution: [CHAVE_EVOLUTION],
  };

  it("nem quando o gateway ecoa a credencial no corpo", async () => {
    for (const g of gateways) {
      const eco = `recebido ${doGateway[g].join(" ")}`;
      for (const status of [200, 400, 401, 403, 404, 429, 500, 503]) {
        const corpo = { error: { message: eco, code: eco }, display_phone_number: eco, accounts: [{ platform: "whatsapp", phoneNumber: eco }], connected: false, instance: { state: eco } };
        const { fetch } = fetchFalso({ status, corpo });
        const res = await validar(g, undefined, fetch);
        semSegredo(res);
      }
    }
  });

  it("nem quando o fetch lança um erro com a URL e a credencial", async () => {
    for (const g of gateways) {
      const fetch: Fetch = async (url, init) => {
        throw new Error(`falhou ${url} ${JSON.stringify(init?.headers)}`);
      };
      const res = await validar(g, undefined, fetch);
      expect(res).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
      semSegredo(res);
    }
  });

  it("a validação da entrada lança erro sem a credencial", () => {
    const ruins: unknown[] = [
      { gateway: "telegram", campos: { token: TOKEN_META } },
      { gateway: "meta", campos: { token: 123 } },
      { gateway: "meta", campos: [TOKEN_META] },
      { gateway: "meta", campos: { token: TOKEN_META + "x".repeat(3000) } },
      TOKEN_META,
      null,
    ];
    for (const r of ruins) {
      let lancado: unknown;
      try {
        lerEntradaConexao(r);
      } catch (e) {
        lancado = e;
      }
      expect(lancado).toBeInstanceOf(Error);
      const e = lancado as Error;
      expect(`${e.message} ${e.stack ?? ""}`).not.toContain(TOKEN_META);
    }
  });

  it("a validação da entrada aceita o contrato", () => {
    expect(lerEntradaConexao({ gateway: "zapi", campos: { instanceId: "a", instanceToken: "b", clientToken: "c" } })).toEqual({
      gateway: "zapi",
      campos: { instanceId: "a", instanceToken: "b", clientToken: "c" },
    });
    expect(lerEntradaConexao({ gateway: "lovable" })).toEqual({ gateway: "lovable", campos: {} });
  });
});
