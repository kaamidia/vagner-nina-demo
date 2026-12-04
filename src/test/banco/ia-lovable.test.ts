// @vitest-environment node
// A IA do Lovable no banco (spec): o envio 1 (nina_ia_lovable_1, base 0073: o
// valor lovable no enum ia_provedor) e o envio 2 (nina_ia_lovable_2: as regras da linha da IA do
// Lovable em ia_chaves, os preços e a preparar_copia com eles). O envio 2 fica fora do repositório
// até o agente do Lovable aplicar (.claude/sql-pendente/): os testes dele pulam, salvo com o arquivo
// em NINA_SQL_EXTRA ou já copiado para a base.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { describe, it } from "vitest";

import {
  arquivosBase,
  arquivosExtra,
  arquivosMigrations,
  montarBase,
  TEMPO_TESTE,
  temValorEnum,
  usarBanco,
  type Banco,
} from "./montar";

const base = await montarBase();
const todos = [...(await arquivosMigrations()), ...arquivosExtra()];
const ARQ_1 = todos.find((a) => basename(a).includes("nina_ia_lovable_1"));
const ARQ_2 = todos.find((a) => basename(a).includes("nina_ia_lovable_2"));

// a base sem os dois envios (para provar a trava): corta pelo nome do 1º, que já está na base
const nome1 = ARQ_1 && (await arquivosBase()).includes(ARQ_1) ? basename(ARQ_1) : null;
const baseSem =
  ARQ_2 && nome1
    ? await montarBase({ semExtra: true, filtroMigrations: (nome: string) => nome < nome1 })
    : null;

const CHAVE_CIFRADA = "v1:YWJj:ZGVm";

async function inserirChave(t: Banco, campos: Record<string, unknown>) {
  const nomes = Object.keys(campos);
  return t.sql(
    `insert into public.ia_chaves (${nomes.join(", ")}) values (${nomes.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(campos),
  );
}

describe("banco: IA do Lovable, o envio 1 (o valor no enum)", () => {
  it("o valor lovable está no ia_provedor da base", () => {
    if (!ARQ_1) throw new Error("o nina_ia_lovable_1 tem de estar na base (0073)");
    if (!temValorEnum(base, "ia_provedor", "lovable")) throw new Error("a base montada não tem o valor lovable");
  });
});

describe.skipIf(!ARQ_2)("banco: IA do Lovable, o texto do envio 2", () => {
  it("o código só em ASCII (acento só em comentário), sem escape nem BEGIN/COMMIT", async () => {
    const bruto = await readFile(ARQ_2!, "utf8");
    const codigo = bruto
      .split("\n")
      .map((l) => l.replace(/--.*$/, ""))
      .join("\n");
    const fora = [...codigo].filter((c) => c.charCodeAt(0) > 0x7e || (c.charCodeAt(0) < 0x20 && c !== "\n"));
    if (fora.length) throw new Error(`caracteres fora do ASCII no código: ${JSON.stringify(fora.slice(0, 5))}`);
    if (/\\u|\\x|\\U/.test(bruto)) throw new Error("escape \\u ou \\x no texto");
    if (/^\s*(begin|commit)\s*;/im.test(codigo)) throw new Error("BEGIN/COMMIT no envio");
  });
});

describe.skipIf(!ARQ_2 || !base.aplicados.some((a) => a.includes("nina_ia_lovable_2")))(
  "banco: IA do Lovable, o envio 2 aplicado",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("a linha da IA do Lovable: no cérebro e na escuta, nunca na voz, e sempre sem chave guardada", async () => {
      await inserirChave(t, { finalidade: "resposta", provedor: "lovable", modelo: "anthropic/claude-haiku-5-5" });
      await t.sql("delete from public.ia_chaves");
      await inserirChave(t, { finalidade: "transcricao", provedor: "lovable", modelo: "openai/gpt-transcribe" });
      await t.sql("delete from public.ia_chaves");
      await t.erro(inserirChave(t, { finalidade: "voz", provedor: "lovable", modelo: "" }), "23514");
      for (const extra of [{ chave_cifrada: CHAVE_CIFRADA }, { ultimos4: "ABCD" }, { workspace_id: "wrkspc_1" }]) {
        await t.erro(
          inserirChave(t, { finalidade: "resposta", provedor: "lovable", modelo: "anthropic/claude-haiku-5-5", ...extra }),
          "ia_chaves_lovable_sem_chave",
        );
      }
      // a troca de uma chave própria para a IA do Lovable apaga a chave na mesma escrita (gravarChaveIA)
      await inserirChave(t, {
        finalidade: "resposta",
        provedor: "anthropic",
        modelo: "claude-haiku-5-5",
        chave_cifrada: CHAVE_CIFRADA,
        ultimos4: "ABCD",
        workspace_id: "wrkspc_1",
      });
      await t.erro(t.sql("update public.ia_chaves set provedor = 'lovable'"), "ia_chaves_lovable_sem_chave");
      await t.sql(
        "update public.ia_chaves set provedor = 'lovable', modelo = 'openai/gpt-6-luna', chave_cifrada = null, ultimos4 = null, workspace_id = null",
      );
      // os outros provedores seguem como antes
      await t.sql("delete from public.ia_chaves");
      await inserirChave(t, { finalidade: "resposta", provedor: "openai", modelo: "gpt-6-luna", chave_cifrada: CHAVE_CIFRADA, ultimos4: "WXYZ" });
    });

    it("os 6 preços da IA do Lovable, com o preço do fabricante", async () => {
      const linhas = await t.sql(
        `select modelo, a_partir_de_tokens as faixa, entrada::text, cache_leitura::text as cl, cache_escrita::text as ce,
                saida::text, audio_por_minuto::text as audio, vigente_desde::text as desde
           from public.ia_precos where provedor = 'lovable' order by modelo, a_partir_de_tokens`,
      );
      t.igual(linhas, [
        { modelo: "anthropic/claude-haiku-5-5", faixa: 0, entrada: "0.10", cl: "0.01", ce: "0.125", saida: "0.50", audio: null, desde: "2026-11-30" },
        { modelo: "anthropic/claude-haiku-5-5", faixa: 100001, entrada: "0.50", cl: null, ce: null, saida: "2.50", audio: null, desde: "2026-11-30" },
        { modelo: "anthropic/claude-sonnet-5-5", faixa: 0, entrada: "2", cl: "0.10", ce: "2.50", saida: "10", audio: null, desde: "2026-11-30" },
        { modelo: "openai/gpt-6-luna", faixa: 0, entrada: "0.10", cl: "0.01", ce: "0.125", saida: "0.50", audio: null, desde: "2026-11-30" },
        { modelo: "openai/gpt-6-luna", faixa: 272001, entrada: null, cl: null, ce: null, saida: null, audio: null, desde: "2026-11-30" },
        { modelo: "openai/gpt-transcribe", faixa: 0, entrada: null, cl: null, ce: null, saida: null, audio: "0.0045", desde: "2026-11-30" },
      ]);
    });

    it("roda de novo sem erro e sem duplicar", async () => {
      await t.aplicar(ARQ_2!);
      const [{ n }] = await t.sql("select count(*)::int as n from public.ia_precos where provedor = 'lovable'");
      t.igual(n, 6);
    });

    it("a preparar_copia: só o service_role executa, e os nomes das etapas (montados com chr) são os da 0001", async () => {
      const [g] = await t.sql(
        `select has_function_privilege('service_role', 'public.preparar_copia()', 'execute') as sr,
                has_function_privilege('authenticated', 'public.preparar_copia()', 'execute') as auth,
                has_function_privilege('anon', 'public.preparar_copia()', 'execute') as anon`,
      );
      t.igual(g, { sr: true, auth: false, anon: false });
      await t.sql("truncate table public.etapas cascade");
      await t.sql("update public.motor set preparada_em = null where id");
      await t.como("service_role", null, (q) => q("select public.preparar_copia()", []));
      const nomes = (await t.sql("select nome from public.etapas order by ordem")).map((l) => l.nome);
      t.igual(nomes, ["Novo", "Em qualificação", "Qualificado", "Em negociação", "Ganho", "Perdido"]);
    });

    it("a trava: com a preparar_copia recriada por outra entrega, o envio para", async () => {
      await t.sql(`
        create or replace function public.preparar_copia() returns text language plpgsql security definer
        set search_path = '' as $f$ begin return 'outra'; end; $f$;
      `);
      await t.erro(t.aplicar(ARQ_2!), "funcao_mudou_antes_da_ia_lovable");
    });
  },
);

describe.skipIf(!baseSem)("banco: IA do Lovable, a trava do envio 2 sem o envio 1", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(baseSem!);

  it("sem o valor lovable no enum, o envio 2 para com o erro claro; com o envio 1 antes, passa", async () => {
    if (temValorEnum(baseSem!, "ia_provedor", "lovable")) throw new Error("a base de prova não podia ter o valor");
    await t.erro(t.aplicar(ARQ_2!), "falta_nina_ia_lovable_1");
    const [{ n }] = await t.sql("select count(*)::int as n from public.ia_precos where provedor::text = 'lovable'");
    t.igual(n, 0, "nada gravado");
    await t.aplicar(ARQ_1!);
    await t.aplicar(ARQ_2!);
    const [{ m }] = await t.sql("select count(*)::int as m from public.ia_precos where provedor = 'lovable'");
    t.igual(m, 6);
  });
});
