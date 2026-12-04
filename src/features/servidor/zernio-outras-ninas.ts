// O selo "Pode estar em outra Nina" da escolha do número da Zernio (spec,
// F9 e 4.12). Só do site, puro (sem banco nem rede): lê a lista de GET /v1/webhooks/settings e diz
// quais contas um webhook ativo da Nina de OUTRA instalação recebe.
//
// Um webhook é da Nina quando a URL tem um dos dois caminhos da Nina para a Zernio:
// - o da edge: https://<ref>.supabase.co/functions/v1/nina-whatsapp/zernio/<conexão>;
// - o antigo do site: https://<host>/api/public/whatsapp/zernio/<conexão>.
// É desta instalação o da edge com o ref desta cópia, e o antigo cujo id de conexão é de uma
// conexão desta cópia (o id não vem no remix). O resto é de outra Nina. Sem saber o ref, ou sem
// conseguir ler as conexões desta cópia, o webhook que só elas provariam conta como de outra: o
// selo é um aviso com confirmação, nunca um bloqueio, e o engano para o lado seguro é perguntar.
//
// Quem ele recebe: o webhook ativo (isActive diferente de false) com accountIds ausente ou vazio
// (todas as contas) ou com a conta; e com profileIds ausente ou vazio, ou com o perfil da conta
// (com os dois filtros, o evento tem de bater nos dois). Um filtro fora do formato conta como
// "recebe": de novo, perguntar é o lado seguro.
//
// Nada da lista sai daqui além dos ids das contas: o segredo de cada webhook (a chave geral de
// dono ou admin recebe todos) nunca é lido.

import { ler, lerTexto } from "./http";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CAMINHO_EDGE = /^\/functions\/v1\/nina-whatsapp\/zernio\/([^/]+)\/?$/;
const CAMINHO_LEGADO = /^\/api\/public\/whatsapp\/zernio\/([^/]+)\/?$/;
const MAX_URL = 2048;

export type EnderecoNina = { via: "edge" | "legado"; host: string; conexao: string };

/** A URL é de um webhook da Nina para a Zernio? null = não é. */
export function enderecoDaNina(url: unknown): EnderecoNina | null {
  if (typeof url !== "string" || url.length > MAX_URL) return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  for (const [via, padrao] of [
    ["edge", CAMINHO_EDGE],
    ["legado", CAMINHO_LEGADO],
  ] as const) {
    const id = padrao.exec(u.pathname)?.[1]?.toLowerCase();
    if (id && UUID.test(id)) return { via, host: u.hostname.toLowerCase(), conexao: id };
  }
  return null;
}

export type ContaParaOutraNina = { id: string; perfil?: string | undefined };

export type InstalacaoPropria = {
  /** o ref do Supabase desta cópia; null = desconhecido */
  ref: string | null;
  /** os ids das conexões desta cópia, lidos só se preciso; null = não deu para ler */
  conexoesProprias: () => Promise<readonly string[] | null>;
};

/**
 * O filtro (accountIds ou profileIds) deixa passar o valor? Ausente ou vazio = tudo. Fora do
 * formato (não é lista, ou tem um item que não é um id em texto) = indeterminado, e conta como
 * "deixa": perguntar é o lado seguro (rodada 2 do Sol).
 */
function filtroDeixa(filtro: unknown, valor: string | undefined): boolean {
  if (filtro === undefined || filtro === null) return true;
  if (!Array.isArray(filtro)) return true;
  if (filtro.length === 0) return true;
  if (!filtro.every((item) => typeof item === "string" && item.trim() !== "")) return true;
  // o perfil da conta desconhecido: não dá para dizer que o filtro corta
  if (valor === undefined) return true;
  return filtro.some((item) => item === valor);
}

/**
 * As contas que um webhook ativo da Nina de outra instalação recebe. `webhooks`: os itens da lista
 * (GET /v1/webhooks/settings). Quem chama garante que a lista foi lida inteira.
 */
export async function contasEmOutraNina(
  webhooks: readonly unknown[],
  contas: readonly ContaParaOutraNina[],
  propria: InstalacaoPropria,
): Promise<Set<string>> {
  const hostDaEdge = propria.ref ? `${propria.ref}.supabase.co` : null;
  let conexoes: Set<string> | null | undefined;
  const ehDestaInstalacao = async (e: EnderecoNina): Promise<boolean> => {
    if (e.via === "edge") return hostDaEdge !== null && e.host === hostDaEdge;
    if (conexoes === undefined) {
      try {
        const lidas = await propria.conexoesProprias();
        conexoes = lidas ? new Set(lidas.map((id) => id.toLowerCase())) : null;
      } catch {
        conexoes = null;
      }
    }
    return conexoes !== null && conexoes.has(e.conexao);
  };

  const achadas = new Set<string>();
  for (const w of webhooks) {
    if (ler(w, "isActive") === false) continue;
    const endereco = enderecoDaNina(lerTexto(w, "url"));
    if (!endereco || (await ehDestaInstalacao(endereco))) continue;
    const porConta = ler(w, "accountIds");
    const porPerfil = ler(w, "profileIds");
    for (const conta of contas) {
      if (filtroDeixa(porConta, conta.id) && filtroDeixa(porPerfil, conta.perfil)) achadas.add(conta.id);
    }
  }
  return achadas;
}
