// Quem ouve os áudios (a escuta): a ordem, num lugar só (spec, seção 4). Vale
// para os áudios dos leads (mensageria/ia/transcrever.server.ts), para o ditado (o microfone da
// conversa do onboarding, plataforma/dados/servidor.server.ts) e para o que a tela diz (o cartão
// Escuta e o microfone). Puro: só lê o resumo das chaves (finalidade, provedor e status), nunca a chave.
//
// A ordem:
// 1. a chave do cartão Escuta (finalidade transcricao);
// 2. a chave do cérebro, se ela transcreve (OpenAI ou OpenRouter; a Anthropic e a IA do Lovable não
//    entram aqui);
// 3. a chave da voz (a ElevenLabs também transcreve, com o Scribe);
// 4. a IA do Lovable, a reserva: só por último, e só quando o ambiente tem a LOVABLE_API_KEY (no
//    navegador, que não vê o ambiente, quem chama supõe que tem; o servidor confere).
// Cada chave conta "em uso": nem removida nem inválida (sem crédito ainda conta, como no
// lerChaveUtilizavel). O servidor tenta as fontes nesta ordem e pula a que não abrir (cifra inválida).

/** O resumo de uma linha de ia_chaves (a tela e o servidor leem os três campos). */
export interface ResumoChaveEscuta {
  finalidade: string;
  provedor: string;
  status: string;
}

/** De onde vem a escuta. */
export type FonteEscuta = "escuta" | "cerebro" | "voz" | "lovable";

/** Os provedores do cartão Escuta. */
export const PROVEDORES_ESCUTA: readonly string[] = ["openai", "openrouter", "groq", "elevenlabs", "lovable"];
/** Os provedores do cérebro que também transcrevem (com a chave do cérebro). */
export const CEREBROS_QUE_TRANSCREVEM: readonly string[] = ["openai", "openrouter"];

/** Um passo da ordem com chave guardada: a linha (finalidade) e os provedores que ali transcrevem. */
export interface PassoEscuta {
  fonte: Exclude<FonteEscuta, "lovable">;
  finalidade: "transcricao" | "resposta" | "voz";
  provedores: readonly string[];
}

/** Os passos com chave guardada, na ordem. A reserva do Lovable vem depois de todos. */
export const ORDEM_ESCUTA: readonly PassoEscuta[] = [
  { fonte: "escuta", finalidade: "transcricao", provedores: PROVEDORES_ESCUTA },
  { fonte: "cerebro", finalidade: "resposta", provedores: CEREBROS_QUE_TRANSCREVEM },
  { fonte: "voz", finalidade: "voz", provedores: ["elevenlabs"] },
];

/** Em uso para o servidor: nem removida nem inválida (sem crédito ainda conta). */
export function chaveEmUso(c: { status: string } | null | undefined): boolean {
  return !!c && c.status !== "removida" && c.status !== "invalida";
}

export interface OpcoesEscuta {
  /** O ambiente tem a LOVABLE_API_KEY (a reserva existe). */
  lovable: boolean;
}

/** As fontes da escuta em uso, na ordem em que o servidor as tenta. Vazia = ninguém ouve. */
export function fontesDaEscuta(
  chaves: readonly ResumoChaveEscuta[] | null | undefined,
  opcoes: OpcoesEscuta,
): FonteEscuta[] {
  const lista = chaves ?? [];
  const fontes: FonteEscuta[] = ORDEM_ESCUTA.filter((passo) =>
    lista.some(
      (k) => k.finalidade === passo.finalidade && passo.provedores.includes(k.provedor) && chaveEmUso(k),
    ),
  ).map((passo) => passo.fonte);
  if (opcoes.lovable) fontes.push("lovable");
  return fontes;
}

/** A primeira fonte da ordem (a que vai ouvir). null = ninguém ouve. */
export function fonteDaEscuta(
  chaves: readonly ResumoChaveEscuta[] | null | undefined,
  opcoes: OpcoesEscuta,
): FonteEscuta | null {
  return fontesDaEscuta(chaves, opcoes)[0] ?? null;
}
