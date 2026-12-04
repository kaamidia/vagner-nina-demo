// O pedido de cada passo da Nina consultora, como o provedor de verdade o monta (spec,
// seção 6, "O passo que falhou com o GPT-6 Luna"). O modelo é o do código (criarModelo, com a IA do
// Lovable: openai/* pela Responses API e anthropic/* pela Messages API), e só o fetch é falso: ele
// guarda cada corpo e responde no formato do provedor. Nada vai à rede nem ao banco.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { criarClienteFalso } from "../dados/testes/clienteFalso";
import { clienteDoUsuario } from "./__testes__/banco";
import { perguntarConsultoraLogica } from "./consultora.server";
import { detalheDoErro, esperaParaRepetir, MAX_ESPERA_REPETIR_MS } from "./modelo";
import { APICallError } from "ai";

const estado = vi.hoisted(() => ({ admin: null as unknown, modelo: "openai/gpt-6-luna" }));
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return estado.admin;
  },
}));
vi.mock("@/features/mensageria/ia/chaves.server", () => ({
  lerChaveUtilizavel: async () => ({
    ok: true,
    chave: { id: "k", provedor: "lovable", modelo: estado.modelo, workspace_id: null, chave: "x" },
    status: "ativa",
  }),
}));

type Corpo = Record<string, unknown>;
type Resposta = { status?: number; corpo: unknown; cabecalhos?: Record<string, string> } | "rede";

/** O fetch falso: guarda os corpos e devolve as respostas em ordem (a última se repete). */
function fetchFalso(respostas: Resposta[]) {
  const corpos: Corpo[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    corpos.push(JSON.parse(String(init.body)) as Corpo);
    const r = respostas[Math.min(corpos.length - 1, respostas.length - 1)]!;
    if (r === "rede") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(r.corpo), {
      status: r.status ?? 200,
      headers: { "content-type": "application/json", ...(r.cabecalhos ?? {}) },
    });
  });
  return corpos;
}

let n = 0;
/** Uma resposta da Responses API (o formato do gateway para openai/*). */
function responses(saida: unknown[], saidaTokens = 20) {
  n += 1;
  return {
    corpo: {
      id: `resp_${n}`,
      object: "response",
      created_at: 1_700_000_000,
      model: "openai/gpt-6-luna",
      status: "completed",
      error: null,
      incomplete_details: null,
      output: saida,
      usage: {
        input_tokens: 1000,
        input_tokens_details: { cached_tokens: 0 },
        output_tokens: saidaTokens,
        output_tokens_details: { reasoning_tokens: 0 },
        total_tokens: 1000 + saidaTokens,
      },
    },
  };
}
const ferramentaResponses = (nome: string, args: object, id = `${++n}`) =>
  responses([
    { type: "reasoning", id: `rs_${id}`, summary: [], encrypted_content: `enc_${id}` },
    {
      type: "function_call",
      id: `fc_${id}`,
      call_id: `call_${id}`,
      name: nome,
      arguments: JSON.stringify(args),
      status: "completed",
    },
  ]);
const textoResponses = (texto: string) =>
  responses([
    {
      type: "message",
      id: `msg_${++n}`,
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: texto, annotations: [] }],
    },
  ]);

/** Uma resposta da Messages API (o formato do gateway para anthropic/*). */
function messages(conteudo: unknown[], parada: string) {
  n += 1;
  return {
    corpo: {
      id: `msg_${n}`,
      type: "message",
      role: "assistant",
      model: "claude-haiku-5-5",
      content: conteudo,
      stop_reason: parada,
      stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 20 },
    },
  };
}
const ferramentaMessages = (nome: string, args: object) =>
  messages([{ type: "tool_use", id: `toolu_${++n}`, name: nome, input: args }], "tool_use");
const textoMessages = (texto: string) => messages([{ type: "text", text: texto }], "end_turn");

function admin() {
  const rpcs: { nome: string; args: Record<string, unknown> }[] = [];
  const falso = criarClienteFalso({
    rpc: (nome, args) => {
      rpcs.push({ nome, args });
      if (nome === "consultora_reservar")
        return { data: { ok: true, pergunta: "p1", restantes: 40 }, error: null };
      if (nome === "consultora_registrar") return { data: { ok: true }, error: null };
      return undefined;
    },
    consulta: (c) => (c.tabela === "ia_precos" ? { data: [], error: null } : undefined),
  });
  estado.admin = falso.cliente;
  return rpcs;
}

const perguntar = (pergunta = "Quanto a IA custou este mês?") =>
  perguntarConsultoraLogica(
    { supabase: clienteDoUsuario({ papel: "admin" }).cliente as never, userId: "u1" },
    { pergunta, historico: [], geracao: 1 },
  );

const tipos = (c: Corpo) => (c["input"] as Corpo[]).map((x) => x["type"] ?? x["role"]);

let avisos: { mock: { calls: unknown[][] }; mockRestore: () => void };
const codigos = (): string[] => avisos.mock.calls.map((c) => String(c[0]));
beforeEach(() => {
  estado.modelo = "openai/gpt-6-luna";
  avisos = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  avisos.mockRestore();
});

describe("consultora: o pedido de cada passo pela IA do Lovable (c2, 01/12/2026)", () => {
  it("Responses API: o 3º pedido (depois de duas ferramentas) ainda leva as ferramentas, com tool_choice auto", async () => {
    admin();
    const corpos = fetchFalso([
      ferramentaResponses("custo", { periodo: "este_mes" }),
      ferramentaResponses("resumo_periodo", { periodo: "este_mes" }),
      textoResponses("Este mês a IA custou {{m:c1.total}}."),
    ]);
    const r = await perguntar();
    expect(r).toMatchObject({ ok: true, conferida: true });
    expect(corpos).toHaveLength(3);
    const terceiro = corpos[2]!;
    expect(terceiro["tool_choice"]).toBe("auto");
    expect((terceiro["tools"] as unknown[]).length).toBe(8);
    expect(terceiro["store"]).toBe(false);
    expect(terceiro["reasoning"]).toEqual({ effort: "low" });
    // o histórico do 3º pedido: dois trios (raciocínio cifrado, a chamada e o resultado)
    expect(tipos(terceiro)).toEqual([
      "developer",
      "user",
      "reasoning",
      "function_call",
      "function_call_output",
      "reasoning",
      "function_call",
      "function_call_output",
    ]);
    // o 2º pedido tinha um trio só
    expect(tipos(corpos[1]!).filter((t) => t === "function_call")).toHaveLength(1);
  });

  it("Responses API: o último passo declara as ferramentas e manda tool_choice none (não mais sem ferramentas)", async () => {
    admin();
    const corpos = fetchFalso([
      ferramentaResponses("custo", { periodo: "este_mes" }),
      ferramentaResponses("resumo_periodo", { periodo: "este_mes" }),
      ferramentaResponses("agora", {}),
      textoResponses("Este mês a IA custou {{m:c1.total}}."),
    ]);
    const r = await perguntar();
    expect(r).toMatchObject({ ok: true, conferida: true });
    expect(corpos).toHaveLength(4);
    expect(corpos.slice(0, 3).map((c) => c["tool_choice"])).toEqual(["auto", "auto", "auto"]);
    expect(corpos[3]!["tool_choice"]).toBe("none");
    expect((corpos[3]!["tools"] as unknown[]).length).toBe(8);
    expect(tipos(corpos[3]!).filter((t) => t === "function_call")).toHaveLength(3);
  });

  it("Messages API (anthropic/*): o último passo declara as ferramentas, com tool_choice none", async () => {
    estado.modelo = "anthropic/claude-haiku-5-5";
    admin();
    const corpos = fetchFalso([
      ferramentaMessages("custo", { periodo: "este_mes" }),
      ferramentaMessages("resumo_periodo", { periodo: "este_mes" }),
      ferramentaMessages("agora", {}),
      textoMessages("Este mês a IA custou {{m:c1.total}}."),
    ]);
    const r = await perguntar();
    expect(r).toMatchObject({ ok: true, conferida: true });
    expect(corpos).toHaveLength(4);
    expect(corpos.slice(0, 3).map((c) => c["tool_choice"])).toEqual(
      Array(3).fill({ type: "auto" }),
    );
    expect(corpos[3]!["tool_choice"]).toEqual({ type: "none" });
    expect((corpos[3]!["tools"] as unknown[]).length).toBe(8);
  });

  it("o 503 do gateway repete a chamada uma vez, e a pergunta responde; o 503 não entra no custo", async () => {
    const rpcs = admin();
    const corpos = fetchFalso([
      ferramentaResponses("custo", { periodo: "este_mes" }),
      ferramentaResponses("resumo_periodo", { periodo: "este_mes" }),
      {
        status: 503,
        corpo: { error: { message: "upstream unavailable", type: "server_error" } },
        cabecalhos: { "retry-after-ms": "10" },
      },
      textoResponses("Este mês a IA custou {{m:c1.total}}."),
    ]);
    const r = await perguntar();
    expect(r).toMatchObject({ ok: true, conferida: true });
    expect(corpos).toHaveLength(4);
    // o pedido repetido é o mesmo
    expect(corpos[3]).toEqual(corpos[2]);
    const linhas = rpcs.find((x) => x.nome === "consultora_registrar")!.args[
      "p_chamadas"
    ] as unknown[];
    expect(linhas).toHaveLength(3);
    expect(codigos()).toContain("[consultora] repetiu_http_503");
  });

  it("o 503 que volta de novo: a pergunta falha, sem 3ª chamada, com o erro em código no log", async () => {
    admin();
    const corpos = fetchFalso([
      ferramentaResponses("custo", { periodo: "este_mes" }),
      {
        status: 503,
        corpo: { error: { message: "upstream unavailable", type: "server_error" } },
        cabecalhos: { "retry-after-ms": "10" },
      },
    ]);
    const r = await perguntar();
    expect(r).toMatchObject({ ok: false, erro: "ia_indisponivel" });
    expect(corpos).toHaveLength(3);
    expect(codigos()).toContain("[consultora] chamada_2_falhou http_503 tipo=server_error");
  });

  it("o 400 não repete; o log diz a chamada, o tipo, o código e o parâmetro, nunca a mensagem", async () => {
    admin();
    const corpos = fetchFalso([
      ferramentaResponses("custo", { periodo: "este_mes" }),
      ferramentaResponses("resumo_periodo", { periodo: "este_mes" }),
      {
        status: 400,
        corpo: {
          error: {
            message: "Duplicate item found with id rs_1. Remove duplicate items from your input.",
            type: "invalid_request_error",
            code: null,
            param: "input",
          },
        },
      },
    ]);
    const r = await perguntar();
    expect(r).toMatchObject({ ok: false, erro: "ia_indisponivel" });
    expect(corpos).toHaveLength(3);
    const log = codigos();
    expect(log).toContain(
      "[consultora] chamada_3_falhou http_400 tipo=invalid_request_error param=input",
    );
    expect(log.join("\n")).not.toMatch(/Duplicate|rs_1/);
  });

  it("a rede, o 408 e o 429 com retry-after longo não repetem", async () => {
    for (const falha of [
      "rede" as const,
      { status: 408, corpo: { error: { type: "timeout" } } },
      {
        status: 429,
        corpo: { error: { type: "rate_limit" } },
        cabecalhos: { "retry-after": "30" },
      },
    ]) {
      admin();
      const corpos = fetchFalso([ferramentaResponses("custo", { periodo: "este_mes" }), falha]);
      const r = await perguntar();
      expect(r).toMatchObject({ ok: false });
      expect(corpos).toHaveLength(2);
    }
  });

  it("ids repetidos nas respostas do gateway vão para o log (o candidato 2 do c2)", async () => {
    admin();
    fetchFalso([
      ferramentaResponses("custo", { periodo: "este_mes" }, "0"),
      ferramentaResponses("resumo_periodo", { periodo: "este_mes" }, "0"),
      textoResponses("Este mês a IA custou {{m:c1.total}}."),
    ]);
    await perguntar();
    expect(codigos()).toContain("[consultora] ids_repetidos");
  });
});

describe("consultora: a 2ª tentativa no pedido de verdade (S6, rodada 1)", () => {
  it("Responses API: a 2ª leva a conversa da 1ª (raciocínio cifrado, chamada, resultado, o texto) e o motivo por último", async () => {
    admin();
    const corpos = fetchFalso([
      ferramentaResponses("resumo_periodo", { periodo: "hoje" }),
      textoResponses("Hoje teve 3 conversas. Nenhum lead chegou."),
      textoResponses("Hoje a Nina recebeu {{m:c1.leads_novos}}."),
    ]);
    const r = await perguntar("Algum lead novo hoje?");
    expect(r).toMatchObject({
      ok: true,
      conferida: true,
      texto: "Hoje a Nina recebeu 12 leads novos.",
    });
    expect(corpos).toHaveLength(3);
    const segunda = corpos[2]!;
    expect(segunda["tool_choice"]).toBe("auto");
    expect((segunda["tools"] as unknown[]).length).toBe(8);
    expect(segunda["store"]).toBe(false);
    expect(segunda["instructions"] ?? null).toEqual(corpos[0]!["instructions"] ?? null);
    const entrada = segunda["input"] as Corpo[];
    expect(entrada.map((x) => x["type"] ?? x["role"])).toEqual([
      "developer",
      "user",
      "reasoning",
      "function_call",
      "function_call_output",
      "assistant",
      "user",
    ]);
    expect(entrada[2]!["encrypted_content"]).toMatch(/^enc_/);
    // o texto da 1ª com # no lugar do número; o motivo por último
    expect(JSON.stringify(entrada[5])).toContain("Hoje teve # conversas. Nenhum lead chegou.");
    expect(JSON.stringify(entrada[6])).toContain("não passou na conferência dos números");
    expect(JSON.stringify(segunda)).not.toContain("teve 3 conversas");
  });

  it("Messages API (anthropic/*): a 2ª leva tool_use, tool_result, o texto e o motivo por último", async () => {
    estado.modelo = "anthropic/claude-haiku-5-5";
    admin();
    const corpos = fetchFalso([
      ferramentaMessages("resumo_periodo", { periodo: "hoje" }),
      textoMessages("Nenhum lead chegou."),
      textoMessages("Hoje a Nina recebeu {{m:c1.leads_novos}}."),
    ]);
    const r = await perguntar("Algum lead novo hoje?");
    expect(r).toMatchObject({ ok: true, conferida: true });
    const msgs = corpos[2]!["messages"] as { role: string; content: { type: string }[] }[];
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(msgs[1]!.content.map((c) => c.type)).toEqual(["tool_use"]);
    expect(msgs[2]!.content.map((c) => c.type)).toContain("tool_result");
    expect(JSON.stringify(msgs[4])).toContain("nenhum lead");
    expect(corpos[2]!["tool_choice"]).toEqual({ type: "auto" });
  });

  it("o retry-after que não cabe no prazo: a chamada não repete", async () => {
    admin();
    const corpos = fetchFalso([
      ferramentaResponses("custo", { periodo: "este_mes" }),
      {
        status: 503,
        corpo: { error: { type: "server_error" } },
        cabecalhos: { "retry-after-ms": "2500" },
      },
      textoResponses("Este mês a IA custou {{m:c1.total}}."),
    ]);
    const r = await perguntarConsultoraLogica(
      { supabase: clienteDoUsuario({ papel: "admin" }).cliente as never, userId: "u1" },
      { pergunta: "Quanto custou?", historico: [], geracao: 1 },
      { prazoMs: 1000 },
    );
    expect(r).toMatchObject({ ok: false });
    expect(corpos).toHaveLength(2);
    expect(codigos().some((c) => c.includes("repetiu"))).toBe(false);
  });

  it("os outros 5xx (500, 502, 504) não repetem: o gateway pode ter atendido e cobrado (S1)", async () => {
    for (const status of [500, 502, 504]) {
      admin();
      const corpos = fetchFalso([
        ferramentaResponses("custo", { periodo: "este_mes" }),
        {
          status,
          corpo: { error: { type: "server_error" } },
          cabecalhos: { "retry-after-ms": "1" },
        },
      ]);
      expect(await perguntar()).toMatchObject({ ok: false });
      expect(corpos).toHaveLength(2);
    }
  });
});

describe("consultora: o erro da chamada, em código", () => {
  const erro = (statusCode: number, cabecalhos: Record<string, string> = {}, corpo?: string) =>
    new APICallError({
      message: "x",
      url: "u",
      requestBodyValues: {},
      statusCode,
      responseHeaders: cabecalhos,
      ...(corpo !== undefined ? { responseBody: corpo } : {}),
    });

  it("repete só 429, 503 e 529, com a espera do retry-after até o teto", () => {
    expect(esperaParaRepetir(erro(503))).toBe(1000);
    expect(esperaParaRepetir(erro(529))).toBe(1000);
    expect(esperaParaRepetir(erro(429, { "retry-after": "2" }))).toBe(2000);
    expect(esperaParaRepetir(erro(503, { "Retry-After-Ms": "250" }))).toBe(250);
    expect(esperaParaRepetir(erro(429, { "retry-after": "4" }))).toBeNull();
    const agora = Date.parse("2026-12-01T12:00:00Z");
    expect(
      esperaParaRepetir(erro(503, { "retry-after": "Tue, 01 Dec 2026 12:00:02 GMT" }), agora),
    ).toBe(2000);
    expect(MAX_ESPERA_REPETIR_MS).toBe(3000);
    for (const s of [400, 401, 402, 403, 404, 408, 409, 422, 500, 501, 502, 504])
      expect(esperaParaRepetir(erro(s))).toBeNull();
    expect(esperaParaRepetir(new TypeError("fetch failed"))).toBeNull();
  });

  it("o detalhe: só código, nada da mensagem", () => {
    expect(
      detalheDoErro(
        erro(
          400,
          {},
          JSON.stringify({
            error: { type: "invalid_request_error", code: "x_y", param: "input[3].id" },
          }),
        ),
      ),
    ).toBe("http_400 tipo=invalid_request_error codigo=x_y param=input[3].id");
    // a Anthropic
    expect(
      detalheDoErro(
        erro(
          400,
          {},
          JSON.stringify({
            type: "error",
            error: { type: "invalid_request_error", message: "segredo do lead" },
          }),
        ),
      ),
    ).toBe("http_400 tipo=invalid_request_error");
    // o que não é código não entra
    expect(
      detalheDoErro(erro(500, {}, JSON.stringify({ error: { type: "tem espaço e texto" } }))),
    ).toBe("http_500");
    expect(detalheDoErro(erro(500, {}, "<html>"))).toBe("http_500");
    expect(detalheDoErro(new TypeError("fetch failed"))).toBe("erro=TypeError");
  });
});
