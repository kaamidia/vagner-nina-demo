// @vitest-environment node
// As corridas de criar e arquivar etapas (spec, "Concorrência"):
// criações ao mesmo tempo nunca passam do teto nem empatam a ordem; o arquivamento com destino e a
// equipe levando leads para a etapa ao mesmo tempo nunca deixam lead em etapa arquivada; quem chegou
// antes vai junto, quem chegou depois recebe etapa_arquivada; arquivamentos cruzados não perdem
// lead; restaurar e criar ao mesmo tempo não passam do teto; e nada disso dá deadlock.
// O PGlite tem uma sessão só e não as reproduz: este arquivo roda num PostgreSQL de verdade, só
// quando NINA_PG_URL aponta para um servidor descartável. Sem ele, pula. O envio
// nina_etapas_criar_arquivar está na base (0074, drizzle 0020, aplicado em 30/11/2026).
//
//   docker run --rm -d --name nina-corrida -e POSTGRES_PASSWORD=x -p 55432:5432 postgres:17-alpine
//   NINA_PG_URL=postgres://postgres:x@127.0.0.1:55432/postgres \
//     npx vitest run src/test/banco/etapas-corrida.test.ts
//
// Monta um banco-modelo com a imitação do Supabase, a base, as migrations ainda sem cópia e
// NINA_SQL_EXTRA (como o montar.ts faz no PGlite); cada teste trabalha numa cópia nova do modelo
// (create database ... template). Tudo é apagado no fim.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

import {
  ARQ_IMITACAO,
  arquivosExtra,
  arquivosMigrations,
  conferirPg17,
  limparSql,
  TEMPO_TESTE,
} from "./montar";

const URL_PG = process.env["NINA_PG_URL"] ?? "";
const MODELO = `nina_etapas_${process.pid}_${Date.now()}`;
const TETO = 10;
let copias = 0;

/** A imitação com os papéis criados só se faltarem (eles valem para o servidor inteiro). */
function imitacaoIdempotente(texto: string): string {
  return texto.replace(
    /^create role ([a-z_]+) ([^;]*);/gm,
    (_m, nome: string, resto: string) =>
      `do $r$ begin if not exists (select 1 from pg_catalog.pg_roles where rolname = '${nome}') then create role ${nome} ${resto}; end if; end $r$;`,
  );
}

function urlDo(banco: string): string {
  const url = new URL(URL_PG);
  url.pathname = `/${banco}`;
  return url.toString();
}

async function montarModelo(): Promise<boolean> {
  if (!URL_PG) return false;
  const arquivos = [...(await arquivosMigrations()), ...arquivosExtra()];
  if (!arquivos.some((a) => basename(a).includes("nina_etapas_criar_arquivar")))
    throw new Error("o envio nina_etapas_criar_arquivar tem de estar na base (0074)");
  const admin = postgres(URL_PG, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`create database ${MODELO}`);
  } finally {
    await admin.end();
  }
  const db = postgres(urlDo(MODELO), { max: 1, onnotice: () => {} });
  try {
    await db.unsafe(imitacaoIdempotente(await readFile(ARQ_IMITACAO, "utf8")));
    for (const arq of arquivos) {
      const texto = limparSql(await readFile(arq, "utf8"));
      conferirPg17(texto);
      await db.unsafe("set role dono_app");
      try {
        await db.unsafe(texto);
      } catch (e) {
        throw new Error(`${basename(arq)}: ${(e as Error).message}`);
      } finally {
        await db.unsafe("reset role");
      }
    }
  } finally {
    await db.end();
  }
  return true;
}

const temModelo = await montarModelo();

afterAll(async () => {
  if (!temModelo) return;
  const admin = postgres(URL_PG, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`drop database if exists ${MODELO} with (force)`);
  } finally {
    await admin.end();
  }
});

/** Uma cópia nova do modelo: o superusuário, o admin, a atendente, as etapas e uma conexão por papel. */
async function copia() {
  copias += 1;
  const nome = `${MODELO}_c${copias}`;
  const admin = postgres(URL_PG, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`create database ${nome} template ${MODELO}`);
  } finally {
    await admin.end();
  }
  const su = postgres(urlDo(nome), { max: 1, onnotice: () => {} });
  const [ra] = await su`
    insert into auth.users (email, email_confirmed_at) values ('admin@empresa.exemplo', now()) returning id`;
  const [rb] = await su`
    insert into auth.users (email, email_confirmed_at) values ('atendente@empresa.exemplo', now()) returning id`;
  const uAdmin = ra!["id"] as string;
  const uAtend = rb!["id"] as string;
  await su`
    insert into public.membros (user_id, nome, email, papel)
    values (${uAtend}, 'Atendente', 'atendente@empresa.exemplo', 'atendente')`;
  const e: Record<string, string> = {};
  for (const r of await su`select chave, id from public.etapas where chave is not null`)
    e[r["chave"]] = r["id"];
  const conexoes: postgres.Sql[] = [];
  /** Um pool de conexões em paralelo de verdade; cada chamada é uma transação como o usuário. */
  function pool(max: number) {
    const sql = postgres(urlDo(nome), { max, onnotice: () => {} });
    conexoes.push(sql);
    return sql;
  }
  async function fim() {
    for (const c of conexoes) await c.end();
    await su.end();
    const a = postgres(URL_PG, { max: 1, onnotice: () => {} });
    try {
      await a.unsafe(`drop database if exists ${nome} with (force)`);
    } finally {
      await a.end();
    }
  }
  return { su, uAdmin, uAtend, e, pool, fim };
}

/** Roda fn numa transação como o usuário (authenticated, com o sub do JWT). */
function como<T>(
  sql: postgres.Sql,
  uid: string,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${uid}, true)`;
    await tx.unsafe("set local role authenticated");
    return fn(tx);
  }) as Promise<T>;
}

const msg = (r: PromiseSettledResult<unknown>) =>
  r.status === "rejected" ? String((r.reason as Error).message) : "ok";

/** Espera uma conexão parar numa trava (pg_stat_activity), até 2 s. */
async function esperarParada(su: postgres.Sql): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const linhas = await su`
      select pid from pg_stat_activity
       where wait_event_type = 'Lock' and datname = current_database() and pid <> pg_backend_pid()`;
    if (linhas.length) return;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  throw new Error("nenhuma conexão parou na trava");
}

async function leads(su: postgres.Sql, etapa: string, n: number): Promise<string[]> {
  const linhas = await su`
    insert into public.contatos (nome, etapa_id)
    select 'Lead ' || i, ${etapa}::uuid from generate_series(1, ${n}::int) i returning id`;
  return linhas.map((l) => l["id"] as string);
}

describe.skipIf(!temModelo)(
  "banco de verdade: criar e arquivar etapas ao mesmo tempo",
  { timeout: TEMPO_TESTE },
  () => {
    it(`12 criações ao mesmo tempo com 4 abertas: ${TETO - 4} entram, as outras esbarram no teto, sem empate na ordem`, async () => {
      const c = await copia();
      try {
        const sql = c.pool(12);
        const rs = await Promise.allSettled(
          Array.from({ length: 12 }, (_, i) =>
            como(sql, c.uAdmin, (tx) => tx`select public.criar_etapa(${`Etapa ${i + 1}`}) as id`),
          ),
        );
        expect(rs.filter((r) => r.status === "fulfilled").length).toBe(TETO - 4);
        expect(rs.filter((r) => r.status === "rejected").map(msg)).toEqual(
          Array(12 - (TETO - 4)).fill("limite_etapas"),
        );
        const q = await c.su`
        select coalesce(chave, nome) as k, ordem, tipo::text as tipo from public.etapas
         where not arquivada order by ordem, criado_em, id`;
        const ordens = q.map((l) => l["ordem"] as number);
        expect(new Set(ordens).size).toBe(ordens.length);
        expect(q.slice(-2).map((l) => l["k"])).toEqual(["ganho", "perdido"]);
        expect(q.filter((l) => l["tipo"] === "aberta").length).toBe(TETO);
      } finally {
        await c.fim();
      }
    });

    it("arquivar com destino enquanto a equipe leva 30 leads para a etapa: nenhum fica na arquivada", async () => {
      const c = await copia();
      try {
        const ids = await leads(c.su, c.e["novo"]!, 30);
        const sql = c.pool(31);
        // as conexões já abertas, para a ordem de chegada ser a ordem de saída
        await Promise.all(Array.from({ length: 31 }, () => sql`select pg_sleep(0.05)`));
        const depoisDe = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
        // os movimentos saem um a cada 2 ms; o arquivamento, no meio deles. Os que pegam a etapa
        // antes (for share) furam a fila do for update e vão junto; os de depois esperam e são recusados.
        const moves = ids.map(async (id, i) => {
          await depoisDe(i * 2);
          return como(
            sql,
            c.uAtend,
            (tx) =>
              tx`update public.contatos set etapa_id = ${c.e["em_qualificacao"]!} where id = ${id} returning id`,
          );
        });
        const arq = depoisDe(30).then(() =>
          como(
            sql,
            c.uAdmin,
            (tx) =>
              tx`select public.arquivar_etapa(${c.e["em_qualificacao"]!}, ${c.e["qualificado"]!}) as n`,
          ),
        );
        const todos = await Promise.allSettled([...moves, arq]);
        const rs = todos.slice(0, -1);
        const ra = todos[todos.length - 1]!;
        expect(msg(ra)).toBe("ok");
        const n = (ra as PromiseFulfilledResult<postgres.Row[]>).value[0]!["n"] as number;
        for (const r of rs) expect(["ok", "etapa_arquivada"]).toContain(msg(r));
        const levados = rs.filter((r) => r.status === "fulfilled").length;
        expect(n).toBe(levados);
        const [cont] = await c.su`
        select count(*) filter (where etapa_id = ${c.e["em_qualificacao"]!})::int as na_arquivada,
               count(*) filter (where etapa_id = ${c.e["qualificado"]!})::int as no_destino,
               count(*) filter (where etapa_id = ${c.e["novo"]!})::int as em_novo
          from public.contatos`;
        expect(cont).toEqual({ na_arquivada: 0, no_destino: levados, em_novo: 30 - levados });
        const [et] =
          await c.su`select arquivada from public.etapas where id = ${c.e["em_qualificacao"]!}`;
        expect(et!["arquivada"]).toBe(true);
      } finally {
        await c.fim();
      }
    });

    it("o arquivamento espera quem está levando um lead para a etapa e leva esse lead junto", async () => {
      const c = await copia();
      try {
        const [l] = await leads(c.su, c.e["novo"]!, 1);
        const sql = c.pool(2);
        let arq: Promise<unknown> | null = null;
        await como(sql, c.uAtend, async (tx) => {
          await tx`update public.contatos set etapa_id = ${c.e["em_qualificacao"]!} where id = ${l!}`;
          arq = como(
            sql,
            c.uAdmin,
            (t2) =>
              t2`select public.arquivar_etapa(${c.e["em_qualificacao"]!}, ${c.e["qualificado"]!}) as n`,
          ).then(
            (r) => r[0]!["n"],
            (e: Error) => e.message,
          );
          await esperarParada(c.su);
        });
        expect(await arq!).toBe(1);
        const h = await c.su`
        select ator::text as ator, para_etapa_id from public.contato_etapa_historico
         where contato_id = ${l!} and de_etapa_id is not null order by criado_em, id`;
        expect(h).toEqual([
          { ator: "membro", para_etapa_id: c.e["em_qualificacao"] },
          { ator: "sistema", para_etapa_id: c.e["qualificado"] },
        ]);
      } finally {
        await c.fim();
      }
    });

    it("quem tira um lead da etapa durante o arquivamento termina, o lead não vai junto e não há deadlock", async () => {
      const c = await copia();
      try {
        const [l] = await leads(c.su, c.e["em_qualificacao"]!, 1);
        const sql = c.pool(2);
        let arq: Promise<unknown> | null = null;
        await como(sql, c.uAtend, async (tx) => {
          // a equipe já segura o lead (outra mudança no contato, na mesma transação)
          await tx`update public.contatos set nome = 'Lead tocado' where id = ${l!}`;
          // o arquivamento trava a etapa e para no lead
          arq = como(
            sql,
            c.uAdmin,
            (t2) =>
              t2`select public.arquivar_etapa(${c.e["em_qualificacao"]!}, ${c.e["qualificado"]!}) as n`,
          ).then(
            (r) => r[0]!["n"],
            (e: Error) => e.message,
          );
          await esperarParada(c.su);
          // a equipe tira o lead da etapa: o histórico pede a etapa de origem (chave estrangeira)
          await tx`update public.contatos set etapa_id = ${c.e["em_negociacao"]!} where id = ${l!}`;
        });
        expect(await arq!).toBe(0);
        const [ct] = await c.su`select etapa_id from public.contatos where id = ${l!}`;
        expect(ct!["etapa_id"]).toBe(c.e["em_negociacao"]);
        const [et] =
          await c.su`select arquivada from public.etapas where id = ${c.e["em_qualificacao"]!}`;
        expect(et!["arquivada"]).toBe(true);
      } finally {
        await c.fim();
      }
    });

    it("quem leva um lead para a etapa durante o arquivamento espera e recebe etapa_arquivada", async () => {
      const c = await copia();
      try {
        const [l1] = await leads(c.su, c.e["em_qualificacao"]!, 1);
        const [l2] = await leads(c.su, c.e["novo"]!, 1);
        const sql = c.pool(2);
        let move: Promise<unknown> | null = null;
        await como(sql, c.uAdmin, async (tx) => {
          const [r] =
            await tx`select public.arquivar_etapa(${c.e["em_qualificacao"]!}, ${c.e["qualificado"]!}) as n`;
          expect(r!["n"]).toBe(1);
          move = como(
            sql,
            c.uAtend,
            (t2) =>
              t2`update public.contatos set etapa_id = ${c.e["em_qualificacao"]!} where id = ${l2!} returning id`,
          ).then(
            () => "ok",
            (e: Error) => e.message,
          );
          await esperarParada(c.su);
        });
        expect(await move!).toBe("etapa_arquivada");
        const linhas = await c.su`select id, etapa_id from public.contatos order by nome, id`;
        expect(new Map(linhas.map((x) => [x["id"], x["etapa_id"]]))).toEqual(
          new Map([
            [l1, c.e["qualificado"]],
            [l2, c.e["novo"]],
          ]),
        );
      } finally {
        await c.fim();
      }
    });

    it("arquivamentos cruzados (A para B e B para A) ao mesmo tempo: um passa, o outro recebe destino_invalido", async () => {
      for (let rodada = 0; rodada < 3; rodada++) {
        const c = await copia();
        try {
          const a = c.e["em_qualificacao"]!;
          const b = c.e["qualificado"]!;
          await leads(c.su, a, 5);
          await leads(c.su, b, 5);
          const sql = c.pool(2);
          const rs = await Promise.allSettled([
            como(sql, c.uAdmin, (tx) => tx`select public.arquivar_etapa(${a}, ${b}) as n`),
            como(sql, c.uAdmin, (tx) => tx`select public.arquivar_etapa(${b}, ${a}) as n`),
          ]);
          expect(rs.map(msg).sort()).toEqual(["destino_invalido", "ok"]);
          const [cont] = await c.su`
          select count(*)::int as n,
                 count(*) filter (where e.arquivada)::int as em_arquivada
            from public.contatos ct join public.etapas e on e.id = ct.etapa_id`;
          expect(cont).toEqual({ n: 10, em_arquivada: 0 });
        } finally {
          await c.fim();
        }
      }
    });

    it("restaurar e criar ao mesmo tempo com uma vaga: só um entra, o teto nunca passa", async () => {
      for (let rodada = 0; rodada < 3; rodada++) {
        const c = await copia();
        try {
          const sql = c.pool(2);
          const criadas: string[] = [];
          for (let i = 1; i <= TETO - 4; i++) {
            const [r] = await como(
              sql,
              c.uAdmin,
              (tx) => tx`select public.criar_etapa(${`Etapa ${i}`}) as id`,
            );
            criadas.push(r!["id"] as string);
          }
          await como(sql, c.uAdmin, (tx) => tx`select public.arquivar_etapa(${criadas[0]!})`);
          const rs = await Promise.allSettled([
            como(sql, c.uAdmin, (tx) => tx`select public.criar_etapa('Nova') as id`),
            como(
              sql,
              c.uAdmin,
              (tx) =>
                tx`update public.etapas set arquivada = false where id = ${criadas[0]!} returning id`,
            ),
          ]);
          expect(rs.map(msg).sort()).toEqual(["limite_etapas", "ok"]);
          const [ab] = await c.su`
          select count(*)::int as n from public.etapas where tipo = 'aberta' and not arquivada`;
          expect(ab!["n"]).toBe(TETO);
        } finally {
          await c.fim();
        }
      }
    });

    it("criar, arquivar e reordenar misturados ao mesmo tempo: nenhum deadlock, a ordem sem empate", async () => {
      const c = await copia();
      try {
        const sql = c.pool(12);
        const criadas: string[] = [];
        for (let i = 1; i <= 3; i++) {
          const [r] = await como(
            sql,
            c.uAdmin,
            (tx) => tx`select public.criar_etapa(${`Base ${i}`}) as id`,
          );
          criadas.push(r!["id"] as string);
        }
        await leads(c.su, criadas[0]!, 10);
        const abertas = (
          await c.su`select id from public.etapas where tipo = 'aberta' and not arquivada order by ordem desc`
        ).map((l) => l["id"] as string);
        const rs = await Promise.allSettled([
          ...Array.from({ length: 3 }, (_, i) =>
            como(sql, c.uAdmin, (tx) => tx`select public.criar_etapa(${`Nova ${i + 1}`}) as id`),
          ),
          como(
            sql,
            c.uAdmin,
            (tx) => tx`select public.arquivar_etapa(${criadas[0]!}, ${c.e["qualificado"]!})`,
          ),
          como(sql, c.uAdmin, (tx) => tx`select public.arquivar_etapa(${criadas[1]!})`),
          como(sql, c.uAdmin, (tx) => tx`select public.reordenar_etapas(${abertas}::uuid[])`),
          ...Array.from({ length: 3 }, () =>
            como(
              sql,
              c.uAtend,
              (tx) =>
                tx`update public.contatos set etapa_id = ${criadas[2]!} where etapa_id = ${c.e["qualificado"]!} returning id`,
            ),
          ),
        ]);
        for (const r of rs) expect(msg(r)).toBe("ok");
        const q = await c.su`select ordem from public.etapas where not arquivada order by ordem`;
        const ordens = q.map((l) => l["ordem"] as number);
        expect(new Set(ordens).size).toBe(ordens.length);
        const [na] = await c.su`
        select count(*)::int as n from public.contatos ct join public.etapas e on e.id = ct.etapa_id where e.arquivada`;
        expect(na!["n"]).toBe(0);
      } finally {
        await c.fim();
      }
    });
  },
);
