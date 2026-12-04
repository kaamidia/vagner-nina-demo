// @vitest-environment node
// Criar e arquivar etapas do Kanban (spec). O envio ao agente do
// Lovable é um só, nina_etapas_criar_arquivar: a criar_etapa, a arquivar_etapa, o teto de etapas
// abertas (etapas_teto_abertas e o gatilho etapas_teto), o histórico do arquivamento com ator
// 'sistema' (tg_contatos_historico recriada) e a trava da Nina sem os movimentos do sistema
// (nina_mover_etapa recriada).
// Aplicado em 30/11/2026 como drizzle 0020 e na base como 0074: este arquivo roda sempre, pela base.
// O PGlite tem uma sessão só: as corridas de verdade (várias conexões ao mesmo tempo) ficam em
// etapas-corrida.test.ts, num PostgreSQL de verdade.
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

const todos = [...(await arquivosMigrations()), ...arquivosExtra()];
const ARQ = todos.find((a) => basename(a).includes("nina_etapas_criar_arquivar"));
if (!ARQ) throw new Error("o envio nina_etapas_criar_arquivar tem de estar na base (0074)");
const base = await montarBase();
if (!temFuncao(base, "criar_etapa") || !temFuncao(base, "arquivar_etapa"))
  throw new Error("a base montada não tem a criar_etapa e a arquivar_etapa");
// O banco de antes do envio: a base até a migration anterior a ele, sem NINA_SQL_EXTRA.
const baseAntes = await montarBase({ semExtra: true, filtroMigrations: (nome) => nome < basename(ARQ) });

const DOM = "empresa.exemplo";
const TETO = 10;

// ---------------------------------------------------------------------------
// ajudantes
// ---------------------------------------------------------------------------

/** Admin (a 1ª conta), atendente, uma conta sem convite, conexão ativa e o onboarding concluído. */
async function preparar(t: Banco) {
  const uAdmin = await t.criarUsuario(`admin@${DOM}`, "Admin");
  const [{ id: mAdmin }] = await t.sql("select id from public.membros where user_id = $1", [
    uAdmin,
  ]);
  const uAtend = await t.criarUsuario(`atendente@${DOM}`, "Atendente");
  const [{ id: mAtend }] = await t.sql(
    `insert into public.membros (user_id, nome, email, papel) values ($1, 'Atendente', $2, 'atendente') returning id`,
    [uAtend, `atendente@${DOM}`],
  );
  const uFora = await t.criarUsuario(`fora@${DOM}`, "Sem convite");
  const [{ id: cx }] = await t.sql(
    `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
     values ('zapi', 'Conexão de teste', 'inst-etapas-1', true, 'conectada') returning id`,
  );
  await t.sql(`update public.configuracao set onboarding_concluido_em = now() where id = 1`);
  const e: Record<string, string> = {};
  for (const r of await t.sql(`select chave, id from public.etapas where chave is not null`))
    e[r.chave] = r.id;
  return { uAdmin, mAdmin, uAtend, mAtend, uFora, cx, e: e as Linha };
}

type Preparo = Awaited<ReturnType<typeof preparar>>;

async function criar(
  t: Banco,
  uid: string,
  nome: string | null,
  cor?: string | null,
): Promise<string> {
  const [r] = await t.como("authenticated", uid, (q) =>
    cor === undefined
      ? q("select public.criar_etapa($1) as id", [nome])
      : q("select public.criar_etapa($1, $2) as id", [nome, cor]),
  );
  return r.id;
}

async function arquivar(
  t: Banco,
  uid: string,
  etapa: string | null,
  destino?: string | null,
): Promise<number> {
  const [r] = await t.como("authenticated", uid, (q) =>
    destino === undefined
      ? q("select public.arquivar_etapa($1) as n", [etapa])
      : q("select public.arquivar_etapa($1, $2) as n", [etapa, destino]),
  );
  return r.n;
}

/** As etapas na ordem do banco: chave (ou nome), ordem, tipo e se está arquivada. */
async function quadro(t: Banco) {
  return t.sql(
    `select coalesce(chave, nome) as k, ordem, tipo::text as tipo, arquivada
       from public.etapas order by ordem, criado_em, id`,
  );
}

async function etapa(t: Banco, id: string) {
  const [r] = await t.sql(
    `select nome, cor, ordem, tipo::text as tipo, nina_pode_mover, arquivada, chave from public.etapas where id = $1`,
    [id],
  );
  return r;
}

/** Leads direto no banco (como o servidor): o histórico fica com a chegada, ator 'sistema'. */
async function leads(t: Banco, etapaId: string, n: number): Promise<string[]> {
  const linhas = await t.sql(
    `insert into public.contatos (nome, etapa_id)
     select 'Lead ' || i, $1::uuid from generate_series(1, $2::int) i returning id`,
    [etapaId, n],
  );
  return linhas.map((l) => l.id as string);
}

async function etapaDe(t: Banco, contato: string) {
  return (await t.sql(`select etapa_id from public.contatos where id = $1`, [contato]))[0].etapa_id;
}

async function ultimoHistorico(t: Banco, contato: string) {
  const [h] = await t.sql(
    `select de_etapa_id, para_etapa_id, ator::text as ator, membro_id, rodada_id
       from public.contato_etapa_historico where contato_id = $1 order by criado_em desc, id desc limit 1`,
    [contato],
  );
  return h;
}

// --- a conversa com a Nina (como em conversa.test.ts) ---

let seq = 0;

async function comRodada(t: Banco, b: Preparo) {
  seq += 1;
  const tel = `55119${String(seq).padStart(8, "0")}`;
  const [e] = await t.como("service_role", null, (q) =>
    q(`select * from public.registrar_entrada($1, $2::jsonb, 'Lead de teste', $3::jsonb)`, [
      b.cx,
      JSON.stringify([{ tipo: "telefone", valor: tel }]),
      JSON.stringify({
        id_externo: `w-${tel}`,
        tipo: "texto",
        texto: "oi",
        momento: new Date().toISOString(),
      }),
    ]),
  );
  await t.sql(
    `update public.conversas set responder_apos = now() - interval '1 second' where id = $1`,
    [e.conversa_id],
  );
  const rs = await t.como("service_role", null, (q) => q(`select * from public.pegar_rodadas(10)`));
  t.igual(rs.length, 1, "pegar_rodadas devia criar 1 rodada");
  const [{ contato_id: contato }] = await t.sql(
    `select contato_id from public.conversas where id = $1`,
    [e.conversa_id],
  );
  return {
    conversa: e.conversa_id as string,
    rodada: rs[0].id as string,
    contato: contato as string,
  };
}

const moverNina = (t: Banco, rodada: string, etapaId: string) =>
  t.como("service_role", null, (q) =>
    q(`select public.nina_mover_etapa($1, $2)`, [rodada, etapaId]),
  );
const moverMembro = (t: Banco, uid: string, contato: string, etapaId: string) =>
  t.como("authenticated", uid, (q) =>
    q(`update public.contatos set etapa_id = $1 where id = $2 returning id`, [etapaId, contato]),
  );
const devolver = (t: Banco, uid: string, conversa: string) =>
  t.como("authenticated", uid, (q) => q(`select public.devolver_para_nina($1)`, [conversa]));

// ---------------------------------------------------------------------------
// testes
// ---------------------------------------------------------------------------

describe("banco: criar etapa", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("nasce aberta, sem a Nina, depois da última aberta e antes de Ganho e Perdido, que andam de 10 em 10", async () => {
    const b = await preparar(t);
    const id = await criar(t, b.uAdmin, "Proposta");
    t.igual(
      await etapa(t, id),
      {
        nome: "Proposta",
        cor: "areia",
        ordem: 50,
        tipo: "aberta",
        nina_pode_mover: false,
        arquivada: false,
        chave: null,
      },
      "a etapa nova",
    );
    const id2 = await criar(t, b.uAdmin, "Contrato");
    t.igual((await etapa(t, id2)).ordem, 60, "a 2ª depois da 1ª");
    t.igual(
      (await quadro(t)).map((l) => [l.k, l.ordem]),
      [
        ["novo", 10],
        ["em_qualificacao", 20],
        ["qualificado", 30],
        ["em_negociacao", 40],
        ["Proposta", 50],
        ["Contrato", 60],
        ["ganho", 70],
        ["perdido", 80],
      ],
    );
    // o lead novo continua entrando na 1ª aberta
    const [{ id: novo }] = await t.como("service_role", null, (q) =>
      q(`insert into public.contatos (nome) values ('Chegou') returning id`),
    );
    t.igual(await etapaDe(t, novo), b.e.novo, "entrada em Novo");
  });

  it("com espaço na ordem, não mexe em Ganho e Perdido", async () => {
    const b = await preparar(t);
    await t.sql(`update public.etapas set ordem = 100 where id = $1`, [b.e.ganho]);
    await t.sql(`update public.etapas set ordem = 110 where id = $1`, [b.e.perdido]);
    const id = await criar(t, b.uAdmin, "Proposta");
    t.igual((await etapa(t, id)).ordem, 50);
    t.igual(
      (await quadro(t)).slice(-2).map((l) => [l.k, l.ordem]),
      [
        ["ganho", 100],
        ["perdido", 110],
      ],
    );
  });

  it("fica depois das arquivadas que estão antes de Ganho, e a ordem relativa de todas, arquivadas inclusive, não muda", async () => {
    const b = await preparar(t);
    t.igual(await arquivar(t, b.uAdmin, b.e.em_negociacao), 0);
    t.igual(await arquivar(t, b.uAdmin, b.e.perdido), 0);
    const antes = (await quadro(t)).map((l) => l.k);
    const id = await criar(t, b.uAdmin, "Proposta");
    t.igual((await etapa(t, id)).ordem, 50, "depois de Em negociação (arquivada, 40)");
    const depois = await quadro(t);
    t.igual(
      depois.map((l) => [l.k, l.ordem, l.arquivada]),
      [
        ["novo", 10, false],
        ["em_qualificacao", 20, false],
        ["qualificado", 30, false],
        ["em_negociacao", 40, true],
        ["Proposta", 50, false],
        ["ganho", 60, false],
        ["perdido", 70, true],
      ],
    );
    t.igual(
      depois.map((l) => l.k).filter((k) => k !== "Proposta"),
      antes,
      "as outras na mesma ordem",
    );
  });

  it("Ganho arquivado também é limite: a nova fica antes dele, e restaurar Ganho não a deixa depois", async () => {
    const b = await preparar(t);
    t.igual(await arquivar(t, b.uAdmin, b.e.ganho), 0);
    const id = await criar(t, b.uAdmin, "Proposta");
    await t.como("authenticated", b.uAdmin, (q) =>
      q(`update public.etapas set arquivada = false where id = $1 returning id`, [b.e.ganho]),
    );
    t.igual(
      (await quadro(t)).map((l) => [l.k, l.ordem, l.arquivada]),
      [
        ["novo", 10, false],
        ["em_qualificacao", 20, false],
        ["qualificado", 30, false],
        ["em_negociacao", 40, false],
        ["Proposta", 50, false],
        ["ganho", 60, false],
        ["perdido", 70, false],
      ],
    );
    t.ok(id);
  });

  it("com empates na ordem, só empurra o que precisa e mantém a ordem do quadro (ordem, criado_em, id)", async () => {
    const b = await preparar(t);
    // Ganho e Perdido empatados com a última aberta: o quadro desempata pelo criado_em (as 6 do
    // dado inicial nascem no mesmo instante; aqui cada uma ganha o seu)
    await t.sql(
      `update public.etapas set criado_em = timestamptz '2026-01-01' + ordem * interval '1 minute'`,
    );
    await t.sql(`update public.etapas set ordem = 40 where id in ($1, $2)`, [
      b.e.ganho,
      b.e.perdido,
    ]);
    const antes = (await quadro(t)).map((l) => l.k);
    t.igual(antes, ["novo", "em_qualificacao", "qualificado", "em_negociacao", "ganho", "perdido"]);
    const id = await criar(t, b.uAdmin, "Proposta");
    t.igual(
      (await quadro(t)).map((l) => [l.k, l.ordem]),
      [
        ["novo", 10],
        ["em_qualificacao", 20],
        ["qualificado", 30],
        ["em_negociacao", 40],
        ["Proposta", 50],
        ["ganho", 60],
        ["perdido", 70],
      ],
    );
    t.ok(id);
  });

  it("cor: a passada vale; sem cor, o tom seguinte ao da última aberta, pulando o da etapa seguinte", async () => {
    const b = await preparar(t);
    t.igual((await etapa(t, await criar(t, b.uAdmin, "Azul", "azul"))).cor, "azul", "a passada");
    // a última aberta agora é Azul (azul): o seguinte é menta, que é o de Ganho (sem cor = menta) -> rosa
    t.igual(
      (await etapa(t, await criar(t, b.uAdmin, "Depois do azul"))).cor,
      "rosa",
      "pulou o menta",
    );
    // sem cor nula: null explícito também é automático
    t.igual((await etapa(t, await criar(t, b.uAdmin, "Depois do rosa", null))).cor, "areia");
    t.igual(
      (await etapa(t, await criar(t, b.uAdmin, "Depois do areia"))).cor,
      "cinza",
      "volta ao 1º",
    );
    // Ganho com cor gravada: o pulo segue a cor gravada
    await t.sql(`update public.etapas set cor = 'azul' where id = $1`, [b.e.ganho]);
    t.igual(
      (await etapa(t, await criar(t, b.uAdmin, "Depois do cinza"))).cor,
      "menta",
      "azul é o de Ganho",
    );
  });

  it("cor com Ganho arquivado: o pulo segue a coluna que aparece depois da nova (Perdido)", async () => {
    const b = await preparar(t);
    t.igual(await arquivar(t, b.uAdmin, b.e.ganho), 0);
    // depois de rosa vem areia (Perdido é cinza); depois de areia viria cinza, igual a Perdido -> azul
    t.igual((await etapa(t, await criar(t, b.uAdmin, "Primeira"))).cor, "areia");
    t.igual((await etapa(t, await criar(t, b.uAdmin, "Segunda"))).cor, "azul");
  });

  it("cor fora dos 5 tons: cor_invalida, e nada é criado", async () => {
    const b = await preparar(t);
    for (const cor of ["vermelho", "", "Azul", " azul"]) {
      await t.erro(criar(t, b.uAdmin, "Nova", cor), "cor_invalida");
    }
    t.igual((await quadro(t)).length, 6);
  });

  it("nome: aparado; vazio, só espaço ou nulo dão nome_vazio; mais de 32 letras dão limite_tamanho", async () => {
    const b = await preparar(t);
    t.igual(
      (await etapa(t, await criar(t, b.uAdmin, "  Proposta enviada  "))).nome,
      "Proposta enviada",
    );
    const longo = "ç".repeat(32);
    t.igual(
      (await etapa(t, await criar(t, b.uAdmin, longo))).nome,
      longo,
      "32 letras (com acento) passam",
    );
    for (const nome of ["", "   ", null]) await t.erro(criar(t, b.uAdmin, nome), "nome_vazio");
    await t.erro(criar(t, b.uAdmin, "a".repeat(33)), "limite_tamanho");
    // nome repetido pode (como no renomear de hoje)
    await criar(t, b.uAdmin, "Novo");
    t.igual((await quadro(t)).length, 9);
  });

  it("só admin ativo: atendente, conta sem convite e admin desativado recebem sem_acesso; anon e o servidor nem chamam", async () => {
    const b = await preparar(t);
    await t.erro(criar(t, b.uAtend, "Nova"), "sem_acesso");
    await t.erro(criar(t, b.uFora, "Nova"), "sem_acesso");
    await t.erro(
      t.como("anon", null, (q) => q("select public.criar_etapa('Nova')")),
      "permission denied",
    );
    await t.erro(
      t.como("service_role", null, (q) => q("select public.criar_etapa('Nova')")),
      "permission denied",
    );
    // um 2º admin desativa o 1º
    const u2 = await t.criarUsuario(`admin2@${DOM}`, "Admin 2");
    await t.sql(
      `insert into public.membros (user_id, nome, email, papel) values ($1, 'Admin 2', $2, 'admin')`,
      [u2, `admin2@${DOM}`],
    );
    await t.sql(`update public.membros set ativo = false where id = $1`, [b.mAdmin]);
    await t.erro(criar(t, b.uAdmin, "Nova"), "sem_acesso");
    t.igual((await quadro(t)).length, 6, "nada criado");
    await criar(t, u2, "Nova");
    t.igual((await quadro(t)).length, 7, "o admin ativo cria");
  });

  it(`teto: ${TETO} abertas ativas; a seguinte dá limite_etapas sem mexer na ordem; arquivar abre vaga`, async () => {
    const b = await preparar(t);
    const criadas: string[] = [];
    for (let i = 1; i <= TETO - 4; i++) criadas.push(await criar(t, b.uAdmin, `Etapa ${i}`));
    const cheio = await quadro(t);
    await t.erro(criar(t, b.uAdmin, "Uma a mais"), "limite_etapas");
    t.igual(await quadro(t), cheio, "nada mudou");
    // Ganho, Perdido e as arquivadas não contam
    t.igual(await arquivar(t, b.uAdmin, criadas[0]!), 0);
    const id = await criar(t, b.uAdmin, "Na vaga");
    t.igual((await etapa(t, id)).tipo, "aberta");
    await t.erro(criar(t, b.uAdmin, "Uma a mais"), "limite_etapas");
  });
});

describe(
  "banco: o teto vale para todo caminho (gatilho etapas_teto)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    async function cheio(b: Preparo) {
      const criadas: string[] = [];
      for (let i = 1; i <= TETO - 4; i++) criadas.push(await criar(t, b.uAdmin, `Etapa ${i}`));
      return criadas;
    }

    it("restaurar (o update direto da tela) no teto dá limite_etapas; com vaga, restaura como antes", async () => {
      const b = await preparar(t);
      const criadas = await cheio(b);
      t.igual(await arquivar(t, b.uAdmin, criadas[0]!), 0);
      await criar(t, b.uAdmin, "Na vaga");
      const restaurar = (id: string) =>
        t.como("authenticated", b.uAdmin, (q) =>
          q(`update public.etapas set arquivada = false where id = $1 returning id`, [id]),
        );
      await t.erro(restaurar(criadas[0]!), "limite_etapas");
      t.igual((await etapa(t, criadas[0]!)).arquivada, true, "continua arquivada");
      t.igual(await arquivar(t, b.uAdmin, criadas[1]!), 0);
      t.igual((await restaurar(criadas[0]!)).length, 1, "restaurou");
      t.igual((await etapa(t, criadas[0]!)).arquivada, false);
      // restaurar a que já está ativa não conta de novo
      t.igual((await restaurar(criadas[0]!)).length, 1);
    });

    it("inserir direto (admin) ou virar aberta no teto dá limite_etapas; a inserção com chave (dado inicial) passa", async () => {
      const b = await preparar(t);
      await cheio(b);
      await t.erro(
        t.como("authenticated", b.uAdmin, (q) =>
          q(
            `insert into public.etapas (nome, ordem, tipo) values ('Direto', 45, 'aberta') returning id`,
          ),
        ),
        "limite_etapas",
      );
      await t.erro(
        t.sql(`update public.etapas set tipo = 'aberta' where id = $1`, [b.e.ganho]),
        "limite_etapas",
      );
      // o dado inicial (preparar_copia, 0001) grava com chave: on conflict do nothing nunca para no teto
      await t.sql(
        `insert into public.etapas (chave, nome, ordem, tipo, nina_pode_mover)
       values ('novo', 'Novo', 10, 'aberta', false) on conflict (chave) do nothing`,
      );
      // e uma aberta arquivada nasce sem passar pelo teto
      await t.sql(
        `insert into public.etapas (nome, ordem, tipo, arquivada) values ('Arquivada', 99, 'aberta', true)`,
      );
      const [{ n }] = await t.sql(
        `select count(*)::int as n from public.etapas where tipo = 'aberta' and not arquivada`,
      );
      t.igual(n, TETO);
    });

    it("abaixo do teto, inserir direto e trocar de tipo continuam como antes", async () => {
      const b = await preparar(t);
      const [r] = await t.como("authenticated", b.uAdmin, (q) =>
        q(
          `insert into public.etapas (nome, ordem, tipo) values ('Direto', 45, 'aberta') returning id`,
        ),
      );
      t.ok(r.id);
      await t.sql(`update public.etapas set tipo = 'aberta' where id = $1`, [b.e.ganho]);
      t.igual((await etapa(t, b.e.ganho)).tipo, "aberta");
    });
  },
);

describe("banco: arquivar etapa", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("sem leads: arquiva e devolve 0; o destino é ignorado; a já arquivada devolve 0 sem erro", async () => {
    const b = await preparar(t);
    t.igual(await arquivar(t, b.uAdmin, b.e.em_negociacao, b.e.ganho), 0, "destino ignorado");
    t.igual((await etapa(t, b.e.em_negociacao)).arquivada, true);
    t.igual(await arquivar(t, b.uAdmin, b.e.em_negociacao), 0, "de novo");
    t.igual(
      await arquivar(t, b.uAdmin, b.e.em_negociacao, b.e.em_negociacao),
      0,
      "de novo, destino qualquer",
    );
    // restaurar continua igual (update direto)
    await t.como("authenticated", b.uAdmin, (q) =>
      q(`update public.etapas set arquivada = false where id = $1 returning id`, [
        b.e.em_negociacao,
      ]),
    );
    t.igual((await etapa(t, b.e.em_negociacao)).arquivada, false);
  });

  it("com leads e destino: leva todos num passo só, arquiva e devolve quantos; o histórico grava ator sistema com quem arquivou", async () => {
    const b = await preparar(t);
    const ids = await leads(t, b.e.em_qualificacao, 3);
    const [outro] = await leads(t, b.e.qualificado, 1);
    await t.sql(
      `update public.contatos set etapa_desde = now() - interval '3 days' where id = any ($1)`,
      [ids],
    );
    t.igual(await arquivar(t, b.uAdmin, b.e.em_qualificacao, b.e.qualificado), 3);
    t.igual((await etapa(t, b.e.em_qualificacao)).arquivada, true);
    const linhas = await t.sql(
      `select etapa_id, etapa_desde > now() - interval '1 minute' as agora from public.contatos where id = any ($1)`,
      [ids],
    );
    t.igual(
      linhas,
      ids.map(() => ({ etapa_id: b.e.qualificado, agora: true })),
      "todos no destino, desde agora",
    );
    for (const id of ids) {
      t.igual(
        await ultimoHistorico(t, id),
        {
          de_etapa_id: b.e.em_qualificacao,
          para_etapa_id: b.e.qualificado,
          ator: "sistema",
          membro_id: b.mAdmin,
          rodada_id: null,
        },
        "histórico do arquivamento",
      );
    }
    t.igual(await etapaDe(t, outro!), b.e.qualificado, "o lead que já estava no destino fica");
    const [{ n }] = await t.sql(
      `select count(*)::int as n from public.contato_etapa_historico where contato_id = $1`,
      [outro],
    );
    t.igual(n, 1, "sem histórico novo para quem não se moveu");
  });

  it("a Nina continua com os leads dela, e a equipe com os dela (decisão b)", async () => {
    const b = await preparar(t);
    // A: a Nina levou para Em qualificação (dela)
    const a = await comRodada(t, b);
    await moverNina(t, a.rodada, b.e.em_qualificacao);
    // B: a equipe levou para Em qualificação (travado para a Nina)
    const bb = await comRodada(t, b);
    await moverMembro(t, b.uAtend, bb.contato, b.e.em_qualificacao);
    // C: a equipe levou e depois devolveu para a Nina (dela de novo)
    const c = await comRodada(t, b);
    await moverMembro(t, b.uAtend, c.contato, b.e.em_qualificacao);
    await devolver(t, b.uAtend, c.conversa);

    t.igual(await arquivar(t, b.uAdmin, b.e.em_qualificacao, b.e.qualificado), 3);
    for (const x of [a, bb, c]) {
      t.igual((await ultimoHistorico(t, x.contato)).ator, "sistema");
      t.igual(await etapaDe(t, x.contato), b.e.qualificado);
    }
    // A e C: a Nina move
    await moverNina(t, a.rodada, b.e.perdido);
    t.igual(await etapaDe(t, a.contato), b.e.perdido, "A");
    t.igual((await ultimoHistorico(t, a.contato)).ator, "nina");
    await moverNina(t, c.rodada, b.e.perdido);
    t.igual(await etapaDe(t, c.contato), b.e.perdido, "C");
    // B: continua com a equipe
    await t.erro(moverNina(t, bb.rodada, b.e.perdido), "etapa_travada");
    t.igual(await etapaDe(t, bb.contato), b.e.qualificado, "B ficou");
    // devolver destrava B, como antes
    await devolver(t, b.uAtend, bb.conversa);
    await moverNina(t, bb.rodada, b.e.perdido);
    t.igual(await etapaDe(t, bb.contato), b.e.perdido, "B depois de devolver");
  });

  it("movimento do sistema fora do arquivamento também não destrava o lead da equipe", async () => {
    const b = await preparar(t);
    const x = await comRodada(t, b);
    await moverMembro(t, b.uAtend, x.contato, b.e.em_qualificacao);
    // o servidor (sem membro) move: ator sistema
    await t.sql(`update public.contatos set etapa_id = $1 where id = $2`, [
      b.e.qualificado,
      x.contato,
    ]);
    t.igual((await ultimoHistorico(t, x.contato)).ator, "sistema");
    await t.erro(moverNina(t, x.rodada, b.e.perdido), "etapa_travada");
    // e o lead que só tem a chegada (sistema) continua livre para a Nina
    const y = await comRodada(t, b);
    await moverNina(t, y.rodada, b.e.em_qualificacao);
    t.igual(await etapaDe(t, y.contato), b.e.em_qualificacao);
  });

  it("a marca do arquivamento não vaza: na mesma transação, o movimento seguinte do admin é dele", async () => {
    const b = await preparar(t);
    const [l1] = await leads(t, b.e.em_qualificacao, 1);
    await t.como("authenticated", b.uAdmin, async (q) => {
      await q("begin");
      await q("select public.arquivar_etapa($1, $2)", [b.e.em_qualificacao, b.e.qualificado]);
      await q("update public.contatos set etapa_id = $1 where id = $2", [b.e.em_negociacao, l1]);
      await q("commit");
    });
    // as duas linhas têm o mesmo criado_em (a mesma transação): cada uma pelo destino
    const linhas = await t.sql(
      `select de_etapa_id, para_etapa_id, ator::text as ator, membro_id, rodada_id
         from public.contato_etapa_historico where contato_id = $1 and de_etapa_id is not null
        order by para_etapa_id = $2`,
      [l1, b.e.em_negociacao],
    );
    t.igual(linhas, [
      {
        de_etapa_id: b.e.em_qualificacao,
        para_etapa_id: b.e.qualificado,
        ator: "sistema",
        membro_id: b.mAdmin,
        rodada_id: null,
      },
      {
        de_etapa_id: b.e.qualificado,
        para_etapa_id: b.e.em_negociacao,
        ator: "membro",
        membro_id: b.mAdmin,
        rodada_id: null,
      },
    ]);
  });

  it("o arquivamento é do sistema mesmo com a marca da rodada na transação (sem rodada no histórico)", async () => {
    const b = await preparar(t);
    const x = await comRodada(t, b);
    await moverNina(t, x.rodada, b.e.em_qualificacao);
    await t.como("authenticated", b.uAdmin, async (q) => {
      await q("begin");
      await q("select set_config('nina.rodada_id', $1, true)", [x.rodada]);
      await q("select public.arquivar_etapa($1, $2)", [b.e.em_qualificacao, b.e.qualificado]);
      await q("commit");
    });
    t.igual(await ultimoHistorico(t, x.contato), {
      de_etapa_id: b.e.em_qualificacao,
      para_etapa_id: b.e.qualificado,
      ator: "sistema",
      membro_id: b.mAdmin,
      rodada_id: null,
    });
  });

  it("destino inválido: sem destino dá etapa_com_leads; a própria, arquivada, de outro tipo ou inexistente dão destino_invalido; nada muda", async () => {
    const b = await preparar(t);
    const ids = await leads(t, b.e.em_qualificacao, 2);
    t.igual(await arquivar(t, b.uAdmin, b.e.novo), 0, "Novo arquivada (sem leads)");
    const casos: [string | null | undefined, string][] = [
      [undefined, "etapa_com_leads"],
      [null, "etapa_com_leads"],
      [b.e.em_qualificacao, "destino_invalido"],
      [b.e.novo, "destino_invalido"],
      [b.e.ganho, "destino_invalido"],
      [b.e.perdido, "destino_invalido"],
      ["00000000-0000-0000-0000-000000000000", "destino_invalido"],
    ];
    for (const [destino, codigo] of casos) {
      await t.erro(arquivar(t, b.uAdmin, b.e.em_qualificacao, destino), codigo);
    }
    t.igual((await etapa(t, b.e.em_qualificacao)).arquivada, false, "não arquivou");
    for (const id of ids) t.igual(await etapaDe(t, id), b.e.em_qualificacao, "os leads ficaram");
  });

  it("etapa inexistente ou nula: nao_encontrado", async () => {
    const b = await preparar(t);
    await t.erro(arquivar(t, b.uAdmin, "00000000-0000-0000-0000-000000000000"), "nao_encontrado");
    await t.erro(arquivar(t, b.uAdmin, null), "nao_encontrado");
  });

  it("a última aberta não sai: sem leads dá sem_etapa_de_entrada; com leads não tem destino (destino_invalido)", async () => {
    const b = await preparar(t);
    for (const k of ["novo", "em_qualificacao", "qualificado"])
      t.igual(await arquivar(t, b.uAdmin, b.e[k]), 0);
    await t.erro(arquivar(t, b.uAdmin, b.e.em_negociacao), "sem_etapa_de_entrada");
    const [l] = await leads(t, b.e.em_negociacao, 1);
    await t.erro(arquivar(t, b.uAdmin, b.e.em_negociacao, b.e.ganho), "destino_invalido");
    t.igual((await etapa(t, b.e.em_negociacao)).arquivada, false);
    t.igual(await etapaDe(t, l!), b.e.em_negociacao);
  });

  it("a etapa de entrada com leads: os leads vão para o destino e o lead novo entra na aberta seguinte", async () => {
    const b = await preparar(t);
    const ids = await leads(t, b.e.novo, 2);
    t.igual(await arquivar(t, b.uAdmin, b.e.novo, b.e.qualificado), 2);
    for (const id of ids) t.igual(await etapaDe(t, id), b.e.qualificado);
    const [{ id: novo }] = await t.como("service_role", null, (q) =>
      q(`insert into public.contatos (nome) values ('Chegou') returning id`),
    );
    t.igual(await etapaDe(t, novo), b.e.em_qualificacao, "a aberta de menor ordem");
  });

  it("Ganho com leads só vai para outra etapa de Ganho (o resultado do lead não muda)", async () => {
    const b = await preparar(t);
    const [l] = await leads(t, b.e.ganho, 1);
    await t.erro(arquivar(t, b.uAdmin, b.e.ganho, b.e.em_negociacao), "destino_invalido");
    await t.erro(arquivar(t, b.uAdmin, b.e.ganho, b.e.perdido), "destino_invalido");
    const [{ id: ganho2 }] = await t.sql(
      `insert into public.etapas (nome, ordem, tipo) values ('Ganho 2', 55, 'ganho') returning id`,
    );
    t.igual(await arquivar(t, b.uAdmin, b.e.ganho, ganho2), 1);
    t.igual(await etapaDe(t, l!), ganho2);
  });

  it("só admin ativo: atendente e conta sem convite recebem sem_acesso; anon e o servidor nem chamam; nada muda", async () => {
    const b = await preparar(t);
    const [l] = await leads(t, b.e.em_qualificacao, 1);
    await t.erro(arquivar(t, b.uAtend, b.e.em_qualificacao, b.e.qualificado), "sem_acesso");
    await t.erro(arquivar(t, b.uFora, b.e.em_qualificacao, b.e.qualificado), "sem_acesso");
    await t.erro(
      t.como("anon", null, (q) =>
        q("select public.arquivar_etapa($1, $2)", [b.e.em_qualificacao, b.e.qualificado]),
      ),
      "permission denied",
    );
    await t.erro(
      t.como("service_role", null, (q) =>
        q("select public.arquivar_etapa($1, $2)", [b.e.em_qualificacao, b.e.qualificado]),
      ),
      "permission denied",
    );
    t.igual((await etapa(t, b.e.em_qualificacao)).arquivada, false);
    t.igual(await etapaDe(t, l!), b.e.em_qualificacao);
  });

  it("a etapa criada: a Nina só move para ela depois que o admin liga; reordenar continua valendo com ela", async () => {
    const b = await preparar(t);
    const id = await criar(t, b.uAdmin, "Proposta");
    const x = await comRodada(t, b);
    await t.erro(moverNina(t, x.rodada, id), "etapa_nao_permitida");
    await t.como("authenticated", b.uAdmin, (q) =>
      q(`update public.etapas set nina_pode_mover = true where id = $1 returning id`, [id]),
    );
    await moverNina(t, x.rodada, id);
    t.igual(await etapaDe(t, x.contato), id);
    // a nova sobe para o 1º lugar das abertas
    const abertas = (await quadro(t)).filter((l) => l.tipo === "aberta").map((l) => l.k);
    const ids = await t.sql(
      `select id, coalesce(chave, nome) as k from public.etapas where tipo = 'aberta'`,
    );
    const idDe = (k: string) => ids.find((l) => l.k === k)!.id;
    const nova = ["Proposta", ...abertas.filter((k) => k !== "Proposta")];
    await t.como("authenticated", b.uAdmin, (q) =>
      q("select public.reordenar_etapas($1)", [nova.map(idDe)]),
    );
    t.igual(
      (await quadro(t)).map((l) => [l.k, l.ordem]),
      [
        ["Proposta", 10],
        ["novo", 20],
        ["em_qualificacao", 30],
        ["qualificado", 40],
        ["em_negociacao", 50],
        ["ganho", 60],
        ["perdido", 70],
      ],
    );
  });
});

describe(
  "banco: o envio nina_etapas_criar_arquivar",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("os grants: as duas novas só para authenticated; o teto e os gatilhos para ninguém; a nina_mover_etapa só para o servidor", async () => {
      const linhas = await t.sql(
        `select f, r, has_function_privilege(r, f, 'execute') as pode
         from unnest(array['public.criar_etapa(text,text)', 'public.arquivar_etapa(uuid,uuid)',
                           'public.etapas_teto_abertas()', 'public.tg_etapas_teto()',
                           'public.tg_contatos_historico()', 'public.nina_mover_etapa(uuid,uuid)']) f
        cross join unnest(array['anon', 'authenticated', 'service_role']) r
        order by 1, 2`,
      );
      const pode = Object.fromEntries(linhas.map((l) => [`${l.f} ${l.r}`, l.pode]));
      t.igual(pode, {
        "public.arquivar_etapa(uuid,uuid) anon": false,
        "public.arquivar_etapa(uuid,uuid) authenticated": true,
        "public.arquivar_etapa(uuid,uuid) service_role": false,
        "public.criar_etapa(text,text) anon": false,
        "public.criar_etapa(text,text) authenticated": true,
        "public.criar_etapa(text,text) service_role": false,
        "public.etapas_teto_abertas() anon": false,
        "public.etapas_teto_abertas() authenticated": false,
        "public.etapas_teto_abertas() service_role": false,
        "public.nina_mover_etapa(uuid,uuid) anon": false,
        "public.nina_mover_etapa(uuid,uuid) authenticated": false,
        "public.nina_mover_etapa(uuid,uuid) service_role": true,
        "public.tg_contatos_historico() anon": false,
        "public.tg_contatos_historico() authenticated": false,
        "public.tg_contatos_historico() service_role": false,
        "public.tg_etapas_teto() anon": false,
        "public.tg_etapas_teto() authenticated": false,
        "public.tg_etapas_teto() service_role": false,
      });
    });

    it("aplicar de novo não muda nada (as 6 funções com o texto do envio e os 2 gatilhos)", async () => {
      const estado = () =>
        t.sql(
          `select p.proname, md5(p.prosrc) as h from pg_catalog.pg_proc p
          where p.pronamespace = 'public'::regnamespace
            and p.proname in ('criar_etapa', 'arquivar_etapa', 'etapas_teto_abertas', 'tg_etapas_teto',
                              'tg_contatos_historico', 'nina_mover_etapa')
          order by 1`,
        );
      const antes = await estado();
      t.igual(antes.length, 6);
      await t.aplicar(ARQ);
      t.igual(await estado(), antes);
      const gatilhos = await t.sql(
        `select tgname, tgenabled from pg_catalog.pg_trigger
        where tgrelid = 'public.etapas'::regclass and not tgisinternal order by 1`,
      );
      t.igual(gatilhos, [
        { tgname: "etapas_arquivar", tgenabled: "O" },
        { tgname: "etapas_teto", tgenabled: "O" },
      ]);
    });
  },
);

describe(
  "banco: nina_etapas_criar_arquivar (a trava, sobre o banco de antes)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(baseAntes);

    async function semNovas() {
      const [r] = await t.sql(
        `select to_regprocedure('public.criar_etapa(text,text)') is null
          and to_regprocedure('public.arquivar_etapa(uuid,uuid)') is null
          and to_regprocedure('public.tg_etapas_teto()') is null as ok`,
      );
      t.igual(r.ok, true, "nenhuma função nova");
    }

    it("parte do texto da base: aplica uma vez, e a 2ª vez não muda nada", async () => {
      await semNovas();
      await t.aplicar(ARQ);
      await t.aplicar(ARQ);
      const [r] = await t.sql(
        `select to_regprocedure('public.criar_etapa(text,text)') is not null as ok`,
      );
      t.igual(r.ok, true);
    });

    it("recusa a nina_mover_etapa ou a tg_contatos_historico mudadas por outra entrega (corpo ou atributos)", async () => {
      for (const nome of ["nina_mover_etapa(uuid,uuid)", "tg_contatos_historico()"]) {
        const [{ def }] = await t.sql(
          `select pg_get_functiondef(to_regprocedure('public.' || $1)) as def`,
          [nome],
        );
        await t.sql((def as string).replace("begin", "begin\n  perform 1;"));
        await t.erro(t.aplicar(ARQ), "funcao_mudou_antes_das_etapas");
        await semNovas();
        await t.sql(def as string);
      }
      await t.sql("alter function public.nina_mover_etapa(uuid, uuid) stable");
      await t.erro(t.aplicar(ARQ), "funcao_mudou_antes_das_etapas");
      await semNovas();
      await t.sql("alter function public.nina_mover_etapa(uuid, uuid) volatile");
      await t.aplicar(ARQ);
    });

    it("recusa uma função nova que já existe com outro texto", async () => {
      await t.sql(
        `create function public.criar_etapa(p_nome text, p_cor text default null) returns uuid
       language sql security definer set search_path = '' as $$ select null::uuid $$`,
      );
      const e = await t.erro(t.aplicar(ARQ), "funcao_mudou_antes_das_etapas");
      t.ok(String((e as Linha).hint ?? e.message).includes("criar_etapa"), "a dica cita a função");
      const [r] = await t.sql(
        `select to_regprocedure('public.arquivar_etapa(uuid,uuid)') is null as ok`,
      );
      t.igual(r.ok, true);
    });

    it("sem o gatilho etapas_arquivar: falta_etapas_arquivar", async () => {
      await t.sql("drop trigger etapas_arquivar on public.etapas");
      await t.erro(t.aplicar(ARQ), "falta_etapas_arquivar");
      await semNovas();
    });

    it("antes do envio, o arquivamento por update direto continua recusando etapa com leads", async () => {
      const b = await preparar(t);
      await leads(t, b.e.em_qualificacao, 1);
      await t.erro(
        t.como("authenticated", b.uAdmin, (q) =>
          q(`update public.etapas set arquivada = true where id = $1 returning id`, [
            b.e.em_qualificacao,
          ]),
        ),
        "etapa_com_leads",
      );
    });
  },
);
