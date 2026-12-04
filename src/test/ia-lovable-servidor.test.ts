// A IA do Lovable no servidor (spec): a conferência sem chave, a lista, os
// pedidos ao gateway (URL, cabeçalhos, corpo) com o fetch simulado, a classificação dos erros, a
// ordem da escuta, a Consultora e o documento. Nada sai da máquina.
import { APICallError, generateText, jsonSchema } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fontesDaEscuta, fonteDaEscuta, type ResumoChaveEscuta } from "@/features/ia/escuta";
import {
  formatoDaIA,
  formatoDoModeloLovable,
  MENSAGEM_FORA_DO_LOVABLE,
  MENSAGEM_LOVABLE_SEM_CREDITO,
  MODELOS_ESCUTA_LOVABLE,
} from "@/features/ia/lovable";
import { chaveDoLovable } from "@/features/ia/lovable.server";
import { modelosDo } from "@/features/ia/modelos";
import { classificarErroIA } from "@/features/mensageria/ia/erros";
import { criarModelo, opcoesDoProvedor } from "@/features/mensageria/ia/modelo.server";
import { escolherModelo, limiteDeSaida, MAX_SAIDA, FOLGA_RACIOCINIO, opcoesDaConsultora } from "@/features/plataforma/consultora/modelo";
import { validarChaveIALogica, type ResultadoChaveIA } from "@/features/servidor/chave-ia";
import type { Fetch } from "@/features/servidor/http";
import { listarModelosLogica } from "@/features/servidor/listar-modelos-logica";

const CHAVE_LOVABLE = "lov-chave-falsa-do-ambiente-0123456789";
const GATEWAY = "https://ai.gateway.lovable.dev/v1";

type Pedido = { url: string; init: RequestInit };

/** fetch falso: guarda os pedidos e responde o status pedido. */
function fetchFalso(status: number, corpo: unknown = {}) {
  const pedidos: Pedido[] = [];
  const fetch: Fetch = vi.fn(async (url: string, init?: RequestInit) => {
    pedidos.push({ url, init: init ?? {} });
    return new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
  });
  return { fetch, pedidos };
}

function semSegredo(r: ResultadoChaveIA) {
  expect(JSON.stringify(r)).not.toContain(CHAVE_LOVABLE);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("IA do Lovable: o formato de cada modelo", () => {
  it("o prefixo diz o formato; outro fabricante não é oferecido", () => {
    expect(formatoDoModeloLovable("anthropic/claude-haiku-5-5")).toBe("anthropic");
    expect(formatoDoModeloLovable("openai/gpt-6-luna")).toBe("openai");
    expect(formatoDoModeloLovable("google/gemini-3.8-flash")).toBeNull();
    expect(formatoDoModeloLovable("claude-haiku-5-5")).toBeNull();
    expect(formatoDoModeloLovable(" anthropic/../x ")).toBeNull();
    expect(formatoDaIA("anthropic", "qualquer")).toBe("anthropic");
    expect(formatoDaIA("openrouter", "anthropic/claude-haiku-5.5")).toBe("openrouter");
    expect(formatoDaIA("lovable", "openai/gpt-6-luna")).toBe("openai");
    expect(formatoDaIA("groq", "whisper")).toBeNull();
  });

  it("a lista: 3 modelos, o Haiku recomendado, e todos com caminho conhecido", () => {
    const lista = modelosDo("lovable");
    expect(lista.map((m) => m.id)).toEqual(["anthropic/claude-haiku-5-5", "anthropic/claude-sonnet-5-5", "openai/gpt-6-luna"]);
    expect(lista.filter((m) => m.recomendado).map((m) => m.id)).toEqual(["anthropic/claude-haiku-5-5"]);
    for (const m of lista) expect(formatoDoModeloLovable(m.id), m.id).not.toBeNull();
  });

  it("a chave do ambiente: aparada; vazia ou ausente é fora do Lovable", () => {
    vi.stubEnv("LOVABLE_API_KEY", `  ${CHAVE_LOVABLE}  `);
    expect(chaveDoLovable()).toBe(CHAVE_LOVABLE);
    vi.stubEnv("LOVABLE_API_KEY", "   ");
    expect(chaveDoLovable()).toBeNull();
  });
});

describe("IA do Lovable: a conferência (validarChaveIALogica)", () => {
  const entrada = (modelo = "anthropic/claude-haiku-5-5") => ({ provedor: "lovable" as const, chave: "", modelo });

  it("fora do Lovable (sem a chave no ambiente): a mensagem clara, sem chamar ninguém", async () => {
    const { fetch, pedidos } = fetchFalso(200);
    const r = await validarChaveIALogica(entrada(), { fetch, chaveLovable: null });
    expect(r).toEqual({ ok: false, erro: "provedor_fora", mensagem: MENSAGEM_FORA_DO_LOVABLE });
    expect(pedidos).toHaveLength(0);
  });

  it("anthropic/*: POST /v1/messages com Bearer, o cabeçalho do SDK e max_tokens 1; aceita sem devolver chave nem 4 últimos", async () => {
    const { fetch, pedidos } = fetchFalso(200, { id: "msg_1" });
    const r = await validarChaveIALogica(entrada(), { fetch, chaveLovable: CHAVE_LOVABLE });
    expect(r).toEqual({ ok: true, ultimos4: "" });
    expect(pedidos).toHaveLength(1);
    const [p] = pedidos;
    expect(p!.url).toBe(`${GATEWAY}/messages`);
    const h = new Headers(p!.init.headers);
    expect(h.get("authorization")).toBe(`Bearer ${CHAVE_LOVABLE}`);
    expect(h.get("x-lovable-aig-sdk")).toBe("fetch");
    expect(h.has("x-api-key")).toBe(false);
    expect(JSON.parse(String(p!.init.body))).toEqual({
      model: "anthropic/claude-haiku-5-5",
      max_tokens: 1,
      messages: [{ role: "user", content: "Oi" }],
    });
    expect(String(p!.init.body)).not.toContain(CHAVE_LOVABLE);
  });

  it("openai/*: POST /v1/responses, sem guardar a conversa", async () => {
    const { fetch, pedidos } = fetchFalso(200, { id: "resp_1" });
    const r = await validarChaveIALogica(entrada("openai/gpt-6-luna"), { fetch, chaveLovable: CHAVE_LOVABLE });
    expect(r.ok).toBe(true);
    expect(pedidos[0]!.url).toBe(`${GATEWAY}/responses`);
    expect(JSON.parse(String(pedidos[0]!.init.body))).toEqual({
      model: "openai/gpt-6-luna",
      input: "Oi",
      max_output_tokens: 16,
      store: false,
    });
  });

  it("modelo fora da lista do Lovable: recusado sem chamar o gateway", async () => {
    const { fetch, pedidos } = fetchFalso(200);
    const r = await validarChaveIALogica(entrada("google/gemini-3.8-flash"), { fetch, chaveLovable: CHAVE_LOVABLE });
    expect(r).toMatchObject({ ok: false, erro: "modelo_indisponivel" });
    expect(pedidos).toHaveLength(0);
  });

  it.each([
    [402, "sem_credito", MENSAGEM_LOVABLE_SEM_CREDITO],
    // no gateway do Lovable, o 403 é o workspace sem créditos ou com a IA bloqueada (não a chave)
    [403, "sem_credito", MENSAGEM_LOVABLE_SEM_CREDITO],
    [401, "chave_invalida", expect.stringContaining("O Lovable recusou a chave de IA deste projeto")],
    [429, "provedor_fora", expect.stringContaining("chamadas demais")],
    [404, "modelo_indisponivel", expect.stringContaining("não está disponível na IA do Lovable")],
    [500, "provedor_fora", expect.stringContaining("não respondeu como esperado")],
  ] as const)("HTTP %s → %s", async (status, erro, mensagem) => {
    const { fetch } = fetchFalso(status, { error: { message: `ecoa ${CHAVE_LOVABLE}` } });
    const r = await validarChaveIALogica(entrada(), { fetch, chaveLovable: CHAVE_LOVABLE });
    expect(r).toEqual({ ok: false, erro, mensagem });
    semSegredo(r);
  });

  it("sem rede: a mensagem da IA do Lovable, sem a chave", async () => {
    const fetch: Fetch = vi.fn(async () => {
      throw new TypeError(`fetch failed ${CHAVE_LOVABLE}`);
    });
    const r = await validarChaveIALogica(entrada(), { fetch, chaveLovable: CHAVE_LOVABLE });
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora", mensagem: expect.stringContaining("IA do Lovable") });
    semSegredo(r);
  });
});

describe("IA do Lovable: a lista de modelos (listarModelosLogica)", () => {
  it("é a nossa, sem chave e sem pedido nenhum, com o preço e a origem lovable (sem o aviso de reserva)", async () => {
    const { fetch, pedidos } = fetchFalso(200);
    const r = await listarModelosLogica({ provedor: "lovable" }, { fetch });
    expect(pedidos).toHaveLength(0);
    expect(r).toEqual({
      ok: true,
      origem: "lovable",
      modelos: [
        { id: "anthropic/claude-haiku-5-5", nome: "Claude Haiku 5.5", perfil: "Rápido e barato", precoEntrada: 0.1, precoSaida: 0.5, recomendado: true },
        { id: "anthropic/claude-sonnet-5-5", nome: "Claude Sonnet 5.5", perfil: "Equilibrado", precoEntrada: 2, precoSaida: 10, recomendado: false },
        { id: "openai/gpt-6-luna", nome: "GPT-6 Luna", perfil: "Rápido e barato, da OpenAI", precoEntrada: 0.1, precoSaida: 0.5, recomendado: false },
      ],
    });
  });
});

describe("IA do Lovable: a classificação dos erros (classificarErroIA)", () => {
  const erro = (status: number, corpo: unknown = { error: { message: "x" } }) =>
    new APICallError({
      message: "x",
      url: `${GATEWAY}/messages`,
      requestBodyValues: {},
      statusCode: status,
      responseBody: JSON.stringify(corpo),
    });

  it("402 e 403 → sem crédito (marca a linha, sem repetir); 429 e 5xx passageiros; 401 chave inválida", () => {
    expect(classificarErroIA(erro(402), "lovable")).toEqual({
      motivo: "sem_credito",
      passageiro: false,
      statusChave: "sem_credito",
      codigo: "http_402",
    });
    expect(classificarErroIA(erro(403), "lovable")).toEqual({
      motivo: "sem_credito",
      passageiro: false,
      statusChave: "sem_credito",
      codigo: "http_403",
    });
    expect(classificarErroIA(erro(429), "lovable")).toEqual({ motivo: "erro_provedor", passageiro: true, codigo: "http_429" });
    expect(classificarErroIA(erro(503), "lovable")).toMatchObject({ motivo: "erro_provedor", passageiro: true });
    expect(classificarErroIA(erro(401), "lovable")).toMatchObject({ motivo: "chave_invalida", statusChave: "invalida" });
    // nos outros provedores, o 403 continua sendo a chave
    expect(classificarErroIA(erro(403), "anthropic")).toMatchObject({ motivo: "chave_invalida" });
  });
});

describe("IA do Lovable: o pedido do cérebro (criarModelo)", () => {
  let pedidos: { url: string; headers: Headers; corpo: Record<string, unknown> }[] = [];

  function responder(status: number, corpo: unknown) {
    pedidos = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        pedidos.push({ url: String(url), headers: new Headers(init.headers), corpo: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
      }),
    );
  }

  const chave = (modelo: string, segredo = CHAVE_LOVABLE) => ({
    id: "k-lov",
    provedor: "lovable" as const,
    modelo,
    workspace_id: null,
    chave: segredo,
  });

  const ferramentas = {
    marcar: {
      description: "marca algo",
      inputSchema: jsonSchema<{ x: string }>({ type: "object", properties: { x: { type: "string" } }, required: ["x"] }),
    },
  };

  it("anthropic/*: /v1/messages no gateway, Bearer e o cabeçalho do SDK, sem x-api-key; o cache e as ferramentas vão", async () => {
    responder(500, { error: { message: "x" } });
    const c = chave("anthropic/claude-haiku-5-5");
    const erro = await generateText({
      model: criarModelo(c),
      instructions: "regras",
      messages: [{ role: "user", content: "oi" }],
      tools: ferramentas,
      maxRetries: 0,
      providerOptions: opcoesDoProvedor(c),
    }).catch((e: unknown) => e);
    expect(pedidos).toHaveLength(1);
    const [p] = pedidos;
    expect(p!.url).toBe(`${GATEWAY}/messages`);
    expect(p!.headers.get("authorization")).toBe(`Bearer ${CHAVE_LOVABLE}`);
    expect(p!.headers.get("x-lovable-aig-sdk")).toBe("fetch");
    expect(p!.headers.has("x-api-key")).toBe(false);
    expect(p!.corpo["model"]).toBe("anthropic/claude-haiku-5-5");
    expect(p!.corpo["cache_control"]).toEqual({ type: "ephemeral" });
    expect((p!.corpo["tools"] as { name: string }[]).map((t) => t.name)).toEqual(["marcar"]);
    expect(JSON.stringify(p!.corpo)).not.toContain(CHAVE_LOVABLE);
    // o erro vem como o de qualquer provedor (a rodada classifica)
    expect(classificarErroIA(erro, "lovable")).toMatchObject({ motivo: "erro_provedor", passageiro: true });
  });

  it("openai/*: /v1/responses no gateway, store false, instruções como developer e o raciocínio cifrado de volta", async () => {
    responder(500, { error: { message: "x" } });
    const c = chave("openai/gpt-6-luna");
    await generateText({
      model: criarModelo(c),
      instructions: "regras",
      messages: [{ role: "user", content: "oi" }],
      maxRetries: 0,
      providerOptions: opcoesDoProvedor(c),
    }).catch(() => undefined);
    const [p] = pedidos;
    expect(p!.url).toBe(`${GATEWAY}/responses`);
    expect(p!.headers.get("authorization")).toBe(`Bearer ${CHAVE_LOVABLE}`);
    expect(p!.headers.get("x-lovable-aig-sdk")).toBe("fetch");
    expect(p!.corpo["model"]).toBe("openai/gpt-6-luna");
    expect(p!.corpo["store"]).toBe(false);
    expect(p!.corpo["include"]).toEqual(["reasoning.encrypted_content"]);
    const entrada = p!.corpo["input"] as { role: string }[];
    expect(entrada[0]!.role).toBe("developer");
  });

  it("sem a chave do ambiente (fora do Lovable) ou com outro fabricante: lança, e a rodada trata como chave inválida", () => {
    expect(() => criarModelo(chave("anthropic/claude-haiku-5-5", ""))).toThrow("fora_do_lovable");
    expect(() => criarModelo(chave("google/gemini-3.8-flash"))).toThrow("provedor_sem_resposta");
  });

  it("as opções pelo formato: anthropic/* com o cache, openai/* com store false e o raciocínio", () => {
    expect(opcoesDoProvedor({ provedor: "lovable", modelo: "anthropic/claude-sonnet-5-5" })).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
    expect(opcoesDoProvedor({ provedor: "lovable", modelo: "openai/gpt-6-luna" })).toEqual({
      openai: { store: false, forceReasoning: true },
    });
    // a OpenAI direta continua como antes
    expect(opcoesDoProvedor({ provedor: "openai", modelo: "gpt-6-luna" })).toEqual({ openai: { store: false } });
  });
});

describe("IA do Lovable: a Consultora", () => {
  it("o mais barato da lista do Lovable (o Haiku, no empate com o Luna); o do cérebro fica se já é o mais barato", () => {
    expect(escolherModelo("lovable", "anthropic/claude-sonnet-5-5")).toEqual({ modelo: "anthropic/claude-haiku-5-5", doCerebro: false });
    expect(escolherModelo("lovable", "openai/gpt-6-luna")).toEqual({ modelo: "openai/gpt-6-luna", doCerebro: true });
  });

  it("o limite e as opções seguem o formato do modelo escolhido", () => {
    expect(limiteDeSaida("lovable", "anthropic/claude-haiku-5-5")).toBe(MAX_SAIDA);
    expect(limiteDeSaida("lovable", "openai/gpt-6-luna")).toBe(MAX_SAIDA + FOLGA_RACIOCINIO);
    const doCerebro = { openai: { store: false, forceReasoning: true } };
    expect(opcoesDaConsultora("lovable", "openai/gpt-6-luna", doCerebro)).toEqual({
      openai: { store: false, forceReasoning: true, reasoningEffort: "low", reasoningSummary: null },
    });
    const anthropic = { anthropic: { cacheControl: { type: "ephemeral" } } };
    expect(opcoesDaConsultora("lovable", "anthropic/claude-haiku-5-5", anthropic)).toBe(anthropic);
  });
});

describe("a ordem da escuta (src/features/ia/escuta.ts)", () => {
  const k = (finalidade: string, provedor: string, status = "ativa"): ResumoChaveEscuta => ({ finalidade, provedor, status });

  it("a chave da escuta, o cérebro que transcreve, a voz e, por último, a IA do Lovable", () => {
    const todas = [k("resposta", "openai"), k("transcricao", "groq"), k("voz", "elevenlabs")];
    expect(fontesDaEscuta(todas, { lovable: true })).toEqual(["escuta", "cerebro", "voz", "lovable"]);
    expect(fonteDaEscuta(todas, { lovable: true })).toBe("escuta");
    expect(fonteDaEscuta([k("resposta", "openrouter"), k("voz", "elevenlabs")], { lovable: true })).toBe("cerebro");
    expect(fonteDaEscuta([k("resposta", "anthropic"), k("voz", "elevenlabs")], { lovable: true })).toBe("voz");
  });

  it("a IA do Lovable só sem outra chave que transcreva, e só com a chave no ambiente", () => {
    expect(fonteDaEscuta([k("resposta", "anthropic")], { lovable: true })).toBe("lovable");
    expect(fonteDaEscuta([k("resposta", "anthropic")], { lovable: false })).toBeNull();
    expect(fonteDaEscuta([], { lovable: true })).toBe("lovable");
    // o cérebro da IA do Lovable não é "cérebro que transcreve": quem ouve é a reserva, por último
    expect(fontesDaEscuta([k("resposta", "lovable"), k("voz", "elevenlabs")], { lovable: true })).toEqual(["voz", "lovable"]);
  });

  it("removida e inválida não contam; sem crédito conta (o servidor tenta e o erro explica)", () => {
    expect(fonteDaEscuta([k("transcricao", "groq", "invalida"), k("voz", "elevenlabs", "removida")], { lovable: true })).toBe("lovable");
    expect(fonteDaEscuta([k("transcricao", "groq", "sem_credito")], { lovable: true })).toBe("escuta");
    // um provedor que não transcreve ali não conta
    expect(fonteDaEscuta([k("transcricao", "anthropic"), k("voz", "openai")], { lovable: false })).toBeNull();
  });

  it("os modelos da escuta pelo gateway: o GPT Transcribe e, de reserva, o Gemini 3.5 Transcribe", () => {
    expect(MODELOS_ESCUTA_LOVABLE).toEqual(["openai/gpt-transcribe", "google/gemini-3.5-transcribe"]);
  });
});
