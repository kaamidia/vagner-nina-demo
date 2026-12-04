// Adaptador da Zernio (zernio.com, antiga Late): API REST por cima da Cloud API da Meta.
// Webhook assinado com HMAC-SHA256 (X-Zernio-Signature), envio por conversationId, mídia
// recebida com Bearer. Pesquisa: spec, seção 2.
import {
  abrirPrazo,
  FalhaDeRede,
  ler,
  lerBytesComTeto,
  lerTexto,
  pedir,
  TempoEsgotado,
  type Prazo,
  type RespostaHttp,
} from "../../../servidor/http";
import { reconhecerWebhook } from "../../nucleo/endereco-edge";
import {
  ERRO_ENVIO_INCERTO,
  ERRO_POSSE_INDETERMINADA,
  ERRO_WEBHOOK_EM_CONFLITO,
  ErroGateway,
  type AdaptadorGateway,
  type ConexaoServidor,
  type Identificador,
  type PedidoEnvio,
  type PosseWebhook,
} from "../../nucleo/tipos";
import { tempoAte, tempoEnvio } from "../../nucleo/prazo";
import { CODIGOS_TRANSITORIOS } from "../meta/api";
import { BASE_ZERNIO, traduzirZernio } from "./traduzir";

const PRAZO_CHAMADA_MS = 15_000;
const PRAZO_MIDIA_MS = 30_000;
/** Teto do download: o arquivo inteiro vai para a memória do Worker (cerca de 128 MB). */
export const MAX_BYTES_MIDIA = 25 * 1024 * 1024;

export const EVENTOS_WEBHOOK = [
  "message.received",
  "message.sent",
  "message.delivered",
  "message.read",
  "message.failed",
  "message.edited",
  "message.deleted",
  "account.connected",
  "account.disconnected",
] as const;

const TIPO_ANEXO = { imagem: "image", audio: "audio", documento: "file" } as const;

// ---------- erros ----------

/**
 * 4xx é definitivo, menos 408, 409 (Idempotency-Key ainda em andamento) e 429; 5xx e o resto
 * não.
 */
function definitivoPorStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429;
}

/** Código da Meta no corpo do erro (code, error.code ou platformError.code). */
function codigoDaPlataforma(corpo: unknown): number | undefined {
  for (const v of [
    ler(corpo, "platformError", "code"),
    ler(corpo, "error", "code"),
    ler(corpo, "code"),
    ler(corpo, "error", "platformError", "code"),
  ]) {
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
    if (Number.isInteger(n) && n > 0) return n;
  }
  return undefined;
}

function erroDeStatus(status: number, corpo?: unknown): ErroGateway {
  // 131056 (limite por destinatário), 130429 e 80007 chegam como 400 e pedem espera
  const cod = codigoDaPlataforma(corpo);
  if (status >= 400 && status < 500 && cod !== undefined && CODIGOS_TRANSITORIOS.has(cod)) {
    return new ErroGateway(cod === 131056 ? "limite_destinatario" : `limite_meta_${cod}`, false);
  }
  const codigo = status === 429 ? "limite_de_chamadas" : `zernio_http_${status}`;
  return new ErroGateway(codigo, definitivoPorStatus(status));
}

/**
 * O 502 do envio que a Zernio comprovadamente não guardou (o corpo lido e sem o erro da Meta, ou
 * sem a Idempotency-Key): ela soltou a chave. Fica com o prefixo zernio_http_5xx, que o "Tentar de
 * novo" continua recusando (reenviar_mensagem, base 0017, e podeTentarDeNovo da Bolha).
 */
export const ERRO_502_NAO_GUARDADO = "zernio_http_502_nao_guardado";

/**
 * Códigos que só saem de uma resposta de erro da Zernio (erroDeStatus): sem 2xx, ela não guardou a
 * Idempotency-Key. 409 fica de fora: quer dizer que um pedido com a mesma chave ainda estava em
 * andamento, e ele pode ter sido aceito. O zernio_http_502 solto também (spec,
 * 4.10, F27): no envio do WhatsApp, a Zernio guarda e repete o 502 de quando a Meta respondeu 5xx,
 * porque a mensagem pode ter saído, e o 502 gravado na linha pelo worker de antes (ou com o corpo
 * ilegível) pode ser esse. O 502 que ela comprovadamente soltou tem código próprio
 * (ERRO_502_NAO_GUARDADO) e conta como resposta de erro: o 422 seguinte é recusa comum.
 */
const RESPOSTA_DE_ERRO_DA_ZERNIO =
  /^(zernio_http_(?:(?!409$|502$)\d{3}|502_nao_guardado)|limite_de_chamadas|limite_destinatario|limite_meta_\d+)$/;

/**
 * O 502 que a Zernio guarda para a Idempotency-Key: o de um envio do WhatsApp que a Meta respondeu
 * com erro de servidor (5xx, como o 131000), com o erro da Meta em platformError. "A mensagem pode
 * ter saído" (docs.zernio.com/messages/send-inbox-message, Idempotency). A tentativa seguinte, com
 * a mesma chave, recebe o mesmo 502 e não manda de novo. Um 502 sem platformError não é guardado
 * (a Zernio solta a chave).
 */
function temErroDaMeta(corpo: unknown): boolean {
  const erroDaPlataforma = ler(corpo, "platformError") ?? ler(corpo, "error", "platformError");
  return erroDaPlataforma !== null && typeof erroDaPlataforma === "object";
}

/**
 * A tentativa anterior pode ter sido aceita (e a chave guardada)? Só não quando o erro que ela
 * deixou prova que a Zernio respondeu com erro. Sem erro anterior (o concluir_envio que falhou
 * depois de um 2xx), tempo esgotado, rede, "sem_tempo" ou erro interno (que apagam o erro de
 * antes): pode, e o 422 continua incerto.
 */
function anteriorPodeTerSaido(p: PedidoEnvio): boolean {
  const anterior = p.erroAnterior?.trim() ?? "";
  return !RESPOSTA_DE_ERRO_DA_ZERNIO.test(anterior);
}

function erroDeRede(e: unknown): ErroGateway {
  if (e instanceof TempoEsgotado) return new ErroGateway("tempo_esgotado", false);
  if (e instanceof ErroGateway) return e;
  return new ErroGateway("falha_de_rede", false);
}

// ---------- webhooks ----------

/**
 * Itens da lista de GET /webhooks/settings (array solto, em "webhooks" ou em "data"). null = a
 * resposta não é uma lista: indeterminada.
 */
function itensDaLista(corpo: unknown): unknown[] | null {
  if (Array.isArray(corpo)) return corpo;
  for (const chave of ["webhooks", "data"]) {
    const v = ler(corpo, chave);
    if (Array.isArray(v)) return v;
  }
  return null;
}

function idDoWebhook(i: unknown): string | undefined {
  const id = lerTexto(i, "webhookId") ?? lerTexto(i, "_id") ?? lerTexto(i, "id");
  return id && id.trim() !== "" ? id : undefined;
}

/** O endereço do item é o webhook desta conexão (o caminho antigo ou o da edge com o ref próprio). */
function temEnderecoDestaConexao(i: unknown, c: ConexaoServidor, posse: PosseWebhook): boolean {
  const url = lerTexto(i, "url");
  return reconhecerWebhook(url, { gateway: "zernio", conexaoId: c.id, ref: posse.ref }) !== null;
}

/**
 * O escopo (accountIds) não contradiz esta conexão: ausente, nulo, vazio ou só com a conta dela
 * (o PUT grava [c.id_externo]). Explícito com outra conta, com várias ou fora do formato é
 * indeterminado: não se mexe.
 */
function escopoCompativel(i: unknown, c: ConexaoServidor): boolean {
  const contas = ler(i, "accountIds");
  if (contas === undefined || contas === null) return true;
  if (!Array.isArray(contas)) return false;
  return contas.length === 0 || (contas.length === 1 && contas[0] === c.id_externo);
}

/**
 * O predicado único de posse (spec, §4.1), para toda mutação: escolher,
 * atualizar, desativar sobra e desligar. A prova é o endereço: a URL HTTPS exata desta conexão
 * (reconhecerWebhook: na edge, o host do ref próprio; no legado, o caminho com o UUID dela; sem
 * nome "Nina …", pedaço de caminho, outro ref, porta, query ou fragmento). O UUID da conexão é
 * único por instalação (o remix não copia dados): a mesma chave da Zernio pode servir outra cópia
 * da Nina (o mesmo número, o nome igual) ou outro cliente, e o endereço os separa. Além dele, o
 * id do webhook e o escopo que não contradiz a conta desta conexão (escopoCompativel).
 */
function ehWebhookProprio(i: unknown, c: ConexaoServidor, posse: PosseWebhook): boolean {
  return (
    idDoWebhook(i) !== undefined && temEnderecoDestaConexao(i, c, posse) && escopoCompativel(i, c)
  );
}

/** O endereço desta conexão com o escopo indeterminado (ou sem id): não se mexe, e quem chamou avisa. */
function ehEnderecoSemProva(i: unknown, c: ConexaoServidor, posse: PosseWebhook): boolean {
  return temEnderecoDestaConexao(i, c, posse) && !ehWebhookProprio(i, c, posse);
}

// ---------- chamadas ----------

function cabecalhos(c: ConexaoServidor, json: boolean): Record<string, string> {
  const h: Record<string, string> = { Authorization: `Bearer ${c.segredos["apiKey"] ?? ""}` };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

async function chamar(
  c: ConexaoServidor,
  metodo: "GET" | "POST" | "PUT",
  caminho: string,
  corpo?: unknown,
  extras: Record<string, string> = {},
  prazoMs: number = PRAZO_CHAMADA_MS,
): Promise<RespostaHttp> {
  const prazo: Prazo = abrirPrazo(prazoMs);
  try {
    const init: RequestInit = {
      method: metodo,
      headers: { ...cabecalhos(c, corpo !== undefined), ...extras },
    };
    if (corpo !== undefined) init.body = JSON.stringify(corpo);
    return await pedir(undefined, prazo, `${BASE_ZERNIO}${caminho}`, init, [
      c.segredos["apiKey"] ?? "",
    ]);
  } catch (e) {
    throw erroDeRede(e);
  } finally {
    prazo.encerrar();
  }
}

/**
 * Os webhooks da chave (GET /webhooks/settings). Falha HTTP ou de rede lança; a resposta que não é
 * uma lista (ou cujo corpo não pôde ser lido) lança lista_indeterminada.
 */
async function listarWebhooks(c: ConexaoServidor): Promise<unknown[]> {
  const r = await chamar(c, "GET", "/webhooks/settings");
  if (r.status < 200 || r.status >= 300) throw erroDeStatus(r.status);
  // o corpo que caiu no meio não é uma lista vazia
  const itens = r.corpoIlegivel ? null : itensDaLista(r.corpo);
  if (!itens) throw new ErroGateway("lista_indeterminada", false);
  return itens;
}

/**
 * Desativa os outros webhooks desta conexão, menos o que acabou de ser configurado. Lê a lista de
 * novo e confere a posse de cada um de novo (o GET e o PUT não são atômicos). Melhor esforço:
 * nenhuma falha sobe.
 */
async function desativarSobras(
  c: ConexaoServidor,
  posse: PosseWebhook,
  configurado: string,
): Promise<void> {
  let itens: unknown[];
  try {
    itens = await listarWebhooks(c);
  } catch {
    return;
  }
  for (const i of itens) {
    const id = idDoWebhook(i);
    if (!id || id === configurado || ler(i, "isActive") === false) continue;
    if (!ehWebhookProprio(i, c, posse)) continue;
    try {
      await chamar(c, "PUT", "/webhooks/settings", { webhookId: id, isActive: false });
    } catch {
      // melhor esforço
    }
  }
}

function conversaDe(destino: Identificador[]): string | undefined {
  return destino.find((d) => d.tipo === "zernio_conversa" && d.valor.trim() !== "")?.valor;
}

/**
 * URL do download e se ela leva o Bearer. O Bearer só vai para a Zernio; outra URL https (no
 * message.sent, o anexo traz a URL que nós ou o painel mandamos) é baixada sem ele. http ou
 * URL inválida: erro definitivo.
 */
function enderecoMidia(ref: string, c: ConexaoServidor): { url: string; comChave: boolean } {
  if (/^https?:\/\//i.test(ref)) {
    let host = "";
    try {
      host = new URL(ref).hostname.toLowerCase();
    } catch {
      host = "";
    }
    if (!/^https:\/\//i.test(ref) || !host) throw new ErroGateway("midia_url_invalida", true);
    const daZernio =
      host === "zernio.com" ||
      host.endsWith(".zernio.com") ||
      host === "getlate.dev" ||
      host.endsWith(".getlate.dev");
    return { url: ref, comChave: daZernio };
  }
  return {
    url: `${BASE_ZERNIO}/whatsapp/media/${encodeURIComponent(ref)}?accountId=${encodeURIComponent(c.id_externo)}`,
    comChave: true,
  };
}

/** A Meta descarta a mídia recebida depois de cerca de 7 dias. */
const VALIDADE_MIDIA_MS = 7 * 24 * 60 * 60_000;

/** O endereço é a própria API da Zernio (a de hoje ou a antiga, da Late), não um arquivo solto. */
function ehDaApi(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      (u.hostname === "zernio.com" || u.hostname === "getlate.dev") &&
      u.pathname.startsWith("/api/v1/")
    );
  } catch {
    return false;
  }
}

/**
 * O motivo da mídia que não veio (spec, 4.10, F16). Só a resposta da própria
 * API da Zernio diz algo da chave: 401 ou 403 dela é a chave recusada (revogada, vencida, sem acesso
 * ao número ou sem o grupo da mídia). 400, 404 e 410 (e o 401 e o 403 de outro endereço, como um
 * link assinado que venceu) são a mídia que não está mais lá: vencida, se a mensagem tem mais de 7
 * dias; indisponível, antes disso ou sem a data, sem afirmar que venceu. As três são definitivas. O
 * resto segue a regra dos status (5xx e 429 passageiros).
 */
function erroDaMidia(status: number, url: string, enviadaEm: string | undefined): ErroGateway {
  const daApi = ehDaApi(url);
  if (daApi && (status === 401 || status === 403)) {
    return new ErroGateway("midia_chave_recusada", true);
  }
  if (status === 400 || status === 404 || status === 410 || status === 401 || status === 403) {
    const desde = enviadaEm ? Date.parse(enviadaEm) : NaN;
    const vencida = Number.isFinite(desde) && Date.now() - desde > VALIDADE_MIDIA_MS;
    return new ErroGateway(vencida ? "midia_expirada" : "midia_indisponivel", true);
  }
  return erroDeStatus(status);
}

// ---------- assinatura ----------

async function hmacHex(segredo: string, corpo: string): Promise<string> {
  const enc = new TextEncoder();
  const chave = await crypto.subtle.importKey(
    "raw",
    enc.encode(segredo),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const assinatura = new Uint8Array(await crypto.subtle.sign("HMAC", chave, enc.encode(corpo)));
  return Array.from(assinatura, (b) => b.toString(16).padStart(2, "0")).join("");
}

function iguais(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let dif = 0;
  for (let i = 0; i < x.length; i++) dif |= x[i]! ^ y[i]!;
  return dif === 0;
}

// ---------- adaptador ----------

export const adaptadorZernio: AdaptadorGateway = {
  gateway: "zernio",

  async validarWebhook(req, corpoCru, c) {
    try {
      const segredo = c.segredos["webhookSecret"];
      if (!segredo) return false;
      const recebido = req.headers.get("x-zernio-signature") ?? req.headers.get("x-late-signature");
      if (!recebido) return false;
      const limpo = recebido
        .trim()
        .toLowerCase()
        .replace(/^sha256=/, "");
      return iguais(await hmacHex(segredo, corpoCru), limpo);
    } catch {
      return false;
    }
  },

  idEvento(req, corpo) {
    // o id do corpo é coberto pelo HMAC; o cabeçalho, não
    const id =
      lerTexto(corpo, "id") ??
      req.headers.get("x-zernio-event-id") ??
      req.headers.get("x-late-event-id");
    return id && id.trim() !== "" ? id.trim() : null;
  },

  traduzir(corpo, c) {
    return traduzirZernio(corpo, c);
  },

  async baixarMidia(ref, c, opcoes) {
    const { url, comChave } = enderecoMidia(ref, c);
    const prazo = abrirPrazo(tempoAte(PRAZO_MIDIA_MS, opcoes?.fimEm));
    try {
      // fetch próprio porque o pedir() devolve texto e aqui precisamos dos bytes
      let r: Response;
      try {
        r = await fetch(url, {
          method: "GET",
          headers: comChave ? cabecalhos(c, false) : {},
          redirect: "manual",
          signal: prazo.sinal,
        });
      } catch {
        throw prazo.sinal.aborted ? new TempoEsgotado() : new FalhaDeRede();
      }
      if (r.status < 200 || r.status >= 300) throw erroDaMidia(r.status, url, opcoes?.enviadaEm);
      // grande demais é definitivo: não adianta tentar de novo (o ciclo desiste da mídia)
      const tamanho = Number(r.headers.get("content-length") ?? NaN);
      if (Number.isFinite(tamanho) && tamanho > MAX_BYTES_MIDIA) {
        throw new ErroGateway("midia_grande_demais", true);
      }
      // o teto vale durante a leitura: sem Content-Length, o que passa dele nem chega à memória
      let bytes: Uint8Array | null;
      try {
        bytes = await lerBytesComTeto(r, MAX_BYTES_MIDIA);
      } catch {
        throw prazo.sinal.aborted ? new TempoEsgotado() : new FalhaDeRede();
      }
      if (bytes === null) throw new ErroGateway("midia_grande_demais", true);
      const mime =
        (r.headers.get("content-type") ?? "").split(";")[0]!.trim() || "application/octet-stream";
      return { bytes, mime };
    } catch (e) {
      throw erroDeRede(e);
    } finally {
      prazo.encerrar();
    }
  },

  async enviar(p: PedidoEnvio, c, opcoes) {
    const conversa = conversaDe(p.destino);
    // sem conversa da Zernio só dá para abrir uma nova com template, o que a Nina não faz
    if (!conversa) throw new ErroGateway("sem_conversa_zernio", true);
    const corpo: Record<string, unknown> = { accountId: c.id_externo };
    if (p.tipo === "texto") {
      if (!p.texto?.trim()) throw new ErroGateway("pedido_invalido", true);
      corpo["message"] = p.texto;
    } else {
      if (!p.midia?.url) throw new ErroGateway("pedido_invalido", true);
      corpo["attachmentUrl"] = p.midia.url;
      corpo["attachmentType"] = TIPO_ANEXO[p.tipo];
      if (p.tipo === "documento" && p.midia.nome) corpo["attachmentName"] = p.midia.nome;
      if (p.tipo === "audio" && /ogg|opus/i.test(p.midia.mime)) corpo["voiceNote"] = true;
      // o áudio sai como nota de voz, sem legenda (como nos outros 3 gateways)
      if (p.tipo !== "audio" && p.texto?.trim()) corpo["message"] = p.texto;
    }
    // Citação: replyTo leva o wamid da mensagem citada (docs.zernio.com/messages/send-inbox-message),
    // o mesmo id_externo que o tradutor grava. Vale para texto e mídia.
    const citada = p.respondeA?.trim();
    if (citada) corpo["replyTo"] = citada;
    // Idempotency-Key (24 h): o reenvio depois de tempo esgotado ou 5xx não duplica no lead
    const extras: Record<string, string> = p.chave ? { "Idempotency-Key": p.chave } : {};
    const r = await chamar(
      c,
      "POST",
      `/inbox/conversations/${encodeURIComponent(conversa)}/messages`,
      corpo,
      extras,
      // teto do envio (10 s texto, 20 s mídia), não o das outras chamadas
      tempoEnvio(p.tipo, opcoes?.fimEm),
    );
    // 422 com a Idempotency-Key depois da 1ª tentativa: a Zernio só guarda a chave depois de um
    // 2xx (pesquisa, seção 2) e responde 422 quando ela volta com outro corpo (o replyTo foi
    // numa tentativa e não na outra). Ou seja, a mensagem pode já ter chegado ao lead: o ciclo
    // deixa "enviando" e decide pelo eco (message.sent), em vez de marcar "falhou".
    // Exceção: se a tentativa anterior terminou numa resposta de erro da própria Zernio
    // (zernio_http_5xx, limite...), ela não guardou a chave, e o 422 é recusa comum (validação).
    // Tratá-lo como incerto deixaria a mensagem "enviando" 2 min por tentativa, travando a fila da
    // conversa, e no fim sem "Tentar de novo".
    if (r.status === 422 && p.chave && (p.tentativa ?? 1) > 1 && anteriorPodeTerSaido(p)) {
      throw new ErroGateway(ERRO_ENVIO_INCERTO, false);
    }
    // O 502 guardado (F27, spec, 4.10): a Meta respondeu 5xx e a mensagem
    // pode ter saído. Como o 422 acima: o ciclo deixa "enviando" e o eco (message.sent) casa com
    // ela (registrar_saida_celular). Sem eco, o pegar_envios a devolve à fila, e a próxima
    // tentativa, com a mesma Idempotency-Key, recebe o mesmo 502 e não duplica. Depois de 3, ela
    // termina "falhou" com sem_resposta_do_envio, que o "Tentar de novo" recusa.
    if (r.status === 502 && p.chave) {
      if (r.corpoIlegivel || temErroDaMeta(r.corpo)) throw new ErroGateway(ERRO_ENVIO_INCERTO, false);
    }
    // O 502 que ela soltou (lido, sem o erro da Meta, ou sem chave): passageiro, como antes, com o
    // código que diz que a chave não ficou guardada (o 422 seguinte é recusa comum, e o ciclo tenta
    // sem a citação). O 502 com o corpo que caiu no meio fica incerto acima: pode ser o guardado.
    if (r.status === 502) throw new ErroGateway(ERRO_502_NAO_GUARDADO, false);
    if (r.status < 200 || r.status >= 300) throw erroDeStatus(r.status, r.corpo);
    // No WhatsApp, data.messageId é o wamid, o mesmo message.platformMessageId dos webhooks
    // (docs.zernio.com/messages/send-inbox-message). messageIds[] só existe no Facebook e no
    // Instagram.
    const dados = ler(r.corpo, "data") ?? r.corpo;
    const id_externo = lerTexto(dados, "messageId");
    return id_externo ? { id_externo } : {};
  },

  async marcarLidaEDigitando(p, c) {
    try {
      const conversa = conversaDe(p.destino);
      if (!conversa) return;
      // o indicador de digitando também marca a última mensagem recebida como lida
      await chamar(c, "POST", `/inbox/conversations/${encodeURIComponent(conversa)}/typing`, {
        accountId: c.id_externo,
      });
    } catch {
      // melhor esforço
    }
  },

  // Sem marcarLida de propósito: a Zernio não documenta um "lido" sem o "digitando". O único
  // jeito de mandar o azul é o POST .../typing, que mostra "digitando..." ao lead por até 25 s
  // (pesquisa, conferência da seção 2). Sem o método, marcarSoLida não pede nada e a conversa
  // fica sem o azul no WhatsApp até o próximo marcarLidaEDigitando da Nina.

  async configurarWebhook(c, url, posse) {
    const segredo = c.segredos["webhookSecret"];
    if (!segredo || !c.id_externo.trim()) throw new ErroGateway("conexao_invalida", true);
    // Sem a lista, nada se escreve às cegas: falha ou resposta indeterminada lança
    // (webhook_nao_configurado no salvar), e o webhook de antes segue com o mesmo segredo.
    const itens = await listarWebhooks(c);
    // O endereço desta conexão com o escopo indeterminado: nada se escreve. Sem outro nosso, o
    // POST o duplicaria; com outro provado, o PUT o deixaria duplicata dele (os dois recebendo
    // para o mesmo endereço). O admin acerta no painel.
    if (itens.some((i) => ehEnderecoSemProva(i, c, posse))) {
      throw new ErroGateway(ERRO_WEBHOOK_EM_CONFLITO, true);
    }
    // O nosso, para atualizar em vez de duplicar: a URL exata, senão outro endereço desta conexão
    // (a prévia e o publicado, ou o antigo e a edge). Só com a prova de posse.
    const proprios = itens.filter((i) => ehWebhookProprio(i, c, posse));
    const escolhido = proprios.find((i) => lerTexto(i, "url") === url) ?? proprios[0];
    const idEscolhido = escolhido ? idDoWebhook(escolhido) : undefined;
    const base = {
      name: `Nina ${c.id.slice(0, 8)}`,
      url,
      secret: segredo,
      events: [...EVENTOS_WEBHOOK],
      // só os eventos da conta desta conexão (lista vazia liberaria todas)
      accountIds: [c.id_externo],
    };
    const r = idEscolhido
      ? await chamar(c, "PUT", "/webhooks/settings", {
          ...base,
          webhookId: idEscolhido,
          isActive: true,
        })
      : await chamar(c, "POST", "/webhooks/settings", base);
    if (r.status < 200 || r.status >= 300) throw erroDeStatus(r.status);
    // Os outros nossos ficariam falhando e contam no limite de endpoints: depois do sucesso, são
    // desativados (melhor esforço), com a lista lida de novo e a posse conferida de novo.
    if (idEscolhido && proprios.length > 1) await desativarSobras(c, posse, idEscolhido);
  },

  async desligarWebhook(c, posse) {
    if (!c.segredos["apiKey"]) throw new ErroGateway("conexao_invalida", true);
    // Desativa (isActive: false) cada webhook ainda ativo com a prova de posse
    // (ehWebhookProprio); os de terceiros e os de outra cópia da Nina ficam como estão. Falha de
    // rede ou HTTP e lista indeterminada são lançadas, e o endereço desta conexão com o escopo
    // indeterminado também (posse_indeterminada): o Desconectar avisa para tirar no painel.
    const itens = await listarWebhooks(c);
    let semProva = false;
    for (const i of itens) {
      if (ler(i, "isActive") === false) continue;
      if (ehWebhookProprio(i, c, posse)) {
        const r = await chamar(c, "PUT", "/webhooks/settings", {
          webhookId: idDoWebhook(i),
          isActive: false,
        });
        if (r.status < 200 || r.status >= 300) throw erroDeStatus(r.status);
      } else if (ehEnderecoSemProva(i, c, posse)) {
        semProva = true;
      }
    }
    if (semProva) throw new ErroGateway(ERRO_POSSE_INDETERMINADA, true);
  },

  montarConexao(campos, gerados) {
    const apiKey = (campos["apiKey"] ?? "").trim();
    const accountId = (campos["accountId"] ?? "").trim();
    const webhookSecret = gerados.webhookSecret ?? "";
    if (!apiKey || !accountId || !webhookSecret) throw new ErroGateway("conexao_invalida", true);
    return { id_externo: accountId, parametros: {}, segredos: { apiKey, webhookSecret } };
  },
};
