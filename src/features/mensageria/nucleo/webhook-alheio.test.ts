// @vitest-environment node
// Os eventos que a Nina não aplica, pela função nina-whatsapp da edge com o adaptador da Zernio de
// verdade (spec, 4.10; F14 e F22). Um webhook da Zernio sem filtro de conta
// entrega à Nina as mensagens dos outros números do workspace: elas não ficam gravadas com o corpo
// (só uma linha mínima por hora e por motivo, já processada), não acordam o motor e nunca ocupam o
// lugar do evento legítimo com o mesmo id. O banco é falso, com o índice único (gateway, id_evento).
import { createHmac } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConexaoServidor } from "./tipos";

const falso = vi.hoisted(() => {
  type Linha = Record<string, unknown>;
  const estado = {
    eventos: [] as Linha[],
    proximoId: 1,
    rpcs: [] as { nome: string; args: Record<string, unknown> }[],
    falharInsert: null as null | { code: string; message: string },
  };
  function from(tabela: string) {
    if (tabela !== "eventos_webhook") throw new Error(`tabela inesperada: ${tabela}`);
    const q = { op: "select", valores: {} as Linha, filtros: [] as [string, unknown][] };
    const executar = () => {
      if (q.op === "insert") {
        if (estado.falharInsert) return { data: null, error: estado.falharInsert };
        const v = q.valores;
        // o índice único eventos_webhook_unico (base 0000:246): (gateway, id_evento), sem a conexão
        const repetido = estado.eventos.some(
          (e) => v["id_evento"] != null && e["gateway"] === v["gateway"] && e["id_evento"] === v["id_evento"],
        );
        if (repetido) return { data: null, error: { code: "23505", message: "duplicate key" } };
        const linha = { processado_em: null, tentativas: 0, ...v, id: estado.proximoId++ };
        estado.eventos.push(linha);
        return { data: { id: linha.id }, error: null };
      }
      const alvo = estado.eventos.filter((e) => q.filtros.every(([c, val]) => e[c] === val));
      if (q.op === "update") alvo.forEach((e) => Object.assign(e, q.valores));
      return { data: alvo.map((e) => ({ id: e["id"] })), error: null };
    };
    const b: Record<string, unknown> = {
      insert: (v: Linha) => ((q.op = "insert"), (q.valores = v), b),
      update: (v: Linha) => ((q.op = "update"), (q.valores = v), b),
      select: () => b,
      single: () => b,
      maybeSingle: () => b,
      eq: (c: string, v: unknown) => (q.filtros.push([c, v]), b),
      then: (ok: (r: unknown) => unknown, erro?: (e: unknown) => unknown) =>
        Promise.resolve(executar()).then(ok, erro),
    };
    return b;
  }
  const respostas: Record<string, unknown> = {
    motor_endereco_edge: true,
    acordar_motor: "tocado",
    preparar_copia: "pronta",
    registrar_entrada: [{ mensagem_id: "m1", conversa_id: "c1", nova: true }],
  };
  const supabaseAdmin = {
    from,
    rpc: async (nome: string, args: Record<string, unknown> = {}) => {
      estado.rpcs.push({ nome, args });
      return { data: respostas[nome] ?? null, error: null };
    },
  };
  return { estado, supabaseAdmin };
});
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: falso.supabaseAdmin }));

// Duas conexões da Zernio da mesma instalação, de números diferentes do mesmo workspace: A (a
// inativa com segredos de um Trocar no meio, ou outra Nina) recebe por um webhook sem filtro de
// conta; B é a dona do número.
const A_ID = "aaaaaaaa-0000-4000-8000-00000000000a";
const B_ID = "bbbbbbbb-0000-4000-8000-00000000000b";
const SEGREDO_A = "segredo-do-webhook-de-a";
const SEGREDO_B = "segredo-do-webhook-de-b";
const CONEXOES: Record<string, ConexaoServidor> = {
  [A_ID]: {
    id: A_ID,
    gateway: "zernio",
    id_externo: "acc_A",
    parametros: {},
    segredos: { apiKey: "sk_a", webhookSecret: SEGREDO_A },
    oficial: true,
  },
  [B_ID]: {
    id: B_ID,
    gateway: "zernio",
    id_externo: "acc_B",
    parametros: {},
    segredos: { apiKey: "sk_b", webhookSecret: SEGREDO_B },
    oficial: true,
  },
};
vi.mock("./conexoes.server", () => ({
  carregarConexao: async (id: string) => structuredClone(CONEXOES[id] ?? null),
  conexaoAtiva: async () => null,
}));

const REF = "abcdefghij0123456789";
let tratar: (r: Request) => Promise<Response>;

beforeEach(async () => {
  vi.resetModules();
  ({ tratar } = await import("@/edge/whatsapp.server"));
  falso.estado.eventos = [];
  falso.estado.proximoId = 1;
  falso.estado.rpcs = [];
  falso.estado.falharInsert = null;
  vi.stubEnv("SUPABASE_URL", `https://${REF}.supabase.co`);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const TELEFONE = "5511977776666";
const TEXTO = "Quero saber o preço do plano anual";

/** A mensagem de um lead para o número `conta`, como a Zernio entrega. */
function mensagemDoLead(conta: string | null, idEvento = "evt-1") {
  return {
    id: idEvento,
    event: "message.received",
    timestamp: new Date().toISOString(),
    ...(conta ? { account: { accountId: conta, profileId: "prof_1" } } : {}),
    conversation: { id: "conv_9", participantId: TELEFONE, participantName: "Lead de Outra Empresa" },
    message: {
      id: "m_9",
      conversationId: "conv_9",
      platform: "whatsapp",
      platformMessageId: "wamid.OUTRA",
      direction: "incoming",
      text: TEXTO,
      attachments: [],
      sender: { id: TELEFONE, phoneNumber: `+${TELEFONE}`, name: "Lead de Outra Empresa" },
      sentAt: new Date().toISOString(),
    },
  };
}

async function entregar(conexao: string, corpo: unknown, segredo: string) {
  const cru = JSON.stringify(corpo);
  const r = await tratar(
    new Request(`https://${REF}.supabase.co/functions/v1/nina-whatsapp/zernio/${conexao}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Zernio-Signature": createHmac("sha256", segredo).update(cru).digest("hex"),
      },
      body: cru,
    }),
  );
  // o trabalho em segundo plano (o toque do motor) chega ao banco
  await new Promise((ok) => setTimeout(ok, 0));
  return r.status;
}

const nomes = () => falso.estado.rpcs.map((r) => r.nome);
const hora = () => new Date().toISOString().slice(0, 13);

describe("F14: o evento de outro número não fica gravado com o corpo", () => {
  it("só a linha mínima, já processada, sem o corpo e sem o id do evento; sem aplicar nem acordar", async () => {
    expect(await entregar(A_ID, mensagemDoLead("acc_B"), SEGREDO_A)).toBe(200);
    expect(falso.estado.eventos).toEqual([
      {
        id: 1,
        gateway: "zernio",
        conexao_id: A_ID,
        id_evento: `outra_conta:${A_ID}:${hora()}`,
        tipo: "outra_conta",
        payload: {},
        processado_em: expect.any(String),
        tentativas: 0,
      },
    ]);
    // nada do lead em lugar nenhum do banco
    const tudo = JSON.stringify(falso.estado);
    for (const pedaco of [TELEFONE, TEXTO, "wamid.OUTRA", "conv_9", "evt-1"]) {
      expect(tudo).not.toContain(pedaco);
    }
    // nada aplicado e o motor não acorda (nem o preparo da edge)
    expect(nomes()).toEqual([]);
  });

  it("uma linha por hora e por motivo: os outros na mesma hora caem no índice e respondem 200", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T14:05:00Z"));
    for (let i = 0; i < 3; i++) {
      expect(await entregar(A_ID, mensagemDoLead("acc_B", `evt-${i}`), SEGREDO_A)).toBe(200);
    }
    const semConta = mensagemDoLead(null, "evt-sem");
    expect(await entregar(A_ID, semConta, SEGREDO_A)).toBe(200);
    vi.setSystemTime(new Date("2026-12-01T15:00:01Z"));
    expect(await entregar(A_ID, mensagemDoLead("acc_B", "evt-9"), SEGREDO_A)).toBe(200);
    expect(falso.estado.eventos.map((e) => [e["id_evento"], e["tipo"], e["payload"]])).toEqual([
      [`outra_conta:${A_ID}:2026-12-01T14`, "outra_conta", {}],
      [`sem_conta:${A_ID}:2026-12-01T14`, "sem_conta", {}],
      [`outra_conta:${A_ID}:2026-12-01T15`, "outra_conta", {}],
    ]);
    expect(falso.estado.eventos.every((e) => typeof e["processado_em"] === "string")).toBe(true);
    expect(nomes()).toEqual([]);
  });

  it("a assinatura vem antes: o alheio com a assinatura errada é 401 e nada é gravado", async () => {
    expect(await entregar(A_ID, mensagemDoLead("acc_B"), "outro-segredo")).toBe(401);
    expect(falso.estado.eventos).toEqual([]);
  });

  it("erro do banco na linha mínima: 500 (a Zernio entrega de novo), ainda sem o corpo", async () => {
    falso.estado.falharInsert = { code: "57P01", message: "conexão caiu com dados do lead" };
    expect(await entregar(A_ID, mensagemDoLead("acc_B"), SEGREDO_A)).toBe(500);
    expect(falso.estado.eventos).toEqual([]);
    expect(nomes()).toEqual([]);
  });

  it("o evento da própria conta segue como antes: o corpo gravado, aplicado e o motor acordado", async () => {
    expect(await entregar(B_ID, mensagemDoLead("acc_B"), SEGREDO_B)).toBe(200);
    expect(falso.estado.eventos).toHaveLength(1);
    expect(falso.estado.eventos[0]).toMatchObject({ id_evento: "evt-1", tipo: "entrada" });
    expect(JSON.stringify(falso.estado.eventos[0]!["payload"])).toContain(TEXTO);
    expect(nomes()).toContain("registrar_entrada");
    expect(nomes()).toContain("acordar_motor");
  });
});

describe("F22: o evento rejeitado não tira o lugar do legítimo com o mesmo id", () => {
  it("o rejeitado chega antes: o legítimo entra, com o id de verdade, e é aplicado uma vez", async () => {
    // o mesmo evento da Zernio (o mesmo id), entregue pelo webhook sem filtro de A e pelo de B
    const evento = mensagemDoLead("acc_B", "evt-mesmo-id");
    expect(await entregar(A_ID, evento, SEGREDO_A)).toBe(200);
    expect(await entregar(B_ID, evento, SEGREDO_B)).toBe(200);
    const legitimo = falso.estado.eventos.find((e) => e["id_evento"] === "evt-mesmo-id");
    expect(legitimo).toMatchObject({ conexao_id: B_ID, tipo: "entrada" });
    expect(falso.estado.rpcs.filter((r) => r.nome === "registrar_entrada")).toHaveLength(1);
    expect(falso.estado.rpcs.find((r) => r.nome === "registrar_entrada")!.args).toMatchObject({
      p_conexao: B_ID,
    });
    // a reentrega do legítimo continua caindo no índice (sem aplicar de novo)
    expect(await entregar(B_ID, evento, SEGREDO_B)).toBe(200);
    expect(falso.estado.rpcs.filter((r) => r.nome === "registrar_entrada")).toHaveLength(1);
  });

  it("o legítimo chega antes: o rejeitado depois não mexe nele nem duplica", async () => {
    const evento = mensagemDoLead("acc_B", "evt-mesmo-id");
    expect(await entregar(B_ID, evento, SEGREDO_B)).toBe(200);
    expect(await entregar(A_ID, evento, SEGREDO_A)).toBe(200);
    expect(falso.estado.eventos.map((e) => [e["conexao_id"], e["tipo"]])).toEqual([
      [B_ID, "entrada"],
      [A_ID, "outra_conta"],
    ]);
    expect(falso.estado.rpcs.filter((r) => r.nome === "registrar_entrada")).toHaveLength(1);
  });
});
