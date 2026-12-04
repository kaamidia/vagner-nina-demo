// A IA do Lovable (spec): o gateway de IA do Lovable, com a LOVABLE_API_KEY que
// todo projeto do Lovable Cloud já tem. É o 1º motor do cérebro (sem chave para colar) e a reserva da
// escuta (quando nenhuma chave desta Nina transcreve). O uso sai dos créditos do workspace do Lovable.
// Puro: vale no navegador (a lista, os textos) e no servidor (os endereços e o formato de cada modelo).
// A chave só se lê no servidor (lovable.server.ts).
//
// Os caminhos do gateway que a Nina usa (os mesmos de código que roda em produção em outros projetos
// da VIA):
// - modelos anthropic/*: POST /v1/messages, no formato da Anthropic (o AI SDK da Anthropic, com o cache
//   do prompt, as ferramentas, as imagens e o PDF por link);
// - modelos openai/*: POST /v1/responses, no formato da Responses API da OpenAI (os GPT-6 só usam
//   ferramentas por ela);
// - escuta: POST /v1/audio/transcriptions (multipart, como a OpenAI).
// Outros fabricantes (google/*, pelo /v1/chat/completions) ficam de fora: a Nina não oferece um caminho
// que não sabe se funciona com as ferramentas e os documentos dela.

/** A base do gateway (com o /v1). */
export const GATEWAY_LOVABLE = "https://ai.gateway.lovable.dev/v1";

/** O cabeçalho que o gateway pede de quem chama sem o SDK do Lovable. */
export const CABECALHO_SDK_LOVABLE = { "X-Lovable-AIG-SDK": "fetch" } as const;

/** Os cabeçalhos de um pedido ao gateway. A chave nunca vai para log nem erro. */
export function cabecalhosLovable(chave: string): Record<string, string> {
  return { Authorization: `Bearer ${chave.trim()}`, ...CABECALHO_SDK_LOVABLE };
}

/** O formato de pedido de cada modelo do gateway: o do fabricante do modelo. */
export type FormatoLovable = "anthropic" | "openai";

/** O formato pelo prefixo do id ("anthropic/claude-haiku-5-5" é anthropic). null = não oferecido. */
export function formatoDoModeloLovable(modelo: string | null | undefined): FormatoLovable | null {
  const id = (modelo ?? "").trim();
  if (/^anthropic\/[a-z0-9.-]+$/.test(id)) return "anthropic";
  if (/^openai\/[a-z0-9.-]+$/.test(id)) return "openai";
  return null;
}

/** O formato de pedido de uma chave: o do provedor, ou, na IA do Lovable, o do modelo. */
export type FormatoIA = "anthropic" | "openai" | "openrouter";

export function formatoDaIA(provedor: string, modelo: string | null | undefined): FormatoIA | null {
  if (provedor === "anthropic" || provedor === "openai" || provedor === "openrouter") return provedor;
  if (provedor === "lovable") return formatoDoModeloLovable(modelo);
  return null;
}

/**
 * Os modelos da escuta pelo gateway, na ordem: o GPT Transcribe (o que a documentação do Lovable
 * indica para transcrever, com o preço conhecido) e, se o gateway recusar o modelo (400, 404 ou
 * 422), o Gemini 3.5 Transcribe (testado no gateway em 20/10/2026 em outro projeto da VIA).
 */
export const MODELOS_ESCUTA_LOVABLE = ["openai/gpt-transcribe", "google/gemini-3.5-transcribe"] as const;

/* ---------- textos (a tela e o servidor dizem o mesmo) ---------- */

/** O selo discreto da IA do Lovable na lista do cérebro (decisão do usuário, 30/11/2026). */
export const SELO_CUSTA_MAIS = "custa mais";

/** O porquê do selo, curto: onde o uso é cobrado e o que acontece sem créditos. */
export const EXPLICA_CUSTO_LOVABLE =
  "O uso sai dos mesmos créditos que você usa para editar o app no Lovable, e custa mais que uma chave própria. Se os créditos acabarem, a Nina para de responder até você recarregar.";

/** O mesmo porquê, na escuta: sem créditos, o que para é o áudio virar texto. */
export const EXPLICA_CUSTO_ESCUTA_LOVABLE =
  "O uso sai dos créditos do workspace do Lovable, e custa mais que uma chave própria. Se os créditos acabarem, os áudios deixam de virar texto até você recarregar.";

/** A frase da linha do motor, na lista do cérebro. */
export const LINHA_LOVABLE = "Sem chave para criar: a Nina usa a IA do próprio Lovable.";

/** Rodando fora do Lovable (sem a LOVABLE_API_KEY no ambiente), a opção não funciona. */
export const MENSAGEM_FORA_DO_LOVABLE =
  "A IA do Lovable só funciona dentro do Lovable: na prévia ou no site publicado. Aqui, escolha outro motor, com a sua chave.";

/** Os créditos acabaram (402) ou o workspace bloqueou a IA (403): o Lovable não avisa ninguém. */
export const MENSAGEM_LOVABLE_SEM_CREDITO =
  "Os créditos do workspace do Lovable acabaram, ou a IA do Lovable está bloqueada no workspace. Recarregue os créditos no Lovable, ou troque para uma chave própria.";
