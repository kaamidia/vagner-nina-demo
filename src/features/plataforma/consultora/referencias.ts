// A conferência e a expansão das referências da resposta da Nina consultora (spec,
// decisão 19 e seção 7). O modelo nunca escreve número: ele cita `{{m:<chamada>.<chave>}}` (uma
// métrica) ou `{{t:<chamada>.<campo>}}` (um texto do Contexto), e o servidor escreve o valor e o
// rótulo ("12 leads novos"). O período, a frase do modelo diz; o servidor só o põe entre parênteses
// quando a mesma métrica de chamadas com períodos diferentes aparece na resposta, para desambiguar.
// Puro.
//
// Reprova (a resposta vira a frase segura, com os botões das ferramentas usadas):
// - referência a chamada que não existe nesta pergunta, a chave que a chamada não devolveu, ou sem
//   chamada (`{{m:resumo_periodo.leads_novos}}`);
// - fora das referências e dos marcadores `[[tela:…]]`: algarismo, número por extenso ("zero",
//   "dois" a "noventa", "cem"…, "ninguém", "por cento") e quantificador antes de coisa contável
//   ("um único lead", "nenhuma conversa", "uma falha"), pela lista fechada do catálogo.
//
// O marcador de tela no meio da frase ("no [[tela:chat]]") vira o nome da tela no texto, além do
// botão (ensaio de 30/11/2026: sem o nome, a frase ficava com o "no" solto). O nome que o servidor
// põe não passa pela conferência (fica marcado até o fim).
//
// Nina v1 (01/12/2026): a reprovação diz o trecho que reprovou, e a resposta que passa diz se o
// modelo escreveu de novo, colado à referência, o nome do que ela conta ("0 leads novos leads").
// As duas coisas só servem para a 2ª tentativa (consultora.server.ts): este arquivo nunca reescreve
// o texto do modelo nem mexe em número (decisão 22).

import { AREAS } from "../areas";
import {
  defDaMetrica,
  normalizar,
  SUBSTANTIVOS_CONTAVEIS,
  type NomeFerramenta,
  type Substantivo,
} from "./catalogo";

/** Uma métrica devolvida por uma chamada: o valor já formatado e o que vem depois dele. */
export interface MetricaChamada {
  valor: string;
  rotulo: string;
}

/** O que o servidor guarda de cada chamada de ferramenta desta pergunta. */
export interface ChamadaRegistrada {
  id: string;
  ferramenta: NomeFerramenta;
  /** O rótulo do período desta chamada ("hoje", "últimos 7 dias"); nulo sem período. */
  periodo: string | null;
  metricas: Readonly<Record<string, MetricaChamada>>;
  textos: Readonly<Record<string, string>>;
}

export type MotivoReprovacao =
  "referencia_desconhecida" | "algarismo" | "numero_por_extenso" | "quantificador" | "vazia";

/**
 * O nome do que a referência conta, escrito de novo pelo modelo colado a ela ("{{m:c1.leads_novos}}
 * leads", "leads novos: {{m:c1.leads_novos}}"). Só marca: o texto não muda.
 */
export interface NomeRepetido {
  /** A referência como o modelo a escreveu. */
  referencia: string;
  /** As palavras do modelo que repetem o nome. */
  palavras: string;
  lado: "antes" | "depois";
}

export type Conferencia =
  | { ok: true; texto: string; telas: string[]; nomeRepetido?: NomeRepetido }
  | {
      ok: false;
      motivo: MotivoReprovacao;
      telas: string[];
      /**
       * O trecho do texto do modelo que reprovou, para a mensagem da 2ª tentativa: as palavras do
       * número por extenso ou do quantificador (sem acento) ou a referência desconhecida (até 80
       * letras). Nunca o algarismo.
       */
      trecho?: string;
    };

/** O tamanho máximo do trecho de uma referência desconhecida. */
export const MAX_TRECHO = 80;

/** Números por extenso, sempre (normalizados). "um" e "uma" ficam: são artigo. */
export const NUMEROS_POR_EXTENSO: ReadonlySet<string> = new Set([
  "zero",
  "dois",
  "duas",
  "tres",
  "quatro",
  "cinco",
  "seis",
  "sete",
  "oito",
  "nove",
  "dez",
  "onze",
  "doze",
  "treze",
  "catorze",
  "quatorze",
  "quinze",
  "dezesseis",
  "dezasseis",
  "dezessete",
  "dezoito",
  "dezenove",
  "vinte",
  "trinta",
  "quarenta",
  "cinquenta",
  "sessenta",
  "setenta",
  "oitenta",
  "noventa",
  "cem",
  "cento",
  "duzentos",
  "duzentas",
  "trezentos",
  "trezentas",
  "quatrocentos",
  "quatrocentas",
  "quinhentos",
  "quinhentas",
  "seiscentos",
  "seiscentas",
  "setecentos",
  "setecentas",
  "oitocentos",
  "oitocentas",
  "novecentos",
  "novecentas",
  "mil",
  "milhao",
  "milhoes",
  "bilhao",
  "bilhoes",
  "dezena",
  "dezenas",
  "centena",
  "centenas",
  "duzia",
  "duzias",
  "metade",
  "dobro",
  "triplo",
  "ambos",
  "ambas",
  "ninguem",
]);

/** Os quantificadores que só reprovam antes de coisa contável. */
export const QUANTIFICADORES: ReadonlySet<string> = new Set([
  "um",
  "uma",
  "num",
  "numa",
  "nenhum",
  "nenhuma",
  "unico",
  "unica",
]);

/** A palavra que pode ficar entre o quantificador e a coisa ("um único lead", "uma só conversa"). */
const ENTRE: ReadonlySet<string> = new Set(["unico", "unica", "so", "novo", "nova"]);

/** A palavra que fica no lugar de cada referência, para a leitura palavra por palavra. */
const NO_LUGAR = " referenciax ";

const RE_REFERENCIA = /\{\{\s*([mt])\s*:\s*([^}]*?)\s*\}\}/g;
const RE_TELA = /\[\[\s*tela\s*:\s*([a-z_]+)\s*\]\]/gi;
const RE_ID = /^(c[0-9]+)\.([a-z0-9_.]+)$/;

/**
 * As palavras que pedem um nome depois (as preposições, os artigos, "e" e "ou"): o marcador logo
 * depois de uma delas está no meio da frase ("Veja no [[tela:dashboard]]"). Normalizadas.
 */
const PEDEM_NOME: ReadonlySet<string> = new Set([
  "a",
  "o",
  "as",
  "os",
  "ao",
  "aos",
  "no",
  "na",
  "nos",
  "nas",
  "do",
  "da",
  "dos",
  "das",
  "pelo",
  "pela",
  "pelos",
  "pelas",
  "em",
  "de",
  "para",
  "pra",
  "pro",
  "por",
  "com",
  "ate",
  "sem",
  "sobre",
  "entre",
  "num",
  "numa",
  "via",
  "e",
  "ou",
]);

/**
 * Tira os marcadores `[[tela:…]]` e devolve as telas pedidas, na ordem. O marcador no meio da frase,
 * logo depois de uma palavra que pede nome ("no [[tela:dashboard]]"), vira o nome da tela ("no
 * Dashboard"), além do botão: sem ele, a frase ficava com o "no" solto (ensaio de 30/11/2026). Nos
 * outros lugares (no fim, depois do ponto, depois de outro marcador) e com id que não é tela, o
 * marcador só sai do texto, como antes.
 */
// O nome da tela que o servidor põe no texto fica marcado (um caractere de uso privado com o índice)
// até depois da conferência: o "num Contatos" do servidor não pode reprovar como quantificador.
const MARCA_TELA = /\uE010(\d+)\uE011/g;

function extrairTelasMarcadas(texto: string): { texto: string; telas: string[]; nomes: string[] } {
  const telas: string[] = [];
  const nomes: string[] = [];
  const limpo = texto.replace(RE_TELA, (m: string, id: string, pos: number, todo: string) => {
    const tela = id.toLowerCase();
    telas.push(tela);
    const nome = AREAS.find((a) => a.id === tela)?.nome;
    const antes = todo.slice(0, pos);
    const depois = todo.slice(pos + m.length);
    const anterior = /([\p{L}\p{M}]+)[ \t]*$/u.exec(antes)?.[1];
    if (!nome || !anterior || !PEDEM_NOME.has(normalizar(anterior))) return " ";
    // o modelo já escreveu o nome inteiro logo depois do marcador ("no [[tela:dashboard]] Dashboard"):
    // fica o dele. A comparação é por palavra inteira ("chats" não é "Chat")
    const doNome = normalizar(nome).split(/\s+/);
    const proximas = /^[ \t]*\p{L}/u.test(depois)
      ? (normalizar(depois).match(/[\p{L}\p{M}]+/gu) ?? []).slice(0, doNome.length)
      : [];
    if (proximas.join(" ") === doNome.join(" ")) return " ";
    nomes.push(nome);
    const marca = `\uE010${nomes.length - 1}\uE011`;
    // a palavra colada depois do marcador não gruda no nome ("em [[tela:kanban]]e" vira "em Kanban e")
    const fim = /^[\p{L}\p{N}]/u.test(depois) ? " " : "";
    return (/[ \t]$/.test(antes) ? marca : ` ${marca}`) + fim;
  });
  return { texto: limpo, telas, nomes };
}

const comNomes = (texto: string, nomes: readonly string[]) =>
  texto.replace(MARCA_TELA, (_m, i: string) => nomes[Number(i)] ?? "");

export function extrairTelas(texto: string): { texto: string; telas: string[] } {
  const r = extrairTelasMarcadas(texto);
  return { texto: comNomes(r.texto, r.nomes), telas: r.telas };
}

type MotivoDoTexto = Exclude<MotivoReprovacao, "referencia_desconhecida" | "vazia">;

/**
 * O que o texto fora das referências afirma de número (nulo = nada), com o trecho: as palavras
 * normalizadas que reprovaram (nulo no algarismo, que não volta ao modelo).
 */
export function acharNumeroSolto(
  texto: string,
): { motivo: MotivoDoTexto; trecho: string | null } | null {
  // qualquer número do Unicode, não só o ASCII: os algarismos de outras escritas e os de largura
  // total (\p{Nd}), os numerais romanos de um caractere (\p{Nl}), as frações e os sobrescritos (\p{No})
  if (/\p{N}/u.test(texto)) return { motivo: "algarismo", trecho: null };
  const palavras = normalizar(texto).match(/[a-z]+/g) ?? [];
  for (let i = 0; i < palavras.length; i += 1) {
    const w = palavras[i]!;
    if (NUMEROS_POR_EXTENSO.has(w)) return { motivo: "numero_por_extenso", trecho: w };
    if (w === "por" && palavras[i + 1] === "cento")
      return { motivo: "numero_por_extenso", trecho: "por cento" };
    if (!QUANTIFICADORES.has(w)) continue;
    const a = palavras[i + 1];
    const b = palavras[i + 2];
    if (a && SUBSTANTIVOS_CONTAVEIS.has(a)) return { motivo: "quantificador", trecho: `${w} ${a}` };
    if (a && ENTRE.has(a) && b && SUBSTANTIVOS_CONTAVEIS.has(b))
      return { motivo: "quantificador", trecho: `${w} ${a} ${b}` };
  }
  return null;
}

/** O que o texto fora das referências afirma de número (nulo = nada). */
export function numeroSolto(texto: string): MotivoDoTexto | null {
  return acharNumeroSolto(texto)?.motivo ?? null;
}

// ---------------------------------------------------------------------------
// o nome repetido (seção 7, passo 4): só acha, nunca troca
// ---------------------------------------------------------------------------

/** As palavras (letras) coladas, separadas só por espaço ou tab: vírgula, ponto, quebra de linha cortam. */
const PALAVRAS_COLADAS = "[\\p{L}\\p{M}]+(?:[ \\t]+[\\p{L}\\p{M}]+)*";
const RE_DEPOIS = new RegExp(`^[ \\t]*(${PALAVRAS_COLADAS})`, "u");
const RE_ANTES = new RegExp(`(${PALAVRAS_COLADAS})[ \\t]*:[ \\t]*$`, "u");
/** Quanto do texto em volta da referência se lê (só as palavras coladas importam). */
const JANELA = 200;

/** Cada palavra original e a forma normalizada dela (só a-z; a palavra sem letra a-z sai). */
function palavrasDe(trecho: string): { original: string; norma: string }[] {
  return trecho
    .split(/[ \t]+/)
    .map((original) => ({
      original,
      norma: (normalizar(original).match(/[a-z]+/g) ?? []).join(""),
    }))
    .filter((p) => p.norma);
}

function formasDe(s: Substantivo | undefined): Set<string> {
  if (!s) return new Set();
  const lista = [s, ...(s.sinonimos ?? [])];
  return new Set(lista.flatMap((x) => [normalizar(x.singular), normalizar(x.plural)]));
}

const comeca = (ws: readonly string[], prefixo: readonly string[]) =>
  prefixo.length > 0 && prefixo.every((p, i) => ws[i] === p);

/** O "e" ou "ou" que pode abrir o rótulo antes dos dois-pontos ("… e enviadas: …"). */
const LIGA: ReadonlySet<string> = new Set(["e", "ou"]);
/** Artigos e preposições: o rótulo antes dos dois-pontos precisa de ao menos uma palavra fora daqui. */
const VAZIAS: ReadonlySet<string> = new Set([
  "a",
  "o",
  "as",
  "os",
  "de",
  "da",
  "do",
  "das",
  "dos",
  "em",
  "no",
  "na",
  "nos",
  "nas",
  "com",
  "por",
  "para",
  "sem",
  "que",
  "ate",
  "e",
  "ou",
]);

/**
 * Se o modelo escreveu de novo, colado à referência de métrica, o nome do que ela conta. Com S = o
 * substantivo do catálogo (singular, plural, sinônimos) e R = as palavras do rótulo desta chamada:
 * - depois: a 1ª palavra em S; o começo de R (as 3 primeiras, ou todas); ou, com R começando por uma
 *   palavra de S, as 2 seguintes de R (ou a única);
 * - antes, só com dois-pontos no meio: o rótulo do modelo antes dos dois-pontos (as palavras coladas,
 *   sem um "e" ou "ou" no começo) é feito só de palavras de S e de R, com ao menos uma que não é
 *   artigo nem preposição ("leads novos:", "Conversas com a Nina:", "e enviadas:"). Uma introdução de
 *   assunto ("Sobre as conversas:", "Para acompanhar os leads:") não conta (rodada 1 do Sol, S5).
 */
function nomeRepetidoEm(
  texto: string,
  chamadas: ReadonlyMap<string, ChamadaRegistrada>,
): NomeRepetido | undefined {
  for (const m of texto.matchAll(RE_REFERENCIA)) {
    if (m[1] !== "m") continue;
    const casou = RE_ID.exec(m[2]!.trim());
    const chamada = casou ? chamadas.get(casou[1]!) : undefined;
    const chave = casou?.[2];
    if (!chamada || !chave || !Object.hasOwn(chamada.metricas, chave)) continue;
    const s = formasDe(defDaMetrica(chamada.ferramenta, chave)?.substantivo);
    const r = normalizar(chamada.metricas[chave]!.rotulo).match(/[a-z]+/g) ?? [];
    const inicio = r.slice(0, 3);
    // o resto do rótulo depois do substantivo ("leads novos" → "novos")
    const resto = r.length > 1 && s.has(r[0]!) ? r.slice(1, 3) : [];
    const pos = m.index!;
    const antes = RE_ANTES.exec(texto.slice(Math.max(0, pos - JANELA), pos))?.[1];
    if (antes) {
      let ps = palavrasDe(antes);
      if (ps.length > 1 && LIGA.has(ps[0]!.norma)) ps = ps.slice(1);
      const doNome = new Set([...s, ...r]);
      if (
        ps.length > 0 &&
        ps.every((p) => doNome.has(p.norma)) &&
        ps.some((p) => !VAZIAS.has(p.norma))
      )
        return { referencia: m[0], palavras: ps.map((p) => p.original).join(" "), lado: "antes" };
    }
    const fim = pos + m[0].length;
    const depois = RE_DEPOIS.exec(texto.slice(fim, fim + JANELA))?.[1];
    if (depois) {
      const ps = palavrasDe(depois);
      const ws = ps.map((p) => p.norma);
      const n = s.has(ws[0]!)
        ? 1
        : comeca(ws, inicio)
          ? inicio.length
          : comeca(ws, resto)
            ? resto.length
            : 0;
      if (n > 0)
        return {
          referencia: m[0],
          palavras: ps
            .slice(0, n)
            .map((p) => p.original)
            .join(" "),
          lado: "depois",
        };
    }
  }
  return undefined;
}

/**
 * Confere a resposta do modelo e, se passar, escreve os valores: o número com a unidade ("12 leads
 * novos"). O período entre parênteses só vai quando a mesma métrica aparece de chamadas com períodos
 * diferentes ("12 leads novos (hoje), contra 9 leads novos (ontem)"). Os textos vão entre aspas.
 */
export function conferirResposta(
  bruto: string,
  chamadas: ReadonlyMap<string, ChamadaRegistrada>,
): Conferencia {
  const { texto, telas, nomes } = extrairTelasMarcadas(bruto);
  // 1. as referências: todas têm de ser desta pergunta
  let desconhecida = false;
  let trecho: string | undefined;
  const semRefs = texto.replace(RE_REFERENCIA, (bruta: string, tipo: string, id: string) => {
    const casou = RE_ID.exec(id.trim());
    const chamada = casou ? chamadas.get(casou[1]!) : undefined;
    const chave = casou?.[2];
    const existe =
      !!chamada &&
      !!chave &&
      // só a chave própria do mapa: nada herdado ("constructor", "toString"…)
      (tipo === "m"
        ? Object.hasOwn(chamada.metricas, chave)
        : Object.hasOwn(chamada.textos, chave));
    if (!existe && !desconhecida) trecho = bruta.slice(0, MAX_TRECHO);
    if (!existe) desconhecida = true;
    return NO_LUGAR;
  });
  if (desconhecida || /\{\{|\}\}/.test(semRefs))
    return {
      ok: false,
      motivo: "referencia_desconhecida",
      telas,
      ...(trecho ? { trecho } : {}),
    };
  // 2. o resto do texto
  // (o nome de tela que o servidor pôs não passa por ela: no lugar dele, o mesmo marcador neutro)
  const solto = acharNumeroSolto(semRefs.replace(MARCA_TELA, NO_LUGAR));
  if (solto)
    return {
      ok: false,
      motivo: solto.motivo,
      telas,
      ...(solto.trecho ? { trecho: solto.trecho } : {}),
    };
  // 3. a expansão: o período só desambigua a mesma métrica citada de períodos diferentes
  const periodosDaMetrica = new Map<string, Set<string>>();
  for (const [, tipo, id] of texto.matchAll(RE_REFERENCIA)) {
    if (tipo !== "m") continue;
    const [, idChamada, chave] = RE_ID.exec(id!.trim())!;
    const chamada = chamadas.get(idChamada!)!;
    const k = `${chamada.ferramenta}.${chave}`;
    const s = periodosDaMetrica.get(k) ?? new Set<string>();
    s.add(chamada.periodo ?? "");
    periodosDaMetrica.set(k, s);
  }
  const expandido = texto.replace(RE_REFERENCIA, (_m, tipo: string, id: string) => {
    const [, idChamada, chave] = RE_ID.exec(id.trim())!;
    const chamada = chamadas.get(idChamada!)!;
    if (tipo === "t") return `“${chamada.textos[chave!]}”`;
    const m = chamada.metricas[chave!]!;
    const saida = [m.valor, m.rotulo].filter(Boolean).join(" ");
    const ambigua = (periodosDaMetrica.get(`${chamada.ferramenta}.${chave}`)?.size ?? 0) > 1;
    return ambigua && chamada.periodo ? `${saida} (${chamada.periodo})` : saida;
  });
  const final = expandido
    .replace(/[ \t]+/g, " ")
    .replace(/ +([,.;:!?)])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!final) return { ok: false, motivo: "vazia", telas };
  // 4. o nome repetido: só a marca, para a 2ª tentativa; o texto fica como está
  const nomeRepetido = nomeRepetidoEm(texto, chamadas);
  return {
    ok: true,
    texto: comNomes(final, nomes),
    telas,
    ...(nomeRepetido ? { nomeRepetido } : {}),
  };
}

/** A frase segura, quando a resposta é reprovada. */
export const FRASE_SEGURA =
  "Não consegui montar a resposta com os números conferidos. Eles estão nas telas abaixo.";
