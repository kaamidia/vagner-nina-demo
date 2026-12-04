// @vitest-environment node
// O 502 que a Zernio guarda (spec, 4.10, F27), de ponta a ponta, sem
// migration: o adaptador da Zernio de verdade contra uma Zernio simulada (que guarda a resposta da
// Idempotency-Key como a documentação descreve) e as funções de hoje do banco (pegar_envios da base
// 0066, registrar_saida_celular da 0069 e reenviar_mensagem da 0017). O ciclo do worker é imitado
// passo a passo: o envio incerto não chama falhar_envio nem concluir_envio (ciclo.server.ts e o
// teste "envio_incerto do gateway" de ciclo.test.ts).
//   - Com o eco (message.sent) da mensagem que a Meta entregou: ele casa com a mensagem "enviando",
//     que vira "enviada"; nada entra no chat como mensagem do celular.
//   - Sem eco: as 3 tentativas automáticas usam a mesma chave e recebem o mesmo 502 (o lead recebe
//     uma vez); a mensagem termina "falhou" com sem_resposta_do_envio, e o "Tentar de novo" recusa.
import { afterEach, describe, it, vi } from "vitest";

import { adaptadorZernio } from "@/features/mensageria/gateways/zernio";
import { ERRO_ENVIO_INCERTO, ErroGateway, type ConexaoServidor } from "@/features/mensageria/nucleo/tipos";
import { montarBase, TEMPO_TESTE, usarBanco, type Banco } from "./montar";

const base = await montarBase();

const DOM = "empresa.exemplo";
const TEL = "5511900000002";
const CONVERSA_ZERNIO = "conv_zernio_1";
const CONTA = "acc_teste_1";

// o corpo de erro da Zernio quando a Meta responde 5xx a um envio do WhatsApp
const DA_META = {
  error: "WhatsApp returned a server error",
  type: "platform_error",
  code: "platform_api_error",
  platform: "whatsapp",
  platformError: { code: 131000, subcode: 0, fbtraceId: "AbC", type: "OAuthException" },
};

/** A Zernio simulada: guarda o 2xx e o 502 da Meta pela Idempotency-Key e os repete. */
function zernioSimulada() {
  const guardadas = new Map<string, { status: number; corpo: unknown }>();
  const estado = { entregues: 0, chaves: [] as string[] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const chave = (init.headers as Record<string, string>)["Idempotency-Key"] ?? "";
      estado.chaves.push(chave);
      const guardada = guardadas.get(chave);
      if (guardada) {
        return new Response(JSON.stringify(guardada.corpo), {
          status: guardada.status,
          headers: { "Idempotent-Replayed": "true" },
        });
      }
      // o pior caso: a Meta entregou ao lead e respondeu 5xx; a Zernio guarda o 502
      estado.entregues++;
      guardadas.set(chave, { status: 502, corpo: DA_META });
      return new Response(JSON.stringify(DA_META), { status: 502 });
    }),
  );
  return estado;
}

afterEach(() => vi.unstubAllGlobals());

interface Preparo {
  uAdmin: string;
  cx: string;
  conversa: string;
  conexao: ConexaoServidor;
}

async function preparar(t: Banco): Promise<Preparo> {
  const uAdmin = await t.criarUsuario(`admin@${DOM}`, "Admin");
  const [{ id: cx }] = await t.sql(
    `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
     values ('zernio', 'Zernio de teste', $1, true, 'conectada') returning id`,
    [CONTA],
  );
  await t.sql("update public.configuracao set onboarding_concluido_em = now() where id = 1");
  const [e] = await t.como("service_role", null, (q) =>
    q("select * from public.registrar_entrada($1, $2::jsonb, 'Lead de teste', $3::jsonb)", [
      cx,
      JSON.stringify([
        { tipo: "telefone", valor: TEL },
        { tipo: "zernio_conversa", valor: CONVERSA_ZERNIO },
      ]),
      JSON.stringify({
        id_externo: "wamid.ENTRADA",
        tipo: "texto",
        texto: "oi",
        momento: new Date().toISOString(),
      }),
    ]),
  );
  const conexao: ConexaoServidor = {
    id: cx,
    gateway: "zernio",
    id_externo: CONTA,
    parametros: {},
    segredos: { apiKey: "sk_teste", webhookSecret: "segredo" },
    oficial: true,
  };
  return { uAdmin, cx, conversa: (e as { conversa_id: string }).conversa_id, conexao };
}

/** A mensagem da equipe pela tela, na fila (a que o "Tentar de novo" pode reenviar). */
async function daTela(t: Banco, uid: string, conversa: string, texto: string): Promise<string> {
  const [r] = await t.como("authenticated", uid, (q) =>
    q(
      `insert into public.mensagens (id, conversa_id, direcao, origem, texto, status)
       values (gen_random_uuid(), $1, 'saida', 'humano_tela', $2, 'na_fila') returning id`,
      [conversa, texto],
    ),
  );
  return r.id as string;
}

type Linha = { id: string; texto: string; tentativas: number; erro: string | null; reenvios: number };

/**
 * Uma passada do worker para esta mensagem: pegar_envios e o envio pelo adaptador, como o
 * enviarMensagem do ciclo (a chave é o id da mensagem; a tentativa e o erro da linha vão junto).
 * O envio incerto não grava nada. Devolve o erro do adaptador.
 */
async function passada(t: Banco, b: Preparo, id: string): Promise<ErroGateway> {
  const pegas = (await t.como("service_role", null, (q) =>
    q("select id, texto, tentativas, erro, reenvios from public.pegar_envios(10)"),
  )) as Linha[];
  const m = pegas.find((x) => x.id === id);
  t.ok(m, "a mensagem foi pega para envio");
  const chave = m!.reenvios > 0 ? `${m!.id}:r${m!.reenvios}` : m!.id;
  try {
    await adaptadorZernio.enviar(
      {
        destino: [{ tipo: "zernio_conversa", valor: CONVERSA_ZERNIO }],
        tipo: "texto",
        texto: m!.texto,
        chave,
        tentativa: m!.tentativas,
        ...(m!.erro ? { erroAnterior: m!.erro } : {}),
      },
      b.conexao,
    );
  } catch (e) {
    if (e instanceof ErroGateway) return e;
    throw e;
  }
  throw new Error("o envio devia falhar");
}

/** Passam os 2 min da reserva: a próxima pegar_envios recupera a presa. */
const vencerReserva = (t: Banco, id: string) =>
  t.sql("update public.mensagens set status_em = now() - interval '3 minutes' where id = $1", [id]);

const linha = async (t: Banco, id: string) =>
  (
    await t.sql("select status::text as status, erro, id_externo from public.mensagens where id = $1", [
      id,
    ])
  )[0] as { status: string; erro: string | null; id_externo: string | null };

const doCelular = async (t: Banco, conversa: string) =>
  (
    await t.sql(
      "select count(*)::int as n from public.mensagens where conversa_id = $1 and origem = 'humano_celular'",
      [conversa],
    )
  )[0].n as number;

describe("banco: o 502 guardado da Zernio (F27)", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("com o eco: a mensagem incerta fica enviando, o eco casa e ela vira enviada", async () => {
    const b = await preparar(t);
    const zernio = zernioSimulada();
    const id = await daTela(t, b.uAdmin, b.conversa, "Segue a proposta");

    const erro = await passada(t, b, id);
    t.igual([erro.codigo, erro.definitivo], [ERRO_ENVIO_INCERTO, false], "502 da Meta: incerto");
    t.igual((await linha(t, id)).status, "enviando", "fica enviando, à espera do eco");

    // o eco (message.sent) da mensagem que a Meta entregou chega pelo webhook
    const casou = await t.como("service_role", null, (q) =>
      q("select public.registrar_saida_celular($1, $2::jsonb, $3::jsonb) as id", [
        b.cx,
        JSON.stringify([
          { tipo: "telefone", valor: TEL },
          { tipo: "zernio_conversa", valor: CONVERSA_ZERNIO },
        ]),
        JSON.stringify({
          id_externo: "wamid.SAIU",
          id_gateway: "m_zernio_1",
          tipo: "texto",
          texto: "Segue a proposta",
          momento: new Date().toISOString(),
        }),
      ]),
    );
    t.igual(casou[0].id, id, "o eco casou com a mensagem incerta");
    t.igual(await doCelular(t, b.conversa), 0, "nada entra no chat como mensagem do celular");

    // em 2 min, o pegar_envios a dá por enviada, sem mandar de novo
    await vencerReserva(t, id);
    await t.como("service_role", null, (q) => q("select id from public.pegar_envios(10)"));
    t.igual(await linha(t, id), { status: "enviada", erro: null, id_externo: "wamid.SAIU" });
    t.igual(zernio.entregues, 1, "o lead recebeu uma vez");
    t.igual(zernio.chaves, [id], "um pedido só");
  });

  it("sem eco: 3 tentativas com a mesma chave, o lead recebe uma vez, termina falhou e o reenvio recusa", async () => {
    const b = await preparar(t);
    const zernio = zernioSimulada();
    const id = await daTela(t, b.uAdmin, b.conversa, "Segue a proposta");

    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      const erro = await passada(t, b, id);
      t.igual(erro.codigo, ERRO_ENVIO_INCERTO, `tentativa ${tentativa}: incerto`);
      t.igual((await linha(t, id)).status, "enviando", `tentativa ${tentativa}: enviando`);
      await vencerReserva(t, id);
    }
    await t.como("service_role", null, (q) => q("select id from public.pegar_envios(10)"));
    t.igual(await linha(t, id), { status: "falhou", erro: "sem_resposta_do_envio", id_externo: null });
    t.igual(zernio.chaves, [id, id, id], "as tentativas automáticas repetem a mesma chave");
    t.igual(zernio.entregues, 1, "o lead recebeu uma vez");

    // pode ter chegado: o "Tentar de novo" continua recusado (base 0017)
    await t.erro(
      t.como("authenticated", b.uAdmin, (q) => q("select public.reenviar_mensagem($1)", [id])),
      "nao_reenviavel",
    );
  });
});
