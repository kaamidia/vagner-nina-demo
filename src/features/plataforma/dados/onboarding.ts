import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createContext, createElement, useContext, useMemo, useRef, useState, type ReactNode } from "react";

import type { CampoContexto } from "@/features/onboarding/roteiro";
import type {
  EntradaEscolherVoz,
  EntradaSalvarChaveIA,
  EntradaSalvarConexao,
  EntradaUsarChaveElevenLabs,
  ResultadoEscolherVoz,
  ResultadoListarVozes,
  ResultadoSalvarChaveIA,
  ResultadoSalvarConexao,
  ResultadoUsarChaveElevenLabs,
} from "@/features/mensageria/configuracao.functions";
import { acompanharGravacaoQr, gravacoesQrParadas } from "@/features/onboarding/conexao/qr/qrPendente";
import type {
  EntradaApagarQrPendente,
  EntradaConexaoDaTentativa,
  EntradaDesconectarCelularTela,
  EntradaLerQrPendente,
  EntradaMarcarQrPendente,
  EntradaPedirQrRetomada,
  EntradaQr,
  EntradaSalvarRetomada,
  ResultadoApagarQrPendente,
  ResultadoConexaoDaTentativa,
  ResultadoDesconectarCelularConexao,
  ResultadoLerQrPendente,
  ResultadoMarcarQrPendente,
  ResultadoPedirQr,
  ResultadoPedirQrRetomada,
  ResultadoSalvarRetomada,
} from "@/features/mensageria/qr.functions";
import type { ProvedorIA } from "@/features/servidor/chave-ia";
import type { Gateway } from "@/features/servidor/conexao";
import {
  lerQrPendenteDe,
  novaTentativa,
  type ConexaoSalvaEmOutraTela,
  type GravacaoQr,
  type QrPendente,
} from "@/features/servidor/qr-pendente";
import type { Json } from "@/integrations/supabase/types";

import { erroDoModoTeste, type ResultadoModoTeste } from "../comum/modoTeste";
import type { ChaveIA, Conexao } from "../exemplo/tipos";
import { CHAVES, RAIZ_MODO_TESTE } from "./chaves";
import type { ClienteSupabase } from "./colunas";
import type { ServidorDados } from "./ProvedorDados";
import { traduzirErro } from "./erros";
import { opcoesChaves, opcoesConexaoAtiva, opcoesConfiguracao, opcoesContextoAtual, opcoesEu } from "./leituras";
import type { AudioResposta, ResultadoTranscreverResposta } from "./servidor.functions";
import type { ConfiguracaoDados, Leitura, Resultado, VersaoContextoBanco } from "./tipos";

// As leituras e ações do onboarding (C8; spec de ligar as telas ao banco, decisões 2 e 14).
// O onboarding fica fora de /app (não tem o ProvedorDados da plataforma): ele monta este provedor
// próprio, com as mesmas peças da camada (CHAVES, as leituras comuns, traduzirErro, Leitura<T>).
//
// - gravado: o que já está no banco (a conexão ativa, a chave de resposta e o Contexto atual), para
//   quem sai no meio recomeçar dali (decisão 14d);
// - salvarConexao e salvarChaveIA: as funções de servidor da mensageria (só admin). A falha da
//   chamada (rede, sessão) sobe como rejeição, como nos validadores, para a tela saber dizer qual foi;
// - listarVozes e escolherVoz: a lista de vozes da conta da ElevenLabs e a voz da Nina (spec do uso
//   da voz, C4), do mesmo jeito;
// - usarChaveElevenLabs: a cópia, no servidor, da chave da voz para a escuta (spec da escuta com a
//   ElevenLabs, E4 e P8), do mesmo jeito;
// - salvarContexto: a rpc contexto_salvar, com origem onboarding e a versão atual como base;
// - ligarModoTeste: a rpc modo_teste_definir(true), o "Começar em modo teste" (spec,
//   seção 12): a tela chama antes do concluir, e só conclui se ela der certo;
// - concluir: a rpc concluir_onboarding (pode repetir sem efeito); deu certo, pede um toque no
//   motor sem esperar (spec-motor-acordado), para a Nina começar a atender já;
// - transcreverResposta: a resposta falada da conversa (o microfone da caixa). O servidor transcreve
//   com a chave que transcreve áudio e devolve o texto; nada é gravado (só o custo, na chave do
//   cliente). Sem ela (a função), a conversa não mostra o microfone.

/** Os gateways que o onboarding oferece: o conector do Lovable saiu (decisão 14a). */
export type GatewayOnboarding = Exclude<Gateway, "lovable">;

export const GATEWAYS_ONBOARDING: readonly GatewayOnboarding[] = ["meta", "zernio", "zapi", "evolution"];

const PROVEDORES_RESPOSTA: readonly ProvedorIA[] = ["lovable", "anthropic", "openai", "openrouter"];

/**
 * A marca do cérebro aceito sem chave (a IA do Lovable, spec): o onboarding
 * guarda os 4 últimos da chave aceita como sinal de "validada", e a IA do Lovable não tem chave. A
 * tela nunca mostra esta marca.
 */
export const MARCA_SEM_CHAVE = "-";

export const CAMPOS_DO_CONTEXTO: readonly CampoContexto[] = [
  "empresa_oferta",
  "cliente_ideal",
  "preco",
  "diferenciais",
  "objecoes",
  "quando_passar_humano",
  "tom_voz",
  "horario",
];

export type RespostasGravadas = Record<CampoContexto, string>;

/** O que já foi gravado no banco, no formato do estado do onboarding. Nulo = ainda não gravado. */
export interface GravadoOnboarding {
  /** A conexão ativa (`nome` é o rótulo: o número ou a instância). */
  conexao: { gateway: GatewayOnboarding; nome: string } | null;
  /** A chave de resposta ativa. */
  cerebro: { provedor: ProvedorIA; modelo: string; ultimos4: string } | null;
  /** A chave de voz ativa (a da ElevenLabs). */
  voz: { ultimos4: string } | null;
  /**
   * Já há uma voz escolhida para a Nina (configuracao.voz_id). Sem o campo (o modo de teste, ou a
   * configuração ainda não lida), o despertar segue como antes: com a chave de voz, direto à conversa.
   */
  vozEscolhida?: boolean;
  /**
   * Já há uma chave que transcreve áudio (a do cartão Escuta, inclusive a da ElevenLabs, ou a da
   * voz), em uso para o servidor.
   */
  escuta: boolean;
  /**
   * A chave de resposta transcreve (OpenAI ou OpenRouter), em uso para o servidor mesmo sem crédito:
   * o `cerebro` só traz a ativa, e o servidor tenta com a sem crédito (o erro explica). Sem o campo
   * (o modo de teste), vale o `cerebro`.
   */
  respostaTranscreve?: boolean;
  /** O Contexto atual (a versão de maior id, a mesma que a Nina usa). */
  contexto: { id: number; respostas: RespostasGravadas } | null;
  /**
   * A Evolution que falta ler o QR code no onboarding, de qualquer aba ou aparelho deste admin
   * (spec, seção 10): só o que não é segredo, lido do banco pelo servidor. Sem o
   * campo, ou com a leitura que falhou, nenhuma (a etapa abre no formulário).
   */
  qrPendente?: QrPendente | null;
}

export const NADA_GRAVADO: GravadoOnboarding = { conexao: null, cerebro: null, voz: null, escuta: false, contexto: null };

/** A versão gravada pela rpc contexto_salvar. */
export interface VersaoGravada {
  id: number;
  numero: number;
}

/** As funções de servidor que o onboarding chama (as reais vêm de mensageria/configuracao.functions). */
export interface ServidorOnboarding {
  salvarConexao: (entrada: EntradaSalvarConexao) => Promise<ResultadoSalvarConexao>;
  salvarChaveIA: (entrada: EntradaSalvarChaveIA) => Promise<ResultadoSalvarChaveIA>;
  /** O QR da Z-API ou da Evolution com os campos colados (mensageria/qr.functions). Não grava. */
  pedirQr: (entrada: EntradaQr) => Promise<ResultadoPedirQr>;
  /** As vozes da conta da chave de voz guardada e a voz escolhida hoje. Não grava. */
  listarVozes: () => Promise<ResultadoListarVozes>;
  /** Confere a voz na ElevenLabs e a grava como a voz da Nina (configuracao). */
  escolherVoz: (entrada: EntradaEscolherVoz) => Promise<ResultadoEscolherVoz>;
  /**
   * Tira o celular da instância ("Desconectar e ler de novo", mensageria/qr.functions). Não grava a
   * conexão. Com a `tentativa` (a saída sozinha), só se o registro pendente ainda é dela.
   */
  desconectarCelular: (entrada: EntradaDesconectarCelularTela) => Promise<ResultadoDesconectarCelularConexao>;
  /**
   * O QR da Evolution pendente (spec-qr-whatsapp, seção 10): ler, gravar e apagar o registro (só o
   * que não é segredo), e o QR e o salvar da retomada só com o lugar e a tentativa (o servidor lê o
   * registro e refaz o token da instância). Sem elas, a retomada rejeita (a tela mostra a falha de
   * rede) e nada é gravado.
   */
  lerQrPendente?: (entrada: EntradaLerQrPendente) => Promise<ResultadoLerQrPendente>;
  marcarQrPendente?: (entrada: EntradaMarcarQrPendente) => Promise<ResultadoMarcarQrPendente>;
  apagarQrPendente?: (entrada: EntradaApagarQrPendente) => Promise<ResultadoApagarQrPendente>;
  conexaoDaTentativa?: (entrada: EntradaConexaoDaTentativa) => Promise<ResultadoConexaoDaTentativa>;
  pedirQrRetomada?: (entrada: EntradaPedirQrRetomada) => Promise<ResultadoPedirQrRetomada>;
  salvarRetomada?: (entrada: EntradaSalvarRetomada) => Promise<ResultadoSalvarRetomada>;
  /** Copia, no servidor, a chave da ElevenLabs do outro cartão (a voz → a escuta). A chave nunca volta. */
  usarChaveElevenLabs: (entrada: EntradaUsarChaveElevenLabs) => Promise<ResultadoUsarChaveElevenLabs>;
  /** O toque no motor do ServidorDados, depois de concluir. Sem ele, o motor acorda na próxima mensagem. */
  acordarMotor?: ServidorDados["acordarMotor"];
  /** Transcreve a resposta falada da conversa (só admin). Não grava. Sem ela, não há microfone. */
  transcreverResposta?: (entrada: AudioResposta) => Promise<ResultadoTranscreverResposta>;
}

/**
 * O membro logado (o id dele), o dono do QR pendente da Evolution (spec-qr-whatsapp, seção 10): o Eu
 * que a rota já leu, sem esperar. A gravação do registro leva esse id, e o servidor recusa se ele não
 * for o da sessão (outra conta que entrou no meio não herda a tentativa). null: não se sabe.
 */
export interface MembroLogado {
  emCache: () => string | null;
}

/** O que a etapa grava do QR pendente do onboarding (o lugar é sempre o onboarding). */
export type MarcarQrPendenteOnboarding = Omit<EntradaMarcarQrPendente, "lugar">;

export interface DadosOnboarding {
  gravado: Leitura<GravadoOnboarding>;
  membro: MembroLogado;
  salvarConexao: ServidorOnboarding["salvarConexao"];
  salvarChaveIA: ServidorOnboarding["salvarChaveIA"];
  /** A falha da chamada sobe como rejeição; nada é relido (o QR não grava). */
  pedirQr: ServidorOnboarding["pedirQr"];
  /** A falha da chamada sobe como rejeição; nada é relido (não grava). */
  listarVozes: ServidorOnboarding["listarVozes"];
  /** No ok, a leitura da configuracao fica velha. A falha da chamada sobe como rejeição. */
  escolherVoz: ServidorOnboarding["escolherVoz"];
  /** A falha da chamada sobe como rejeição; nada é relido (o banco não muda). */
  desconectarCelular: ServidorOnboarding["desconectarCelular"];
  /**
   * A retomada da Evolution (outra aba ou outro aparelho; seção 10), sempre no lugar "onboarding":
   * como o pedirQr, sem gravar; a falha sobe como rejeição.
   */
  pedirQrRetomada: (entrada: Omit<EntradaPedirQrRetomada, "lugar">) => Promise<ResultadoPedirQrRetomada>;
  /** Como o salvarConexao (no ok, a leitura da conexão fica velha), com a tentativa da retomada. */
  salvarRetomada: (entrada: Omit<EntradaSalvarRetomada, "lugar">) => Promise<ResultadoSalvarRetomada>;
  /**
   * Grava (ou regrava) o QR pendente do onboarding (seção 10, decisão 8): "gravada", "recusada"
   * (nada foi gravado) ou "incerta" (pode ter sido: a chamada falhou no caminho, ou uma tentativa
   * mais nova tem o lugar). Nunca rejeita.
   */
  marcarQrPendente: (entrada: MarcarQrPendenteOnboarding) => Promise<GravacaoQr>;
  /**
   * Apaga o QR pendente: o daquela tentativa, ou (o Sair, sem a tentativa) o do membro `dono` que está
   * saindo, que o servidor confere com a sessão. Sem nenhum dos dois, nada é pedido. Nunca rejeita.
   */
  apagarQrPendente: (tentativa?: string, dono?: string | null) => Promise<void>;
  /**
   * O sem_pendente da retomada (seção 10, decisão 7): a conexão que outra tela salvou com a
   * instância desta tentativa (o mesmo servidor e o mesmo nome, conferidos no servidor), ou null. A
   * falha rejeita.
   */
  conexaoDaTentativa: (
    entrada: EntradaConexaoDaTentativa,
    /** a tentativa que perdeu o registro: a leitura guardada dela é esquecida */
    tentativa?: string,
  ) => Promise<ConexaoSalvaEmOutraTela | null>;
  /** No ok, a leitura das chaves fica velha. A falha da chamada sobe como rejeição. */
  usarChaveElevenLabs: ServidorOnboarding["usarChaveElevenLabs"];
  /** Grava as 8 respostas como versão nova do Contexto (origem onboarding). Nunca lança. */
  salvarContexto: (respostas: RespostasGravadas) => Promise<Resultado<VersaoGravada>>;
  /**
   * Liga o modo teste (o "Começar em modo teste", antes do concluir). O mesmo valor não grava nada
   * no banco: pode repetir. Nunca lança.
   */
  ligarModoTeste: () => Promise<ResultadoModoTeste>;
  /** Marca o onboarding da empresa como concluído. Devolve a data gravada. Nunca lança. */
  concluir: () => Promise<Resultado<string>>;
  /**
   * A resposta falada (a caixa da conversa): o texto do áudio. A falha da chamada sobe como
   * rejeição. Sem ela, a conversa não mostra o microfone.
   */
  transcreverResposta?: ServidorOnboarding["transcreverResposta"];
}

/* ---------- leitura do que já foi gravado ---------- */

export function conexaoGravada(c: Conexao | null | undefined): GravadoOnboarding["conexao"] {
  if (!c || !c.ativa || c.status === "desconectada") return null;
  const gateway = (GATEWAYS_ONBOARDING as readonly string[]).includes(c.gateway) ? (c.gateway as GatewayOnboarding) : null;
  const nome = (c.nome ?? "").trim();
  if (!gateway || !nome) return null;
  return { gateway, nome };
}

export function cerebroGravado(chaves: readonly ChaveIA[] | null | undefined): GravadoOnboarding["cerebro"] {
  const chave = (chaves ?? []).find((k) => k.finalidade === "resposta" && k.status === "ativa");
  if (!chave || !PROVEDORES_RESPOSTA.includes(chave.provedor as ProvedorIA)) return null;
  const modelo = (chave.modelo ?? "").trim();
  // a IA do Lovable não tem chave guardada (nem os 4 últimos): a marca diz "aceita"
  const ultimos4 = chave.provedor === "lovable" ? MARCA_SEM_CHAVE : (chave.ultimos4 ?? "").trim();
  if (!modelo || !ultimos4) return null;
  return { provedor: chave.provedor as ProvedorIA, modelo, ultimos4 };
}

/** A chave de voz ativa (a da ElevenLabs). Não exige modelo: a voz grava modelo vazio. */
export function vozGravada(chaves: readonly ChaveIA[] | null | undefined): GravadoOnboarding["voz"] {
  const chave = (chaves ?? []).find(
    (k) => k.finalidade === "voz" && k.provedor === "elevenlabs" && k.status === "ativa",
  );
  const ultimos4 = (chave?.ultimos4 ?? "").trim();
  return ultimos4 ? { ultimos4 } : null;
}

/**
 * Já há quem transcreva sem o cérebro: a chave do cartão Escuta (OpenAI, OpenRouter, Groq ou
 * ElevenLabs) ou a da voz (ElevenLabs), nem removida nem inválida (a mesma regra do servidor,
 * lerChaveUtilizavel; sem crédito ainda conta). Com a Anthropic, é ela que decide o aviso do áudio
 * (decisão 1 das lacunas da mensageria).
 */
export function escutaGravada(chaves: readonly ChaveIA[] | null | undefined): boolean {
  return (chaves ?? []).some(
    (k) => (k.finalidade === "transcricao" || k.finalidade === "voz") && k.status !== "removida" && k.status !== "invalida",
  );
}

/** Os provedores do cérebro que também transcrevem áudio (a Anthropic não transcreve). */
const CEREBROS_QUE_TRANSCREVEM: readonly ProvedorIA[] = ["openai", "openrouter"];

/**
 * A chave de resposta da OpenAI ou da OpenRouter, nem removida nem inválida (a mesma regra do
 * servidor, lerChaveUtilizavel: sem crédito ainda conta).
 */
export function respostaTranscreveGravada(chaves: readonly ChaveIA[] | null | undefined): boolean {
  return (chaves ?? []).some(
    (k) =>
      k.finalidade === "resposta" &&
      CEREBROS_QUE_TRANSCREVEM.includes(k.provedor as ProvedorIA) &&
      k.status !== "removida" &&
      k.status !== "invalida",
  );
}

/**
 * Se esta Nina ouve áudio, na ordem do servidor (src/features/ia/escuta.ts): a chave da escuta ou a
 * da voz (`escuta`), a do cérebro, se for OpenAI ou OpenRouter (mesmo sem crédito), e, por último, a
 * IA do Lovable (spec, seção 4). O navegador não vê o ambiente: ele supõe a
 * reserva (`reservaLovable`), e o microfone aparece sempre; fora do Lovable, o servidor responde
 * fora_do_lovable e a tela diz isso. Sem a reserva, só as chaves contam.
 */
export function transcreveAudio(gravado: GravadoOnboarding | null | undefined, reservaLovable = true): boolean {
  if (!gravado) return false;
  return (
    reservaLovable ||
    gravado.escuta ||
    (gravado.respostaTranscreve ??
      (!!gravado.cerebro && CEREBROS_QUE_TRANSCREVEM.includes(gravado.cerebro.provedor)))
  );
}

/**
 * O que já foi gravado, a partir das leituras comuns da camada (a conexão, as chaves e o Contexto) e,
 * quando já lida, da configuração (a voz escolhida).
 */
export function gravadoDasLeituras(
  conexao: Conexao | null | undefined,
  chaves: readonly ChaveIA[] | null | undefined,
  contexto: VersaoContextoBanco | null | undefined,
  configuracao?: Pick<ConfiguracaoDados, "voz_id"> | null,
): GravadoOnboarding {
  return {
    conexao: conexaoGravada(conexao),
    cerebro: cerebroGravado(chaves),
    voz: vozGravada(chaves),
    escuta: escutaGravada(chaves),
    respostaTranscreve: respostaTranscreveGravada(chaves),
    contexto: contextoGravado(contexto),
    ...(configuracao ? { vozEscolhida: !!configuracao.voz_id } : {}),
  };
}

export function contextoGravado(v: VersaoContextoBanco | null | undefined): GravadoOnboarding["contexto"] {
  if (!v) return null;
  const respostas = {} as RespostasGravadas;
  for (const campo of CAMPOS_DO_CONTEXTO) respostas[campo] = typeof v[campo] === "string" ? v[campo] : "";
  return { id: v.id, respostas };
}

/* ---------- ações do modo banco ---------- */

/** Lê o `{ id, numero }` que contexto_salvar devolve (jsonb). */
function lerVersao(json: Json | null): VersaoGravada | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const id = Number((json as Record<string, unknown>)["id"]);
  const numero = Number((json as Record<string, unknown>)["numero"]);
  return Number.isFinite(id) && Number.isFinite(numero) ? { id, numero } : null;
}

export interface DepsAcoesOnboarding {
  cliente: ClienteSupabase;
  queryClient: QueryClient;
  /** A versão do Contexto que a tela abriu (a base do contexto_salvar); nula = não há versão. */
  base: () => number | null;
  /** Guarda a versão gravada como base da próxima gravação. */
  aoGravarContexto: (versao: VersaoGravada) => void;
  /** Pede um toque no motor (ServidorDados.acordarMotor), sem esperar. Sem ele, nada é pedido. */
  acordarMotor?: (() => Promise<unknown>) | undefined;
}

/** As ações que vão ao banco pelo cliente (contexto_salvar, modo_teste_definir e concluir_onboarding). */
export function criarAcoesOnboardingBanco({ cliente, queryClient, base, aoGravarContexto, acordarMotor }: DepsAcoesOnboarding) {
  const salvarContexto = async (respostas: RespostasGravadas): Promise<Resultado<VersaoGravada>> => {
    try {
      const mudancas: Record<string, string> = {};
      for (const campo of CAMPOS_DO_CONTEXTO) mudancas[campo] = (respostas[campo] ?? "").trim();
      const { data, error } = await cliente.rpc("contexto_salvar", {
        // nula só quando ainda não há versão (o banco confere e devolve contexto_mudou se já houver)
        p_base: base() as number,
        p_mudancas: mudancas,
        p_origem: "onboarding",
      });
      if (error) throw error;
      const versao = lerVersao(data);
      if (!versao) return { ok: false, erro: "falha", detalhe: "contexto_salvar sem id" };
      aoGravarContexto(versao);
      void queryClient.invalidateQueries({ queryKey: CHAVES.contexto });
      return { ok: true, id: String(versao.id), valor: versao };
    } catch (e) {
      const t = traduzirErro(e);
      if (t.erro === "sem_acesso") void queryClient.invalidateQueries({ queryKey: CHAVES.eu });
      return { ok: false, ...t };
    }
  };

  const ligarModoTeste = async (): Promise<ResultadoModoTeste> => {
    try {
      const { error } = await cliente.rpc("modo_teste_definir", { p_ligado: true });
      if (error) throw error;
      // o indicador e o cartão da Configuração leem o modo ligado na chegada à plataforma
      void queryClient.invalidateQueries({ queryKey: RAIZ_MODO_TESTE });
      return { ok: true };
    } catch (e) {
      const t = erroDoModoTeste(e);
      if (t.erro === "sem_acesso") void queryClient.invalidateQueries({ queryKey: CHAVES.eu });
      return { ok: false, ...t };
    }
  };

  const concluir = async (): Promise<Resultado<string>> => {
    try {
      const { data, error } = await cliente.rpc("concluir_onboarding");
      if (error) throw error;
      if (typeof data !== "string" || !data) return { ok: false, erro: "falha", detalhe: "concluir_onboarding sem data" };
      // A guarda de / lê o "concluído" do cache: grava já, e relê do banco por trás.
      const chave = opcoesConfiguracao(cliente).queryKey;
      queryClient.setQueryData<ConfiguracaoDados>(chave, (atual) =>
        atual ? { ...atual, onboarding_concluido_em: data } : atual,
      );
      void queryClient.invalidateQueries({ queryKey: CHAVES.configuracao });
      // a Nina já pode atender: o toque sai sem esperar (um toque que falha é aceito, decisão 2)
      if (acordarMotor) {
        try {
          void Promise.resolve(acordarMotor()).catch(() => {});
        } catch {
          // sem o toque, o motor acorda na próxima mensagem
        }
      }
      return { ok: true, valor: data };
    } catch (e) {
      const t = traduzirErro(e);
      if (t.erro === "sem_acesso") void queryClient.invalidateQueries({ queryKey: CHAVES.eu });
      return { ok: false, ...t };
    }
  };

  return { salvarContexto, ligarModoTeste, concluir };
}

/** Depois de gravar a conexão ou a chave, as leituras delas ficam velhas. */
function aposServidor<E, R extends { ok: boolean; erro?: string }>(
  queryClient: QueryClient,
  chave: readonly string[],
  chamar: (e: E) => Promise<R>,
): (e: E) => Promise<R> {
  return async (entrada) => {
    const r = await chamar(entrada);
    if (r.ok) void queryClient.invalidateQueries({ queryKey: chave });
    else if (r.erro === "sem_acesso") void queryClient.invalidateQueries({ queryKey: CHAVES.eu });
    return r;
  };
}

/** A função de servidor opcional; sem ela, a chamada rejeita (como uma falha de rede). */
function semFuncao<E, R>(fn: ((e: E) => Promise<R>) | undefined, nome: string): (e: E) => Promise<R> {
  return fn ?? (() => Promise.reject(new Error(`${nome} não está ligado`)));
}

/** O membro logado no modo banco: o Eu que a rota pôs no cache. */
function membroLogadoBanco(cliente: ClienteSupabase, queryClient: QueryClient): MembroLogado {
  const opcoes = opcoesEu(cliente);
  return { emCache: () => queryClient.getQueryData(opcoes.queryKey)?.id ?? null };
}

/** A raiz da leitura do QR pendente do onboarding (seção 10); a chave de cada leitura leva o membro. */
const CHAVE_QR_PENDENTE_ONBOARDING = [...CHAVES.qrPendente, "onboarding"] as const;

/**
 * O QR da Evolution pendente do onboarding, lido do banco pelo servidor. Nunca rejeita: a falha, a
 * resposta fora do formato e a função ausente valem "nenhum" (a etapa abre no formulário).
 */
async function lerQrPendenteOnboarding(servidor: ServidorOnboarding): Promise<QrPendente | null> {
  if (!servidor.lerQrPendente) return null;
  try {
    const r = await servidor.lerQrPendente({ lugar: "onboarding" });
    return r.ok ? lerQrPendenteDe(r.pendente) : null;
  } catch {
    return null;
  }
}

/** O que o banco já tem, nas leituras comuns da camada (as mesmas chaves do React Query da plataforma). */
function useGravadoBanco(cliente: ClienteSupabase, servidor: { current: ServidorOnboarding }): Leitura<GravadoOnboarding> {
  const conexao = useQuery(opcoesConexaoAtiva(cliente));
  const chaves = useQuery(opcoesChaves(cliente, true));
  const contexto = useQuery(opcoesContextoAtual(cliente));
  // a guarda da rota já leu a configuração (onboardingDaEmpresaConcluido): vem do cache. Ela só diz
  // se a voz já foi escolhida; a falha dela não segura o onboarding.
  const configuracao = useQuery(opcoesConfiguracao(cliente));
  // o QR da Evolution pendente (seção 10): a etapa WhatsApp o lê só na montagem, então a primeira
  // etapa espera uma leitura nova a cada montagem do onboarding (nunca a guardada de antes, nem a que
  // uma montagem anterior deixou no ar: outro aparelho pode ter começado uma tentativa no meio). A
  // chave leva o membro (o Eu que a rota leu: a leitura de uma conta nunca vale para outra) e a
  // montagem (cada montagem tem a sua leitura; a de antes some, gcTime 0). Ela nunca falha (a falha
  // vale "nenhum") e não relê sozinha
  const queryClient = useQueryClient();
  const membro = queryClient.getQueryData(opcoesEu(cliente).queryKey)?.id ?? "sem-membro";
  const [montagem] = useState(novaTentativa);
  const qrPendente = useQuery({
    queryKey: [...CHAVE_QR_PENDENTE_ONBOARDING, membro, montagem],
    queryFn: () => lerQrPendenteOnboarding(servidor.current),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: false,
  });
  // pronta só com uma leitura desta montagem terminada de fato: um esquecer (setQueriesData) no meio
  // da leitura também conta como "dado depois da montagem", mas a leitura ainda está no ar. Uma vez
  // pronta, fica pronta nesta montagem (as releituras depois não fecham o onboarding de novo)
  const qrLido = useRef(false);
  if (!qrLido.current && qrPendente.isFetchedAfterMount && !qrPendente.isFetching) qrLido.current = true;
  const qrLidoAgora = qrLido.current;
  const consultas = [conexao, chaves, contexto];
  const comErro = consultas.find((q) => q.error);
  const carregando = (consultas.some((q) => q.isPending) || !qrLidoAgora) && !comErro;
  const dados = useMemo<GravadoOnboarding | undefined>(
    () =>
      conexao.data !== undefined && chaves.data !== undefined && contexto.data !== undefined && qrLidoAgora
        ? {
            ...gravadoDasLeituras(conexao.data, chaves.data, contexto.data, configuracao.data),
            qrPendente: qrPendente.data ?? null,
          }
        : undefined,
    [conexao.data, chaves.data, contexto.data, configuracao.data, qrPendente.data, qrLidoAgora],
  );
  return {
    dados: comErro ? undefined : dados,
    carregando,
    erro: comErro?.error ? traduzirErro(comErro.error).erro : null,
    tentarDeNovo: () => {
      for (const q of consultas) if (q.error || q.data === undefined) void q.refetch();
    },
  };
}

/** O modo banco: o cliente do navegador e as funções de servidor (as reais, ou falsas nos testes). */
export function useDadosOnboardingBanco(cliente: ClienteSupabase, servidor: ServidorOnboarding): DadosOnboarding {
  const queryClient = useQueryClient();
  const servidorRef = useRef(servidor);
  servidorRef.current = servidor;
  const gravado = useGravadoBanco(cliente, servidorRef);
  // a base do contexto_salvar: a última versão gravada por esta tela, senão a que o banco tem
  const baseGravada = useRef<number | null>(null);
  const baseLida = useRef<number | null>(null);
  baseLida.current = gravado.dados?.contexto?.id ?? null;

  const acoes = useMemo(() => {
    // a tentativa acabou (ou foi salva) aqui: a leitura guardada dela não reabre o QR numa montagem
    // nova. Só a daquela tentativa (sem a tentativa, o Sair: qualquer uma); a de outra fica
    const esquecerPendente = (tentativa?: string) => {
      for (const [chave, atual] of queryClient.getQueriesData<QrPendente | null>({ queryKey: CHAVE_QR_PENDENTE_ONBOARDING })) {
        if (atual && (!tentativa || atual.tentativa === tentativa)) queryClient.setQueryData(chave, null);
      }
    };
    const banco = criarAcoesOnboardingBanco({
      cliente,
      queryClient,
      base: () => {
        const a = baseGravada.current;
        const b = baseLida.current;
        if (a === null) return b;
        return b === null ? a : Math.max(a, b);
      },
      aoGravarContexto: (v) => {
        baseGravada.current = v.id;
      },
      acordarMotor: () => servidorRef.current.acordarMotor?.() ?? Promise.resolve(),
    });
    const transcrever = servidorRef.current.transcreverResposta;
    return {
      ...banco,
      ...(transcrever
        ? {
            transcreverResposta: async (e: AudioResposta) => {
              const r = await (servidorRef.current.transcreverResposta ?? transcrever)(e);
              if (r.ok) return r;
              if (r.erro === "sem_acesso") {
                void queryClient.invalidateQueries({ queryKey: CHAVES.eu });
              } else if (r.mensagem === "chave_recusada" || r.mensagem === "sem_chave") {
                // a chave que transcrevia foi recusada (ou já não há uma): as chaves relidas dizem
                // se o microfone continua (outra chave da ordem) ou sai
                void queryClient.invalidateQueries({ queryKey: CHAVES.chaves });
              }
              return r;
            },
          }
        : {}),
      salvarConexao: aposServidor(queryClient, CHAVES.conexao, (e: EntradaSalvarConexao) => servidorRef.current.salvarConexao(e)),
      salvarChaveIA: aposServidor(queryClient, CHAVES.chaves, (e: EntradaSalvarChaveIA) => servidorRef.current.salvarChaveIA(e)),
      pedirQr: (e: EntradaQr) => servidorRef.current.pedirQr(e),
      listarVozes: () => servidorRef.current.listarVozes(),
      escolherVoz: aposServidor(queryClient, CHAVES.configuracao, (e: EntradaEscolherVoz) => servidorRef.current.escolherVoz(e)),
      desconectarCelular: (e: EntradaDesconectarCelularTela) => servidorRef.current.desconectarCelular(e),
      pedirQrRetomada: (e: Omit<EntradaPedirQrRetomada, "lugar">) =>
        semFuncao(servidorRef.current.pedirQrRetomada, "pedirQrRetomada")({ ...e, lugar: "onboarding" }),
      salvarRetomada: aposServidor(queryClient, CHAVES.conexao, async (e: Omit<EntradaSalvarRetomada, "lugar">) => {
        const r = await semFuncao(servidorRef.current.salvarRetomada, "salvarRetomada")({ ...e, lugar: "onboarding" });
        // salvo, o registro saiu no servidor: a leitura guardada não abre mais o QR
        if (r.ok) esquecerPendente(e.tentativa);
        return r;
      }),
      marcarQrPendente: (e: MarcarQrPendenteOnboarding) => {
        const marcar = servidorRef.current.marcarQrPendente;
        // sem a função, ou com um Sair em curso nesta aba: nada vai ao servidor
        if (!marcar || gravacoesQrParadas()) return Promise.resolve<GravacaoQr>("recusada");
        // o Sair espera esta gravação (qrPendente.ts), para ela não fazer o registro voltar depois
        return acompanharGravacaoQr(
          (async (): Promise<GravacaoQr> => {
            try {
              const r = await marcar({ ...e, lugar: "onboarding" });
              if (r.ok) {
                void queryClient.invalidateQueries({ queryKey: CHAVE_QR_PENDENTE_ONBOARDING });
                return "gravada";
              }
              if (r.erro === "sem_acesso") void queryClient.invalidateQueries({ queryKey: CHAVES.eu });
              // só o que o servidor recusa antes de gravar é certeza de nada gravado; o erro_ao_gravar
              // pode ter gravado (a resposta do banco se perdeu), e a obsoleta deixa outra tentativa lá
              return r.erro === "sem_acesso" || r.erro === "dados_invalidos" ? "recusada" : "incerta";
            } catch {
              return "incerta";
            }
          })(),
        );
      },
      apagarQrPendente: async (tentativa?: string, dono?: string | null) => {
        const apagar = servidorRef.current.apagarQrPendente;
        const pedido = tentativa ? { tentativa } : dono ? { dono } : null;
        if (pedido) esquecerPendente(tentativa);
        if (!apagar || !pedido) return;
        try {
          await apagar(pedido);
        } catch {
          // o registro vence sozinho em 30 minutos
        }
      },
      conexaoDaTentativa: async (e: EntradaConexaoDaTentativa, tentativa?: string): Promise<ConexaoSalvaEmOutraTela | null> => {
        // o registro desta tentativa saiu (sem_pendente): a leitura guardada dela não reabre o QR
        if (tentativa) esquecerPendente(tentativa);
        const r = await semFuncao(servidorRef.current.conexaoDaTentativa, "conexaoDaTentativa")(e);
        if (!r.ok) throw new Error(r.erro);
        // outra tela salvou: a conexão relida traz o número novo
        if (r.conexao) void queryClient.invalidateQueries({ queryKey: CHAVES.conexao });
        return r.conexao;
      },
      membro: membroLogadoBanco(cliente, queryClient),
      usarChaveElevenLabs: aposServidor(queryClient, CHAVES.chaves, (e: EntradaUsarChaveElevenLabs) =>
        servidorRef.current.usarChaveElevenLabs(e),
      ),
    };
  }, [cliente, queryClient]);

  return useMemo(() => ({ gravado, ...acoes }), [gravado, acoes]);
}

/* ---------- provedor ---------- */

const ContextoDadosOnboarding = createContext<DadosOnboarding | null>(null);

/** Os dados do onboarding. Só dentro do `<ProvedorDadosOnboarding>` (o Onboarding monta). */
/**
 * O que já foi gravado, sem exigir o provedor: fora do `<ProvedorDadosOnboarding>` (uma etapa
 * montada sozinha num teste), null.
 */
export function useGravadoOnboarding(): GravadoOnboarding | null {
  return useContext(ContextoDadosOnboarding)?.gravado.dados ?? null;
}

export function useDadosOnboarding(): DadosOnboarding {
  const valor = useContext(ContextoDadosOnboarding);
  if (!valor) throw new Error("useDadosOnboarding() precisa do <ProvedorDadosOnboarding> em volta (o Onboarding põe).");
  return valor;
}

export function ProvedorDadosOnboarding({ dados, children }: { dados: DadosOnboarding; children: ReactNode }) {
  return createElement(ContextoDadosOnboarding.Provider, { value: dados }, children);
}

/* ---------- modo de teste (sem banco) ---------- */

export interface OpcoesDadosMemoria {
  gravado?: GravadoOnboarding;
  /** O membro logado (null por padrão: sem membro conhecido, a Evolution não grava o QR pendente). */
  dono?: string | null;
  salvarConexao?: DadosOnboarding["salvarConexao"];
  salvarChaveIA?: DadosOnboarding["salvarChaveIA"];
  pedirQr?: DadosOnboarding["pedirQr"];
  listarVozes?: DadosOnboarding["listarVozes"];
  escolherVoz?: DadosOnboarding["escolherVoz"];
  desconectarCelular?: DadosOnboarding["desconectarCelular"];
  pedirQrRetomada?: DadosOnboarding["pedirQrRetomada"];
  salvarRetomada?: DadosOnboarding["salvarRetomada"];
  /** Padrão: não grava nada ("recusada"). */
  marcarQrPendente?: DadosOnboarding["marcarQrPendente"];
  /** Padrão: não faz nada. */
  apagarQrPendente?: DadosOnboarding["apagarQrPendente"];
  /** Padrão: nenhuma conexão. */
  conexaoDaTentativa?: DadosOnboarding["conexaoDaTentativa"];
  usarChaveElevenLabs?: DadosOnboarding["usarChaveElevenLabs"];
  salvarContexto?: DadosOnboarding["salvarContexto"];
  ligarModoTeste?: DadosOnboarding["ligarModoTeste"];
  concluir?: DadosOnboarding["concluir"];
  transcreverResposta?: DadosOnboarding["transcreverResposta"];
}

const NAO_LIGADO = (nome: string) => () => Promise.reject(new Error(`${nome} não foi passado ao modo de teste`));

/**
 * Os dados do onboarding sem banco, para os testes: o gravado já chegou (nada, por padrão) e cada
 * ação é a que o teste passar. Uma ação não passada rejeita (a tela mostra a falha de rede).
 */
export function criarDadosOnboardingMemoria(opcoes: OpcoesDadosMemoria = {}): DadosOnboarding {
  return {
    gravado: { dados: opcoes.gravado ?? NADA_GRAVADO, carregando: false, erro: null, tentarDeNovo: () => {} },
    membro: { emCache: () => opcoes.dono ?? null },
    salvarConexao: opcoes.salvarConexao ?? NAO_LIGADO("salvarConexao"),
    salvarChaveIA: opcoes.salvarChaveIA ?? NAO_LIGADO("salvarChaveIA"),
    pedirQr: opcoes.pedirQr ?? NAO_LIGADO("pedirQr"),
    listarVozes: opcoes.listarVozes ?? NAO_LIGADO("listarVozes"),
    escolherVoz: opcoes.escolherVoz ?? NAO_LIGADO("escolherVoz"),
    desconectarCelular: opcoes.desconectarCelular ?? NAO_LIGADO("desconectarCelular"),
    pedirQrRetomada: opcoes.pedirQrRetomada ?? NAO_LIGADO("pedirQrRetomada"),
    salvarRetomada: opcoes.salvarRetomada ?? NAO_LIGADO("salvarRetomada"),
    marcarQrPendente: opcoes.marcarQrPendente ?? (() => Promise.resolve<GravacaoQr>("recusada")),
    apagarQrPendente: opcoes.apagarQrPendente ?? (() => Promise.resolve()),
    conexaoDaTentativa: opcoes.conexaoDaTentativa ?? (() => Promise.resolve(null)),
    usarChaveElevenLabs: opcoes.usarChaveElevenLabs ?? NAO_LIGADO("usarChaveElevenLabs"),
    salvarContexto: opcoes.salvarContexto ?? (() => Promise.resolve({ ok: true, valor: { id: 1, numero: 1 } })),
    ligarModoTeste: opcoes.ligarModoTeste ?? (() => Promise.resolve({ ok: true })),
    concluir: opcoes.concluir ?? (() => Promise.resolve({ ok: true, valor: "2026-11-02T12:00:00-03:00" })),
    // sem ela, não há microfone (o modo de teste só o mostra quando o teste passa a transcrição)
    ...(opcoes.transcreverResposta ? { transcreverResposta: opcoes.transcreverResposta } : {}),
  };
}
