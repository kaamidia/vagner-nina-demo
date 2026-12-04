import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", async () => ({
  supabaseAdmin: (await import("./__testes__/dubles")).supabaseFalso,
}));

const { custoDeFala, custoDeAudio } = await import("./custo.server");
type LinhaPreco = import("./custo.server").LinhaPreco;

function preco(p: Partial<LinhaPreco> & { id: string }): LinhaPreco {
  return {
    provedor: "elevenlabs",
    modelo: "eleven_multilingual_v2",
    vigente_desde: "2026-11-02",
    a_partir_de_tokens: 0,
    entrada: null,
    cache_leitura: null,
    cache_escrita: null,
    saida: null,
    audio_por_minuto: null,
    por_mil_caracteres: null,
    fonte: "https://elevenlabs.io/pricing/api",
    criado_em: "2026-11-02T00:00:00Z",
    ...p,
  } as LinhaPreco;
}

describe("custoDeFala", () => {
  it("sem linha vigente: sem_preco, sem preco_id", () => {
    expect(custoDeFala([], 100, "2026-11-02")).toEqual({
      custo_usd: null,
      custo_origem: "sem_preco",
      preco_id: null,
    });
    // a linha só vale a partir de amanhã
    expect(
      custoDeFala([preco({ id: "p1", por_mil_caracteres: 0.08 })], 100, "2026-11-01"),
    ).toEqual({ custo_usd: null, custo_origem: "sem_preco", preco_id: null });
  });

  it("linha com por_mil_caracteres nulo: sem_preco com o preco_id", () => {
    expect(custoDeFala([preco({ id: "p1" })], 100, "2026-11-02")).toEqual({
      custo_usd: null,
      custo_origem: "sem_preco",
      preco_id: "p1",
    });
  });

  it("valor: por_mil_caracteres × caracteres / 1000, pela linha mais nova", () => {
    const precos = [
      preco({ id: "velho", vigente_desde: "2026-10-01", por_mil_caracteres: 0.3 }),
      preco({ id: "novo", por_mil_caracteres: 0.08 }),
    ];
    const c = custoDeFala(precos, 1000, "2026-11-03");
    expect(c.custo_origem).toBe("tabela");
    expect(c.preco_id).toBe("novo");
    expect(c.custo_usd).toBeCloseTo(0.08, 12);
    expect(custoDeFala(precos, 250, "2026-11-03").custo_usd).toBeCloseTo(0.02, 12);
    // o preço numeric pode vir como texto do banco
    const comoTexto = [preco({ id: "t", por_mil_caracteres: "0.08" as unknown as number })];
    expect(custoDeFala(comoTexto, 500, "2026-11-02").custo_usd).toBeCloseTo(0.04, 12);
  });
});

describe("custoDeAudio na ElevenLabs", () => {
  it("por minuto, sem o mínimo de 10 s da Groq", () => {
    const precos = [preco({ id: "scribe", modelo: "scribe_v2", audio_por_minuto: 0.22 / 60 })];
    const c = custoDeAudio("elevenlabs", precos, 3, "2026-11-02");
    expect(c.preco_id).toBe("scribe");
    expect(c.custo_usd).toBeCloseTo(((0.22 / 60) * 3) / 60, 12);
  });
});

describe("o custo estimado da IA do Lovable (spec)", () => {
  it("o gateway não informa custo: a rodada grava pela tabela do provedor lovable (o preço do modelo de origem)", async () => {
    const { banco, limparBanco } = await import("./__testes__/dubles");
    const { registrarCusto } = await import("./custo.server");
    limparBanco({
      ia_chamadas: [],
      ia_precos: [
        preco({
          id: "p_lov_haiku",
          provedor: "lovable",
          modelo: "anthropic/claude-haiku-5-5",
          vigente_desde: "2026-11-30",
          entrada: 0.1,
          cache_leitura: 0.01,
          cache_escrita: 0.125,
          saida: 0.5,
        }),
      ],
    });
    await registrarCusto(
      "r1",
      { id: "k", provedor: "lovable", modelo: "anthropic/claude-haiku-5-5", workspace_id: null, chave: "lov-x" },
      [
        {
          usage: {
            inputTokens: 1_000_000,
            inputTokenDetails: { noCacheTokens: 600_000, cacheReadTokens: 400_000, cacheWriteTokens: 0 },
            outputTokens: 100_000,
            outputTokenDetails: { reasoningTokens: 0 },
            raw: { input_tokens: 600_000 },
          },
          providerMetadata: undefined,
          response: { id: "msg_1", headers: {} },
        } as never,
      ],
    );
    const [linha] = banco.tabelas["ia_chamadas"] as Record<string, unknown>[];
    expect(linha).toMatchObject({
      provedor: "lovable",
      modelo: "anthropic/claude-haiku-5-5",
      custo_origem: "tabela",
      preco_id: "p_lov_haiku",
      tokens_cache_leitura: 400_000,
    });
    // 0,6M × 0,10 + 0,4M × 0,01 + 0,1M × 0,50
    expect(linha?.["custo_usd"]).toBeCloseTo(0.06 + 0.004 + 0.05, 10);
    expect(JSON.stringify(linha)).not.toContain("lov-x");
  });
});
