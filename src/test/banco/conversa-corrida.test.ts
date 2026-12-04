// @vitest-environment node
// Os deadlocks da mesma conversa (spec): a entrada do lead e a mensagem da
// equipe ao mesmo tempo, e a concluir_rodada com a mensagem da equipe. Os dois já existiam antes do
// modo teste (spec, seção 9) e o PostgreSQL desfazia um dos lados com 40P01.
// E o desativar_membro com quem mexe numa conversa do mesmo membro (o Assumir, o Devolver, a
// mensagem da equipe; spec, "As travas do membro").
// O PGlite tem uma sessão só e não os reproduz: este arquivo roda num PostgreSQL de verdade, só
// quando NINA_PG_URL aponta para um servidor descartável (como o modo-teste-corrida.test.ts). Sem
// ela, pula.
//
//   docker run --rm -d --name nina-conversa-corrida -e POSTGRES_PASSWORD=x \
//     -p 127.0.0.1:55441:5432 postgres:17-alpine
//   NINA_PG_URL=postgres://postgres:x@127.0.0.1:55441/postgres \
//     npx vitest run src/test/banco/conversa-corrida.test.ts
//
// Cria um banco novo com a imitação do Supabase, a base, as migrations ainda sem cópia e
// NINA_SQL_EXTRA (como o montar.ts faz no PGlite), e o apaga no fim.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import postgres from "postgres";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { ARQ_IMITACAO, arquivosExtra, arquivosMigrations, conferirPg17, limparSql } from "./montar";

const URL_PG = process.env["NINA_PG_URL"] ?? "";
const NOME_BANCO = `nina_conversa_${process.pid}_${Date.now()}`;
/** Rodadas de cada corrida (NINA_CORRIDA_RODADAS muda, para medir). */
const RODADAS = Number(process.env["NINA_CORRIDA_RODADAS"] ?? 40);

/** A imitação com os papéis criados só se faltarem (eles valem para o servidor inteiro). */
function imitacaoIdempotente(texto: string): string {
  return texto.replace(
    /^create role ([a-z_]+) ([^;]*);/gm,
    (_m, nome: string, resto: string) =>
      `do $r$ begin if not exists (select 1 from pg_catalog.pg_roles where rolname = '${nome}') then create role ${nome} ${resto}; end if; end $r$;`,
  );
}

async function montar(): Promise<string | null> {
  if (!URL_PG) return null;
  const admin = postgres(URL_PG, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`create database ${NOME_BANCO}`);
  } finally {
    await admin.end();
  }
  const url = new URL(URL_PG);
  url.pathname = `/${NOME_BANCO}`;
  const db = postgres(url.toString(), { max: 1, onnotice: () => {} });
  try {
    await db.unsafe(imitacaoIdempotente(await readFile(ARQ_IMITACAO, "utf8")));
    for (const arq of [...(await arquivosMigrations()), ...arquivosExtra()]) {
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
  return url.toString();
}

const banco = await montar();

afterAll(async () => {
  if (!banco) return;
  const admin = postgres(URL_PG, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`drop database if exists ${NOME_BANCO} with (force)`);
  } finally {
    await admin.end();
  }
});

describe.skipIf(!banco)(
  "banco de verdade: as travas da mesma conversa",
  { timeout: 180_000 },
  () => {
    let seq = 0;
    const abertas: postgres.Sql[] = [];

    /** Uma conexão nova: como service_role, ou, sem papel, como o superusuário. */
    function conectar(comoServidor = true) {
      const sql = postgres(banco!, {
        max: 1,
        onnotice: () => {},
        ...(comoServidor ? { connection: { options: "-c role=service_role" } } : {}),
      });
      abertas.push(sql);
      return sql;
    }

    // cada caso fecha as conexões dele (com os arquivos de corrida em paralelo, acumular até o fim
    // passava do max_connections do servidor)
    afterEach(async () => {
      await Promise.all(abertas.splice(0).map((s) => s.end({ timeout: 1 })));
    });

    const fone = () => {
      seq += 1;
      return `55119${84000000 + seq + Math.floor(Math.random() * 100000) * 100}`;
    };

    /** A conexão da Meta, o onboarding concluído e um atendente (o id do usuário e o do membro). */
    async function preparar(su: postgres.Sql) {
      const [cx] = await su`select id from public.conexoes where ativa limit 1`;
      let conexao = cx?.["id"] as string | undefined;
      if (!conexao) {
        const [n] = await su`
        insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em)
        values ('meta', 'Corrida', ${`corrida-${randomUUID()}`}, true, 'conectada',
                now() - interval '1 day')
        returning id`;
        conexao = n!["id"] as string;
      }
      await su`update public.configuracao set onboarding_concluido_em = now() - interval '1 day'`;
      // a 1ª conta do banco vira admin sozinha (e não pode deixar de ser a última)
      const [adm] =
        await su`select user_id from public.membros where papel = 'admin' and ativo limit 1`;
      let admin = adm?.["user_id"] as string | undefined;
      if (!admin) {
        const emailAdm = `admin-${randomUUID()}@empresa.exemplo`;
        const [ua] = await su`
        insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
        values (${emailAdm}, '{"nome": "Admin"}'::jsonb, now()) returning id`;
        admin = ua!["id"] as string;
        await su`
        insert into public.membros (user_id, nome, email, papel)
        values (${admin}, 'Admin', ${emailAdm}, 'admin')
        on conflict (user_id) do update set papel = 'admin', ativo = true`;
      }
      seq += 1;
      const email = `atendente-${seq}-${randomUUID()}@empresa.exemplo`;
      const [u] = await su`
      insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
      values (${email}, '{"nome": "Atendente"}'::jsonb, now()) returning id`;
      const uid = u!["id"] as string;
      const [m] = await su`
      insert into public.membros (user_id, nome, email, papel)
      values (${uid}, 'Atendente', ${email}, 'atendente')
      on conflict (user_id) do update set papel = 'atendente', ativo = true
      returning id`;
      return { cx: conexao, uid, membro: m!["id"] as string, admin };
    }

    /** Liga ou desliga o modo teste como o admin logado. */
    function modoTeste(sql: postgres.Sql, admin: string, ligado: boolean) {
      return sql.begin(async (tx) => {
        const claims = JSON.stringify({ role: "authenticated", sub: admin, aud: "authenticated" });
        await tx`select set_config('request.jwt.claim.sub', ${admin}, true),
                      set_config('request.jwt.claims', ${claims}, true)`;
        await tx`set local role authenticated`;
        return tx`select public.modo_teste_definir(${ligado})`;
      });
    }

    /** A entrada do lead pelo webhook (a registrar_entrada, como o servidor). */
    async function entrada(sv: postgres.Sql, cx: string, tel: string) {
      seq += 1;
      const [r] = await sv`
      select * from public.registrar_entrada(${cx}, ${sv.json([{ tipo: "telefone", valor: tel }])},
                                             'Lead', ${sv.json({
                                               id_externo: `w-conv-${seq}-${randomUUID()}`,
                                               tipo: "texto",
                                               texto: "oi",
                                               momento: new Date().toISOString(),
                                             })})`;
      return r!["conversa_id"] as string;
    }

    /** A mensagem da equipe pela tela: o INSERT direto, como o atendente logado (RLS). */
    function equipe(sql: postgres.Sql, uid: string, membro: string, cx: string, conversa: string) {
      return sql.begin(async (tx) => {
        const claims = JSON.stringify({ role: "authenticated", sub: uid, aud: "authenticated" });
        await tx`select set_config('request.jwt.claim.sub', ${uid}, true),
                      set_config('request.jwt.claims', ${claims}, true)`;
        await tx`set local role authenticated`;
        return tx`
        insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, autor_membro_id)
        values (${conversa}, ${cx}, 'saida', 'humano_tela', 'texto', 'Oi, aqui é a equipe', 'na_fila', ${membro})`;
      });
    }

    /** Uma transação que fica aberta até liberar(): devolve a promessa do fim, o dentro e o liberar. */
    function segurar(sql: postgres.Sql, fn: (tx: postgres.TransactionSql) => Promise<unknown>) {
      let liberar!: () => void;
      const solto = new Promise<void>((ok) => (liberar = ok));
      let dentroOk!: () => void;
      const dentro = new Promise<void>((ok) => (dentroOk = ok));
      const fim = sql.begin(async (tx) => {
        await fn(tx);
        dentroOk();
        await solto;
      });
      return { fim, dentro, liberar };
    }

    const deadlocks = (fins: PromiseSettledResult<unknown>[]) =>
      fins.filter(
        (f) => f.status === "rejected" && (f.reason as { code?: string }).code === "40P01",
      ).length;

    const outrosErros = (fins: PromiseSettledResult<unknown>[]) =>
      fins
        .filter((f) => f.status === "rejected" && (f.reason as { code?: string }).code !== "40P01")
        .map((f) => (f as PromiseRejectedResult).reason as Error)
        .map((e) => e.message);

    /**
     * A entrada do lead e a mensagem da equipe na mesma conversa. Cada variante põe a conversa num
     * estado que leva um gatilho da mesma transação a pedir a conversa de novo depois da inserção.
     */
    const variantes: [string, "simples" | "bolha_na_fila" | "fora_do_teste"][] = [
      ["na conversa comum (o gatilho mensagens_apos_inserir)", "simples"],
      [
        "com uma bolha da Nina na fila como a última da conversa (a equipe a cancela e o gatilho mensagens_apos_atualizar refaz a prévia)",
        "bolha_na_fila",
      ],
      [
        "com o modo teste ligado e o lead fora da lista (o gatilho mensagens_sem_resposta chama a modo_teste_registrar_entradas)",
        "fora_do_teste",
      ],
    ];

    it.each(variantes)(
      "a entrada do lead e a mensagem da equipe ao mesmo tempo, %s: nenhum deadlock (as duas seguram a conversa pela chave estrangeira antes de o gatilho pedir a conversa)",
      async (_nome, variante) => {
        const su = conectar(false);
        const { cx, uid, membro, admin } = await preparar(su);
        const lead = conectar();
        const tela = conectar(false);
        const seguro = conectar(false);
        await modoTeste(su, admin, variante === "fora_do_teste");
        let total = 0;
        const erros: string[] = [];
        try {
          for (let i = 0; i < RODADAS; i++) {
            const tel = fone();
            const conversa = await entrada(lead, cx, tel);
            if (variante === "bolha_na_fila") {
              // a Nina respondeu e a bolha dela ainda está na fila (a última da conversa)
              await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${conversa}`;
              const rs = await lead`select * from public.pegar_rodadas(50)`;
              const rodada = rs.find((r) => r["conversa_id"] === conversa)?.["id"] as string;
              await lead`select public.concluir_rodada(${rodada}, ${lead.json([{ texto: "Oi, aqui é a Nina" }])}, '[]'::jsonb, 1)`;
            }
            // uma terceira transação segura a conversa: as duas chegam juntas e saem juntas da fila,
            // com a chave estrangeira de cada uma já pedida
            const trava = segurar(
              seguro,
              (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`,
            );
            await trava.dentro;
            const a = entrada(lead, cx, tel);
            const b = equipe(tela, uid, membro, cx, conversa);
            await new Promise((ok) => setTimeout(ok, 30));
            trava.liberar();
            await trava.fim;
            const fins = await Promise.allSettled([a, b]);
            total += deadlocks(fins);
            erros.push(...outrosErros(fins));
          }
        } finally {
          await modoTeste(su, admin, false);
        }
        expect(erros).toEqual([]);
        expect(total).toBe(0);
      },
    );

    /** Quem termina a rodada pelo worker: cada uma travava a rodada e depois a conversa. */
    const terminam: [string, (w: postgres.Sql, rodada: string) => Promise<unknown>][] = [
      [
        "concluir_rodada",
        (w, rodada) =>
          w`select public.concluir_rodada(${rodada}, ${w.json([{ texto: "Oi!" }])}, '[]'::jsonb, 1)`,
      ],
      [
        "falhar_rodada",
        (w, rodada) => w`select public.falhar_rodada(${rodada}, 'erro_provedor', false)`,
      ],
      [
        "nina_passar_para_humano",
        (w, rodada) => w`select public.nina_passar_para_humano(${rodada})`,
      ],
    ];

    it.each(terminam)(
      "a %s e a mensagem da equipe na mesma conversa, ao mesmo tempo: nenhum deadlock (a rodada travava a rodada e depois a conversa; a mensagem trava a conversa e depois cancela a rodada)",
      async (_nome, terminar) => {
        const su = conectar(false);
        const { cx, uid, membro } = await preparar(su);
        const lead = conectar();
        const worker = conectar();
        const tela = conectar(false);
        const seguro = conectar(false);
        let total = 0;
        const erros: string[] = [];
        for (let i = 0; i < RODADAS; i++) {
          const conversa = await entrada(lead, cx, fone());
          await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${conversa}`;
          const rs = await worker`select * from public.pegar_rodadas(50)`;
          const rodada = rs.find((r) => r["conversa_id"] === conversa)?.["id"] as
            string | undefined;
          expect(rodada).toBeTruthy();
          const trava = segurar(
            seguro,
            (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`,
          );
          await trava.dentro;
          const a = terminar(worker, rodada!);
          await new Promise((ok) => setTimeout(ok, 15));
          const b = equipe(tela, uid, membro, cx, conversa);
          await new Promise((ok) => setTimeout(ok, 30));
          trava.liberar();
          await trava.fim;
          const fins = await Promise.allSettled([a, b]);
          total += deadlocks(fins);
          // a rodada cancelada pela equipe antes de terminar é regra de negócio, não erro
          erros.push(...outrosErros(fins).filter((m) => m !== "rodada_nao_rodando"));
        }
        expect(erros).toEqual([]);
        expect(total).toBe(0);
      },
    );

    it("a limpeza das rodadas presas (pegar_rodadas) e o worker terminando a mesma rodada presa, ao mesmo tempo: nenhum deadlock (a limpeza segura a rodada e pega a conversa sem esperar)", async () => {
      const su = conectar(false);
      const { cx } = await preparar(su);
      const lead = conectar();
      const worker = conectar();
      const limpeza = conectar();
      const seguro = conectar(false);
      let total = 0;
      const erros: string[] = [];
      for (let i = 0; i < RODADAS; i++) {
        const conversa = await entrada(lead, cx, fone());
        await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${conversa}`;
        const rs = await worker`select * from public.pegar_rodadas(50)`;
        const rodada = rs.find((r) => r["conversa_id"] === conversa)?.["id"] as string | undefined;
        expect(rodada).toBeTruthy();
        // a rodada ficou presa (rodando há mais de 5 minutos)
        await su`update public.rodadas set iniciada_em = now() - interval '6 minutes' where id = ${rodada!}`;
        // uma terceira transação segura a conversa: o worker fica na fila dela, e a limpeza trava a
        // rodada presa antes de chegar a ela (a falhar_rodada)
        const trava = segurar(
          seguro,
          (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`,
        );
        await trava.dentro;
        const a = worker`select public.concluir_rodada(${rodada!}, ${worker.json([{ texto: "Oi!" }])}, '[]'::jsonb, 1)`;
        await new Promise((ok) => setTimeout(ok, 15));
        const b = limpeza`select count(*) from public.pegar_rodadas(0)`;
        await new Promise((ok) => setTimeout(ok, 30));
        trava.liberar();
        await trava.fim;
        const fins = await Promise.allSettled([a, b]);
        total += deadlocks(fins);
        // a presa que a limpeza falhou antes de o worker terminar é regra de negócio, não erro
        erros.push(...outrosErros(fins).filter((m) => m !== "rodada_nao_rodando"));
        // a presa não fica rodando: o worker a terminou ou a limpeza a falhou (agora ou na passada seguinte)
        await limpeza`select count(*) from public.pegar_rodadas(0)`;
        const [st] = await su`select status from public.rodadas where id = ${rodada!}`;
        expect(st?.["status"]).not.toBe("rodando");
      }
      expect(erros).toEqual([]);
      expect(total).toBe(0);
    });

    /** O pid da conexão (a conexão tem uma sessão só). */
    async function pidDe(sql: postgres.Sql) {
      const [r] = await sql`select pg_backend_pid() as pid`;
      return r!["pid"] as number;
    }

    /**
     * Parada: numa trava (Lock) ou, no caso do desativar_membro, dormindo entre duas tentativas de
     * travar as conversas (PgSleep: ele não espera conversa, solta tudo e tenta de novo).
     */
    const parada = (a: postgres.Row | undefined) =>
      a?.["wait_event_type"] === "Lock" || a?.["wait_event"] === "PgSleep";

    /** Espera a conexão (pelo pid) ficar parada; falha depois de 5 s. */
    async function esperarTrava(su: postgres.Sql, pid: number) {
      for (let i = 0; i < 500; i++) {
        const [a] =
          await su`select wait_event_type, wait_event from pg_catalog.pg_stat_activity where pid = ${pid}`;
        if (parada(a)) return;
        await new Promise((ok) => setTimeout(ok, 10));
      }
      throw new Error(`a conexão ${pid} não parou numa trava`);
    }

    /** Espera a chamada ficar parada ou terminar; falha depois de 5 s. */
    async function esperarTravaOuFim(su: postgres.Sql, pid: number, chamada: Promise<unknown>) {
      let fim = false;
      void chamada.then(
        () => (fim = true),
        () => (fim = true),
      );
      for (let i = 0; i < 500; i++) {
        if (fim) return "terminou";
        const [a] =
          await su`select wait_event_type, wait_event from pg_catalog.pg_stat_activity where pid = ${pid}`;
        if (parada(a)) return "esperando";
        await new Promise((ok) => setTimeout(ok, 10));
      }
      throw new Error(`a conexão ${pid} não parou numa trava nem terminou`);
    }

    /**
     * Espera a conexão (pelo pid) parar na trava que a outra (pelo pid) segura, ou, no caso do
     * desativar_membro, dormir entre duas tentativas (ele não espera conversa), ou a chamada terminar
     * (com fotos novas a cada tentativa, o desativar_membro pode não precisar mais da conversa
     * presa); falha depois de 5 s.
     */
    async function esperarBloqueio(
      su: postgres.Sql,
      pid: number,
      porPid: number,
      chamada?: Promise<unknown>,
    ) {
      let fim = false;
      void chamada?.then(
        () => (fim = true),
        () => (fim = true),
      );
      for (let i = 0; i < 500; i++) {
        if (fim) return;
        const [a] = await su`
          select ${porPid}::int = any(pg_catalog.pg_blocking_pids(${pid})) as ok, wait_event
            from pg_catalog.pg_stat_activity where pid = ${pid}`;
        if (a?.["ok"] === true || a?.["wait_event"] === "PgSleep") return;
        await new Promise((ok) => setTimeout(ok, 10));
      }
      throw new Error(`a conexão ${pid} não parou na trava da ${porPid}`);
    }

    /**
     * Tira do lote as conversas da corrida (o Devolver as arma para a Nina): sem isso, elas vencem e
     * enchem a pegar_rodadas(50) dos testes seguintes, que procuram a rodada da conversa deles.
     */
    async function desarmar(su: postgres.Sql, ids: string[]) {
      await su`update public.conversas set responder_apos = null where id = any(${ids}::uuid[])`;
    }

    /**
     * Um atendente novo com n conversas (assumidas por ele), em que a primeira na ordem física (a
     * ordem em que o update do desativar_membro de antes as travava) é também a primeira na ordem do
     * id (a do desativar_membro novo): as corridas que prendem o desativar_membro nela valem nas duas
     * versões. Devolve o atendente e as conversas na ordem física.
     */
    async function atendenteComConversas(
      su: postgres.Sql,
      lead: postgres.Sql,
      tela: postgres.Sql,
      cx: string,
      n: number,
    ) {
      for (let t = 0; t < 30; t++) {
        const alvo = await novoAtendente(su);
        const ids: string[] = [];
        for (let k = 0; k < n; k++) ids.push(await entrada(lead, cx, fone()));
        for (const c of ids) {
          await comoUsuario(tela, alvo.uid, (tx) => tx`select public.assumir_conversa(${c})`);
        }
        const ordem = async (por: "ctid" | "id") =>
          (
            await su.unsafe(
              `select id from public.conversas where id = any($1::uuid[]) order by ${por}`,
              [ids],
            )
          ).map((o) => o["id"] as string);
        const fisica = await ordem("ctid");
        if (fisica[0] === (await ordem("id"))[0]) return { alvo, conversas: fisica };
      }
      throw new Error("em 30 tentativas, a primeira na ordem física nunca foi a primeira no id");
    }

    /** Um atendente novo e ativo (o id do usuário e o do membro). */
    async function novoAtendente(su: postgres.Sql) {
      seq += 1;
      const email = `atendente-${seq}-${randomUUID()}@empresa.exemplo`;
      const [u] = await su`
      insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
      values (${email}, '{"nome": "Atendente"}'::jsonb, now()) returning id`;
      const uid = u!["id"] as string;
      const [m] = await su`
      insert into public.membros (user_id, nome, email, papel)
      values (${uid}, 'Atendente', ${email}, 'atendente')
      on conflict (user_id) do update set papel = 'atendente', ativo = true
      returning id`;
      return { uid, membro: m!["id"] as string };
    }

    /** Uma transação como o usuário logado (auth.uid() e RLS dele). */
    function comoUsuario<T>(
      sql: postgres.Sql,
      uid: string,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) {
      return sql.begin(async (tx) => {
        const claims = JSON.stringify({ role: "authenticated", sub: uid, aud: "authenticated" });
        await tx`select set_config('request.jwt.claim.sub', ${uid}, true),
                      set_config('request.jwt.claims', ${claims}, true)`;
        await tx`set local role authenticated`;
        return fn(tx);
      });
    }

    /**
     * O desativar_membro (o admin desativa o membro "alvo", dono da conversa) e quem mexe nessa
     * conversa ao mesmo tempo. O desativar_membro trava o membro e depois devolve as conversas dele;
     * quem mexe na conversa trava a conversa e depois pede o membro: a chave estrangeira (key share)
     * do evento do Assumir e do Devolver, a da conversa atualizada duas vezes na mesma transação, ou a
     * conferência de que o autor da mensagem continua ativo (for share).
     */
    type Corrida = {
      /** O alvo é o responsável pela conversa antes da corrida. */
      dono: boolean;
      /** A chamada vai pela conexão do servidor (service_role), e não pela da tela. */
      mexePeloServidor?: boolean;
      /** O alvo é o autor: desativado antes, ele recebe sem_acesso (regra de negócio, não erro). */
      podeSemAcesso?: boolean;
      /** Com quem a conversa pode ficar no fim ("outro", "ninguém"; nunca o alvo) e em que modo. */
      final: { responsavel: ("outro" | "ninguém")[]; modo?: "nina" | "humano" };
      /** O que corre com o desativar_membro (o "alvo" é o desativado; o "outro", outro atendente). */
      mexer: (p: {
        sv: postgres.Sql;
        tela: postgres.Sql;
        cx: string;
        conversa: string;
        tel: string;
        alvo: { uid: string; membro: string };
        outro: { uid: string; membro: string };
      }) => Promise<unknown>;
    };
    const corridasMembro: [string, Corrida][] = [
      [
        "o Assumir de outro atendente na conversa do alvo (o evento pede o alvo pela chave estrangeira)",
        {
          dono: true,
          // o Assumir entra na fila da conversa antes e fica com ela; o desativar_membro não a devolve
          final: { responsavel: ["outro"], modo: "humano" },
          mexer: ({ tela, conversa, outro }) =>
            comoUsuario(tela, outro.uid, (tx) => tx`select public.assumir_conversa(${conversa})`),
        },
      ],
      [
        "o Devolver do próprio alvo (o evento pede o alvo pela chave estrangeira)",
        {
          dono: true,
          final: { responsavel: ["ninguém"], modo: "nina" },
          mexer: ({ tela, conversa, alvo }) =>
            comoUsuario(tela, alvo.uid, (tx) => tx`select public.devolver_para_nina(${conversa})`),
        },
      ],
      [
        "a mensagem da equipe do próprio alvo numa conversa dele",
        {
          dono: true,
          podeSemAcesso: true,
          final: { responsavel: ["ninguém"] },
          mexer: ({ tela, cx, conversa, alvo }) =>
            comoUsuario(
              tela,
              alvo.uid,
              (tx) => tx`
              insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, autor_membro_id)
              values (${conversa}, ${cx}, 'saida', 'humano_tela', 'texto', 'Oi, aqui é a equipe', 'na_fila', ${alvo.membro})`,
            ),
        },
      ],
      [
        "a mensagem da equipe do próprio alvo numa conversa sem responsável (a conferência do autor, for share)",
        {
          dono: false,
          podeSemAcesso: true,
          final: { responsavel: ["ninguém"] },
          mexer: ({ tela, cx, conversa, alvo }) =>
            comoUsuario(
              tela,
              alvo.uid,
              (tx) => tx`
              insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, autor_membro_id)
              values (${conversa}, ${cx}, 'saida', 'humano_tela', 'texto', 'Oi, aqui é a equipe', 'na_fila', ${alvo.membro})`,
            ),
        },
      ],
      [
        "a mensagem da equipe de outro atendente na conversa do alvo",
        {
          dono: true,
          // quem trava a conversa primeiro decide: o desativar_membro a devolve e a mensagem a dá a
          // quem mandou, ou a mensagem passa com o alvo como responsável e o desativar_membro a devolve
          final: { responsavel: ["outro", "ninguém"] },
          mexer: ({ tela, cx, conversa, outro }) =>
            comoUsuario(
              tela,
              outro.uid,
              (tx) => tx`
              insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, autor_membro_id)
              values (${conversa}, ${cx}, 'saida', 'humano_tela', 'texto', 'Oi, aqui é a equipe', 'na_fila', ${outro.membro})`,
            ),
        },
      ],
      [
        "a entrada do lead na conversa do alvo",
        {
          dono: true,
          mexePeloServidor: true,
          final: { responsavel: ["ninguém"] },
          mexer: ({ sv, cx, tel }) => entrada(sv, cx, tel),
        },
      ],
      [
        "a saída pelo celular na conversa do alvo",
        {
          dono: true,
          mexePeloServidor: true,
          final: { responsavel: ["ninguém"] },
          mexer: async ({ sv, cx, tel }) => {
            seq += 1;
            // await: a consulta do postgres.js só vai ao banco quando alguém espera por ela
            return await sv`
            select public.registrar_saida_celular(${cx}, ${sv.json([{ tipo: "telefone", valor: tel }])}, ${sv.json(
              {
                id_externo: `w-cel-${seq}-${randomUUID()}`,
                tipo: "texto",
                texto: "Oi, pelo celular",
                momento: new Date().toISOString(),
              },
            )})`;
          },
        },
      ],
    ];

    it.each(corridasMembro)(
      "o desativar_membro e %s, ao mesmo tempo: nenhum deadlock",
      async (_nome, corrida) => {
        const su = conectar(false);
        const { cx, admin } = await preparar(su);
        const lead = conectar();
        const sv = conectar();
        const tela = conectar(false);
        const adm = conectar(false);
        const seguro = conectar(false);
        const pidSv = await pidDe(sv);
        const pidTela = await pidDe(tela);
        const pidAdm = await pidDe(adm);
        const outro = await novoAtendente(su);
        let total = 0;
        const erros: string[] = [];
        for (let i = 0; i < RODADAS; i++) {
          const alvo = await novoAtendente(su);
          const tel = fone();
          const conversa = await entrada(lead, cx, tel);
          if (corrida.dono) {
            await comoUsuario(
              tela,
              alvo.uid,
              (tx) => tx`select public.assumir_conversa(${conversa})`,
            );
          }
          // uma terceira transação segura a conversa: quem mexe nela entra na fila primeiro (e para
          // na trava); o desativar_membro trava o alvo e para na conversa (ou termina, quando a
          // conversa não é do alvo); os dois saem juntos
          const trava = segurar(
            seguro,
            (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`,
          );
          await trava.dentro;
          const a = corrida.mexer({ sv, tela, cx, conversa, tel, alvo, outro });
          // a recusa é lida no allSettled; sem isto, uma espera que estoura a deixaria sem tratamento
          void a.catch(() => undefined);
          await esperarTrava(su, corrida.mexePeloServidor ? pidSv : pidTela);
          const b = comoUsuario(
            adm,
            admin,
            (tx) => tx`select public.desativar_membro(${alvo.membro})`,
          );
          void b.catch(() => undefined);
          const estado = await esperarTravaOuFim(su, pidAdm, b);
          if (corrida.dono) expect(estado).toBe("esperando");
          trava.liberar();
          await trava.fim;
          const fins = await Promise.allSettled([a, b]);
          const travou = deadlocks(fins);
          total += travou;
          // o desativar_membro sempre termina bem; quem mexe na conversa também, salvo o sem_acesso
          // do alvo que é o autor (desativado antes de mandar pela tela)
          erros.push(
            ...outrosErros([fins[0]!]).filter(
              (m) => !(corrida.podeSemAcesso && m === "sem_acesso"),
            ),
            ...outrosErros([fins[1]!]),
          );
          // o que o desativar_membro garante: o alvo inativo e sem nenhuma conversa
          const [st] = await su`
          select mb.ativo, (select count(*)::int from public.conversas c where c.responsavel_id = mb.id) as conversas
            from public.membros mb where mb.id = ${alvo.membro}`;
          if (fins[1]!.status === "fulfilled") {
            expect([st?.["ativo"], st?.["conversas"]]).toEqual([false, 0]);
          }
          if (travou === 0) {
            const [cv] =
              await su`select responsavel_id, modo::text as modo from public.conversas where id = ${conversa}`;
            const pode = corrida.final.responsavel.map((r) =>
              r === "outro" ? outro.membro : null,
            );
            expect(pode).toContain(cv?.["responsavel_id"] ?? null);
            if (corrida.final.modo) expect(cv?.["modo"]).toBe(corrida.final.modo);
          }
          await desarmar(su, [conversa]);
        }
        expect(erros).toEqual([]);
        expect(total).toBe(0);
      },
    );

    it("o desativar_membro preso noutra conversa do alvo, uma conversa do alvo que fica sem responsável e a mensagem do alvo nela logo depois: nenhum deadlock (o gatilho confere o autor antes da conversa)", async () => {
      // O desativar_membro lê as conversas do alvo numa foto (o snapshot do update) e as trava uma
      // a uma. Uma delas fica sem responsável depois da foto (como no Devolver), e a mensagem do alvo
      // nela trava a conversa. Se a mensagem pedisse o alvo (for share) depois da conversa, e o
      // desativar_membro não esperasse a chave estrangeira dela, ele chegaria nessa conversa (a
      // foto ainda a mostra do alvo) segurando o alvo: os dois se esperariam. Na base de antes do
      // conserto também passa: a chave estrangeira da mensagem espera o for update do desativar_membro.
      const su = conectar(false);
      const { cx, admin } = await preparar(su);
      const lead = conectar();
      const tela = conectar(false);
      const adm = conectar(false);
      const seguro = conectar(false);
      const pidAdm = await pidDe(adm);
      const pidTela = await pidDe(tela);
      let total = 0;
      const erros: string[] = [];
      for (let i = 0; i < RODADAS; i++) {
        // a presa vem antes da conversa da corrida na ordem física (a do update do desativar_membro
        // de antes) e na do id (a do desativar_membro novo, que trava as conversas na ordem do id)
        const {
          alvo,
          conversas: [presa, conversa],
        } = await atendenteComConversas(su, lead, tela, cx, 2);
        if (!presa || !conversa) throw new Error("faltou conversa");
        const trava = segurar(
          seguro,
          (tx) => tx`select 1 from public.conversas where id = ${presa} for update`,
        );
        await trava.dentro;
        const b = comoUsuario(
          adm,
          admin,
          (tx) => tx`select public.desativar_membro(${alvo.membro})`,
        );
        void b.catch(() => undefined);
        await esperarTrava(su, pidAdm);
        // o desativar_membro parou na presa sem ter passado pela conversa da corrida; se a ordem dele
        // mudar, o teste para aqui com o motivo, em vez de ficar preso no update abaixo
        const livre = await su.begin(
          async (tx) =>
            tx`select 1 from public.conversas where id = ${conversa} for update skip locked`,
        );
        if (livre.length !== 1) {
          throw new Error(
            "o desativar_membro travou a conversa da corrida antes da presa: a ordem dele mudou",
          );
        }
        // depois da foto do desativar_membro, a conversa fica sem responsável (como no Devolver; aqui
        // direto, sem o evento: na base de antes do conserto, o evento do Devolver esperaria o for
        // update do desativar_membro pela chave estrangeira, e a corrida não chegaria a acontecer)
        await su`
        update public.conversas
           set modo = 'nina', responsavel_id = null, aguardando_humano_desde = null, devolvida_em = now()
         where id = ${conversa}`;
        const a = comoUsuario(
          tela,
          alvo.uid,
          (tx) => tx`
          insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, autor_membro_id)
          values (${conversa}, ${cx}, 'saida', 'humano_tela', 'texto', 'Oi, aqui é a equipe', 'na_fila', ${alvo.membro})`,
        );
        void a.catch(() => undefined);
        await esperarTrava(su, pidTela);
        trava.liberar();
        await trava.fim;
        const fins = await Promise.allSettled([a, b]);
        total += deadlocks(fins);
        // o desativar_membro sempre termina bem; a mensagem do alvo desativado antes de a conversa ir
        // para ele recebe sem_acesso (regra de negócio, não erro)
        erros.push(
          ...outrosErros([fins[0]!]).filter((m) => m !== "sem_acesso"),
          ...outrosErros([fins[1]!]),
        );
        const [st] = await su`
        select mb.ativo, (select count(*)::int from public.conversas c where c.responsavel_id = mb.id) as conversas
          from public.membros mb where mb.id = ${alvo.membro}`;
        if (fins[1]!.status === "fulfilled")
          expect([st?.["ativo"], st?.["conversas"]]).toEqual([false, 0]);
        await desarmar(su, [presa, conversa]);
      }
      expect(erros).toEqual([]);
      expect(total).toBe(0);
    });

    it("dois desativar_membro de atendentes que trocaram conversas no meio (o Assumir), ao mesmo tempo: nenhum deadlock (o desativar_membro não espera conversa)", async () => {
      // X tem três conversas (P, A e B). O desativar_membro(X) lê as três e para em P, que uma
      // terceira transação segura. Y assume B e A (a chave estrangeira do evento não espera o no key
      // update de X). Outra transação segura A. O desativar_membro(X) segue e para em A; o de Y trava
      // B e também para em A. Quando A solta, X pega A (ele chegou antes) e depois quer B, que Y
      // segura, e Y quer A: na ordem física (a do update), os dois se esperavam. Agora nenhum dos
      // dois espera conversa: cada tentativa trava todas com nowait, e a ocupada faz soltar tudo e
      // tentar de novo. Na base de antes do conserto, o Assumir de Y já espera o for update de X:
      // aí a corrida é a da primeira linha (o Assumir com o desativar_membro).
      const su = conectar(false);
      const { cx, admin } = await preparar(su);
      const lead = conectar();
      const tela = conectar(false);
      const admX = conectar(false);
      const admY = conectar(false);
      const seguro1 = conectar(false);
      const seguro2 = conectar(false);
      const pidTela = await pidDe(tela);
      const pidX = await pidDe(admX);
      const pidY = await pidDe(admY);
      const pidSeguro1 = await pidDe(seguro1);
      const pidSeguro2 = await pidDe(seguro2);
      let total = 0;
      let antes = 0;
      const erros: string[] = [];
      for (let i = 0; i < RODADAS; i++) {
        const {
          alvo: x,
          conversas: [p, a, b],
        } = await atendenteComConversas(su, lead, tela, cx, 3);
        if (!p || !a || !b) throw new Error("faltou conversa");
        const y = await novoAtendente(su);
        const trava1 = segurar(
          seguro1,
          (tx) => tx`select 1 from public.conversas where id = ${p} for update`,
        );
        await trava1.dentro;
        const dx = comoUsuario(
          admX,
          admin,
          (tx) => tx`select public.desativar_membro(${x.membro})`,
        );
        void dx.catch(() => undefined);
        await esperarBloqueio(su, pidX, pidSeguro1, dx);
        // Y assume B e depois A
        const assumeB = comoUsuario(tela, y.uid, (tx) => tx`select public.assumir_conversa(${b})`);
        void assumeB.catch(() => undefined);
        if ((await esperarTravaOuFim(su, pidTela, assumeB)) === "esperando") {
          // a base de antes: o Assumir espera o for update de X
          antes += 1;
          trava1.liberar();
          await trava1.fim;
          const fins = await Promise.allSettled([assumeB, dx]);
          total += deadlocks(fins);
          await desarmar(su, [p, a, b]);
          continue;
        }
        await assumeB;
        await comoUsuario(tela, y.uid, (tx) => tx`select public.assumir_conversa(${a})`);
        const trava2 = segurar(
          seguro2,
          (tx) => tx`select 1 from public.conversas where id = ${a} for update`,
        );
        await trava2.dentro;
        trava1.liberar();
        await trava1.fim;
        // X passa por P e para em A (ou, com uma foto nova, já sem A e B, que são de Y, termina)
        await esperarBloqueio(su, pidX, pidSeguro2, dx);
        const dy = comoUsuario(
          admY,
          admin,
          (tx) => tx`select public.desativar_membro(${y.membro})`,
        );
        void dy.catch(() => undefined);
        await esperarTrava(su, pidY);
        trava2.liberar();
        await trava2.fim;
        const fins = await Promise.allSettled([dx, dy]);
        const travou = deadlocks(fins);
        total += travou;
        erros.push(...outrosErros(fins));
        if (travou === 0) {
          const ms = await su`
          select mb.ativo, (select count(*)::int from public.conversas c where c.responsavel_id = mb.id) as conversas
            from public.membros mb where mb.id in (${x.membro}, ${y.membro})`;
          expect(ms.map((m) => [m["ativo"], m["conversas"]])).toEqual([
            [false, 0],
            [false, 0],
          ]);
        }
        await desarmar(su, [p, a, b]);
      }
      expect(erros).toEqual([]);
      expect({ total, antes }).toEqual({ total: 0, antes: 0 });
    });

    /**
     * Um atendente novo com duas conversas (C1 antes de C2 no id), cada uma com uma bolha da Nina de
     * uma rodada concluída: presa em "enviando" na 3ª tentativa, ou na fila e a última da conversa (a
     * prévia). A bolha de C2 vem antes na ordem física (o lote, lendo pela ordem física, passa por
     * ela primeiro; a corrida confere depois que ele segura C2 de fato).
     */
    async function duasConversasComBolhas(
      su: postgres.Sql,
      lead: postgres.Sql,
      tela: postgres.Sql,
      cx: string,
      tipo: "presa" | "na_fila",
    ) {
      for (let t = 0; t < 30; t++) {
        const alvo = await novoAtendente(su);
        const cs = [await entrada(lead, cx, fone()), await entrada(lead, cx, fone())];
        for (const c of cs) {
          await comoUsuario(tela, alvo.uid, (tx) => tx`select public.assumir_conversa(${c})`);
        }
        const [c1, c2] = (
          await su`select id from public.conversas where id = any(${cs}::uuid[]) order by id`
        ).map((o) => o["id"] as string) as [string, string];
        const criarBolha = async (c: string) => {
          const [r] = await su`
            insert into public.rodadas (conversa_id, status, terminada_em)
            values (${c}, 'concluida', now()) returning id`;
          const [m] =
            tipo === "presa"
              ? await su`
                insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, status_em, tentativas, rodada_id)
                values (${c}, ${cx}, 'saida', 'nina', 'texto', 'Bolha presa', 'enviando', now() - interval '5 minutes', 3, ${r!["id"] as string})
                returning id`
              : await su`
                insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, rodada_id)
                values (${c}, ${cx}, 'saida', 'nina', 'texto', 'Bolha na fila', 'na_fila', ${r!["id"] as string})
                returning id`;
          return m!["id"] as string;
        };
        const b2 = await criarBolha(c2);
        const b1 = await criarBolha(c1);
        const ordem = (
          await su`select id from public.mensagens where id in (${b1}, ${b2}) order by ctid`
        ).map((o) => o["id"] as string);
        if (ordem[0] === b2) return { alvo, c1, c2, b1, b2 };
        await su`update public.mensagens set status = 'falhou', erro = 'teste' where id in (${b1}, ${b2})`;
      }
      throw new Error("em 30 tentativas, a bolha de C2 nunca veio antes na ordem física");
    }

    /**
     * O lote parou em C1 segurando C2: a ordem que fecharia o ciclo. Em C1 ele espera o seguro, ou o
     * desativar_membro que entrou antes na fila dela (quando o desativar_membro espera conversa).
     */
    async function conferirLoteSegurandoC2(
      su: postgres.Sql,
      pidLote: number,
      pidsEmC1: number[],
      c2: string,
    ) {
      const [b] =
        await su`select pg_catalog.pg_blocking_pids(${pidLote}) && ${pidsEmC1}::int[] as ok`;
      const livre = await su.begin(
        async (tx) => tx`select 1 from public.conversas where id = ${c2} for update skip locked`,
      );
      expect({ esperaC1: b?.["ok"], seguraC2: livre.length === 0 }).toEqual({
        esperaC1: true,
        seguraC2: true,
      });
    }

    /**
     * O lote numa transação que lê as bolhas pela ordem física: a ordem em que ele passa pelas bolhas
     * (e os gatilhos pedem as conversas) depende do plano (o índice da fila, o da conversa, a junção);
     * sem índice nem merge join, ela é a física, que o teste escolhe (a bolha de C2 antes). Os
     * gatilhos não mudam.
     */
    function naOrdemFisica(
      sv: postgres.Sql,
      fn: (tx: postgres.TransactionSql) => Promise<unknown>,
    ) {
      return sv.begin(async (tx) => {
        await tx`select set_config('enable_indexscan', 'off', true), set_config('enable_bitmapscan', 'off', true),
                        set_config('enable_indexonlyscan', 'off', true), set_config('enable_mergejoin', 'off', true)`;
        return fn(tx);
      });
    }

    /**
     * Quem muda o status de bolhas de várias conversas numa instrução: os gatilhos pedem a conversa
     * de cada bolha, esperando, na ordem das bolhas (o mensagens_envio_falhou com for update, quando
     * a bolha da Nina falha; o mensagens_apos_atualizar com no key update, quando refaz a prévia).
     */
    const lotes: [
      string,
      { bolha: "presa" | "na_fila"; lote: (sv: postgres.Sql, ids: string[]) => Promise<unknown> },
    ][] = [
      [
        'a pegar_envios falhando bolhas presas em "enviando" (o gatilho do envio que falhou)',
        {
          bolha: "presa",
          lote: (sv) => naOrdemFisica(sv, (tx) => tx`select count(*) from public.pegar_envios(0)`),
        },
      ],
      [
        "o Desconectar do WhatsApp cancelando as bolhas da Nina na fila (o gatilho que refaz a prévia)",
        {
          bolha: "na_fila",
          // a instrução de cancelarBolhasDaNinaNaFila (configuracao/banco.server.ts), só nas duas conversas
          lote: (sv, ids) =>
            naOrdemFisica(
              sv,
              (tx) => tx`
                update public.mensagens set status = 'cancelada', status_em = now()
                 where direcao = 'saida' and origem = 'nina' and status = 'na_fila'
                   and conversa_id = any(${ids}::uuid[])`,
            ),
        },
      ],
    ];

    it.each(lotes)(
      "%s e o desativar_membro do dono das conversas, ao mesmo tempo: nenhum deadlock (o desativar_membro não espera conversa)",
      async (_nome, { bolha: tipo, lote }) => {
        // Duas conversas do alvo (C1 antes de C2 no id), cada uma com uma bolha da Nina (a de C2
        // antes na ordem física: o lote passa por ela primeiro). Uma terceira transação segura C1. O
        // lote trava C2 (pelo gatilho) e para em C1. Quando C1 solta: com o desativar_membro esperando
        // na ordem do id (a rodada 3), ele pegava C1 e queria C2, e o lote queria C1 (deadlock); agora
        // ele não espera conversa (tenta todas com nowait, solta e tenta de novo), e o lote termina.
        const su = conectar(false);
        const { cx, admin } = await preparar(su);
        const lead = conectar();
        const tela = conectar(false);
        const sv = conectar();
        const adm = conectar(false);
        const seguro = conectar(false);
        const pidSv = await pidDe(sv);
        const pidAdm = await pidDe(adm);
        const pidSeguro = await pidDe(seguro);
        let total = 0;
        const erros: string[] = [];
        for (let i = 0; i < RODADAS; i++) {
          const { alvo, c1, c2, b1, b2 } = await duasConversasComBolhas(su, lead, tela, cx, tipo);
          const trava = segurar(
            seguro,
            (tx) => tx`select 1 from public.conversas where id = ${c1} for update`,
          );
          await trava.dentro;
          const d = comoUsuario(
            adm,
            admin,
            (tx) => tx`select public.desativar_membro(${alvo.membro})`,
          );
          void d.catch(() => undefined);
          await esperarBloqueio(su, pidAdm, pidSeguro, d);
          const e = lote(sv, [c1, c2]);
          void e.catch(() => undefined);
          expect(await esperarTravaOuFim(su, pidSv, e)).toBe("esperando");
          // o lote segura C2 e espera C1 (o desativar_membro tenta C1 primeiro, pelo id, e não
          // chega a C2)
          await conferirLoteSegurandoC2(su, pidSv, [pidSeguro, pidAdm], c2);
          trava.liberar();
          await trava.fim;
          const fins = await Promise.allSettled([d, e]);
          const travou = deadlocks(fins);
          total += travou;
          erros.push(...outrosErros(fins));
          if (travou === 0) {
            const [st] = await su`
            select mb.ativo, (select count(*)::int from public.conversas c where c.responsavel_id = mb.id) as conversas
              from public.membros mb where mb.id = ${alvo.membro}`;
            expect([st?.["ativo"], st?.["conversas"]]).toEqual([false, 0]);
            // as duas bolhas mudaram (nenhuma ficou para trás)
            const bs =
              await su`select status::text as status from public.mensagens where id in (${b1}, ${b2})`;
            expect(bs.map((b) => b["status"])).toEqual(
              tipo === "presa" ? ["falhou", "falhou"] : ["cancelada", "cancelada"],
            );
          }
          await desarmar(su, [c1, c2]);
        }
        expect(erros).toEqual([]);
        expect(total).toBe(0);
      },
    );

    it.each(lotes)(
      "contenção longa: %s parado numa conversa do alvo presa por mais de 3 s, e o desativar_membro do alvo: ele recusa com conversas_ocupadas e nada muda, sem deadlock",
      async (_nome, { bolha: tipo, lote }) => {
        // C1 fica presa o tempo todo; o lote segura C2 e espera C1. O desativar_membro tenta as duas
        // (nowait) 80 vezes e desiste com conversas_ocupadas, sem esperar: a transação volta atrás,
        // e o alvo continua ativo, com as duas conversas. Esperar na ordem do id (o que a rodada 4
        // fazia depois das tentativas) pegaria C1 quando ela soltasse e esperaria C2, com o lote
        // esperando C1: o ciclo de volta. Quando C1 solta, o lote termina, e o desativar_membro
        // seguinte devolve as duas.
        const su = conectar(false);
        const { cx, admin } = await preparar(su);
        const lead = conectar();
        const tela = conectar(false);
        const sv = conectar();
        const adm = conectar(false);
        const seguro = conectar(false);
        const pidSv = await pidDe(sv);
        const pidAdm = await pidDe(adm);
        const pidSeguro = await pidDe(seguro);
        for (let i = 0; i < Math.min(RODADAS, 3); i++) {
          const { alvo, c1, c2, b1, b2 } = await duasConversasComBolhas(su, lead, tela, cx, tipo);
          const trava = segurar(
            seguro,
            (tx) => tx`select 1 from public.conversas where id = ${c1} for update`,
          );
          await trava.dentro;
          const e = lote(sv, [c1, c2]);
          void e.catch(() => undefined);
          expect(await esperarTravaOuFim(su, pidSv, e)).toBe("esperando");
          await conferirLoteSegurandoC2(su, pidSv, [pidSeguro, pidAdm], c2);
          const inicio = Date.now();
          const [fim] = await Promise.allSettled([
            comoUsuario(adm, admin, (tx) => tx`select public.desativar_membro(${alvo.membro})`),
          ]);
          const levou = Date.now() - inicio;
          expect(fim!.status).toBe("rejected");
          const motivo = (fim as PromiseRejectedResult).reason as {
            code?: string;
            message?: string;
          };
          expect([motivo.code, motivo.message]).toEqual(["P0001", "conversas_ocupadas"]);
          // as 80 tentativas, com as pausas de 20 a 50 ms
          expect(levou).toBeGreaterThan(1_000);
          expect(levou).toBeLessThan(10_000);
          // nada mudou: o alvo ativo, com as duas conversas; o lote ainda esperando C1
          const [st] = await su`
          select mb.ativo, (select count(*)::int from public.conversas c where c.responsavel_id = mb.id) as conversas
            from public.membros mb where mb.id = ${alvo.membro}`;
          expect([st?.["ativo"], st?.["conversas"]]).toEqual([true, 2]);
          expect(await esperarTravaOuFim(su, pidSv, e)).toBe("esperando");
          trava.liberar();
          await trava.fim;
          await e;
          const bs =
            await su`select status::text as status from public.mensagens where id in (${b1}, ${b2})`;
          expect(bs.map((b) => b["status"])).toEqual(
            tipo === "presa" ? ["falhou", "falhou"] : ["cancelada", "cancelada"],
          );
          // com as conversas livres, o desativar_membro seguinte devolve as duas
          await comoUsuario(adm, admin, (tx) => tx`select public.desativar_membro(${alvo.membro})`);
          const [depois] = await su`
          select mb.ativo, (select count(*)::int from public.conversas c where c.responsavel_id = mb.id) as conversas
            from public.membros mb where mb.id = ${alvo.membro}`;
          expect([depois?.["ativo"], depois?.["conversas"]]).toEqual([false, 0]);
          await desarmar(su, [c1, c2]);
        }
      },
    );

    it("o recuo do desativar_membro solta as conversas que já travou: com a segunda conversa do alvo presa, a primeira fica livre entre as tentativas", async () => {
      // C1 antes de C2 no id. Uma terceira transação segura C2. Cada tentativa do desativar_membro
      // trava C1 (nowait) e falha em C2: o bloco com exceção desfaz a tentativa e solta C1. Outra
      // transação pega C1 (esperando) enquanto ele tenta: ela consegue logo, porque ele só segura C1
      // no instante da tentativa. Quando as duas soltam, o desativar_membro devolve as duas.
      const su = conectar(false);
      const { cx, admin } = await preparar(su);
      const lead = conectar();
      const tela = conectar(false);
      const adm = conectar(false);
      const seguro = conectar(false);
      const outra = conectar(false);
      const pidAdm = await pidDe(adm);
      for (let i = 0; i < Math.min(RODADAS, 5); i++) {
        const alvo = await novoAtendente(su);
        const cs = [await entrada(lead, cx, fone()), await entrada(lead, cx, fone())];
        for (const c of cs) {
          await comoUsuario(tela, alvo.uid, (tx) => tx`select public.assumir_conversa(${c})`);
        }
        const [c1, c2] = (
          await su`select id from public.conversas where id = any(${cs}::uuid[]) order by id`
        ).map((o) => o["id"] as string) as [string, string];
        const trava2 = segurar(
          seguro,
          (tx) => tx`select 1 from public.conversas where id = ${c2} for update`,
        );
        await trava2.dentro;
        const d = comoUsuario(
          adm,
          admin,
          (tx) => tx`select public.desativar_membro(${alvo.membro})`,
        );
        void d.catch(() => undefined);
        // ele já tentou e recuou (dorme entre as tentativas)
        for (let k = 0; k < 500; k++) {
          const [a] =
            await su`select wait_event from pg_catalog.pg_stat_activity where pid = ${pidAdm}`;
          if (a?.["wait_event"] === "PgSleep") break;
          if (k === 499) throw new Error("o desativar_membro não recuou");
          await new Promise((ok) => setTimeout(ok, 10));
        }
        const inicio = Date.now();
        const trava1 = segurar(
          outra,
          (tx) => tx`select 1 from public.conversas where id = ${c1} for update`,
        );
        await trava1.dentro;
        // C1 estava livre: no máximo, esperou o instante de uma tentativa
        expect(Date.now() - inicio).toBeLessThan(1_000);
        trava1.liberar();
        await trava1.fim;
        trava2.liberar();
        await trava2.fim;
        await d;
        const [st] = await su`
        select mb.ativo, (select count(*)::int from public.conversas c where c.responsavel_id = mb.id) as conversas
          from public.membros mb where mb.id = ${alvo.membro}`;
        expect([st?.["ativo"], st?.["conversas"]]).toEqual([false, 0]);
        await desarmar(su, [c1, c2]);
      }
    });

    it("o Devolver de um atendente na conversa de um admin, o trocar_papel_membro desse atendente e o desativar_membro desse admin, ao mesmo tempo: nenhum deadlock (ninguém pega membro com for update)", async () => {
      // Três transações: o Devolver (de X, na conversa de Z) segura a conversa e pede X pela chave
      // estrangeira do evento; o trocar_papel_membro(X), que tira X de admin, segura X e espera a trava
      // do último admin (tg_membros_ultimo_admin); o desativar_membro(Z), que também tira um admin,
      // segura essa trava e espera a conversa de Z. Com o for update no trocar_papel_membro, os três
      // se esperavam; com o no key update, a chave estrangeira do Devolver não espera.
      const su = conectar(false);
      const { cx, admin } = await preparar(su);
      const lead = conectar();
      const tela = conectar(false);
      const adm1 = conectar(false);
      const adm2 = conectar(false);
      const seguro = conectar(false);
      const pidTela = await pidDe(tela);
      const pidAdm1 = await pidDe(adm1);
      const pidAdm2 = await pidDe(adm2);
      let total = 0;
      const erros: string[] = [];
      for (let i = 0; i < RODADAS; i++) {
        const x = await novoAtendente(su);
        const z = await novoAtendente(su);
        await su`update public.membros set papel = 'admin' where id in (${x.membro}, ${z.membro})`;
        const conversa = await entrada(lead, cx, fone());
        await comoUsuario(tela, z.uid, (tx) => tx`select public.assumir_conversa(${conversa})`);
        const trava = segurar(
          seguro,
          (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`,
        );
        await trava.dentro;
        const a = comoUsuario(
          tela,
          x.uid,
          (tx) => tx`select public.devolver_para_nina(${conversa})`,
        );
        void a.catch(() => undefined);
        await esperarTrava(su, pidTela);
        const b = comoUsuario(adm1, admin, (tx) => tx`select public.desativar_membro(${z.membro})`);
        void b.catch(() => undefined);
        await esperarTrava(su, pidAdm1);
        const c = comoUsuario(
          adm2,
          admin,
          (tx) => tx`select public.trocar_papel_membro(${x.membro}, 'atendente')`,
        );
        void c.catch(() => undefined);
        await esperarTrava(su, pidAdm2);
        trava.liberar();
        await trava.fim;
        const fins = await Promise.allSettled([a, b, c]);
        total += deadlocks(fins);
        erros.push(...outrosErros(fins));
        const ms = await su`
        select mb.id, mb.ativo, mb.papel::text as papel,
               (select count(*)::int from public.conversas cv where cv.responsavel_id = mb.id) as conversas
          from public.membros mb where mb.id in (${x.membro}, ${z.membro})`;
        const de = (id: string) => ms.find((m) => m["id"] === id)!;
        if (fins[1]!.status === "fulfilled") {
          expect([de(z.membro)["ativo"], de(z.membro)["conversas"]]).toEqual([false, 0]);
        }
        if (fins[2]!.status === "fulfilled") expect(de(x.membro)["papel"]).toBe("atendente");
        await desarmar(su, [conversa]);
      }
      expect(erros).toEqual([]);
      expect(total).toBe(0);
    });

    it("a limpeza das presas com a conversa ocupada deixa a presa para a passada seguinte, e a passada seguinte a falha sozinha (sem o worker)", async () => {
      const su = conectar(false);
      const { cx } = await preparar(su);
      const lead = conectar();
      const limpeza = conectar();
      const seguro = conectar(false);
      const conversa = await entrada(lead, cx, fone());
      await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${conversa}`;
      const rs = await limpeza`select * from public.pegar_rodadas(50)`;
      const rodada = rs.find((r) => r["conversa_id"] === conversa)?.["id"] as string;
      await su`update public.rodadas set iniciada_em = now() - interval '6 minutes' where id = ${rodada}`;
      // a conversa ocupada: a limpeza não espera e não falha a presa
      const trava = segurar(
        seguro,
        (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`,
      );
      await trava.dentro;
      await limpeza`select count(*) from public.pegar_rodadas(0)`;
      const [antes] = await su`select status from public.rodadas where id = ${rodada}`;
      expect(antes?.["status"]).toBe("rodando");
      trava.liberar();
      await trava.fim;
      // a passada seguinte, com a conversa livre, falha a presa
      await limpeza`select count(*) from public.pegar_rodadas(0)`;
      const [depois] = await su`select status, motivo from public.rodadas where id = ${rodada}`;
      expect([depois?.["status"], depois?.["motivo"]]).toEqual(["falhou", "erro_provedor"]);
    });
  },
);
