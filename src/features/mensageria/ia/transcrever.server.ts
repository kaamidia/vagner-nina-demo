// Transcrição de áudio (spec da mensageria, premissa "Transcrição"). O ciclo do worker chama
// esta função para cada áudio copiado para o Storage.
// Ordem da chave (a de src/features/ia/escuta.ts, a mesma do ditado e da tela): a de transcrição;
// senão, a da resposta, se for OpenAI ou OpenRouter (a Anthropic não transcreve); senão, a da voz
// (ElevenLabs, Scribe v2, spec D5); senão, a reserva: a IA do Lovable, com a
// LOVABLE_API_KEY do ambiente (spec, seção 4), só dentro do Lovable.
// A chave própria de transcrição usa o modelo que o admin escolheu; a da ElevenLabs no cartão
// Escuta usa o Scribe v2, fixo (spec P3 e P4). A IA do Lovable usa o GPT
// Transcribe e, se o gateway recusar o modelo (400, 404 ou 422), o Gemini 3.5 Transcribe; no 402 e
// no 403 (sem créditos ou a IA bloqueada no workspace) não repete. A reserva não tem linha em
// ia_chaves: a falha dela não marca chave nenhuma.
// 408, 409, 429, 5xx e erro de rede repetem até 2 vezes dentro dos 60 s; se ainda falhar (ou o
// tempo esgotar): { erro: "passageiro" }, e o ciclo devolve a mídia para nova tentativa. Sem
// chave que transcreva, formato recusado, 401, sem crédito, áudio mudo ou erro inesperado:
// { erro: "audio_sem_transcricao" } (definitivo). O custo
// vai para ia_chamadas (tipo "transcricao"), inclusive quando o texto volta vazio. 401 marca a
// chave como inválida; 402 ou cota esgotada (na ElevenLabs, o 401 com detail.status de cota),
// como sem_credito (sem repetir). Na ElevenLabs, o 401 de permissão (a chave sem o acesso
// Speech to Text) marca inválida com ultimo_erro 'sem_permissao' (spec P7 e
// P8), que o "Conferir tudo" não desfaz. Uma transcrição que
// deu certo volta a chave sem_credito para ativa. Nem o áudio, nem o texto, nem a chave vão
// para log ou erro.
import { Buffer } from "node:buffer";

import { APICallError } from "ai";

import { ORDEM_ESCUTA, type PassoEscuta } from "@/features/ia/escuta";
import { cabecalhosLovable, GATEWAY_LOVABLE, MODELOS_ESCUTA_LOVABLE } from "@/features/ia/lovable";
import { chaveDoLovable } from "@/features/ia/lovable.server";
import type { Database } from "@/integrations/supabase/types";

import type { ChaveIA } from "../nucleo/conexoes.server";
import { tempoAte } from "../nucleo/prazo";
import { lerChaveUtilizavel, marcarStatusChave, reativarChave } from "./chaves.server";
import {
  carregarPrecos,
  custoDeAudio,
  custoDoProvedor,
  gravarChamadas,
  limparUsoBruto,
  type Custo,
} from "./custo.server";
import { classificarErroIA } from "./erros";
import { MODELO_ESCUTA_ELEVENLABS } from "./fala";

/**
 * audio_sem_transcricao = definitivo (sem chave que transcreva, formato recusado, 401, sem
 * crédito, áudio mudo). passageiro = 408, 409, 429, 5xx, rede ou tempo esgotado: o ciclo
 * devolve a mídia para nova tentativa.
 */
export type ResultadoTranscricao =
  | { texto: string }
  /** motivo: a conta que transcreveu está sem crédito (o ditado diz isso, sem reler a chave) */
  | { erro: "audio_sem_transcricao"; motivo?: "sem_credito" }
  | { erro: "passageiro" };

export type OpcoesTranscricao = {
  /** Rodada a que o custo pertence, quando houver. */
  rodadaId?: string | null;
  /**
   * Conversa do áudio: vai para ia_chamadas.conversa_id, para o custo da transcrição contar na
   * conversa (custo_das_conversas soma por coalesce(ia_chamadas.conversa_id, rodadas.conversa_id)).
   */
  conversaId?: string | null;
  /**
   * Prazo absoluto da chamada do worker (nucleo/prazo.ts): o tempo total é o menor entre 60 s
   * e o que falta até ele, menos 1 s. Esgotado, volta { erro: "passageiro" }.
   */
  fimEm?: number;
};

type Provedor = Database["public"]["Enums"]["ia_provedor"];
type StatusChave = Database["public"]["Enums"]["chave_status"];

export const MAX_BYTES_AUDIO = 25 * 1024 * 1024;
const TEMPO_MS = 60_000;
export const MAX_REPETICOES_TRANSCRICAO = 2;
const ESPERA_BASE_MS = 500;
const ESPERA_MAX_MS = 10_000;

export const MODELOS_TRANSCRICAO = {
  openai: "gpt-transcribe",
  openrouter: "openai/whisper-1",
  groq: "whisper-large-v3-turbo",
} as const;

const URLS = {
  openai: "https://api.openai.com/v1/audio/transcriptions",
  openrouter: "https://openrouter.ai/api/v1/audio/transcriptions",
  groq: "https://api.groq.com/openai/v1/audio/transcriptions",
  elevenlabs: "https://api.elevenlabs.io/v1/speech-to-text",
  lovable: `${GATEWAY_LOVABLE}/audio/transcriptions`,
} as const;

/** Provedores da chave própria de transcrição com modelo escolhido pelo admin. */
type ProvedorEscolhido = keyof typeof MODELOS_TRANSCRICAO;
/**
 * Mais a ElevenLabs, de modelo fixo (no cartão Escuta ou pela chave da voz), e a IA do Lovable, de
 * modelos fixos (a reserva, ou uma linha da escuta com ela).
 */
type ProvedorTranscricao = ProvedorEscolhido | "elevenlabs" | "lovable";

const SEM_TRANSCRICAO = { erro: "audio_sem_transcricao" } as const;
const SEM_CREDITO_NA_ESCUTA = { erro: "audio_sem_transcricao", motivo: "sem_credito" } as const;
const PASSAGEIRO = { erro: "passageiro" } as const;

/** O provedor recusou o pedido pelo modelo (400, 404 ou 422), e não pela chave nem pelo saldo. */
function recusouOModelo(f: FalhaProvedor): boolean {
  return !f.passageira && !f.semCredito && !f.semPermissao && (f.status === 400 || f.status === 404 || f.status === 422);
}

/** Formato (nome do arquivo e "format" da OpenRouter) a partir do mime. null = recusado. */
export function formatoDoMime(mime: string): string | null {
  const base = (mime.split(";")[0] ?? "").trim().toLowerCase();
  const mapa: Record<string, string> = {
    "audio/ogg": "ogg",
    "audio/opus": "ogg",
    "application/ogg": "ogg",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/mp4": "m4a",
    "audio/m4a": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "aac",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/webm": "webm",
    "audio/flac": "flac",
    "audio/x-flac": "flac",
  };
  return mapa[base] ?? null;
}

function ehTranscritor(p: Provedor): p is ProvedorEscolhido {
  return p === "openai" || p === "openrouter" || p === "groq";
}

type ChaveTranscricao = {
  /** A linha de ia_chaves; null na reserva do Lovable (sem linha: a falha não marca nada). */
  id: string | null;
  provedor: ProvedorTranscricao;
  chave: string;
  /** Os modelos, na ordem: o 2º só entra quando o provedor recusa o 1º (só na IA do Lovable). */
  modelos: readonly string[];
  /** null na reserva do Lovable. */
  status: StatusChave | null;
};

/** A chave guardada de um passo da ordem, se estiver em uso e transcrever ali. */
async function chaveDoPasso(passo: PassoEscuta): Promise<ChaveTranscricao | null> {
  const lida = await lerChaveUtilizavel(passo.finalidade);
  if (!lida.ok || !passo.provedores.includes(lida.chave.provedor)) return null;
  const { id, provedor, chave } = lida.chave;
  const base = { id, chave, status: lida.status };
  if (ehTranscritor(provedor)) {
    // a chave própria de transcrição usa o modelo escolhido; a do cérebro, o padrão do provedor
    const escolhido = passo.fonte === "escuta" ? (lida.chave.modelo ?? "").trim() : "";
    return { ...base, provedor, modelos: [escolhido || MODELOS_TRANSCRICAO[provedor]] };
  }
  // a ElevenLabs no cartão Escuta ou na voz: o Scribe, sem escolha de modelo (spec S3)
  if (provedor === "elevenlabs") return { ...base, provedor, modelos: [MODELO_ESCUTA_ELEVENLABS] };
  if (provedor === "lovable") return { ...base, provedor, modelos: MODELOS_ESCUTA_LOVABLE };
  return null;
}

/** A chave que transcreve, na ordem de src/features/ia/escuta.ts, com os modelos. null = nenhuma. */
async function chaveDeTranscricao(): Promise<ChaveTranscricao | null> {
  for (const passo of ORDEM_ESCUTA) {
    const chave = await chaveDoPasso(passo);
    if (chave) return chave;
  }
  // a reserva: a IA do Lovable, só com a chave no ambiente (dentro do Lovable)
  const lovable = chaveDoLovable();
  if (!lovable) return null;
  return { id: null, provedor: "lovable", chave: lovable, modelos: MODELOS_ESCUTA_LOVABLE, status: null };
}

/** O áudio em base64, para o input_audio da OpenRouter. */
export function paraBase64(bytes: Uint8Array): string {
  // o Buffer nativo sobre os mesmos bytes (a vista, com byteOffset e byteLength), sem cópia antes:
  // no áudio de 25 MiB, 23 ms e 160 MiB de pico, contra 370 ms e 276 MiB do btoa sobre o texto
  // binário (spec, §6.2). Existe no Node, na Cloudflare e no Deno da edge.
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
}

type RespostaProvedor = {
  texto: string;
  segundos: number | null;
  custoInformado: unknown;
  usoBruto: unknown;
  requestId: string | null;
};

type FalhaProvedor = {
  falha: true;
  status: number | null;
  semCredito?: boolean;
  /** só na ElevenLabs: o 401 com detail.status de permissão (a chave sem Speech to Text) */
  semPermissao?: boolean;
  /** 408, 409, 429, 5xx, rede ou tempo: vale tentar de novo mais tarde */
  passageira?: boolean;
};

function numero(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

/** Duração na ElevenLabs: audio_duration_secs ou, sem ele, o end da última palavra. */
function segundosElevenLabs(json: Record<string, unknown>): number | null {
  const informado = numero(json["audio_duration_secs"]);
  if (informado !== null) return informado;
  const palavras = json["words"];
  if (!Array.isArray(palavras) || palavras.length === 0) return null;
  const ultima = palavras[palavras.length - 1] as { end?: unknown } | null;
  return numero(ultima?.end);
}

function ehPassageiro(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

function ehTempo(erro: unknown): boolean {
  const nome = (erro as { name?: unknown })?.name;
  return nome === "TimeoutError" || nome === "AbortError";
}

/** Espera antes da próxima tentativa: retry-after(-ms) do provedor ou 0,5 s, 1 s... */
function esperaMs(tentativa: number, cabecalhos: Headers | null): number {
  const ms = Number(cabecalhos?.get("retry-after-ms") ?? NaN);
  if (Number.isFinite(ms) && ms >= 0) return Math.min(ms, ESPERA_MAX_MS);
  const seg = Number(cabecalhos?.get("retry-after") ?? NaN);
  if (Number.isFinite(seg) && seg >= 0) return Math.min(seg * 1000, ESPERA_MAX_MS);
  return ESPERA_BASE_MS * 2 ** tentativa;
}

function dormir(ms: number): Promise<void> {
  return new Promise((ok) => setTimeout(ok, ms));
}

const MAX_CORPO_ERRO = 8_000;

/** Corpo do erro, só para classificar (nunca vai para log), cortado. */
async function corpoDoErro(resp: Response): Promise<string> {
  try {
    return (await resp.text()).slice(0, MAX_CORPO_ERRO);
  } catch {
    return "";
  }
}

/** O detail.status de um erro da ElevenLabs ({ detail: { status, message } }), em minúsculas. */
function statusElevenLabs(corpo: string): string {
  try {
    const json = JSON.parse(corpo) as { detail?: { status?: unknown } } | null;
    const status = json?.detail?.status;
    return typeof status === "string" ? status.toLowerCase() : "";
  } catch {
    return "";
  }
}

/**
 * 402 (fora o "em voo" da OpenRouter) ou cota/saldo esgotado no corpo: não adianta repetir. Na
 * ElevenLabs, a cota esgotada vem como 401 com detail.status "quota_exceeded".
 */
function ehSemCredito(provedor: ProvedorTranscricao, status: number, corpo: string): boolean {
  if (provedor === "elevenlabs") {
    return status === 402 || (status === 401 && statusElevenLabs(corpo).includes("quota"));
  }
  const erro = new APICallError({
    message: "",
    url: URLS[provedor],
    requestBodyValues: {},
    statusCode: status,
    responseBody: corpo,
  });
  return classificarErroIA(erro, provedor).statusChave === "sem_credito";
}

async function pedir(
  provedor: ProvedorTranscricao,
  modelo: string,
  chave: string,
  bytes: Uint8Array,
  mime: string,
  formato: string,
  fimEm?: number,
): Promise<RespostaProvedor | FalhaProvedor> {
  // a ElevenLabs usa o cabeçalho xi-api-key, sem Authorization; o gateway do Lovable pede o dele
  const cabecalhos: Record<string, string> =
    provedor === "elevenlabs"
      ? { "xi-api-key": chave }
      : provedor === "lovable"
        ? cabecalhosLovable(chave)
        : { Authorization: `Bearer ${chave}` };
  let corpo: BodyInit;
  if (provedor === "elevenlabs") {
    const form = new FormData();
    form.append("file", new Blob([bytes.slice()], { type: mime }), `audio.${formato}`);
    form.append("model_id", modelo);
    corpo = form;
  } else if (provedor === "openrouter") {
    cabecalhos["Content-Type"] = "application/json";
    corpo = JSON.stringify({
      model: modelo,
      input_audio: { data: paraBase64(bytes), format: formato },
    });
  } else {
    const form = new FormData();
    form.append("file", new Blob([bytes.slice()], { type: mime }), `audio.${formato}`);
    form.append("model", modelo);
    // a Groq só devolve a duração no verbose_json; na OpenAI vem em usage.seconds
    form.append("response_format", provedor === "groq" ? "verbose_json" : "json");
    corpo = form;
  }

  // tentativas dentro do mesmo prazo total: 60 s, cortado pelo prazo do worker
  const inicio = Date.now();
  const tempoTotal = tempoAte(TEMPO_MS, fimEm);
  let resp: Response | null = null;
  for (let tentativa = 0; ; tentativa++) {
    const restante = tempoTotal - (Date.now() - inicio);
    if (restante <= 0) return { falha: true, status: null, passageira: true };
    let espera: number;
    try {
      resp = await fetch(URLS[provedor], {
        method: "POST",
        headers: cabecalhos,
        body: corpo,
        // a ElevenLabs leva a chave no xi-api-key, que o fetch não tira num
        // redirecionamento para outro domínio: um 3xx vira falha sem marcar a chave
        ...(provedor === "elevenlabs" ? { redirect: "manual" as const } : {}),
        signal: AbortSignal.timeout(restante),
      });
      if (resp.ok) break;
      const corpoErro = await corpoDoErro(resp);
      if (ehSemCredito(provedor, resp.status, corpoErro)) {
        return { falha: true, status: resp.status, semCredito: true };
      }
      if (
        provedor === "elevenlabs" &&
        resp.status === 401 &&
        statusElevenLabs(corpoErro).includes("permission")
      ) {
        return { falha: true, status: resp.status, semPermissao: true };
      }
      if (!ehPassageiro(resp.status)) return { falha: true, status: resp.status };
      if (tentativa >= MAX_REPETICOES_TRANSCRICAO) {
        return { falha: true, status: resp.status, passageira: true };
      }
      espera = esperaMs(tentativa, resp.headers);
    } catch (erro) {
      // tempo esgotado gastou o prazo; erro de rede repete
      if (ehTempo(erro) || tentativa >= MAX_REPETICOES_TRANSCRICAO) {
        return { falha: true, status: null, passageira: true };
      }
      espera = esperaMs(tentativa, null);
    }
    if (espera >= tempoTotal - (Date.now() - inicio)) {
      return { falha: true, status: resp?.status ?? null, passageira: true };
    }
    await dormir(espera);
  }

  const json = (await resp.json()) as Record<string, unknown>;
  const texto = typeof json["text"] === "string" ? json["text"].trim() : "";
  const uso = (json["usage"] ?? null) as Record<string, unknown> | null;
  const segundos =
    provedor === "elevenlabs"
      ? segundosElevenLabs(json)
      : (numero(uso?.["seconds"]) ?? numero(json["duration"]));
  return {
    texto,
    segundos,
    custoInformado: uso?.["cost"],
    usoBruto: uso,
    requestId:
      resp.headers.get("x-request-id") ??
      resp.headers.get("x-generation-id") ??
      resp.headers.get("request-id"),
  };
}

export async function transcrever(
  bytes: Uint8Array,
  mime: string,
  opcoes: OpcoesTranscricao = {},
): Promise<ResultadoTranscricao> {
  try {
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES_AUDIO) return SEM_TRANSCRICAO;
    const formato = formatoDoMime(mime);
    if (!formato) return SEM_TRANSCRICAO;

    const chave = await chaveDeTranscricao();
    if (!chave) return SEM_TRANSCRICAO;

    // o 2º modelo só quando o provedor recusou o 1º (o gateway do Lovable sem o GPT Transcribe)
    let modelo = chave.modelos[0] ?? "";
    let r = await pedir(chave.provedor, modelo, chave.chave, bytes, mime, formato, opcoes.fimEm);
    for (const outro of chave.modelos.slice(1)) {
      if (!("falha" in r) || !recusouOModelo(r)) break;
      modelo = outro;
      r = await pedir(chave.provedor, modelo, chave.chave, bytes, mime, formato, opcoes.fimEm);
    }
    if ("falha" in r) {
      // a reserva do Lovable não tem linha: não marca nada
      if (chave.id) {
        // o sem crédito vem antes: na ElevenLabs, a cota esgotada também é um 401
        if (r.semCredito) await marcarStatusChave(chave.id, "sem_credito", `http_${r.status}`);
        else if (r.semPermissao) await marcarStatusChave(chave.id, "invalida", "sem_permissao");
        else if (r.status === 401) await marcarStatusChave(chave.id, "invalida", "http_401");
      }
      if (r.passageira) return PASSAGEIRO;
      return r.semCredito ? SEM_CREDITO_NA_ESCUTA : SEM_TRANSCRICAO;
    }
    // o admin recarregou o saldo: a chave volta a ativa
    if (chave.id && chave.status === "sem_credito") await reativarChave(chave.id);

    // a IA do Lovable não informa custo: a tabela do provedor lovable (o preço do modelo de origem)
    let custo: Custo;
    if (chave.provedor === "openrouter") {
      custo = custoDoProvedor(r.custoInformado);
    } else {
      const precos = await carregarPrecos(chave.provedor, modelo);
      custo = custoDeAudio(chave.provedor, precos, r.segundos);
    }
    await gravarChamadas([
      {
        tipo: "transcricao",
        rodada_id: opcoes.rodadaId ?? null,
        conversa_id: opcoes.conversaId ?? null,
        provedor: chave.provedor,
        modelo,
        segundos_audio: r.segundos,
        custo_usd: custo.custo_usd,
        custo_origem: custo.custo_origem,
        preco_id: custo.preco_id,
        request_id: r.requestId,
        uso_bruto: limparUsoBruto(r.usoBruto),
      },
    ]);
    // áudio mudo: cobrado (a linha acima), mas sem texto para a Nina
    if (!r.texto) return SEM_TRANSCRICAO;
    return { texto: r.texto };
  } catch {
    return SEM_TRANSCRICAO;
  }
}
