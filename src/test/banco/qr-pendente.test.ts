// @vitest-environment node
// O QR da Evolution pendente no banco (spec, seção 10): a tabela qr_pendentes
// e as 3 funções do envio nina_qr_pendente (gravar, ler e apagar). Uma linha por membro, só de
// admin ativo, válida por 30 minutos, sem segredo. Só o servidor (service_role) chama as funções;
// ninguém lê nem grava a tabela direto.
import { basename } from "node:path";
import { describe, it } from "vitest";
import {
  arquivosExtra,
  arquivosMigrations,
  montarBase,
  temFuncao,
  TEMPO_TESTE,
  usarBanco,
  type Banco,
  type Linha,
} from "./montar";

const base = await montarBase();
const todos = [...(await arquivosMigrations()), ...arquivosExtra()];
const ARQ = todos.find((a) => basename(a).includes("nina_qr_pendente"));
if (!ARQ) throw new Error("o envio nina_qr_pendente tem de estar na base");
if (!temFuncao(base, "qr_pendente_gravar")) throw new Error("a base montada não tem o qr_pendente");

const t = usarBanco(base);

const FUNCOES = [
  "qr_pendente_gravar(uuid,text,uuid,timestamptz,text,text,text)",
  "qr_pendente_ler(uuid,text)",
  "qr_pendente_apagar(uuid,uuid)",
];
const MD5 = {
  "qr_pendente_gravar(uuid,text,uuid,timestamptz,text,text,text)": "8dd21ab882e17bcc1731c072912c2cb5",
  "qr_pendente_ler(uuid,text)": "f4a616ef2255fdca7c153a0a9200f355",
  "qr_pendente_apagar(uuid,uuid)": "33b8e72eed58eda7f1a50006e5b5991c",
};

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const BASE_URL = "https://evo.exemplo.com.br";

/** Um comando como o servidor (service_role). */
function servidor(texto: string, params?: unknown[]) {
  return t.como("service_role", null, (q) => q(texto, params));
}

/** Grava como o servidor; `inicio`: segundos a somar ao agora do banco (o "Conectar" da tela). */
async function gravar(
  membro: string | null,
  o: Partial<{ lugar: string; tentativa: string; url: string; nome: string; numero: string; inicio: number | null }> = {},
): Promise<string> {
  const inicio = o.inicio === undefined ? 0 : o.inicio;
  const [r] = await servidor(
    `select public.qr_pendente_gravar($1, $2, $3,
       case when $4::int is null then null else now() + make_interval(secs => $4::int) end, $5, $6, $7) as r`,
    [membro, o.lugar ?? "onboarding", o.tentativa ?? T1, inicio, o.url ?? BASE_URL, o.nome ?? "nina", o.numero ?? "11 98765-4321"],
  );
  return r.r as string;
}

async function ler(membro: string | null, lugar: string | null = null): Promise<Linha> {
  const [r] = await servidor("select public.qr_pendente_ler($1, $2) as r", [membro, lugar]);
  return r.r;
}

async function apagar(membro: string | null, tentativa: string | null = null): Promise<boolean> {
  const [r] = await servidor("select public.qr_pendente_apagar($1, $2) as r", [membro, tentativa]);
  return r.r as boolean;
}

/** Admin (a 1ª conta), outro admin e uma atendente. */
async function equipe(b: Banco) {
  const uAdmin = await b.criarUsuario("admin@empresa.exemplo", "Admin");
  const [{ id: mAdmin }] = await b.sql("select id from public.membros where user_id = $1", [uAdmin]);
  const uOutro = await b.criarUsuario("outro@empresa.exemplo", "Outro");
  const [{ id: mOutro }] = await b.sql(
    `insert into public.membros (user_id, nome, email, papel)
     values ($1, 'Outro', 'outro@empresa.exemplo', 'admin')
     on conflict (email) do update set papel = 'admin', user_id = excluded.user_id returning id`,
    [uOutro],
  );
  const uAtend = await b.criarUsuario("atendente@empresa.exemplo", "Atendente");
  const [{ id: mAtend }] = await b.sql(
    `insert into public.membros (user_id, nome, email, papel)
     values ($1, 'Marina', 'atendente@empresa.exemplo', 'atendente')
     on conflict (email) do update set papel = 'atendente', user_id = excluded.user_id returning id`,
    [uAtend],
  );
  return { uAdmin, mAdmin: mAdmin as string, mOutro: mOutro as string, mAtend: mAtend as string };
}

describe("qr_pendente: estrutura", { timeout: TEMPO_TESTE }, () => {
  it("a tabela tem RLS, nenhuma policy e nenhum privilégio para anon, authenticated e service_role", async () => {
    const [r] = await t.sql(
      `select c.relrowsecurity as rls,
              (select count(*)::int from pg_catalog.pg_policy p where p.polrelid = c.oid) as policies,
              has_table_privilege('anon', c.oid, 'select') as anon,
              has_table_privilege('authenticated', c.oid, 'select') as auth_le,
              has_table_privilege('authenticated', c.oid, 'insert') as auth_grava,
              has_table_privilege('service_role', c.oid, 'select') as servidor_le,
              has_table_privilege('service_role', c.oid, 'delete') as servidor_apaga
         from pg_catalog.pg_class c where c.oid = 'public.qr_pendentes'::regclass`,
    );
    t.igual(r, {
      rls: true,
      policies: 0,
      anon: false,
      auth_le: false,
      auth_grava: false,
      servidor_le: false,
      servidor_apaga: false,
    });
    const colunas = await t.sql(
      `select a.attname as n, pg_catalog.format_type(a.atttypid, a.atttypmod) as tipo, a.attnotnull as nn
         from pg_catalog.pg_attribute a
        where a.attrelid = 'public.qr_pendentes'::regclass and a.attnum > 0 and not a.attisdropped
        order by a.attnum`,
    );
    t.igual(colunas, [
      { n: "membro_id", tipo: "uuid", nn: true },
      { n: "lugar", tipo: "text", nn: true },
      { n: "tentativa", tipo: "uuid", nn: true },
      { n: "iniciada_em", tipo: "timestamp with time zone", nn: true },
      { n: "server_url", tipo: "text", nn: true },
      { n: "instancia", tipo: "text", nn: true },
      { n: "numero", tipo: "text", nn: true },
      { n: "gravado_em", tipo: "timestamp with time zone", nn: true },
    ]);
  });

  it("as 3 funções: security definer, search_path vazio, só o service_role executa, e o texto do envio", async () => {
    const linhas = await t.sql(
      `select e.nome, p.prosecdef as sd, p.provolatile as vol, array_to_string(p.proconfig, ',') as cfg,
              md5(p.prosrc) as h,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              has_function_privilege('service_role', p.oid, 'execute') as servidor
         from unnest($1::text[]) e(nome)
         join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
        order by e.nome`,
      [FUNCOES],
    );
    t.igual(
      linhas.map((l: Linha) => l.nome),
      [...FUNCOES].sort(),
    );
    for (const l of linhas) {
      t.igual(
        { sd: l.sd, cfg: l.cfg, anon: l.anon, auth: l.auth, servidor: l.servidor },
        { sd: true, cfg: 'search_path=""', anon: false, auth: false, servidor: true },
        l.nome,
      );
      t.igual(l.vol, l.nome.startsWith("qr_pendente_ler") ? "s" : "v", `volatilidade de ${l.nome}`);
      t.igual(l.h, MD5[l.nome as keyof typeof MD5], `md5 de ${l.nome}`);
    }
  });

  it("o authenticated não lê a tabela nem chama as funções (nem com a própria conta)", async () => {
    const { uAdmin, mAdmin } = await equipe(t);
    await t.erro(
      t.como("authenticated", uAdmin, (q) => q("select * from public.qr_pendentes")),
      "permission denied",
    );
    await t.erro(
      t.como("authenticated", uAdmin, (q) =>
        q("select public.qr_pendente_ler($1, null)", [mAdmin]),
      ),
      "permission denied",
    );
    await t.erro(
      t.como("authenticated", uAdmin, (q) =>
        q("select public.qr_pendente_gravar($1, 'onboarding', $2, now(), $3, 'nina', '11 9')", [mAdmin, T1, BASE_URL]),
      ),
      "permission denied",
    );
    await t.erro(
      t.como("anon", null, (q) => q("select public.qr_pendente_apagar($1, null)", [mAdmin])),
      "permission denied",
    );
  });

  it("o envio pode rodar duas vezes sem mudar nada", async () => {
    const { mAdmin } = await equipe(t);
    await gravar(mAdmin);
    await t.aplicar(ARQ);
    t.igual((await ler(mAdmin))?.tentativa, T1, "o registro continua");
  });

  it("a trava para com a tabela de outra entrega, ou com uma função de outro texto", async () => {
    await t.sql("alter table public.qr_pendentes add column extra text");
    await t.erro(t.aplicar(ARQ), "qr_pendentes_de_outra_entrega");
    await t.sql("alter table public.qr_pendentes drop column extra");
    await t.sql(
      `create or replace function public.qr_pendente_apagar(p_membro uuid, p_tentativa uuid default null)
       returns boolean language sql security definer set search_path = '' as $$ select false $$`,
    );
    await t.erro(t.aplicar(ARQ), "qr_pendente_de_outra_entrega");
  });
});

describe("qr_pendente: gravar, ler e apagar", { timeout: TEMPO_TESTE }, () => {
  it("o admin grava e lê o próprio registro, com o lugar", async () => {
    const { mAdmin } = await equipe(t);
    t.igual(await ler(mAdmin), null, "nada antes");
    await gravar(mAdmin, { lugar: "troca", nome: "vendas", numero: "+55 21 99876-5432" });
    const esperado = {
      tentativa: T1,
      lugar: "troca",
      serverUrl: BASE_URL,
      instanceName: "vendas",
      numero: "+55 21 99876-5432",
    };
    t.igual(await ler(mAdmin, "troca"), esperado, "no lugar");
    t.igual(await ler(mAdmin), esperado, "em qualquer lugar");
    t.igual(await ler(mAdmin, "onboarding"), null, "o da troca não aparece no onboarding");
  });

  it("um registro por membro: a tentativa nova substitui, a mesma renova a hora", async () => {
    const { mAdmin, mOutro } = await equipe(t);
    await gravar(mAdmin, { tentativa: T1 });
    await gravar(mOutro, { tentativa: T2, nome: "outra" });
    await t.sql("update public.qr_pendentes set gravado_em = now() - interval '20 minutes' where membro_id = $1", [mAdmin]);
    await gravar(mAdmin, { tentativa: T1 });
    const [r] = await t.sql(
      "select extract(epoch from now() - gravado_em)::int as idade from public.qr_pendentes where membro_id = $1",
      [mAdmin],
    );
    t.ok(r.idade < 5, "a mesma tentativa renovou os 30 minutos");
    await gravar(mAdmin, { tentativa: T2, lugar: "troca", nome: "nova" });
    t.igual(
      await t.sql("select count(*)::int as n from public.qr_pendentes where membro_id = $1", [mAdmin]),
      [{ n: 1 }],
    );
    t.igual((await ler(mAdmin))?.instanceName, "nova");
    t.igual((await ler(mOutro))?.instanceName, "outra", "o do outro admin fica");
  });

  it("a gravação atrasada de uma tentativa mais velha não toma o lugar da mais nova ('obsoleta')", async () => {
    const { mAdmin } = await equipe(t);
    // a tentativa nova (T2, começou agora) chegou primeiro; a velha (T1, começou 5 s antes) chega depois
    t.igual(await gravar(mAdmin, { tentativa: T2, inicio: 0, nome: "nova" }), "gravada");
    t.igual(await gravar(mAdmin, { tentativa: T1, inicio: -5, nome: "velha" }), "obsoleta");
    t.igual((await ler(mAdmin))?.tentativa, T2, "a nova fica");
    t.igual((await ler(mAdmin))?.instanceName, "nova");
    // a velha, regravada, continua sem lugar; a nova se renova e guarda o início de antes
    t.igual(await gravar(mAdmin, { tentativa: T1, inicio: -5 }), "obsoleta");
    const [antes] = await t.sql("select iniciada_em from public.qr_pendentes where membro_id = $1", [mAdmin]);
    t.igual(await gravar(mAdmin, { tentativa: T2, inicio: 3 }), "gravada");
    const [depois] = await t.sql("select iniciada_em from public.qr_pendentes where membro_id = $1", [mAdmin]);
    t.igual((depois.iniciada_em as Date).getTime(), (antes.iniciada_em as Date).getTime(), "a mesma tentativa não muda o início");
    // uma tentativa que começou depois toma o lugar
    t.igual(await gravar(mAdmin, { tentativa: T1, inicio: 0 }), "gravada");
    t.igual((await ler(mAdmin))?.tentativa, T1);
  });

  it("a ordem é a do início, fixo por tentativa: a regravação da mais velha não toma o lugar; o empate também não", async () => {
    const { mAdmin } = await equipe(t);
    // A começou 3 min atrás e gravou; B começou 2 min atrás e tomou o lugar
    t.igual(await gravar(mAdmin, { tentativa: T1, inicio: -180, nome: "a" }), "gravada");
    t.igual(await gravar(mAdmin, { tentativa: T2, inicio: -120, nome: "b" }), "gravada");
    // A regrava agora (o mesmo início, de 3 min atrás): continua mais velha que B
    t.igual(await gravar(mAdmin, { tentativa: T1, inicio: -180, nome: "a" }), "obsoleta");
    t.igual((await ler(mAdmin))?.instanceName, "b");
    // o mesmo início de B (o empate) não toma o lugar
    const [{ inicio }] = await t.sql("select iniciada_em as inicio from public.qr_pendentes where membro_id = $1", [mAdmin]);
    const [r] = await servidor(
      "select public.qr_pendente_gravar($1, 'onboarding', $2, $3, $4, 'empate', '11 9') as r",
      [mAdmin, T1, inicio, BASE_URL],
    );
    t.igual(r.r, "obsoleta", "empate");
    // sem início (nulo), vale o agora do banco: começou depois
    t.igual(await gravar(mAdmin, { tentativa: T1, inicio: null, nome: "agora" }), "gravada");
    t.igual((await ler(mAdmin))?.instanceName, "agora");
  });

  it("o vencido sempre perde o lugar, mesmo para uma tentativa mais velha", async () => {
    const { mAdmin } = await equipe(t);
    t.igual(await gravar(mAdmin, { tentativa: T1, inicio: 0 }), "gravada");
    await t.sql("update public.qr_pendentes set gravado_em = now() - interval '31 minutes'");
    t.igual(await gravar(mAdmin, { tentativa: T2, inicio: -3600 }), "gravada");
    t.igual((await ler(mAdmin))?.tentativa, T2);
  });

  it("vale 30 minutos: aos 29 ainda volta, aos 31 não", async () => {
    const { mAdmin } = await equipe(t);
    await gravar(mAdmin);
    await t.sql("update public.qr_pendentes set gravado_em = now() - interval '29 minutes'");
    t.igual((await ler(mAdmin))?.tentativa, T1);
    await t.sql("update public.qr_pendentes set gravado_em = now() - interval '31 minutes'");
    t.igual(await ler(mAdmin), null, "vencido");
    t.igual(await ler(mAdmin, "onboarding"), null, "vencido no lugar");
  });

  it("só admin ativo grava e lê: atendente, inativo, nulo e inexistente dão sem_acesso", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    await t.erro(gravar(mAtend), "sem_acesso");
    await t.erro(gravar(null), "sem_acesso");
    await t.erro(gravar("33333333-3333-4333-8333-333333333333"), "sem_acesso");
    await gravar(mAdmin);
    await t.sql("update public.membros set ativo = false where id = $1", [mAdmin]);
    t.igual(await ler(mAdmin), null, "o inativo não lê");
    await t.erro(gravar(mAdmin), "sem_acesso");
    await t.sql("update public.membros set ativo = true, papel = 'atendente' where id = $1", [mAdmin]);
    t.igual(await ler(mAdmin), null, "o rebaixado não lê");
  });

  it("as checagens: lugar, https, tamanhos e nulos", async () => {
    const { mAdmin } = await equipe(t);
    await t.erro(gravar(mAdmin, { lugar: "conserto" }), "qr_pendentes_lugar");
    await t.erro(gravar(mAdmin, { url: "http://evo.exemplo.com.br" }), "qr_pendentes_server_url");
    await t.erro(gravar(mAdmin, { url: `https://${"a".repeat(2000)}` }), "qr_pendentes_server_url");
    await t.erro(gravar(mAdmin, { nome: "" }), "qr_pendentes_instancia");
    await t.erro(gravar(mAdmin, { nome: "n".repeat(101) }), "qr_pendentes_instancia");
    await t.erro(gravar(mAdmin, { numero: "" }), "qr_pendentes_numero");
    await t.erro(gravar(mAdmin, { numero: "1".repeat(41) }), "qr_pendentes_numero");
    await t.erro(
      servidor("select public.qr_pendente_gravar($1, 'onboarding', null, now(), $2, 'nina', '11 9')", [mAdmin, BASE_URL]),
      "null value",
    );
    await gravar(mAdmin, { nome: "n".repeat(100), numero: "1".repeat(40), url: `https://${"a".repeat(1992)}` });
    t.igual((await ler(mAdmin))?.instanceName, "n".repeat(100), "no limite, grava");
  });

  it("apagar: só a tentativa dada, ou qualquer uma sem ela; diz se apagou", async () => {
    const { mAdmin, mOutro } = await equipe(t);
    await gravar(mAdmin, { tentativa: T1 });
    await gravar(mOutro, { tentativa: T1 });
    t.igual(await apagar(mAdmin, T2), false, "outra tentativa não apaga");
    t.igual((await ler(mAdmin))?.tentativa, T1);
    t.igual(await apagar(mAdmin, T1), true);
    t.igual(await ler(mAdmin), null);
    t.igual(await apagar(mAdmin, T1), false, "já tinha saído");
    t.igual((await ler(mOutro))?.tentativa, T1, "o do outro membro fica");
    t.igual(await apagar(mOutro), true, "sem tentativa (o Sair)");
    t.igual(await ler(mOutro), null);
    t.igual(await apagar(null), false, "membro nulo não apaga nada");
  });

  it("apagar também tira o vencido; o membro apagado leva o registro junto", async () => {
    const { mAdmin, mOutro } = await equipe(t);
    await gravar(mAdmin);
    await t.sql("update public.qr_pendentes set gravado_em = now() - interval '2 hours'");
    t.igual(await apagar(mAdmin, T1), true, "o vencido sai no apagar");
    await gravar(mOutro);
    await t.sql("delete from public.membros where id = $1", [mOutro]);
    t.igual(await t.sql("select count(*)::int as n from public.qr_pendentes"), [{ n: 0 }]);
  });
});
