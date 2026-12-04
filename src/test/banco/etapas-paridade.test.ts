// @vitest-environment node
// O modo exemplo igual ao banco ao criar e arquivar etapas (spec): as
// mesmas sequências na criar_etapa e na arquivar_etapa (base 0074, no PGlite) e no reducer do
// exemplo (exemplo/reducer.ts e exemplo/etapas.ts) dão as mesmas etapas (nome, cor, ordem, tipo,
// arquivada, "A Nina pode mover"), os mesmos leads em cada etapa, o mesmo histórico e as mesmas
// recusas. O teto da tela (TETO_ETAPAS_ABERTAS) é o de etapas_teto_abertas().
import { describe, expect, it } from "vitest";

import { criarEstadoInicial, IDS } from "@/features/plataforma/exemplo/dados";
import { naOrdemDoQuadro, TETO_ETAPAS_ABERTAS } from "@/features/plataforma/exemplo/etapas";
import { reduzir } from "@/features/plataforma/exemplo/reducer";
import type { AcaoExemplo, Contato, EstadoBase, Etapa } from "@/features/plataforma/exemplo/tipos";

import { montarBase, TEMPO_TESTE, usarBanco, type Banco } from "./montar";

const base = await montarBase();
const AGORA = "2026-11-30T15:00:00.000Z";

type Res = { ok: true; movidos?: number } | { ok: false; erro: string };

/** Os dois mundos lado a lado: o banco (com o admin) e o estado do exemplo (com o "Você", admin). */
async function dois(t: Banco) {
  const uAdmin = await t.criarUsuario("admin@empresa.exemplo", "Admin");
  const linhas = await t.sql(
    `select id, chave, nome, ordem, tipo::text as tipo, cor, nina_pode_mover, arquivada
       from public.etapas order by ordem, criado_em, id`,
  );
  const etapas = linhas.map((r) => ({ ...r }) as unknown as Etapa);
  const inicial = criarEstadoInicial(new Date(AGORA));
  let ex: EstadoBase = { ...inicial, etapas, contatos: [], conversas: [], mensagens: [], historico: [], eventos: [] };

  /** A etapa pela chave (as de início) ou pelo nome (as criadas), nos dois. */
  const noBanco = async (k: string): Promise<string | null> =>
    (await t.sql(`select id from public.etapas where coalesce(chave, nome) = $1`, [k]))[0]?.id ?? null;
  const noExemplo = (k: string): string | null => ex.etapas.find((e) => (e.chave ?? e.nome) === k)?.id ?? null;

  const rodar = (acao: AcaoExemplo): Res => {
    const r = reduzir(ex, { acao, euId: IDS.voce, agora: AGORA });
    ex = r.estado;
    return r.resultado.ok ? (r.resultado.movidos === undefined ? { ok: true } : { ok: true, movidos: r.resultado.movidos }) : r.resultado;
  };
  const noBancoComo = async (sql: string, params: unknown[]): Promise<{ ok: true; valor: unknown } | { ok: false; erro: string }> => {
    try {
      const [r] = await t.como("authenticated", uAdmin, (q) => q(sql, params));
      return { ok: true, valor: r?.v };
    } catch (e) {
      return { ok: false, erro: (e as Error).message };
    }
  };

  return {
    /** Cria nos dois e confere que o resultado é o mesmo. */
    async criar(nome: string, cor?: string | null) {
      const b = await noBancoComo(
        cor === undefined ? "select public.criar_etapa($1) as v" : "select public.criar_etapa($1, $2) as v",
        cor === undefined ? [nome] : [nome, cor],
      );
      const e = rodar(cor === undefined ? { tipo: "criarEtapa", nome } : { tipo: "criarEtapa", nome, cor });
      expect(e.ok, `criar ${nome}`).toBe(b.ok);
      if (!b.ok && !e.ok) expect(e.erro, `criar ${nome}`).toBe(b.erro);
      return e;
    },
    /** Arquiva nos dois (o destino pela chave ou nome; `"?"` é um id que não existe). */
    async arquivar(k: string, destino?: string) {
      const idB = await noBanco(k);
      const idE = noExemplo(k);
      const dB = destino === undefined ? null : destino === "?" ? "00000000-0000-4000-8000-000000000000" : await noBanco(destino);
      const dE = destino === undefined ? null : destino === "?" ? "et-nao-existe" : noExemplo(destino);
      const b = await noBancoComo("select public.arquivar_etapa($1, $2) as v", [idB, dB]);
      const e = rodar({ tipo: "arquivarEtapa", etapaId: idE!, destinoId: dE });
      expect(e.ok, `arquivar ${k} → ${destino}`).toBe(b.ok);
      if (b.ok && e.ok) expect(e.movidos, `arquivar ${k} → ${destino}`).toBe(b.valor);
      if (!b.ok && !e.ok) expect(e.erro, `arquivar ${k} → ${destino}`).toBe(b.erro);
      return e;
    },
    /** Restaura nos dois (o update direto da tela). */
    async restaurar(k: string) {
      const idB = await noBanco(k);
      const b = await noBancoComo("update public.etapas set arquivada = false where id = $1 returning id as v", [idB]);
      const e = rodar({ tipo: "editarEtapa", etapaId: noExemplo(k)!, campos: { arquivada: false } });
      expect(e.ok, `restaurar ${k}`).toBe(b.ok);
      if (!b.ok && !e.ok) expect(e.erro, `restaurar ${k}`).toBe(b.erro);
      return e;
    },
    /** Troca a cor nos dois (a tela só grava um dos 5 ids). */
    async cor(k: string, cor: string) {
      const idB = await noBanco(k);
      await noBancoComo("update public.etapas set cor = $1 where id = $2 returning id as v", [cor, idB]);
      rodar({ tipo: "editarEtapa", etapaId: noExemplo(k)!, campos: { cor } });
    },
    /** Uma ordem com folga, nos dois (direto, como o dono do banco: a tela não grava ordem solta). */
    async ordem(k: string, n: number) {
      await t.sql(`update public.etapas set ordem = $1 where id = $2`, [n, await noBanco(k)]);
      const id = noExemplo(k);
      ex = { ...ex, etapas: ex.etapas.map((e) => (e.id === id ? { ...e, ordem: n } : e)) };
    },
    /** Leads na etapa, nos dois (no banco, direto, como o servidor: a chegada fica com ator sistema). */
    async leads(k: string, nomes: string[]) {
      const idB = await noBanco(k);
      const idE = noExemplo(k)!;
      for (const nome of nomes) {
        await t.sql(`insert into public.contatos (nome, etapa_id) values ($1, $2)`, [nome, idB]);
        const c = { id: `ct-${nome}`, nome, etapa_id: idE, etapa_desde: AGORA, criado_em: AGORA, atualizado_em: AGORA } as Contato;
        ex = { ...ex, contatos: [...ex.contatos, c] };
      }
    },
    /** As etapas na ordem do quadro, iguais nos dois. */
    async conferir(passo: string) {
      const b = await t.sql(
        `select coalesce(chave, nome) as k, nome, cor, ordem, tipo::text as tipo, arquivada, nina_pode_mover
           from public.etapas order by ordem, criado_em, id`,
      );
      const e = naOrdemDoQuadro(ex.etapas).map((x) => ({
        k: x.chave ?? x.nome,
        nome: x.nome,
        cor: x.cor,
        ordem: x.ordem,
        tipo: x.tipo,
        arquivada: x.arquivada,
        nina_pode_mover: x.nina_pode_mover,
      }));
      expect(e, passo).toEqual(b.map((r) => ({ ...r })));
    },
    /** Onde está cada lead (pelo nome da etapa) e o histórico do arquivamento, iguais nos dois. */
    async conferirLeads(passo: string) {
      const b = await t.sql(
        `select c.nome, coalesce(e.chave, e.nome) as etapa
           from public.contatos c join public.etapas e on e.id = c.etapa_id order by c.nome`,
      );
      const nomeDe = (id: string | null) => {
        const x = ex.etapas.find((y) => y.id === id);
        return x ? (x.chave ?? x.nome) : null;
      };
      const e = [...ex.contatos]
        .sort((x, y) => (x.nome! < y.nome! ? -1 : 1))
        .map((c) => ({ nome: c.nome, etapa: nomeDe(c.etapa_id) }));
      expect(e, passo).toEqual(b.map((r) => ({ ...r })));
      // o histórico do arquivamento: ator sistema, quem arquivou, de onde e para onde
      const hb = await t.sql(
        `select c.nome, coalesce(de.chave, de.nome) as de, coalesce(pa.chave, pa.nome) as para, h.ator::text as ator,
                (h.membro_id = m.id) as do_admin, h.rodada_id
           from public.contato_etapa_historico h
           join public.contatos c on c.id = h.contato_id
           join public.etapas pa on pa.id = h.para_etapa_id
           left join public.etapas de on de.id = h.de_etapa_id
           left join public.membros m on m.user_id = $1
          where h.de_etapa_id is not null
          order by c.nome, h.criado_em, h.id`,
        [uAdmin],
      );
      const he = ex.historico
        .map((h) => ({
          nome: ex.contatos.find((c) => c.id === h.contato_id)!.nome,
          de: nomeDe(h.de_etapa_id),
          para: nomeDe(h.para_etapa_id),
          ator: h.ator,
          do_admin: h.membro_id === IDS.voce,
          rodada_id: null,
        }))
        .sort((x, y) => (x.nome! < y.nome! ? -1 : 1));
      expect(he, passo).toEqual(hb.map((r) => ({ ...r })));
    },
  };
}

describe("o exemplo igual ao banco: criar e arquivar etapas", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("o teto da tela é o do banco", async () => {
    const [r] = await t.sql("select public.etapas_teto_abertas() as n");
    expect(r.n).toBe(TETO_ETAPAS_ABERTAS);
  });

  it("criar até o teto: a mesma ordem, o mesmo rodízio de cor (pulando o tom de Ganho) e a mesma recusa", async () => {
    const d = await dois(t);
    await d.conferir("começo");
    for (let i = 1; i <= TETO_ETAPAS_ABERTAS - 4; i += 1) {
      const r = await d.criar(`Etapa ${i}`);
      expect(r.ok).toBe(true);
      await d.conferir(`depois da Etapa ${i}`);
    }
    expect(await d.criar("Uma a mais")).toEqual({ ok: false, erro: "limite_etapas" });
    await d.conferir("no teto");
  });

  it("nome vazio, longo, com acento no limite, cor escolhida e cor inválida", async () => {
    const d = await dois(t);
    expect(await d.criar("   ")).toEqual({ ok: false, erro: "nome_vazio" });
    expect(await d.criar("x".repeat(33))).toEqual({ ok: false, erro: "limite_tamanho" });
    expect((await d.criar("é".repeat(32))).ok).toBe(true);
    expect((await d.criar("  Proposta  ", "rosa")).ok).toBe(true);
    expect(await d.criar("Roxa", "roxo")).toEqual({ ok: false, erro: "cor_invalida" });
    await d.conferir("depois das criações");
  });

  it("com Ganho arquivado e abertas arquivadas no meio: a nova entra no mesmo lugar, as que não cabem andam, e a cor pula a de Perdido", async () => {
    const d = await dois(t);
    await d.cor("em_negociacao", "areia");
    expect((await d.arquivar("ganho")).ok).toBe(true);
    expect((await d.arquivar("em_negociacao")).ok).toBe(true);
    await d.conferir("arquivadas");
    expect((await d.criar("Depois do Ganho arquivado")).ok).toBe(true);
    await d.conferir("criada");
    await d.restaurar("em_negociacao");
    await d.restaurar("ganho");
    await d.conferir("restauradas");
    expect((await d.criar("Mais uma")).ok).toBe(true);
    await d.conferir("criada de novo");
  });

  it("com folga depois de Ganho (Perdido em 120): só andam as etapas que precisam", async () => {
    const d = await dois(t);
    await d.ordem("perdido", 120);
    expect((await d.criar("Proposta")).ok).toBe(true);
    await d.conferir("Ganho andou, Perdido ficou");
    expect((await d.criar("Contrato")).ok).toBe(true);
    await d.conferir("de novo");
  });

  it("arquivar com leads: os leads, o histórico (ator sistema, com quem arquivou) e a contagem iguais", async () => {
    const d = await dois(t);
    await d.leads("em_qualificacao", ["Ana", "Bia", "Caio"]);
    await d.leads("ganho", ["Davi"]);
    expect(await d.arquivar("em_qualificacao")).toEqual({ ok: false, erro: "etapa_com_leads" });
    expect(await d.arquivar("em_qualificacao", "em_qualificacao")).toEqual({ ok: false, erro: "destino_invalido" });
    expect(await d.arquivar("em_qualificacao", "ganho")).toEqual({ ok: false, erro: "destino_invalido" });
    expect(await d.arquivar("em_qualificacao", "?")).toEqual({ ok: false, erro: "destino_invalido" });
    expect((await d.arquivar("em_negociacao")).ok).toBe(true);
    expect(await d.arquivar("em_qualificacao", "em_negociacao")).toEqual({ ok: false, erro: "destino_invalido" });
    expect(await d.arquivar("em_qualificacao", "qualificado")).toEqual({ ok: true, movidos: 3 });
    await d.conferir("arquivada com leads");
    await d.conferirLeads("os leads em Qualificado");
    // já arquivada: ok, 0
    expect(await d.arquivar("em_qualificacao", "qualificado")).toEqual({ ok: true, movidos: 0 });
    // Ganho com lead: não há outra de ganho
    expect(await d.arquivar("ganho", "perdido")).toEqual({ ok: false, erro: "destino_invalido" });
    // a última aberta, sem leads: sem_etapa_de_entrada; com leads, não há destino
    expect((await d.arquivar("novo")).ok).toBe(true);
    await d.leads("qualificado", ["Eva"]);
    expect(await d.arquivar("qualificado", "novo")).toEqual({ ok: false, erro: "destino_invalido" });
    await d.conferir("no fim");
    await d.conferirLeads("no fim");
  });

  it("restaurar no teto: a mesma recusa, e a arquivada continua arquivada", async () => {
    const d = await dois(t);
    expect((await d.arquivar("em_negociacao")).ok).toBe(true);
    for (let i = 1; i <= TETO_ETAPAS_ABERTAS - 3; i += 1) expect((await d.criar(`E${i}`)).ok).toBe(true);
    expect(await d.restaurar("em_negociacao")).toEqual({ ok: false, erro: "limite_etapas" });
    await d.conferir("restaurar recusado");
    expect((await d.arquivar("E1")).ok).toBe(true);
    expect((await d.restaurar("em_negociacao")).ok).toBe(true);
    await d.conferir("restaurada com vaga");
  });
});
