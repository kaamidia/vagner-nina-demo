// @vitest-environment node
// (o servidor: o Blob do Node, com arrayBuffer, como o do Worker; o do jsdom não tem)
import { beforeEach, describe, expect, it, vi } from "vitest";

// O ditado dos campos de texto (spec): a lógica do servidor aceita qualquer membro
// ativo (admin ou atendente), com os mesmos limites, a mesma ordem de chaves e a mesma trava de 2 por
// pessoa da resposta falada do onboarding. O transcrever() da mensageria e o supabaseAdmin são falsos.

type Chave = { id: string; finalidade: string; provedor: string; status: string };

const estado = vi.hoisted(() => ({
  chaves: [] as Chave[],
  transcrever: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (tabela: string) => {
      if (tabela !== "ia_chaves") throw new Error(`tabela inesperada: ${tabela}`);
      return { select: () => ({ in: async () => ({ data: estado.chaves, error: null }) }) };
    },
  },
}));
vi.mock("@/features/mensageria/ia/transcrever.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/mensageria/ia/transcrever.server")>()),
  transcrever: estado.transcrever,
}));

import {
  MAX_BYTES_AUDIO_RESPOSTA,
  MAX_TRANSCRICOES_POR_PESSOA,
  esquecerTranscricoes,
  transcreverDitadoLogica,
  transcreverRespostaOnboardingLogica,
  type ContextoUsuario,
  type EntradaTranscreverResposta,
} from "./servidor.server";

/** O papel de quem pede: membro ativo (eh_membro) e admin (eh_admin). */
function contexto(papel: { membro?: boolean; admin?: boolean; erro?: boolean } = {}, userId = "u-1") {
  const { membro = true, admin = false, erro = false } = papel;
  const rpc = vi.fn(async (nome: string) => {
    if (erro) return { data: null, error: { message: "fora" } };
    if (nome === "eh_membro") return { data: membro, error: null };
    if (nome === "eh_admin") return { data: admin && membro, error: null };
    return { data: null, error: { message: "rpc desconhecida" } };
  });
  const consulta = {
    select: () => consulta,
    eq: () => consulta,
    maybeSingle: async () => ({ data: membro ? { id: "m-1" } : null, error: null }),
  };
  return { supabase: { rpc, from: () => consulta }, userId, rpc } as unknown as ContextoUsuario & {
    rpc: ReturnType<typeof vi.fn>;
  };
}

function audio(bytes = 2048, tipo = "audio/webm;codecs=opus"): EntradaTranscreverResposta {
  const conteudo = new Uint8Array(bytes).fill(7);
  conteudo.set([0x1a, 0x45, 0xdf, 0xa3].slice(0, bytes));
  return { audio: new Blob([conteudo], { type: tipo }), mime: tipo, duracaoMs: 8_000 };
}

const OPENAI: Chave = { id: "k-resp", finalidade: "resposta", provedor: "openai", status: "ativa" };
const ANTHROPIC: Chave = { id: "k-ant", finalidade: "resposta", provedor: "anthropic", status: "ativa" };

beforeEach(() => {
  estado.chaves = [OPENAI];
  estado.transcrever.mockReset();
  estado.transcrever.mockResolvedValue({ texto: "  Ligar   amanhã cedo  " });
  esquecerTranscricoes();
  vi.unstubAllEnvs();
});

describe("transcreverDitado: quem pode", () => {
  it("o atendente (membro ativo, não admin) dita: o texto volta numa linha", async () => {
    const ctx = contexto({ membro: true, admin: false });
    expect(await transcreverDitadoLogica(ctx, audio())).toEqual({ ok: true, texto: "Ligar amanhã cedo" });
    expect(ctx.rpc).toHaveBeenCalledWith("eh_membro");
    expect(ctx.rpc).not.toHaveBeenCalledWith("eh_admin");
  });

  it("o admin também dita", async () => {
    expect(await transcreverDitadoLogica(contexto({ admin: true }), audio())).toMatchObject({ ok: true });
  });

  it("quem não é membro ativo (ou com o banco fora) recebe sem_acesso, sem transcrever nem ler chave", async () => {
    expect(await transcreverDitadoLogica(contexto({ membro: false }), audio())).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
    expect(await transcreverDitadoLogica(contexto({ erro: true }), audio())).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
    expect(estado.transcrever).not.toHaveBeenCalled();
  });

  it("o onboarding continua só do admin: o atendente recebe sem_acesso lá", async () => {
    expect(await transcreverRespostaOnboardingLogica(contexto({ admin: false }), audio())).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
    expect(estado.transcrever).not.toHaveBeenCalled();
  });
});

describe("transcreverDitado: os mesmos limites e a mesma ordem do onboarding", () => {
  it("passou de 1 MiB ou de 2 min: grande; bytes que não são do tipo: formato (sem transcrever)", async () => {
    const ctx = contexto();
    expect(await transcreverDitadoLogica(ctx, audio(MAX_BYTES_AUDIO_RESPOSTA + 1))).toEqual({
      ok: false,
      erro: "falha",
      mensagem: "grande",
    });
    expect(await transcreverDitadoLogica(ctx, { ...audio(), duracaoMs: 125_001 })).toMatchObject({
      mensagem: "grande",
    });
    expect(await transcreverDitadoLogica(ctx, audio(2048, "audio/mp4"))).toMatchObject({
      mensagem: "formato",
    });
    expect(await transcreverDitadoLogica(ctx, audio(0))).toMatchObject({ mensagem: "formato" });
    expect(estado.transcrever).not.toHaveBeenCalled();
  });

  it("sem chave que transcreva: fora do Lovable, fora_do_lovable; dentro, a IA do Lovable transcreve", async () => {
    estado.chaves = [ANTHROPIC];
    expect(await transcreverDitadoLogica(contexto(), audio())).toEqual({
      ok: false,
      erro: "falha",
      mensagem: "fora_do_lovable",
    });
    expect(estado.transcrever).not.toHaveBeenCalled();
    vi.stubEnv("LOVABLE_API_KEY", "lov-teste");
    expect(await transcreverDitadoLogica(contexto(), audio())).toEqual({ ok: true, texto: "Ligar amanhã cedo" });
    estado.transcrever.mockResolvedValue({ erro: "audio_sem_transcricao", motivo: "sem_credito" });
    expect(await transcreverDitadoLogica(contexto(), audio())).toMatchObject({ mensagem: "sem_credito" });
  });

  it("o que o transcrever devolve vira o mesmo código: demorou, nao_entendi", async () => {
    estado.transcrever.mockResolvedValue({ erro: "passageiro" });
    expect(await transcreverDitadoLogica(contexto(), audio())).toMatchObject({ mensagem: "demorou" });
    estado.transcrever.mockResolvedValue({ texto: "   " });
    expect(await transcreverDitadoLogica(contexto(), audio())).toMatchObject({ mensagem: "nao_entendi" });
  });
});

describe("transcreverDitado: a trava de 2 por pessoa", () => {
  it(`até ${MAX_TRANSCRICOES_POR_PESSOA} por pessoa, somando o ditado e o onboarding; a seguinte recebe ocupado`, async () => {
    const pendentes: ((v: unknown) => void)[] = [];
    estado.transcrever.mockImplementation(() => new Promise((ok) => pendentes.push(ok)));
    const admin = contexto({ admin: true });
    const a = transcreverDitadoLogica(admin, audio());
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    const b = transcreverRespostaOnboardingLogica(admin, audio());
    await vi.waitFor(() => expect(pendentes).toHaveLength(2));
    expect(await transcreverDitadoLogica(admin, audio())).toEqual({
      ok: false,
      erro: "falha",
      mensagem: "ocupado",
    });
    // outra pessoa não espera na fila desta
    const outra = transcreverDitadoLogica(contexto({}, "u-2"), audio());
    await vi.waitFor(() => expect(pendentes).toHaveLength(3));
    for (const ok of pendentes) ok({ texto: "pronto" });
    expect(await a).toEqual({ ok: true, texto: "pronto" });
    expect(await b).toEqual({ ok: true, texto: "pronto" });
    expect(await outra).toEqual({ ok: true, texto: "pronto" });
    // a vaga volta
    estado.transcrever.mockResolvedValue({ texto: "de novo" });
    expect(await transcreverDitadoLogica(admin, audio())).toEqual({ ok: true, texto: "de novo" });
  });

  it("a vaga volta também quando a transcrição lança", async () => {
    estado.transcrever.mockRejectedValue(new Error("Falhou de um jeito inesperado."));
    const ctx = contexto();
    for (let i = 0; i < MAX_TRANSCRICOES_POR_PESSOA + 1; i++) {
      expect(await transcreverDitadoLogica(ctx, audio())).toMatchObject({
        mensagem: "transcricao_indisponivel",
      });
    }
  });
});
