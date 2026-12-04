import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CLIPES_ONBOARDING, TEXTO_CLIPE, nomeDoLink, type IdClipe } from "@/features/onboarding/clipes";
import { MOTORES, ORDEM_PROVS, PROVS } from "@/features/onboarding/lista/dados";
import { VerOndeAchar } from "@/features/onboarding/lista/VerOndeAchar";
import { PROVEDOR_VOZ, TRANSCRITORES } from "@/features/plataforma/configuracao/dados";

import { caixas, decodificar, faixas, problemasJpeg, problemasMp4, temFfmpeg } from "./midia";

// CL2: o catálogo dos clipes do "Ver onde achar" (src/features/onboarding/clipes.ts) contra os
// arquivos de public/clipes/. Cada entrada entra junto com os arquivos dela: o vídeo existe, pesa até
// 3 MB, é faststart (o `moov` antes do `mdat`, para começar a tocar antes de baixar tudo), é H.264
// com quadros e sem faixa de som; a capa é um JPEG inteiro. Onde há ffmpeg, o vídeo também é
// decodificado do começo ao fim (sem ffmpeg, esse teste é pulado: a cópia do membro não precisa
// dele). O catálogo pode estar vazio (a cópia nasce assim e os testes passam): aí não há o que
// conferir, e nenhum link aparece. A leitura dos bytes está em ./midia.ts.

const PASTA = path.resolve(__dirname, "../../public/clipes");
const LIGACOES = path.resolve(__dirname, "../../public/ligacoes-meta");
const LIMITE_BYTES = 3 * 1024 * 1024;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const FFMPEG = temFfmpeg();

const arquivo = (url: string) => path.join(PASTA, url.replace(/^\/clipes\//, "").replace(/\?.*$/, ""));

describe("O catálogo dos clipes do onboarding", () => {
  it("cada entrada: id único com texto, data, endereços com ?v= e os arquivos certos em public/clipes/", () => {
    const ids = CLIPES_ONBOARDING.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CLIPES_ONBOARDING) {
      expect(Object.keys(TEXTO_CLIPE)).toContain(c.id);
      expect(c.gravadoEm, c.id).toMatch(DATA);
      expect(c.descricao.trim().length, c.id).toBeGreaterThan(20);
      expect(c.video).toBe(`/clipes/${c.id}.mp4?v=${c.gravadoEm}`);
      expect(c.cartaz).toBe(`/clipes/${c.id}.jpg?v=${c.gravadoEm}`);

      const mp4 = arquivo(c.video);
      expect(existsSync(mp4), `falta ${mp4}`).toBe(true);
      expect(statSync(mp4).size, `${c.id}.mp4 passa de 3 MB`).toBeLessThanOrEqual(LIMITE_BYTES);
      expect(problemasMp4(readFileSync(mp4)), `${c.id}.mp4`).toEqual([]);

      const jpg = arquivo(c.cartaz);
      expect(existsSync(jpg), `falta ${jpg}`).toBe(true);
      expect(problemasJpeg(readFileSync(jpg)), `${c.id}.jpg`).toEqual([]);
    }
  });

  it.skipIf(!FFMPEG)("cada vídeo e cada capa decodificam do começo ao fim (só onde há ffmpeg)", () => {
    for (const c of CLIPES_ONBOARDING) {
      for (const url of [c.video, c.cartaz]) {
        const caminho = arquivo(url);
        if (existsSync(caminho)) expect(decodificar(caminho), path.basename(caminho)).toBe("");
      }
    }
    // decodificar todos os clipes em 1920×1200 passa dos 5 s padrão com a suíte inteira em paralelo
  }, 120_000);

  it("public/clipes/ só tem os arquivos das entradas (sem clipe órfão pesando na cópia)", () => {
    const esperados = new Set(CLIPES_ONBOARDING.flatMap((c) => [`${c.id}.mp4`, `${c.id}.jpg`]));
    const presentes = existsSync(PASTA) ? readdirSync(PASTA).filter((n) => !n.startsWith(".")) : [];
    expect(presentes.filter((n) => !esperados.has(n))).toEqual([]);
  });

  it("o link aparece só para os provedores com clipe no catálogo", () => {
    const comClipe = new Set<string>(CLIPES_ONBOARDING.map((c) => c.id));
    for (const id of Object.keys(TEXTO_CLIPE) as IdClipe[]) {
      const { container, unmount } = render(<VerOndeAchar id={id} />);
      const botao = container.querySelector("button");
      if (comClipe.has(id)) expect(botao, id).toHaveAccessibleName(nomeDoLink(id));
      else expect(container, id).toBeEmptyDOMElement();
      unmount();
    }
  });
});

describe("Os textos dos clipes e os provedores que pedem chave", () => {
  it("cada id tem o título da janela e um nome de link inteiro (o assunto ou a chamada)", () => {
    for (const [id, texto] of Object.entries(TEXTO_CLIPE)) {
      expect(texto.titulo.trim(), id).not.toBe("");
      expect(Boolean(texto.assunto?.trim() || texto.chamada?.trim()), id).toBe(true);
      expect(nomeDoLink(id as IdClipe), id).not.toMatch(/\s{2}|undefined|^\s|\s$/);
    }
    // os títulos e os nomes não se repetem: cada janela e cada link dizem o que mostram
    const ids = Object.keys(TEXTO_CLIPE) as IdClipe[];
    expect(new Set(ids.map((id) => TEXTO_CLIPE[id].titulo)).size).toBe(ids.length);
    expect(new Set(ids.map(nomeDoLink)).size).toBe(ids.length);
  });

  it("todo provedor que pede chave tem um id de clipe com texto (o link passa o id do provedor)", () => {
    const ids = new Set(Object.keys(TEXTO_CLIPE));
    // o cérebro (a IA do Lovable não pede chave), a escuta e a voz
    for (const m of MOTORES.filter((x) => !x.semChave)) expect(ids, m.id).toContain(m.id);
    for (const tr of TRANSCRITORES) expect(ids, tr.id).toContain(tr.id);
    expect(ids).toContain(PROVEDOR_VOZ.id);
  });

  it("os gateways: um clipe por campo (ou um para vários), o do webhook e o de antes dos campos", () => {
    const clipes = (g: (typeof ORDEM_PROVS)[number]) =>
      Object.fromEntries(PROVS[g].campos.filter((c) => c.clipe).map((c) => [c.id, c.clipe]));
    expect(clipes("zernio")).toEqual({ apiKey: "zernio" });
    expect(clipes("zapi")).toEqual({ instanceId: "zapi" });
    expect(clipes("evolution")).toEqual({ serverUrl: "evolution", apiKey: "evolution" });
    // a Meta: os dois IDs num clipe, o token e o App Secret cada um no seu
    expect(clipes("meta")).toEqual({ phoneId: "meta-ids", wabaId: "meta-ids", token: "meta-token", appSecret: "meta-segredo" });
    expect(PROVS.meta.clipeWebhook).toBe("meta-webhook");
    expect(PROVS.meta.preparo).toEqual({ pergunta: "Ainda não tem o app?", clipes: ["meta-app"] });
    // a Zernio: um clipe por caminho de quem ainda não conectou o número (nunca a compra)
    expect(PROVS.zernio.preparo).toEqual({
      pergunta: "Ainda não conectou o número na Zernio?",
      clipes: ["zernio-numero", "zernio-coexistencia", "zernio-outro-provedor"],
    });
    // só a Meta tem webhook para colar; só a Meta e a Zernio têm a pergunta de antes dos campos
    for (const g of ORDEM_PROVS.filter((x) => x !== "meta")) expect(PROVS[g].clipeWebhook, g).toBeUndefined();
    for (const g of ORDEM_PROVS.filter((x) => x !== "meta" && x !== "zernio")) expect(PROVS[g].preparo, g).toBeUndefined();
    // todo id usado pelos gateways tem texto
    const usados = ORDEM_PROVS.flatMap((g) => [
      ...PROVS[g].campos.flatMap((c) => (c.clipe ? [c.clipe] : [])),
      ...(PROVS[g].clipeWebhook ? [PROVS[g].clipeWebhook] : []),
      ...(PROVS[g].preparo?.clipes ?? []),
    ]);
    for (const id of usados) expect(Object.keys(TEXTO_CLIPE), id).toContain(id);
  });
});

describe("A conferência das mídias (./midia.ts, o que o teste do catálogo usa)", () => {
  /** Uma caixa: tamanho, tipo e o conteúdo. */
  const caixa = (tipo: string, ...conteudo: Buffer[]) => {
    const corpo = Buffer.concat(conteudo);
    const cab = Buffer.alloc(8);
    cab.writeUInt32BE(8 + corpo.length);
    cab.write(tipo, 4, "latin1");
    return Buffer.concat([cab, corpo]);
  };
  /** A mesma caixa com o tamanho em 64 bits (o cabeçalho de 16 bytes). */
  const caixa64 = (tipo: string, ...conteudo: Buffer[]) => {
    const corpo = Buffer.concat(conteudo);
    const cab = Buffer.alloc(16);
    cab.writeUInt32BE(1);
    cab.write(tipo, 4, "latin1");
    cab.writeBigUInt64BE(BigInt(16 + corpo.length), 8);
    return Buffer.concat([cab, corpo]);
  };
  const u32 = (...n: number[]) => Buffer.concat(n.map((x) => { const b = Buffer.alloc(4); b.writeUInt32BE(x); return b; }));
  const hdlr = (handler: string) => caixa("hdlr", u32(0, 0), Buffer.from(handler, "latin1"), Buffer.alloc(12));
  /** tkhd da versão 0 (84 bytes de conteúdo), com a largura e a altura em 16.16 no fim. */
  const tkhd = (largura: number, altura: number) => caixa("tkhd", Buffer.alloc(76), u32(largura * 65536, altura * 65536));
  const mdhd = (duracao: number) => caixa("mdhd", u32(0, 0, 0, 1000, duracao), Buffer.alloc(4));
  const stsd = (codec: string) => caixa("stsd", u32(0, 1), caixa(codec, Buffer.alloc(8)));
  const stsz = (amostras: number) => caixa("stsz", u32(0, 0, amostras));
  type OpcoesTrak = { codec?: string; amostras?: number; duracao?: number; largura?: number; mdia64?: boolean };
  const trak = (handler: string, o: OpcoesTrak = {}) => {
    const stbl = caixa("stbl", stsd(o.codec ?? "avc1"), stsz(o.amostras ?? 30));
    const filhos = [mdhd(o.duracao ?? 13000), hdlr(handler), caixa("minf", stbl)];
    return caixa("trak", tkhd(o.largura ?? 1280, 800), (o.mdia64 ? caixa64 : caixa)("mdia", ...filhos));
  };
  const ftyp = caixa("ftyp", Buffer.from("isom", "latin1"));
  const mdat = caixa("mdat", Buffer.alloc(16));
  const mp4 = (...traks: Buffer[]) => Buffer.concat([ftyp, caixa("moov", ...traks), mdat]);

  it("lê as faixas: o handler, o codec, os quadros, a duração e o tamanho", () => {
    const buf = mp4(trak("vide"), trak("soun", { codec: "mp4a" }));
    const topo = caixas(buf);
    expect(topo.map((c) => c.tipo)).toEqual(["ftyp", "moov", "mdat"]);
    expect(faixas(buf, topo[1]!)).toEqual([
      { tipo: "vide", codec: "avc1", amostras: 30, duracao: 13000, largura: 1280, altura: 800 },
      { tipo: "soun", codec: "mp4a", amostras: 30, duracao: 13000, largura: 1280, altura: 800 },
    ]);
  });

  it("lê dentro de caixa com o tamanho em 64 bits (o conteúdo começa depois de 16 bytes)", () => {
    const buf = mp4(trak("vide", { mdia64: true }));
    expect(faixas(buf, caixas(buf)[1]!)[0]).toMatchObject({ tipo: "vide", codec: "avc1", amostras: 30 });
    expect(problemasMp4(buf)).toEqual([]);
    const grande = Buffer.concat([ftyp, caixa("moov", trak("vide")), caixa64("mdat", Buffer.alloc(4))]);
    expect(caixas(grande).map((c) => [c.tipo, c.conteudo - c.inicio, c.fim - c.inicio])).toEqual([
      ["ftyp", 8, 12],
      ["moov", 8, expect.any(Number)],
      ["mdat", 16, 20],
    ]);
  });

  it("o tamanho 0 vai até o fim; a caixa que passa do fim é recusada", () => {
    const ate = Buffer.concat([Buffer.from([0, 0, 0, 0]), Buffer.from("free", "latin1"), Buffer.alloc(5)]);
    expect(caixas(ate).map((c) => [c.tipo, c.fim])).toEqual([["free", 13]]);
    const quebrada = Buffer.concat([Buffer.from([0, 0, 0, 99]), Buffer.from("moov", "latin1")]);
    expect(() => caixas(quebrada)).toThrow(/fora do arquivo/);
    expect(problemasMp4(quebrada)[0]).toMatch(/fora do arquivo/);
  });

  it("aponta o que falta no MP4", () => {
    expect(problemasMp4(mp4(trak("vide")))).toEqual([]);
    expect(problemasMp4(Buffer.concat([ftyp, mdat, caixa("moov", trak("vide"))]))).toEqual([
      "sem faststart (o moov vem depois do mdat)",
    ]);
    expect(problemasMp4(mp4(trak("vide"), trak("soun", { codec: "mp4a" })))).toEqual(["com faixa de som"]);
    expect(problemasMp4(mp4())).toEqual(["sem faixa de vídeo"]);
    expect(problemasMp4(mp4(trak("vide"), trak("vide")))).toEqual(["mais de uma faixa de vídeo"]);
    expect(problemasMp4(mp4(trak("vide", { codec: "hvc1" })))).toEqual(["vídeo em hvc1, não H.264"]);
    expect(problemasMp4(mp4(trak("vide", { amostras: 0 })))).toEqual(["vídeo sem quadros"]);
    expect(problemasMp4(mp4(trak("vide", { duracao: 0 })))).toEqual(["vídeo sem duração"]);
    expect(problemasMp4(mp4(trak("vide", { largura: 0 })))).toEqual(["vídeo sem largura ou altura"]);
    expect(problemasMp4(Buffer.concat([ftyp, caixa("moov", trak("vide")), caixa("mdat")]))).toEqual(["mdat vazio"]);
    expect(problemasMp4(Buffer.concat([mdat, caixa("moov", trak("vide"))]))).toEqual(["não é MP4 (sem ftyp no início)"]);
    expect(problemasMp4(Buffer.concat([ftyp, caixa("moov", trak("vide"))]))).toEqual(["sem moov ou sem mdat"]);
  });

  it("aponta o que falta na capa JPEG: o começo, o fim, as tabelas, o quadro e a imagem", () => {
    const capaReal = readFileSync(path.join(LIGACOES, "limites.jpg"));
    expect(problemasJpeg(capaReal)).toEqual([]);
    const seg = (marcador: number, ...corpo: number[]) => Buffer.from([0xff, marcador, (corpo.length + 2) >> 8, (corpo.length + 2) & 255, ...corpo]);
    const sof = (altura: number, largura: number) => seg(0xc0, 8, altura >> 8, altura & 255, largura >> 8, largura & 255, 1, 1, 0x11, 0);
    const dqt = seg(0xdb, 0, ...Array(64).fill(1));
    const dht = seg(0xc4, 0, ...Array(16).fill(0));
    const sos = seg(0xda, 1, 1, 0, 0, 63, 0);
    const soi = Buffer.from([0xff, 0xd8]);
    const eoi = Buffer.from([0xff, 0xd9]);
    const jpeg = (...partes: Buffer[]) => Buffer.concat([soi, ...partes, eoi]);
    // estrutura completa (a imagem não decodifica: aqui só a estrutura conta)
    expect(problemasJpeg(jpeg(dqt, sof(800, 1280), dht, sos, Buffer.from([0x12, 0x34])))).toEqual([]);
    // o caso da rodada 2 do Sol: SOI, SOF e EOI, 17 bytes, sem imagem
    const so17 = jpeg(sof(800, 1280));
    expect(so17.length).toBe(17);
    expect(problemasJpeg(so17)).toEqual([
      "JPEG sem tabela de quantização (DQT)",
      "JPEG sem tabela de Huffman (DHT)",
      "JPEG sem imagem (SOS)",
    ]);
    expect(problemasJpeg(jpeg(dqt, sof(800, 1280), dht, sos))).toEqual(["JPEG sem dados de imagem"]);
    expect(problemasJpeg(jpeg(dqt, dht, sos, Buffer.from([1])))).toEqual(["JPEG sem quadro (SOF)"]);
    expect(problemasJpeg(jpeg(dqt, sof(0, 1280), dht, sos, Buffer.from([1])))).toEqual(["JPEG sem largura ou altura"]);
    // só os 3 primeiros bytes certos não bastam, e o arquivo cortado é acusado
    expect(problemasJpeg(Buffer.from([0xff, 0xd8, 0xff]))).toEqual(["não é JPEG"]);
    expect(problemasJpeg(capaReal.subarray(0, capaReal.length - 200))).toContain("JPEG cortado (sem o fim)");
    expect(problemasJpeg(Buffer.from("GIF89a-qualquer", "latin1"))).toEqual(["não é JPEG"]);
  });

  it("os clipes das Ligações (public/ligacoes-meta/), gravados do mesmo jeito, passam", () => {
    const nomes = readdirSync(LIGACOES).filter((n) => n.endsWith(".mp4"));
    expect(nomes.length).toBeGreaterThan(0);
    for (const n of nomes) {
      const mp4Real = path.join(LIGACOES, n);
      expect(problemasMp4(readFileSync(mp4Real)), n).toEqual([]);
      expect(statSync(mp4Real).size, n).toBeLessThanOrEqual(LIMITE_BYTES);
      expect(problemasJpeg(readFileSync(mp4Real.replace(/\.mp4$/, ".jpg"))), n).toEqual([]);
    }
  });

  it.skipIf(!FFMPEG)("o ffmpeg decodifica um clipe e uma capa inteiros e acusa os estragados", () => {
    const real = path.join(LIGACOES, "limites.mp4");
    expect(decodificar(real)).toBe("");
    expect(decodificar(real.replace(/\.mp4$/, ".jpg"))).toBe("");
    const pasta = mkdtempSync(path.join(tmpdir(), "nina-clipe-"));
    try {
      const buf = Buffer.from(readFileSync(real));
      const dados = caixas(buf).find((c) => c.tipo === "mdat")!;
      // zera a 2ª metade dos dados dos quadros: a estrutura continua certa, a imagem não
      buf.fill(0, dados.conteudo + Math.floor((dados.fim - dados.conteudo) / 2), dados.fim);
      expect(problemasMp4(buf)).toEqual([]);
      const estragado = path.join(pasta, "estragado.mp4");
      writeFileSync(estragado, buf);
      expect(decodificar(estragado)).not.toBe("");
      // a capa de 17 bytes (SOI, SOF e EOI) que a estrutura sozinha deixava passar
      const capa = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 3, 32, 5, 0, 1, 1, 0x11, 0, 0xff, 0xd9]);
      const capaVazia = path.join(pasta, "capa.jpg");
      writeFileSync(capaVazia, capa);
      expect(decodificar(capaVazia)).not.toBe("");
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
  });
});
