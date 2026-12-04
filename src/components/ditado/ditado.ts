// O ditado: grava pelo microfone (MediaRecorder), manda o áudio ao servidor, que o transcreve com a
// mesma ordem de chaves que ouve os leads (src/features/ia/escuta.ts), e devolve o texto à tela, que o
// põe no campo, sem enviar nada. É o miolo do microfone da conversa do onboarding (EtapaConversa) e do
// botão Ditar dos campos de texto da plataforma (Ditar.tsx).
//
// - pedindo (o navegador pede o microfone) → gravando (o tempo corre; aos 2 min, para sozinha) →
//   transcrevendo → parado. Cancelar (o botão ou o Esc) vale em qualquer fase e descarta o áudio.
// - O microfone é solto (as faixas param) ao parar, ao cancelar, ao trocar de chave e ao desmontar.
// - Cada resultado volta marcado com a chave que iniciou a gravação (a pergunta do onboarding, o
//   contato da ficha): se a chave mudou no meio, a gravação para e o que vier depois é descartado.
import { useCallback, useEffect, useRef, useState } from "react";

import {
  MAX_BYTES_AUDIO_RESPOSTA,
  MAX_DURACAO_RESPOSTA_MS,
  TAXA_AUDIO_RESPOSTA_BPS,
} from "@/features/plataforma/dados/resposta-falada";
import { escolherFormatoAudio, pararFaixas, podeGravarAudio } from "@/lib/audio";

/** O áudio que o navegador gravou e quanto ele durou, como vai ao servidor. */
export type AudioDitado = { audio: Blob; duracaoMs: number };

/**
 * O que o servidor devolve (servidor.server.ts, ResultadoTranscreverResposta): o texto, ou o código
 * do que falhou em `mensagem` (os de `ERROS_DO_SERVIDOR`; o resto vira "falha").
 */
export type ResultadoDitado =
  | { ok: true; texto: string }
  | { ok: false; erro: "sem_acesso" }
  | { ok: false; erro: "falha"; mensagem: string };

/** Quem transcreve: a função de servidor (ou uma falsa, nos testes e na bancada). */
export type TranscreverDitado = (e: AudioDitado) => Promise<ResultadoDitado>;

/** A chave da gravação: a pergunta do onboarding, o contato da ficha, o campo do Contexto. */
export type ChaveDitado = string | number;

export type FaseDitado = "parado" | "pedindo" | "gravando" | "transcrevendo";

/** Por que o ditado não deu texto. O texto de cada um está em `textoErroDitado`. */
export type ErroDitado =
  // no navegador
  | "permissao"
  | "sem_microfone"
  | "microfone"
  | "gravador"
  | "interrompida"
  | "vazio"
  | "curto"
  /** A chave mudou no meio (outra pergunta, outro contato): o texto não entra. */
  | "outra_pergunta"
  | "rede"
  // do servidor
  | "sem_acesso"
  | "sem_chave"
  | "fora_do_lovable"
  | "grande"
  | "formato"
  | "ocupado"
  | "chave_recusada"
  | "sem_credito"
  | "nao_entendi"
  | "demorou"
  | "falha";

/** O fim de uma gravação, marcado com a chave que a iniciou. */
export type FimDitado =
  | { ok: true; texto: string; chave: ChaveDitado }
  | { ok: false; erro: ErroDitado; chave: ChaveDitado };

/** A gravação para sozinha aos 2 minutos e vai para a transcrição (o servidor aceita até isso). */
export const GRAVACAO_MAX_MS = MAX_DURACAO_RESPOSTA_MS;
/** Menos que isto é um toque sem querer: nada vai ao servidor (nem custa). */
export const GRAVACAO_MIN_MS = 1_000;

const ERROS_DO_SERVIDOR: readonly ErroDitado[] = [
  "sem_chave",
  "fora_do_lovable",
  "grande",
  "formato",
  "ocupado",
  "chave_recusada",
  "sem_credito",
  "nao_entendi",
  "demorou",
];

/** O código da falha do servidor, para a tela. */
export function erroDoServidor(r: Exclude<ResultadoDitado, { ok: true }>): ErroDitado {
  if (r.erro === "sem_acesso") return "sem_acesso";
  const codigo = r.mensagem as ErroDitado;
  return ERROS_DO_SERVIDOR.includes(codigo) ? codigo : "falha";
}

/**
 * O que a tela diz quando o ditado não deu texto: o que houve e o que fazer. Neutro, para qualquer
 * campo (o onboarding tem o texto dele, que fala de "resposta": conversa/ditado.ts).
 */
export function textoErroDitado(erro: ErroDitado): string {
  switch (erro) {
    case "permissao":
      return "O navegador não deixou usar o microfone. Libere o microfone para este site (no cadeado, ao lado do endereço) e tente de novo, ou escreva o texto.";
    case "sem_microfone":
      return "Nenhum microfone encontrado neste aparelho. Escreva o texto.";
    case "microfone":
      return "Não deu para usar o microfone agora. Tente de novo ou escreva o texto.";
    case "gravador":
      return "Este navegador não conseguiu gravar o áudio. Escreva o texto.";
    case "interrompida":
      return "A gravação foi interrompida (o microfone parou de responder). O áudio foi descartado: dite de novo ou escreva o texto.";
    case "vazio":
      return "A gravação ficou vazia. Tente ditar de novo.";
    case "curto":
      return "A gravação ficou curta demais. Aperte Ditar, fale e aperte de novo para terminar.";
    case "outra_pergunta":
      return "O texto ditado era de outro lugar e não entrou neste campo.";
    case "rede":
      return "Não deu para enviar o áudio. Confira a sua internet e tente de novo.";
    case "sem_acesso":
      return "Só quem é da equipe desta Nina pode ditar. Escreva o texto.";
    case "sem_chave":
      return "Nenhuma chave desta Nina transcreve áudio. Escreva o texto.";
    case "fora_do_lovable":
      // sem chave que transcreva, quem ouve é a IA do Lovable, que só existe dentro do Lovable
      return "Sem uma chave que transcreva, quem ouve o áudio é a IA do Lovable, que só funciona dentro do Lovable: na prévia ou no site publicado. Aqui, escreva o texto.";
    case "grande":
      return "O áudio ficou grande demais (o limite é de 2 minutos de fala). Dite um trecho mais curto ou escreva.";
    case "formato":
      return "O áudio veio num formato que a transcrição não aceita. Escreva o texto.";
    case "ocupado":
      return "Ainda há outro áudio sendo transcrito. Espere um pouco e tente de novo.";
    case "chave_recusada":
      return "O provedor recusou a chave que transcreve o áudio. Escreva o texto; o admin confere a chave em Configuração.";
    case "sem_credito":
      return "A conta que transcreve o áudio está sem crédito (pela IA do Lovable, os créditos do workspace acabaram). Escreva o texto, ou recarregue e tente de novo.";
    case "nao_entendi":
      return "Não deu para entender o áudio. Fale mais perto do microfone e tente de novo, ou escreva.";
    case "demorou":
      return "A transcrição demorou demais. Tente de novo em instantes.";
    default:
      return "Não deu para transcrever agora. Tente de novo ou escreva o texto.";
  }
}

/** 0:07, 1:42. */
export function minutosSegundos(segundos: number): string {
  const s = Math.max(0, Math.floor(segundos));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export type Juncao = { texto: string; situacao: "inteiro" | "cortado" | "nao_coube" };

/**
 * O texto falado no fim da caixa, sem mexer no que já está nela. Entre os dois vai um espaço (nada,
 * se a caixa está vazia ou termina em espaço ou quebra; uma quebra, com `novaLinha`, para o texto
 * falado ficar como complemento de uma sugestão). O limite conta letras, como a caixa. Se o texto
 * falado não couber inteiro, entra o começo, até a última palavra que cabe; se não couber nada, a
 * caixa fica como está.
 */
export function juntarDitado(
  atual: string,
  falado: string,
  limite: number,
  { novaLinha = false }: { novaLinha?: boolean } = {},
): Juncao {
  const novo = falado.replace(/\s+/g, " ").trim();
  if (!novo) return { texto: atual, situacao: "inteiro" };
  const separador = !atual || /\s$/.test(atual) ? "" : novaLinha ? "\n" : " ";
  const livre = limite - Array.from(atual).length - Array.from(separador).length;
  const letras = Array.from(novo);
  if (letras.length <= livre) return { texto: atual + separador + novo, situacao: "inteiro" };
  if (livre <= 0) return { texto: atual, situacao: "nao_coube" };
  let parte = letras.slice(0, livre).join("");
  // corta na última palavra inteira (se o pedaço já termina num fim de palavra, ela fica)
  if (letras[livre] !== " ") {
    const espaco = parte.lastIndexOf(" ");
    if (espaco > 0) parte = parte.slice(0, espaco);
  }
  parte = parte.trimEnd();
  if (!parte) return { texto: atual, situacao: "nao_coube" };
  return { texto: atual + separador + parte, situacao: "cortado" };
}

export type Insercao = {
  /** O texto do campo com o ditado dentro (igual ao atual, se não coube nada). */
  texto: string;
  /** O que entra, com os espaços em volta, e onde (no texto de antes). */
  pedaco: string;
  em: number;
  /** Onde o ditado ficou e até onde vai (no texto novo): o cursor fica no fim dele. */
  inicio: number;
  fim: number;
  situacao: Juncao["situacao"];
};

/** O que vem logo antes e dispensa o espaço: espaço, quebra ou o que abre. */
const ABRE = /[\s(\[{“‘«]$/;
/** O que vem logo depois e dispensa o espaço: espaço, quebra ou pontuação que fecha. */
const FECHA = /^[\s.,;:!?)\]}”’»]/;

/**
 * O texto falado na posição do cursor (`posicao`; sem ela, no fim), sem apagar nada do que está no
 * campo: com uma seleção, o ditado entra no fim dela, e a seleção fica. Entre o ditado e o texto em
 * volta vai um espaço onde faltar (nada no começo do campo, depois de espaço, quebra ou parêntese
 * aberto, nem antes de pontuação). O limite conta como o `maxLength` do navegador (unidades de UTF-16, o jeito mais
 * estrito de contar: um campo que conta letras também nunca passa). Se o ditado não couber inteiro,
 * entra o começo, até a última palavra inteira que cabe; se não couber nenhuma, o campo fica como está.
 */
export function inserirDitado(
  atual: string,
  falado: string,
  { posicao, limite = Number.POSITIVE_INFINITY }: { posicao?: number | null; limite?: number } = {},
): Insercao {
  const novo = falado.replace(/\s+/g, " ").trim();
  let pos = posicao == null || !Number.isFinite(posicao) ? atual.length : Math.trunc(posicao);
  pos = Math.min(Math.max(pos, 0), atual.length);
  // nunca no meio de um emoji (o par de UTF-16): vai para depois dele
  const codigo = atual.charCodeAt(pos);
  if (pos > 0 && codigo >= 0xdc00 && codigo <= 0xdfff) pos += 1;
  const nada: Insercao = { texto: atual, pedaco: "", em: pos, inicio: pos, fim: pos, situacao: "inteiro" };
  if (!novo) return nada;
  const antes = atual.slice(0, pos);
  const depois = atual.slice(pos);
  const sepAntes = !antes || ABRE.test(antes) ? "" : " ";
  const sepDepois = !depois || FECHA.test(depois) ? "" : " ";
  const livre = limite - atual.length - sepAntes.length - sepDepois.length;
  let parte = novo;
  let situacao: Insercao["situacao"] = "inteiro";
  if (novo.length > livre) {
    if (livre <= 0) return { ...nada, situacao: "nao_coube" };
    // o maior começo que cabe, sem partir um emoji, cortado na última palavra inteira
    let corte = 0;
    for (const letra of novo) {
      if (corte + letra.length > livre) break;
      corte += letra.length;
    }
    parte = novo.slice(0, corte);
    // só palavras inteiras: sem nenhuma que caiba, nada entra
    if (novo[corte] !== " ") parte = parte.slice(0, Math.max(0, parte.lastIndexOf(" ")));
    parte = parte.trimEnd();
    if (!parte) return { ...nada, situacao: "nao_coube" };
    situacao = "cortado";
  }
  const pedaco = sepAntes + parte + sepDepois;
  const inicio = pos + sepAntes.length;
  return {
    texto: antes + pedaco + depois,
    pedaco,
    em: pos,
    inicio,
    fim: inicio + parte.length,
    situacao,
  };
}

type Gravador = {
  rec: MediaRecorder;
  stream: MediaStream;
  partes: Blob[];
  formato: string;
  inicio: number;
  /** A duração, medida no Parar (antes de o MediaRecorder entregar o último pedaço). */
  duracaoMs: number | null;
  chave: ChaveDitado;
  rodada: number;
};

export interface OpcoesDitado {
  /**
   * A chave da vez (a pergunta, o contato): o resultado volta marcado com a que iniciou a gravação,
   * e a troca no meio cancela. Sem ela, 0.
   */
  chave?: ChaveDitado | undefined;
  /** O servidor que transcreve (DadosOnboarding.transcreverResposta, ou o do ProvedorDitado). */
  transcrever: TranscreverDitado | undefined;
  /** Chamado uma vez por gravação que não foi cancelada: com o texto ou com o erro. */
  aoTerminar: (fim: FimDitado) => void;
  /** Chamado quando a gravação começa a pedir o microfone (o provedor para outro ditado em curso). */
  aoIniciar?: (() => void) | undefined;
}

export interface Ditado {
  fase: FaseDitado;
  /** Os segundos da gravação em andamento. */
  segundos: number;
  /** Pede o microfone e começa a gravar (só parado). */
  iniciar: () => void;
  /** Para a gravação e manda o áudio para transcrever. */
  parar: () => void;
  /** Desiste em qualquer fase: solta o microfone e descarta o áudio e o resultado que vier. */
  cancelar: () => void;
}

export function useDitado({ chave = 0, transcrever, aoTerminar, aoIniciar }: OpcoesDitado): Ditado {
  const [fase, setFase] = useState<FaseDitado>("parado");
  const [segundos, setSegundos] = useState(0);
  const faseRef = useRef<FaseDitado>("parado");
  const montado = useRef(true);
  // cada iniciar e cada cancelar trocam a rodada: o que chega de uma rodada velha é ignorado
  const rodada = useRef(0);
  const chaveDaRodada = useRef<ChaveDitado | null>(null);
  const gravador = useRef<Gravador | null>(null);
  const relogio = useRef<ReturnType<typeof setInterval> | null>(null);
  const limite = useRef<ReturnType<typeof setTimeout> | null>(null);

  const chaveRef = useRef(chave);
  chaveRef.current = chave;
  const transcreverRef = useRef(transcrever);
  transcreverRef.current = transcrever;
  const aoTerminarRef = useRef(aoTerminar);
  aoTerminarRef.current = aoTerminar;
  const aoIniciarRef = useRef(aoIniciar);
  aoIniciarRef.current = aoIniciar;

  const definir = useCallback((f: FaseDitado) => {
    faseRef.current = f;
    if (montado.current) setFase(f);
  }, []);

  const pararRelogios = useCallback(() => {
    if (relogio.current) clearInterval(relogio.current);
    if (limite.current) clearTimeout(limite.current);
    relogio.current = null;
    limite.current = null;
  }, []);

  /** Larga o gravador sem mandar nada: para o MediaRecorder e solta o microfone. */
  const soltarGravador = useCallback(() => {
    const g = gravador.current;
    gravador.current = null;
    if (!g) return;
    g.rec.ondataavailable = null;
    g.rec.onstop = null;
    g.rec.onerror = null;
    for (const faixa of g.stream.getTracks?.() ?? []) faixa.onended = null;
    try {
      if (g.rec.state !== "inactive") g.rec.stop();
    } catch {
      /* já parado */
    }
    pararFaixas(g.stream);
  }, []);

  const terminar = useCallback(
    (fim: FimDitado, r: number) => {
      if (r !== rodada.current || !montado.current) return;
      pararRelogios();
      chaveDaRodada.current = null;
      definir("parado");
      aoTerminarRef.current(fim);
    },
    [definir, pararRelogios],
  );

  const enviar = useCallback(
    (g: Gravador, audio: Blob, duracaoMs: number) => {
      const fazer = transcreverRef.current;
      if (!fazer) {
        terminar({ ok: false, erro: "falha", chave: g.chave }, g.rodada);
        return;
      }
      definir("transcrevendo");
      let pedido: Promise<ResultadoDitado>;
      try {
        pedido = Promise.resolve(fazer({ audio, duracaoMs }));
      } catch (erro) {
        pedido = Promise.reject(erro);
      }
      pedido.then(
        (r) =>
          terminar(
            r.ok
              ? { ok: true, texto: r.texto, chave: g.chave }
              : { ok: false, erro: erroDoServidor(r), chave: g.chave },
            g.rodada,
          ),
        () => terminar({ ok: false, erro: "rede", chave: g.chave }, g.rodada),
      );
    },
    [definir, terminar],
  );

  const parar = useCallback(() => {
    const g = gravador.current;
    if (!g || faseRef.current !== "gravando") return;
    pararRelogios();
    g.duracaoMs = Date.now() - g.inicio;
    // a tela já mostra a transcrição: o MediaRecorder entrega o último pedaço e chama o onstop
    definir("transcrevendo");
    try {
      g.rec.stop();
    } catch {
      soltarGravador();
      terminar({ ok: false, erro: "gravador", chave: g.chave }, g.rodada);
    }
  }, [definir, pararRelogios, soltarGravador, terminar]);

  const cancelar = useCallback(() => {
    rodada.current += 1;
    chaveDaRodada.current = null;
    pararRelogios();
    soltarGravador();
    if (faseRef.current !== "parado") definir("parado");
  }, [definir, pararRelogios, soltarGravador]);

  const iniciar = useCallback(() => {
    if (faseRef.current !== "parado") return;
    const minhaChave = chaveRef.current;
    const r = ++rodada.current;
    if (!podeGravarAudio()) {
      aoTerminarRef.current({ ok: false, erro: "gravador", chave: minhaChave });
      return;
    }
    chaveDaRodada.current = minhaChave;
    setSegundos(0);
    definir("pedindo");
    aoIniciarRef.current?.();
    let pedido: Promise<MediaStream>;
    try {
      pedido = navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (erro) {
      pedido = Promise.reject(erro);
    }
    pedido.then(
      (stream) => {
        // cancelado (ou desmontado) enquanto o navegador pedia: solta o microfone na hora
        if (r !== rodada.current || !montado.current) {
          pararFaixas(stream);
          return;
        }
        const formato = escolherFormatoAudio();
        let rec: MediaRecorder;
        try {
          // taxa fixa: 2 min ficam em ~480 kB, bem abaixo do teto do servidor (resposta-falada.ts)
          const opcoes: MediaRecorderOptions = { audioBitsPerSecond: TAXA_AUDIO_RESPOSTA_BPS };
          if (formato) opcoes.mimeType = formato;
          rec = new MediaRecorder(stream, opcoes);
        } catch {
          pararFaixas(stream);
          terminar({ ok: false, erro: "gravador", chave: minhaChave }, r);
          return;
        }
        const g: Gravador = {
          rec,
          stream,
          partes: [],
          formato,
          inicio: 0,
          duracaoMs: null,
          chave: minhaChave,
          rodada: r,
        };
        gravador.current = g;
        rec.ondataavailable = (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) g.partes.push(ev.data);
        };
        rec.onstop = () => {
          pararFaixas(g.stream);
          if (gravador.current !== g) return;
          gravador.current = null;
          // parou sozinho, sem o Parar (o microfone sumiu): o pedaço gravado não vai
          if (g.duracaoMs === null) {
            terminar({ ok: false, erro: "interrompida", chave: g.chave }, g.rodada);
            return;
          }
          const duracaoMs = g.duracaoMs;
          // o tipo sem os codecs: é o que o servidor confere (formatoDoMime)
          const tipo = (rec.mimeType || g.formato || "audio/webm").split(";")[0]!.trim();
          const audio = new Blob(g.partes, { type: tipo });
          if (audio.size === 0) terminar({ ok: false, erro: "vazio", chave: g.chave }, g.rodada);
          // o navegador que ignorou a taxa pedida: o servidor recusaria (e o pedido nem sairia inteiro)
          else if (audio.size > MAX_BYTES_AUDIO_RESPOSTA)
            terminar({ ok: false, erro: "grande", chave: g.chave }, g.rodada);
          else if (duracaoMs < GRAVACAO_MIN_MS)
            terminar({ ok: false, erro: "curto", chave: g.chave }, g.rodada);
          else enviar(g, audio, duracaoMs);
        };
        // A gravação que falha no meio (o MediaRecorder dá erro, ou o microfone some: a faixa acaba
        // sem que a tela a pare) não vai para a transcrição pela metade: o áudio é descartado.
        const interromper = () => {
          if (gravador.current !== g) return;
          soltarGravador();
          terminar({ ok: false, erro: "interrompida", chave: g.chave }, g.rodada);
        };
        rec.onerror = interromper;
        for (const faixa of stream.getTracks?.() ?? []) faixa.onended = interromper;
        try {
          rec.start();
        } catch {
          gravador.current = null;
          pararFaixas(stream);
          terminar({ ok: false, erro: "gravador", chave: minhaChave }, r);
          return;
        }
        g.inicio = Date.now();
        definir("gravando");
        relogio.current = setInterval(() => {
          if (montado.current) setSegundos(Math.floor((Date.now() - g.inicio) / 1000));
        }, 250);
        limite.current = setTimeout(() => parar(), GRAVACAO_MAX_MS);
      },
      (erro: unknown) => {
        const nome = (erro as { name?: string } | null)?.name;
        terminar(
          {
            ok: false,
            erro:
              nome === "NotAllowedError" || nome === "SecurityError"
                ? "permissao"
                : nome === "NotFoundError" || nome === "OverconstrainedError"
                  ? "sem_microfone"
                  : "microfone",
            chave: minhaChave,
          },
          r,
        );
      },
    );
  }, [definir, enviar, parar, soltarGravador, terminar]);

  // a pergunta mudou no meio (a pessoa enviou outra resposta): a gravação para e nada entra na caixa
  useEffect(() => {
    const daRodada = chaveDaRodada.current;
    if (daRodada === null || daRodada === chave || faseRef.current === "parado") return;
    cancelar();
    aoTerminarRef.current({ ok: false, erro: "outra_pergunta", chave: daRodada });
  }, [chave, cancelar]);

  // ao desmontar (sair da etapa): solta o microfone e ignora o que ainda vier
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      rodada.current += 1;
      pararRelogios();
      soltarGravador();
    };
  }, [pararRelogios, soltarGravador]);

  return { fase, segundos, iniciar, parar, cancelar };
}
