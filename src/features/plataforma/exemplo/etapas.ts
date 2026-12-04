import type { Etapa, HistoricoEtapa } from "./tipos";

// As regras de criar e arquivar etapas (spec), as mesmas da
// criar_etapa e da arquivar_etapa do banco (base 0074). O reducer do modo exemplo e a caixa
// "Editar etapas" usam as duas: a caixa decide o que mostrar, o reducer faz o que o banco faria.

/**
 * O teto de etapas abertas não arquivadas (`etapas_teto_abertas()` no banco). Ganho, Perdido e as
 * arquivadas não contam.
 */
export const TETO_ETAPAS_ABERTAS = 10;

export type IdCorEtapa = "cinza" | "azul" | "menta" | "rosa" | "areia";

/** Os 5 ids de cor do banco, na ordem do rodízio da etapa nova (o mesmo array da criar_etapa). */
export const IDS_COR_ETAPA: readonly IdCorEtapa[] = ["cinza", "azul", "menta", "rosa", "areia"];

/** A cor de cada etapa quando o banco ainda não tem uma (`cor` nula): a do protótipo. */
const COR_PADRAO: Readonly<Record<string, IdCorEtapa>> = {
  novo: "cinza",
  em_qualificacao: "azul",
  qualificado: "menta",
  em_negociacao: "rosa",
  ganho: "menta",
  perdido: "cinza",
};

export function ehIdCorEtapa(valor: unknown): valor is IdCorEtapa {
  return typeof valor === "string" && (IDS_COR_ETAPA as readonly string[]).includes(valor);
}

/** A cor que a tela mostra: a gravada, se for uma das 5; senão a do protótipo pela chave; senão cinza. */
export function idCorDaEtapa(etapa: Pick<Etapa, "cor" | "chave">): IdCorEtapa {
  if (ehIdCorEtapa(etapa.cor)) return etapa.cor;
  return (etapa.chave && COR_PADRAO[etapa.chave]) || "cinza";
}

/**
 * As etapas na ordem do quadro: pela `ordem`; no empate, a ordem da lista (no banco, `criado_em` e
 * `id`; a etapa nova entra no fim da lista, como a mais recente). Arquivadas inclusive.
 */
export function naOrdemDoQuadro<T extends Pick<Etapa, "ordem">>(etapas: readonly T[]): T[] {
  return etapas
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.ordem - b.e.ordem || a.i - b.i)
    .map((x) => x.e);
}

/** Quantas etapas abertas não arquivadas há (as que contam para o teto). */
export function abertasAtivas(etapas: readonly Pick<Etapa, "tipo" | "arquivada">[]): number {
  return etapas.filter((e) => e.tipo === "aberta" && !e.arquivada).length;
}

export interface PlanoNovaEtapa {
  ordem: number;
  /** As etapas que andam para abrir espaço (id → ordem nova); vazia quando cabe. */
  andam: ReadonlyMap<string, number>;
  cor: IdCorEtapa;
}

/**
 * Onde a etapa nova entra e com que cor, com a mesma conta da criar_etapa:
 * - logo antes da 1ª etapa de outro tipo (Ganho) que vem depois da última aberta ativa, arquivada ou
 *   não, e depois de toda etapa que vem antes dela; a ordem é a maior antes dela + 10;
 * - se não couber, dali em diante cada etapa anda para 10 depois da anterior, só enquanto precisar;
 * - sem cor, o tom seguinte ao da última aberta ativa no rodízio, pulando um se der o tom da coluna
 *   que aparece depois da nova (a 1ª ativa de outro tipo: Ganho ou, com ele arquivado, Perdido).
 */
export function planoDaNovaEtapa(
  etapas: readonly Etapa[],
  cor?: IdCorEtapa | null | undefined,
): PlanoNovaEtapa {
  const ordem = naOrdemDoQuadro(etapas);
  let iUlt = -1;
  ordem.forEach((e, i) => {
    if (e.tipo === "aberta" && !e.arquivada) iUlt = i;
  });
  const ult = iUlt >= 0 ? ordem[iUlt] : undefined;
  const iProx = ordem.findIndex((e, i) => e.tipo !== "aberta" && i > iUlt);
  const antes = (iProx >= 0 ? ordem.slice(0, iProx) : ordem).map((e) => e.ordem);
  const nova = (antes.length ? Math.max(...antes) : 0) + 10;

  const andam = new Map<string, number>();
  if (iProx >= 0 && ordem[iProx]!.ordem <= nova) {
    let atual = nova;
    for (const e of ordem.slice(iProx)) {
      if (e.ordem > atual) break;
      atual += 10;
      andam.set(e.id, atual);
    }
  }

  let escolhida: IdCorEtapa;
  if (cor) {
    escolhida = cor;
  } else {
    const n = IDS_COR_ETAPA.length;
    let i = (IDS_COR_ETAPA.indexOf(ult ? idCorDaEtapa(ult) : "cinza") + 1) % n;
    const vizinha = ordem.find((e) => e.tipo !== "aberta" && !e.arquivada);
    if (vizinha && IDS_COR_ETAPA[i] === idCorDaEtapa(vizinha)) i = (i + 1) % n;
    escolhida = IDS_COR_ETAPA[i]!;
  }
  return { ordem: nova, andam, cor: escolhida };
}

/**
 * Para onde os leads de uma etapa podem ir ao arquivá-la: as outras etapas não arquivadas do mesmo
 * tipo (aberta com aberta, Ganho com Ganho), na ordem do quadro. Vazia: não há destino (a única
 * aberta, ou Ganho e Perdido sem outra do mesmo tipo).
 */
export function destinosAoArquivar(etapas: readonly Etapa[], etapa: Pick<Etapa, "id" | "tipo">): Etapa[] {
  return naOrdemDoQuadro(etapas).filter((e) => e.id !== etapa.id && !e.arquivada && e.tipo === etapa.tipo);
}

/**
 * O movimento que o arquivamento de uma etapa fez (arquivar_etapa): ator `sistema`, com a etapa de
 * origem e o membro que arquivou. A chegada do lead, também do sistema, não tem origem nem membro.
 */
export function ehMovimentoDeArquivamento(h: Pick<HistoricoEtapa, "ator" | "de_etapa_id" | "membro_id">): boolean {
  return h.ator === "sistema" && !!h.de_etapa_id && !!h.membro_id;
}

/**
 * O movimento entra na linha do tempo da conversa? A chegada pelo sistema não (já está no começo da
 * conversa); o do arquivamento sim: o lead mudou de etapa sem ninguém mexer nele, e a equipe precisa
 * ver por quê.
 */
export function entraNaLinhaDoTempo(h: Pick<HistoricoEtapa, "ator" | "de_etapa_id" | "membro_id">): boolean {
  return h.ator !== "sistema" || ehMovimentoDeArquivamento(h);
}

/**
 * Como a tela conta o movimento do arquivamento: "quando Em qualificação foi arquivada, por Marina".
 * `quem` vem de `nomeDoMembro` ("Você", "Marina" ou "Alguém da equipe").
 */
export function quandoArquivada(etapa: string, quem: string): string {
  const por = quem === "Você" ? "você" : !quem || quem === "Alguém da equipe" ? "alguém da equipe" : quem;
  return `quando ${etapa} foi arquivada, por ${por}`;
}
