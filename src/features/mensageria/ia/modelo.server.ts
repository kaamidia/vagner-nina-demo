// Modelo de linguagem a partir da chave da Configuração (AI SDK v7). A chave vem do banco a
// cada rodada e nunca sai daqui: não vai para log, instruções nem erro.
// - Anthropic: cabeçalho anthropic-workspace-id quando a chave tem workspace.
// - OpenAI: Responses API com store: false (a conversa do lead não fica guardada na OpenAI;
//   o provedor pede sozinho o raciocínio cifrado nos modelos que raciocinam).
// - Anthropic: cache automático do prompt (cache_control no nível de cima, 5 min), para os
//   passos da rodada não pagarem de novo as instruções e o histórico.
// - OpenRouter: custo na resposta (providerMetadata.openrouter.usage.cost).
// - IA do Lovable (spec): o gateway do Lovable, com a LOVABLE_API_KEY do
//   ambiente (lerChaveIA a põe na chave), no formato do fabricante do modelo: anthropic/* pelo
//   /v1/messages (o mesmo SDK da Anthropic, com o mesmo cache) e openai/* pelo /v1/responses (o mesmo
//   SDK da OpenAI, com store: false). O id com prefixo ("openai/gpt-6-luna") não casa com a detecção
//   de modelo que raciocina do SDK da OpenAI: o forceReasoning dá o mesmo pedido da OpenAI direta
//   (instruções como developer e o raciocínio cifrado de volta). O gateway não informa custo: a Nina
//   estima pela tabela (ia_precos, provedor lovable).
// Nada de temperature: os modelos novos da Anthropic recusam.
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { JSONValue, LanguageModel } from "ai";

import { CABECALHO_SDK_LOVABLE, formatoDaIA, formatoDoModeloLovable, GATEWAY_LOVABLE } from "@/features/ia/lovable";

import type { ChaveIA } from "../nucleo/conexoes.server";

export type OpcoesProvedor = Record<string, Record<string, JSONValue>>;

export function criarModelo(chave: ChaveIA): LanguageModel {
  switch (chave.provedor) {
    case "anthropic": {
      const workspace = chave.workspace_id?.trim();
      const anthropic = createAnthropic({
        apiKey: chave.chave,
        ...(workspace ? { headers: { "anthropic-workspace-id": workspace } } : {}),
      });
      return anthropic(chave.modelo);
    }
    case "openai":
      return createOpenAI({ apiKey: chave.chave })(chave.modelo);
    case "openrouter":
      return createOpenRouter({ apiKey: chave.chave })(chave.modelo, { usage: { include: true } });
    case "lovable":
      return criarModeloLovable(chave);
    default:
      // groq só transcreve (check do banco); outro valor = configuração inválida
      throw new Error("provedor_sem_resposta");
  }
}

/**
 * O modelo pelo gateway do Lovable. Sem a chave do ambiente (fora do Lovable) ou com um modelo fora
 * da lista (outro fabricante), lança: a rodada trata como chave inválida.
 */
function criarModeloLovable(chave: ChaveIA): LanguageModel {
  const segredo = chave.chave.trim();
  if (!segredo) throw new Error("fora_do_lovable");
  const formato = formatoDoModeloLovable(chave.modelo);
  if (formato === "anthropic") {
    return createAnthropic({
      baseURL: GATEWAY_LOVABLE,
      authToken: segredo,
      headers: { ...CABECALHO_SDK_LOVABLE },
    })(chave.modelo);
  }
  if (formato === "openai") {
    return createOpenAI({
      baseURL: GATEWAY_LOVABLE,
      apiKey: segredo,
      headers: { ...CABECALHO_SDK_LOVABLE },
    }).responses(chave.modelo);
  }
  throw new Error("provedor_sem_resposta");
}

/** As opções do provedor de cada chamada: pelo formato do pedido (na IA do Lovable, o do modelo). */
export function opcoesDoProvedor(chave: {
  provedor: ChaveIA["provedor"];
  /** Na IA do Lovable, o modelo diz o formato; nos outros, não muda nada. */
  modelo?: string | null;
}): OpcoesProvedor {
  const formato = formatoDaIA(chave.provedor, chave.modelo);
  if (formato === "openai") {
    return chave.provedor === "lovable"
      ? { openai: { store: false, forceReasoning: true } }
      : { openai: { store: false } };
  }
  if (formato === "anthropic") return { anthropic: { cacheControl: { type: "ephemeral" } } };
  return {};
}
