// A conferência dos arquivos de mídia dos clipes (o MP4 e a capa JPEG), para o teste do catálogo
// (cl2-clipes-catalogo). Só lê os bytes, sem dependência: roda em qualquer cópia. A conferência pela
// decodificação inteira (ffmpeg) é à parte e só roda onde o ffmpeg existe (`decodificar`).

import { spawnSync } from "node:child_process";

export interface Caixa {
  tipo: string;
  inicio: number;
  /** Onde começa o conteúdo: depois dos 8 bytes do cabeçalho, ou dos 16 com o tamanho de 64 bits. */
  conteudo: number;
  fim: number;
}

/** As caixas (atoms) de um trecho do MP4: tamanho em 32 bits, ou em 64 quando ele vale 1; 0 vai até o fim. */
export function caixas(buf: Buffer, inicio = 0, fim = buf.length): Caixa[] {
  const lista: Caixa[] = [];
  let i = inicio;
  while (i + 8 <= fim) {
    let tamanho = buf.readUInt32BE(i);
    const tipo = buf.toString("latin1", i + 4, i + 8);
    let cabecalho = 8;
    if (tamanho === 1) {
      if (i + 16 > fim) throw new Error(`caixa "${tipo}" fora do arquivo em ${i}`);
      tamanho = Number(buf.readBigUInt64BE(i + 8));
      cabecalho = 16;
    } else if (tamanho === 0) tamanho = fim - i;
    if (tamanho < cabecalho || i + tamanho > fim) throw new Error(`caixa "${tipo}" fora do arquivo em ${i}`);
    lista.push({ tipo, inicio: i, conteudo: i + cabecalho, fim: i + tamanho });
    i += tamanho;
  }
  return lista;
}

/** A caixa num caminho de tipos a partir de `pai` ("mdia", "minf", "stbl"…), ou null. */
function achar(buf: Buffer, pai: Caixa, ...caminho: string[]): Caixa | null {
  let atual: Caixa | null = pai;
  for (const tipo of caminho) {
    if (!atual) return null;
    atual = caixas(buf, atual.conteudo, atual.fim).find((c) => c.tipo === tipo) ?? null;
  }
  return atual;
}

export interface Faixa {
  /** O handler_type: "vide", "soun"… */
  tipo: string;
  /** O formato da 1ª entrada do stsd: "avc1", "hvc1"… */
  codec: string | null;
  amostras: number;
  duracao: number;
  largura: number;
  altura: number;
}

/** As faixas do `moov`, com o que dá para ler sem decodificar. */
export function faixas(buf: Buffer, moov: Caixa): Faixa[] {
  return caixas(buf, moov.conteudo, moov.fim)
    .filter((c) => c.tipo === "trak")
    .map((trak) => {
      // hdlr: versão e flags (4), pre_defined (4) e o handler_type
      const hdlr = achar(buf, trak, "mdia", "hdlr");
      // stsd: versão e flags (4), quantas entradas (4) e a 1ª entrada (tamanho e formato)
      const stsd = achar(buf, trak, "mdia", "minf", "stbl", "stsd");
      // stsz: versão e flags (4), tamanho fixo (4) e quantas amostras
      const stsz = achar(buf, trak, "mdia", "minf", "stbl", "stsz");
      // mdhd: na versão 1 as datas e a duração têm 64 bits
      const mdhd = achar(buf, trak, "mdia", "mdhd");
      // tkhd: largura e altura em 16.16 nos últimos 8 bytes
      const tkhd = achar(buf, trak, "tkhd");
      let duracao = 0;
      if (mdhd) {
        const v1 = buf[mdhd.conteudo] === 1;
        duracao = v1 ? Number(buf.readBigUInt64BE(mdhd.conteudo + 24)) : buf.readUInt32BE(mdhd.conteudo + 16);
      }
      return {
        tipo: hdlr ? buf.toString("latin1", hdlr.conteudo + 8, hdlr.conteudo + 12) : "?",
        codec: stsd && stsd.fim >= stsd.conteudo + 16 ? buf.toString("latin1", stsd.conteudo + 12, stsd.conteudo + 16) : null,
        amostras: stsz ? buf.readUInt32BE(stsz.conteudo + 8) : 0,
        duracao,
        largura: tkhd ? buf.readUInt32BE(tkhd.fim - 8) >>> 16 : 0,
        altura: tkhd ? buf.readUInt32BE(tkhd.fim - 4) >>> 16 : 0,
      };
    });
}

/** O H.264 toca em todo navegador; o HEVC e o AV1, não em todos. */
const CODECS_VIDEO = new Set(["avc1", "avc3"]);

/**
 * O que falta num MP4 para o "Ver onde achar": ser MP4; ter o `moov` antes do `mdat` (faststart: o
 * navegador começa a tocar antes de baixar tudo); ter uma faixa de vídeo H.264 com quadros, duração e
 * tamanho; não ter som; e ter dados no `mdat`. Vazio: tudo certo. Não decodifica (ver `decodificar`).
 */
export function problemasMp4(buf: Buffer): string[] {
  let topo: Caixa[];
  try {
    topo = caixas(buf);
  } catch (e) {
    return [(e as Error).message];
  }
  if (topo[0]?.tipo !== "ftyp") return ["não é MP4 (sem ftyp no início)"];
  const moov = topo.find((x) => x.tipo === "moov");
  const mdat = topo.find((x) => x.tipo === "mdat");
  if (!moov || !mdat) return ["sem moov ou sem mdat"];
  const problemas: string[] = [];
  if (moov.inicio > mdat.inicio) problemas.push("sem faststart (o moov vem depois do mdat)");
  if (mdat.fim <= mdat.conteudo) problemas.push("mdat vazio");
  let lidas: Faixa[];
  try {
    lidas = faixas(buf, moov);
  } catch (e) {
    return [...problemas, (e as Error).message];
  }
  const videos = lidas.filter((f) => f.tipo === "vide");
  if (videos.length !== 1) problemas.push(videos.length ? "mais de uma faixa de vídeo" : "sem faixa de vídeo");
  for (const v of videos) {
    if (!v.codec || !CODECS_VIDEO.has(v.codec)) problemas.push(`vídeo em ${v.codec ?? "formato desconhecido"}, não H.264`);
    if (v.amostras < 1) problemas.push("vídeo sem quadros");
    if (v.duracao < 1) problemas.push("vídeo sem duração");
    if (v.largura < 1 || v.altura < 1) problemas.push("vídeo sem largura ou altura");
  }
  if (lidas.some((f) => f.tipo === "soun")) problemas.push("com faixa de som");
  return problemas;
}

/** Os marcadores SOF (início do quadro) do JPEG, que trazem a altura e a largura. */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const DHT = 0xc4;
const DQT = 0xdb;
const SOS = 0xda;
const EOI = 0xd9;

/**
 * O que falta numa capa JPEG para ser uma imagem: o início (SOI) e o fim (EOI), as tabelas de
 * quantização (DQT) e de Huffman (DHT), um quadro (SOF) com altura e largura e o começo da imagem
 * (SOS) com dados depois dele. Não decodifica (ver `decodificar`, que também lê a capa).
 */
export function problemasJpeg(buf: Buffer): string[] {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return ["não é JPEG"];
  const problemas: string[] = [];
  if (buf[buf.length - 2] !== 0xff || buf[buf.length - 1] !== EOI) problemas.push("JPEG cortado (sem o fim)");
  const vistos = new Set<number>();
  let tamanho: { largura: number; altura: number } | null = null;
  let dados = -1;
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) {
      problemas.push(`JPEG com segmento quebrado em ${i}`);
      break;
    }
    // bytes 0xFF de enchimento antes do marcador
    if (buf[i + 1] === 0xff) {
      i += 1;
      continue;
    }
    const marcador = buf[i + 1]!;
    if (marcador === EOI) break;
    const comprimento = buf.readUInt16BE(i + 2);
    if (comprimento < 2 || i + 2 + comprimento > buf.length) {
      problemas.push(`JPEG com segmento quebrado em ${i}`);
      break;
    }
    vistos.add(marcador);
    if (SOF.has(marcador) && comprimento >= 7) tamanho = { altura: buf.readUInt16BE(i + 5), largura: buf.readUInt16BE(i + 7) };
    if (marcador === SOS) {
      dados = i + 2 + comprimento;
      break;
    }
    i += 2 + comprimento;
  }
  if (!vistos.has(DQT)) problemas.push("JPEG sem tabela de quantização (DQT)");
  if (!vistos.has(DHT)) problemas.push("JPEG sem tabela de Huffman (DHT)");
  if (!tamanho) problemas.push("JPEG sem quadro (SOF)");
  else if (tamanho.largura < 1 || tamanho.altura < 1) problemas.push("JPEG sem largura ou altura");
  if (dados < 0) problemas.push("JPEG sem imagem (SOS)");
  // os dados da imagem vão do fim do SOS até o EOI final
  else if (buf.length - 2 - dados < 1) problemas.push("JPEG sem dados de imagem");
  return problemas;
}

/** O ffmpeg desta máquina, se houver (a cópia do membro pode não ter: a decodificação é a mais). */
export function temFfmpeg(): boolean {
  const r = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  return r.status === 0;
}

/**
 * Decodifica o arquivo inteiro com o ffmpeg (o vídeo, quadro a quadro, ou a capa): o erro que ele
 * aponta, ou "" quando decodifica limpo.
 */
export function decodificar(caminho: string): string {
  const r = spawnSync("ffmpeg", ["-v", "error", "-nostdin", "-i", caminho, "-f", "null", "-"], { encoding: "utf8" });
  if (r.status !== 0) return (r.stderr || `ffmpeg saiu com ${r.status}`).trim();
  return (r.stderr ?? "").trim();
}
