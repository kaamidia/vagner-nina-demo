// Validação da conexão da Zernio (a parte da Zernio do validarConexaoLogica, em conexao.ts). Fica
// num módulo só do site: conexao.ts entra nos pacotes da edge (a Meta e a Evolution importam de
// lá), e o texto deste código mudaria os nomes curtos que o minificador escolhe neles.
//
// A lista dos números (spec, 4.3 e 4.12): GET
// https://zernio.com/api/v1/accounts?platform=whatsapp&limit=500 com Authorization: Bearer <chave>
// (zernio.com direto, sem o domínio antigo), página a página pelo pagination.nextCursor, até 2.000
// números. A resposta é { accounts: [...], pagination: { nextCursor } }; o id da conta é o _id, e a
// lista traz também as contas desconectadas. Uma segunda leitura, com includeOverLimit=true, acha
// os números dos perfis que passaram do plano (sem ela, eles nem aparecem): o que só aparece nela
// fica "fora do plano". Na lista da escolha, a leitura dos webhooks (GET /v1/webhooks/settings) dá o
// selo "Pode estar em outra Nina" (zernio-outras-ninas.ts).
//
// A escolha é sempre explícita (F5): sem accountId, a resposta é a lista (escolher_conta), mesmo com
// um número só. Com accountId (o escolhido, ou o da conexão salva no conserto e no Conferir), vale
// aquele número e nunca outro, e só se ele estiver conectado, sem bloqueio de envio e dentro do
// plano. O salvar grava a conta que esta validação conferiu (o idExterno), nunca outra.

import { blindarFundo } from "./blindagem";
import {
  comum,
  falha,
  type CamposZernio,
  type OpcoesConexao,
  type Requisicao,
  type ResultadoConexao,
} from "./conexao";
import type {
  ContaZernioEscolha as ContaZernio,
  ErroSoZernio,
  EstadoContaZernio,
  FalhaSoZernio,
  MotivoDesconexaoZernio,
  OpcoesZernio,
  ResultadoConexaoSite,
} from "./contrato-zernio";
import {
  curto,
  ler,
  lerTexto,
  pedir,
  TempoEsgotado,
  type OpcoesValidacao,
  type Prazo,
  type RespostaHttp,
} from "./http";
import { contasEmOutraNina } from "./zernio-outras-ninas";

const ZERNIO_BASE = "https://zernio.com/api/v1";
/** O tamanho da página: o padrão documentado da Zernio para o cursor (o máximo não é documentado). */
export const POR_PAGINA = 500;
/** Até 4 páginas por leitura: 2.000 números (spec, 4.3). Acima disso, a lista sai cortada. */
export const MAX_PAGINAS = 4;
const MAX_NUMEROS = POR_PAGINA * MAX_PAGINAS;

export function requisicaoZernio(
  c: CamposZernio,
  pagina: { cursor?: string | undefined; foraDoPlano?: boolean | undefined } = {},
): Requisicao {
  const busca = new URLSearchParams({ platform: "whatsapp", limit: String(POR_PAGINA) });
  if (pagina.foraDoPlano) busca.set("includeOverLimit", "true");
  if (pagina.cursor) busca.set("cursor", pagina.cursor);
  return {
    url: `${ZERNIO_BASE}/accounts?${busca.toString()}`,
    init: { method: "GET", headers: { Authorization: `Bearer ${c.apiKey}` } },
  };
}

export function requisicaoWebhooksZernio(c: CamposZernio): Requisicao {
  return {
    url: `${ZERNIO_BASE}/webhooks/settings`,
    init: { method: "GET", headers: { Authorization: `Bearer ${c.apiKey}` } },
  };
}

/** As recusas que só a Zernio dá (contrato-zernio.ts): o falha de conexao.ts não as conhece. */
function falhaZernio(erro: ErroSoZernio, mensagem: string): FalhaSoZernio {
  return { ok: false, erro, mensagem };
}

function plural(n: number, um: string, varios: string): string {
  return `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}`;
}

const zernioMsg = {
  chaveVazia: () => falha("credencial_invalida", "Cole a chave de API da Zernio.", "apiKey"),
  chaveRecusada: () =>
    falha(
      "credencial_invalida",
      "A Zernio não reconheceu a chave. Confira se você copiou a chave inteira, sem espaço no começo ou no fim, e se ela ainda está ativa no painel da Zernio.",
      "apiKey",
    ),
  chaveRestrita: () =>
    falha(
      "credencial_invalida",
      "A chave da Zernio existe, mas não tem acesso às contas. Use uma chave com acesso às contas conectadas ou crie uma nova no painel.",
      "apiKey",
    ),
  semNumero: () =>
    falha(
      "nao_encontrado",
      "A chave funciona, mas não há nenhum número de WhatsApp conectado nessa conta da Zernio. Conecte o número no painel da Zernio e tente de novo.",
    ),
  // a conta escolhida (ou a da conexão salva, na chave nova) não está na lista desta chave: o conserto
  // é outra chave
  naoEnxerga: () =>
    falha(
      "nao_encontrado",
      "Essa chave da Zernio não enxerga o número escolhido. Confira se a chave é da mesma conta da Zernio desse número.",
      "apiKey",
    ),
  // a lista passou do limite de páginas e o escolhido não estava nas lidas: não prova que ele não
  // existe, e não é culpa da chave. servidor_inacessivel: o Conferir não grava erro na conexão por
  // isso. O texto não afirma quantos foram lidos (as páginas podem vir menores; rodada 6 do Sol)
  naoEnxergaCortada: () =>
    falha(
      "servidor_inacessivel",
      `Essa chave da Zernio tem mais números do que a Nina lê de uma vez (até ${MAX_NUMEROS.toLocaleString("pt-BR")}), e o número escolhido não está entre os lidos.`,
    ),
  // a lista passou do limite de páginas e nenhum dos lidos pode ser usado: pode haver depois do corte
  nenhumNosPrimeiros: () =>
    falha(
      "nao_encontrado",
      `Essa chave da Zernio tem mais números do que a Nina lê de uma vez (até ${MAX_NUMEROS.toLocaleString("pt-BR")}), e nenhum dos lidos pode ser usado agora.`,
    ),
  // "instancia_desconectada": a Configuração grava a conexão como desconectada, como o webhook
  // account.disconnected da Zernio
  desconectada: (rotulo: string) =>
    falha(
      "instancia_desconectada",
      `O número ${rotulo} está desconectado na Zernio. Reconecte no painel da Zernio e tente de novo.`,
    ),
  // F18: a Nina receberia e não conseguiria responder
  bloqueada: (rotulo: string) =>
    falhaZernio(
      "numero_bloqueado",
      `O envio de mensagens do número ${rotulo} está bloqueado na Meta. A Nina não conseguiria responder por ele. Resolva no painel da Zernio ou no Gerenciador do WhatsApp da Meta e tente de novo.`,
    ),
  // F17: o número só aparece com includeOverLimit
  foraDoPlano: (rotulo: string) =>
    falhaZernio(
      "fora_do_plano",
      `O número ${rotulo} está num perfil que passou do limite do plano da Zernio. Aumente o plano ou libere o perfil no painel da Zernio e tente de novo.`,
    ),
  todasDesconectadas: () =>
    falha(
      "instancia_desconectada",
      "Os números de WhatsApp dessa chave estão desconectados na Zernio. Reconecte no painel da Zernio e tente de novo.",
    ),
  // mais de um número e nenhum pode ser escolhido, por motivos diferentes
  nenhumDisponivel: (contas: readonly ContaLida[]) => {
    const conta = (e: EstadoContaZernio) => contas.filter((x) => x.estado === e).length;
    const partes = [
      [conta("desconectado"), "desconectado na Zernio", "desconectados na Zernio"],
      [conta("bloqueado"), "com o envio bloqueado na Meta", "com o envio bloqueado na Meta"],
      [conta("fora_do_plano"), "fora do plano da Zernio", "fora do plano da Zernio"],
    ] as const;
    const lista = partes.filter(([n]) => n > 0).map(([n, um, varios]) => plural(n, um, varios));
    const codigo = conta("bloqueado") > 0 ? "numero_bloqueado" : "fora_do_plano";
    return falhaZernio(
      codigo,
      `Nenhum número de WhatsApp dessa chave pode ser usado agora: ${lista.join(", ")}. Resolva no painel da Zernio e tente de novo.`,
    );
  },
  escolher: (contas: ContaZernio[], cortada: boolean): ResultadoConexaoSite => {
    const perfis = new Set(contas.map((x) => x.perfil?.id ?? "")).size;
    const indisponiveis = contas.some((x) => x.estado !== "conectado");
    const frases = [
      "Qual número a Nina vai atender?",
      contas.length === 1
        ? "Essa chave da Zernio tem 1 número de WhatsApp. Confira se ele é o desta empresa antes de conectar."
        : `Essa chave da Zernio tem ${plural(contas.length, "número", "números")} de WhatsApp${perfis > 1 ? `, em ${plural(perfis, "perfil", "perfis")}` : ""}. Escolha o desta empresa.`,
      ...(indisponiveis ? ["Os que não podem ser usados agora aparecem com o motivo."] : []),
      ...(cortada
        ? [`A lista passou do limite que a Nina lê de uma vez (até ${MAX_NUMEROS.toLocaleString("pt-BR")} números): os que vêm depois não aparecem.`]
        : []),
    ];
    return { ok: false, erro: "escolher_conta", mensagem: frases.join(" "), contas };
  },
};

/** A lista de contas do corpo; null = o corpo não tem uma lista reconhecível (não é lista vazia). */
function listaDeContas(corpo: unknown): unknown[] | null {
  if (Array.isArray(corpo)) return corpo;
  for (const chave of ["accounts", "data"]) {
    const v = ler(corpo, chave);
    if (Array.isArray(v)) return v;
    const dentro = ler(v, "accounts");
    if (Array.isArray(dentro)) return dentro;
  }
  return null;
}

function ehWhatsApp(conta: unknown): boolean {
  const plataforma =
    lerTexto(conta, "platform") ?? lerTexto(conta, "type") ?? lerTexto(conta, "channel");
  return plataforma === undefined || /whatsapp/i.test(plataforma);
}

/** O primeiro texto não vazio entre os caminhos, sem os espaços das pontas. */
function primeiroTexto(
  valor: unknown,
  caminhos: readonly (readonly string[])[],
): string | undefined {
  for (const caminho of caminhos) {
    const t = lerTexto(valor, ...caminho)?.trim();
    if (t) return t;
  }
  return undefined;
}

/** Um id da Meta (só dígitos) do metadata da conta; número também vale. */
function idDaMeta(conta: unknown, chave: string): string | undefined {
  const v = ler(conta, "metadata", chave);
  const t = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : typeof v === "string" ? v.trim() : "";
  return /^\d{1,30}$/.test(t) ? t : undefined;
}

/** O perfil da conta: o profileId como objeto ({ _id, name }) ou só o id. */
function perfilDaConta(conta: unknown): ContaZernio["perfil"] {
  const bruto = ler(conta, "profileId");
  const id =
    typeof bruto === "string"
      ? bruto.trim()
      : (primeiroTexto(bruto, [["_id"], ["id"]]) ?? primeiroTexto(conta, [["profile", "_id"], ["profile", "id"]]));
  if (!id) return undefined;
  const nome = primeiroTexto(bruto, [["name"]]) ?? primeiroTexto(conta, [["profile", "name"], ["profileName"]]);
  return { id: curto(id, 64), ...(nome ? { nome: curto(nome, 60) } : {}) };
}

/** Um tipo de restrição da Meta (RESTRICTED_BIZ_INITIATED_MESSAGING e os outros). */
const TIPO_RESTRICAO = /^RESTRICTED_[A-Z_]+$/;
/** A restrição que impede a Nina de responder: a da conversa iniciada pelo cliente. */
const RESTRICAO_SEM_RESPOSTA = "RESTRICTED_CUSTOMER_INITIATED_MESSAGING";
/** As marcas que dizem, explicitamente, que a restrição não vale. */
const MARCAS_DE_ATIVA = ["active", "isActive", "restricted", "isRestricted", "enabled"] as const;
const FIM_DA_RESTRICAO = ["expiration", "expiresAt", "expires_at", "until", "endsAt", "ends_at"] as const;

/**
 * As restrições comprovadas do messagingRestriction, que a Zernio não documenta: só o que se
 * reconhece. Um tipo da Meta em texto solto, num campo type (ou restrictionType), ou numa lista
 * (restrictions, items) vale; o objeto com uma marca explícita de inativa (active, isActive,
 * restricted, isRestricted ou enabled falsos) ou com a data de fim já passada não vale; o objeto
 * com restricted ou isRestricted verdadeiros e sem tipo vale como restrição de tipo desconhecido
 * ("RESTRICTED"). O resto (outro texto, um campo solto que só cita o tipo) não é restrição.
 */
function restricoesAtivas(v: unknown, agora: number, nivel = 0): string[] {
  if (nivel > 4 || v === null || v === undefined) return [];
  if (typeof v === "string") return TIPO_RESTRICAO.test(v.trim()) ? [v.trim()] : [];
  if (Array.isArray(v)) return v.flatMap((item) => restricoesAtivas(item, agora, nivel + 1));
  if (typeof v !== "object") return [];
  if (MARCAS_DE_ATIVA.some((m) => ler(v, m) === false)) return [];
  for (const campo of FIM_DA_RESTRICAO) {
    const fim = ler(v, campo);
    const quando = typeof fim === "string" ? Date.parse(fim) : typeof fim === "number" ? fim : NaN;
    if (Number.isFinite(quando) && quando <= agora) return [];
  }
  const tipos = [lerTexto(v, "type"), lerTexto(v, "restrictionType"), lerTexto(v, "restriction_type")]
    .map((t) => t?.trim() ?? "")
    .filter((t) => TIPO_RESTRICAO.test(t));
  const dentro = ["restrictions", "items", "restrictionInfo"].flatMap((campo) =>
    restricoesAtivas(ler(v, campo), agora, nivel + 1),
  );
  const semTipo =
    tipos.length === 0 && dentro.length === 0 && (ler(v, "restricted") === true || ler(v, "isRestricted") === true)
      ? ["RESTRICTED"]
      : [];
  return [...tipos, ...dentro, ...semTipo];
}

/** metaStatus que a Meta usa para o número que não envia (o status do número na Graph API). */
const META_SEM_ENVIO = /^(BANNED|DELETED)$/i;
/** metaStatus de um número que envia com restrição, ou com o limite apertado. */
const META_COM_RESTRICAO = /^(RESTRICTED|RATE_LIMITED|FLAGGED)$/i;

type ContaLida = ContaZernio & { conectada: boolean };

/**
 * Uma conta da lista como a Nina usa (spec, 1.3): o id (o _id), o rótulo (o
 * telefone, senão o nome), o nome (só quando diz algo além do rótulo), o perfil, os ids da Meta e o
 * estado. null = sem id.
 *
 * O estado, nesta ordem (o primeiro que valer): desconectado (isActive ou enabled falsos,
 * needsReconnection, intentionalDisconnectAt); bloqueado (metadata.metaSendBlocked, o metaStatus de
 * número banido ou apagado, ou uma restrição de mensagens à conversa iniciada pelo cliente, que
 * impede a Nina de responder); senão conectado. "fora_do_plano" vem de fora (a conta só apareceu na
 * leitura com includeOverLimit). A restrição parcial (platformStatus "restricted", outra restrição
 * comprovada, como a das mensagens iniciadas pela empresa, metaStatus RESTRICTED, RATE_LIMITED ou
 * FLAGGED) não impede responder o lead: o número pode ser escolhido, com o aviso. A Zernio não
 * documenta a forma do messagingRestriction: vale só a restrição comprovada (restricoesAtivas).
 * O nome é o verificado na Meta; sem ele, o da conta (spec, 4.12).
 */
function lerContaZernio(conta: unknown): ContaLida | null {
  const id = primeiroTexto(conta, [["_id"], ["accountId"], ["id"]]);
  if (!id) return null;
  // no WhatsApp, o username é o próprio telefone ("+55 47 9999-0000")
  const telefone = primeiroTexto(conta, [
    ["metadata", "displayPhoneNumber"],
    ["username"],
    ["phoneNumber"],
    ["displayPhoneNumber"],
    ["metadata", "phoneNumber"],
  ]);
  const nomeLido = primeiroTexto(conta, [["metadata", "verifiedName"], ["displayName"]]);
  const nome = nomeLido ? curto(nomeLido, 40) : undefined;
  const rotulo = telefone
    ? /^\d/.test(telefone)
      ? `+${curto(telefone, 30)}`
      : curto(telefone, 30)
    : (nome ?? `Conta ${curto(id, 24)}`);

  const motivo: MotivoDesconexaoZernio | undefined = ler(conta, "intentionalDisconnectAt")
    ? "desligado"
    : ler(conta, "needsReconnection") === true
      ? "reconectar"
      : ler(conta, "isActive") === false || ler(conta, "enabled") === false
        ? "desativado"
        : undefined;

  const restricoes = restricoesAtivas(ler(conta, "messagingRestriction"), Date.now());
  const metaStatus = lerTexto(conta, "metadata", "metaStatus")?.trim() ?? "";
  const bloqueada =
    ler(conta, "metadata", "metaSendBlocked") === true ||
    META_SEM_ENVIO.test(metaStatus) ||
    restricoes.includes(RESTRICAO_SEM_RESPOSTA);
  const restrita =
    restricoes.length > 0 ||
    /^restricted$/i.test(lerTexto(conta, "platformStatus")?.trim() ?? "") ||
    META_COM_RESTRICAO.test(metaStatus);

  const estado: EstadoContaZernio = motivo ? "desconectado" : bloqueada ? "bloqueado" : "conectado";
  const perfil = perfilDaConta(conta);
  const phoneNumberId = idDaMeta(conta, "phoneNumberId");
  const wabaId = idDaMeta(conta, "wabaId");
  return {
    id,
    rotulo,
    ...(nome && nome !== rotulo ? { nome } : {}),
    ...(perfil ? { perfil } : {}),
    ...(phoneNumberId ? { phoneNumberId } : {}),
    ...(wabaId ? { wabaId } : {}),
    estado,
    ...(motivo ? { motivo } : {}),
    ...(estado === "conectado" && restrita ? { restrito: true as const } : {}),
    conectada: !motivo,
  };
}

/** A conta como sai na escolha: sem a marca interna. */
function paraEscolha({ conectada: _conectada, ...conta }: ContaLida): ContaZernio {
  return conta;
}

function okZernio(conta: ContaLida): ResultadoConexaoSite {
  return { ok: true, rotulo: conta.rotulo, idExterno: conta.id };
}

/** O status que não é 2xx, como falha de validação. */
function falhaDoStatus(status: number): ResultadoConexao {
  if (status === 401) return zernioMsg.chaveRecusada();
  if (status === 403) return zernioMsg.chaveRestrita();
  if (status === 404) return zernioMsg.semNumero();
  if (status === 429) return comum.muitasChamadas("zernio");
  return comum.fora("zernio");
}

/** Falha que passa (tente de novo): não diz nada sobre a chave nem sobre o número. */
function passageira(r: ResultadoConexaoSite): boolean {
  return !r.ok && (r.erro === "servidor_inacessivel" || r.erro === "tempo_esgotado");
}

/**
 * Até onde a leitura foi: completa (o nextCursor nulo ou ausente), cortada (as MAX_PAGINAS
 * acabaram, com mais páginas), incompleta (o cursor voltou a um já pedido, veio fora do formato,
 * ou o `parar` achou a conta antes do fim) ou falhou (uma página não veio).
 */
type FimDaLeitura = "completa" | "cortada" | "incompleta" | "falhou";

/**
 * Uma leitura da lista (rodada 5 do Sol): os números achados ficam separados da prova de que a
 * leitura terminou. contas: tudo o que se leu, inclusive antes de uma página que falhou. inteira:
 * a leitura completa e sem nenhum número de WhatsApp descartado por falta de id; só ela prova que
 * um número NÃO está na lista. falha: no "falhou", a recusa como a Zernio deu na 1ª página (a chave
 * recusada, sem acesso…); depois dela, sempre "tente de novo" (uma página seguinte que não vem não
 * diz nada sobre a chave nem sobre o número).
 */
type Leitura = {
  contas: ContaLida[];
  fim: FimDaLeitura;
  inteira: boolean;
  /** os números de WhatsApp das páginas lidas que vieram sem id (em qualquer fim; rodada 6 do Sol) */
  descartadas: number;
  falha?: ResultadoConexaoSite;
};

/** A falha de uma página depois da 1ª: sempre passageira. */
function passageiraDe(r: ResultadoConexaoSite): ResultadoConexaoSite {
  return passageira(r) ? r : comum.fora("zernio");
}

/**
 * O fim da página pelo pagination: ausente (ou nulo) é a lista antiga, de uma vez; um objeto com o
 * nextCursor nulo ou ausente é a última página; com texto, a próxima. Qualquer outra forma (o
 * pagination que não é objeto, o cursor número, objeto ou texto vazio) não prova o fim.
 */
function cursorDaPagina(corpo: unknown): { proximo?: string; invalido?: true } {
  const pagination = ler(corpo, "pagination");
  if (pagination === undefined || pagination === null) return {};
  if (typeof pagination !== "object" || Array.isArray(pagination)) return { invalido: true };
  const cursor = ler(pagination, "nextCursor");
  if (cursor === null || cursor === undefined) return {};
  if (typeof cursor === "string" && cursor.trim() !== "") return { proximo: cursor.trim() };
  return { invalido: true };
}

/**
 * Uma página da lista (status e corpo já lidos) como a Nina usa. Exportada para os testes da
 * página única; a leitura inteira é a lerContas.
 */
export function mapearZernio(
  r: RespostaHttp,
):
  | { ok: true; contas: ContaLida[]; proximo?: string; cursorInvalido?: true; descartadas: number }
  | { ok: false; falha: ResultadoConexaoSite } {
  const { status, corpo } = r;
  if (status < 200 || status >= 300) return { ok: false, falha: falhaDoStatus(status) };
  // o corpo que caiu no meio, ou que não traz uma lista, não é uma lista vazia (rodada 2 do Sol):
  // a página que não se lê não prova que um número não existe
  const lista = r.corpoIlegivel ? null : listaDeContas(corpo);
  if (!lista) return { ok: false, falha: comum.fora("zernio") };
  const lidas = lista.filter(ehWhatsApp).map(lerContaZernio);
  const contas = lidas.filter((x): x is ContaLida => x !== null);
  const base = { ok: true as const, contas, descartadas: lidas.length - contas.length };
  const cursor = cursorDaPagina(corpo);
  if (cursor.invalido) return { ...base, cursorInvalido: true };
  return cursor.proximo ? { ...base, proximo: cursor.proximo } : base;
}

/**
 * Lê a lista, página a página (até MAX_PAGINAS), guardando o que achou mesmo quando uma página
 * seguinte falha. `parar`: com a conta procurada já lida, não pede a página seguinte. A rede e o
 * prazo da 1ª página lançam (o validarConexaoLogica traduz); os de uma página seguinte viram
 * "falhou", com o que já se leu.
 */
async function lerContas(
  c: CamposZernio,
  o: OpcoesValidacao | undefined,
  prazo: Prazo,
  foraDoPlano: boolean,
  parar?: (contas: readonly ContaLida[]) => boolean,
): Promise<Leitura> {
  const contas: ContaLida[] = [];
  const vistos = new Set<string>();
  // todos os cursores já pedidos: um ciclo (A, B, A) também é leitura que não acaba (rodada 2 do Sol)
  const cursores = new Set<string>();
  let descartadas = 0;
  let cursor: string | undefined;
  const parcial = (fim: FimDaLeitura, falha?: ResultadoConexaoSite): Leitura => ({
    contas,
    fim,
    inteira: false,
    descartadas,
    ...(falha ? { falha } : {}),
  });
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
    const req = requisicaoZernio(c, { cursor, foraDoPlano });
    let resposta: RespostaHttp;
    try {
      resposta = await pedir(o, prazo, req.url, req.init, [c.apiKey]);
    } catch (erro) {
      if (pagina === 0) throw erro;
      return parcial("falhou", erro instanceof TempoEsgotado ? comum.tempo("zernio") : comum.semRede("zernio"));
    }
    const lida = mapearZernio(resposta);
    if (!lida.ok) return parcial("falhou", pagina === 0 ? lida.falha : passageiraDe(lida.falha));
    descartadas += lida.descartadas;
    for (const conta of lida.contas) {
      if (vistos.has(conta.id)) continue;
      vistos.add(conta.id);
      contas.push(conta);
    }
    if (lida.cursorInvalido) return parcial("incompleta");
    if (!lida.proximo) return { contas, fim: "completa", inteira: descartadas === 0, descartadas };
    // o cursor já pedido daria uma volta sem fim: a leitura para, sem provar que acabou
    if (cursores.has(lida.proximo) || parar?.(contas)) return parcial("incompleta");
    cursores.add(lida.proximo);
    cursor = lida.proximo;
  }
  return parcial("cortada");
}

/** Os itens de GET /v1/webhooks/settings; null = a chave não lista (403 e outras) ou a leitura falhou. */
async function lerWebhooks(
  c: CamposZernio,
  o: OpcoesValidacao | undefined,
  prazo: Prazo,
): Promise<unknown[] | null> {
  const req = requisicaoWebhooksZernio(c);
  try {
    const r = await pedir(o, prazo, req.url, req.init, [c.apiKey]);
    if (r.status < 200 || r.status >= 300 || r.corpoIlegivel) return null;
    if (Array.isArray(r.corpo)) return r.corpo;
    for (const chave of ["webhooks", "data"]) {
      const v = ler(r.corpo, chave);
      if (Array.isArray(v)) return v;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Com accountId: aquele número e nenhum outro, só se puder ser usado. Achado em qualquer leitura,
 * vale o estado dele; "fora do plano" só com a lista do plano inteira; "não enxerga" só com uma
 * prova de ausência (a lista do plano inteira, ou a de todos inteira). Sem prova, "tente de novo".
 */
async function conferirEscolhida(
  c: CamposZernio & { accountId: string },
  o: OpcoesValidacao | undefined,
  prazo: Prazo,
): Promise<ResultadoConexaoSite> {
  const achou = (contas: readonly ContaLida[]) => contas.some((x) => x.id === c.accountId);
  const pelaConta = (conta: ContaLida): ResultadoConexaoSite =>
    conta.estado === "desconectado"
      ? zernioMsg.desconectada(conta.rotulo)
      : conta.estado === "bloqueado"
        ? zernioMsg.bloqueada(conta.rotulo)
        : okZernio(conta);
  const noPlano = await lerContas(c, o, prazo, false, achou);
  const conta = noPlano.contas.find((x) => x.id === c.accountId);
  if (conta) return pelaConta(conta);
  // a lista do plano que falhou (a 1ª página: o motivo; uma seguinte: tente de novo) ou que não
  // foi até o fim (o cursor repetido ou fora do formato) não prova nada
  if (noPlano.fim === "falhou") return noPlano.falha ?? comum.fora("zernio");
  if (noPlano.fim === "incompleta") return comum.fora("zernio");
  // não está na lista do plano lida: a dos perfis acima do plano diz se ele existe (F17)
  const todas = await lerContas(c, o, prazo, true, achou);
  const fora = todas.contas.find((x) => x.id === c.accountId);
  // só a lista do plano inteira prova que ele está fora do plano; cortada em 2.000 (ou com um
  // número sem id descartado), ele pode estar nela, e vale o estado dele (um número válido não é
  // recusado por suposição)
  if (fora) return noPlano.inteira ? zernioMsg.foraDoPlano(fora.rotulo) : pelaConta(fora);
  // a lista de todos inteira prova que a chave não o enxerga
  if (todas.inteira) return zernioMsg.naoEnxerga();
  if (noPlano.inteira) {
    // ele não está no plano (provado); a outra leitura que caiu de passagem pede outra tentativa
    return todas.fim === "falhou" && todas.falha && passageira(todas.falha) ? todas.falha : zernioMsg.naoEnxerga();
  }
  return noPlano.fim === "cortada" ? zernioMsg.naoEnxergaCortada() : comum.fora("zernio");
}

/** A ordem da lista: por perfil (o nome, depois o id) e, dentro dele, os que se escolhem primeiro. */
function ordenar(contas: ContaZernio[]): ContaZernio[] {
  const nomeDoPerfil = (x: ContaZernio) => x.perfil?.nome ?? x.perfil?.id ?? "";
  return contas
    .map((conta, i) => ({ conta, i }))
    .sort((a, b) => {
      const perfil = nomeDoPerfil(a.conta).localeCompare(nomeDoPerfil(b.conta), "pt-BR", { sensitivity: "base" });
      if (perfil !== 0) return perfil;
      const idPerfil = (a.conta.perfil?.id ?? "").localeCompare(b.conta.perfil?.id ?? "");
      if (idPerfil !== 0) return idPerfil;
      const escolhe = Number(b.conta.estado === "conectado") - Number(a.conta.estado === "conectado");
      return escolhe !== 0 ? escolhe : a.i - b.i;
    })
    .map((x) => x.conta);
}

/** Sem accountId: a lista inteira, para a pessoa escolher (sempre, mesmo com um número só). */
async function listarParaEscolha(
  c: CamposZernio,
  o: (OpcoesConexao & OpcoesZernio) | undefined,
  prazo: Prazo,
): Promise<ResultadoConexaoSite> {
  // as três leituras ao mesmo tempo; só a do plano é obrigatória (as outras nunca rejeitam: a dos
  // webhooks devolve null, e a acima do plano vira null)
  const webhooks = o?.zernio ? lerWebhooks(c, o, prazo) : Promise.resolve(null);
  const acimaDoPlano = lerContas(c, o, prazo, true).catch(() => null);
  const noPlano = await lerContas(c, o, prazo, false);
  // a lista do plano que falhou (a 1ª página: o motivo; uma seguinte: tente de novo) ou que não foi
  // até o fim (o cursor repetido ou fora do formato) pode esconder o número da pessoa
  if (noPlano.fim === "falhou") return noPlano.falha ?? comum.fora("zernio");
  if (noPlano.fim === "incompleta") return comum.fora("zernio");
  // a lista do plano com um número sem id descartado (lida até o fim ou cortada): só a de todos,
  // inteira, mostra qual era; sem ela, a lista sairia sem ele (rodadas 5 e 6 do Sol)
  const todas = await acimaDoPlano;
  if (noPlano.descartadas > 0 && !todas?.inteira) return comum.fora("zernio");
  const contas: ContaLida[] = [...noPlano.contas];
  const doPlano = new Set(contas.map((x) => x.id));
  const cortada = noPlano.fim === "cortada" || todas?.fim === "cortada";
  // a leitura acima do plano vale pelo que leu, mesmo parada no meio ou com uma página que falhou
  // (ela só acrescenta números; rodadas 4 e 5 do Sol); a que falhou na 1ª página não acrescenta
  // nada, como antes (F17). Com a do plano inteira, o que só aparece nela está fora do plano; com a
  // do plano cortada em 2.000 (ou com um número sem id descartado), ele pode estar nela, e vale o
  // estado dele
  if (todas) {
    for (const conta of todas.contas) {
      if (doPlano.has(conta.id)) continue;
      if (!noPlano.inteira) {
        contas.push(conta);
        continue;
      }
      const { restrito: _restrito, motivo: _motivo, ...resto } = conta;
      contas.push({ ...resto, estado: "fora_do_plano" });
    }
  }

  // nenhum número identificado: cortada, pode haver depois do corte (rodada 6 do Sol)
  if (contas.length === 0) return cortada ? zernioMsg.nenhumNosPrimeiros() : zernioMsg.semNumero();
  const escolhiveis = contas.filter((x) => x.estado === "conectado");
  if (escolhiveis.length === 0) {
    // cortada em 2.000, pode haver um número que se escolhe depois do corte: diz isso
    if (cortada) return zernioMsg.nenhumNosPrimeiros();
    if (contas.length === 1) {
      const so = contas[0]!;
      return so.estado === "desconectado"
        ? zernioMsg.desconectada(so.rotulo)
        : so.estado === "bloqueado"
          ? zernioMsg.bloqueada(so.rotulo)
          : zernioMsg.foraDoPlano(so.rotulo);
    }
    return contas.every((x) => x.estado === "desconectado")
      ? zernioMsg.todasDesconectadas()
      : zernioMsg.nenhumDisponivel(contas);
  }

  // o selo de outra Nina (F9): só nos que se escolhem; sem a lista dos webhooks, "nao_conferido"
  const lista = await webhooks;
  const outras =
    lista && o?.zernio
      ? await contasEmOutraNina(
          lista,
          escolhiveis.map((x) => ({ id: x.id, perfil: x.perfil?.id })),
          o.zernio,
        )
      : null;
  const saida = contas.map((conta): ContaZernio => {
    const limpa = paraEscolha(conta);
    if (conta.estado !== "conectado") return limpa;
    if (outras === null) return { ...limpa, outraNina: "nao_conferido" };
    return outras.has(conta.id) ? { ...limpa, outraNina: "sim" } : limpa;
  });
  return zernioMsg.escolher(ordenar(saida), cortada);
}

/**
 * Chamada só pelo validarConexaoLogica, que cuida do prazo e das falhas de rede. Os textos de fora
 * (o rótulo, o nome, o perfil) passam aqui pela blindagem aninhada: a do validarConexaoLogica só
 * olha o primeiro nível.
 *
 * O tipo de volta é o de conexao.ts, que o validarConexaoLogica declara e que não pode mudar (ele
 * entra nos pacotes da edge; contrato-zernio.ts). Por dentro vale o ResultadoConexaoSite, que tem
 * também as recusas numero_bloqueado e fora_do_plano e a escolha com o contrato novo; quem lê no
 * site usa esse tipo.
 */
export async function validarZernio(
  campos: Record<string, string>,
  o: (OpcoesConexao & OpcoesZernio) | undefined,
  prazo: Prazo,
): Promise<ResultadoConexao> {
  const c: CamposZernio = { apiKey: (campos["apiKey"] ?? "").trim() };
  const accountId = (campos["accountId"] ?? "").trim();
  if (accountId) c.accountId = accountId;
  if (!c.apiKey) return zernioMsg.chaveVazia();
  const r = c.accountId
    ? await conferirEscolhida({ ...c, accountId: c.accountId }, o, prazo)
    : await listarParaEscolha(c, o, prazo);
  return blindarFundo(r, [c.apiKey]) as ResultadoConexao;
}
