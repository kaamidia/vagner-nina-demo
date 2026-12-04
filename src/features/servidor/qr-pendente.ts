// O QR da Evolution que falta ler, como a tela e o servidor o veem (spec, seção
// 10). Puro (sem banco e sem rede): os tipos, os limites e a conferência dos ids. O registro mora no
// banco (tabela qr_pendentes, só pelo servidor: mensageria/qr-pendente.server.ts), e a tela guarda em
// memória só o que o servidor devolveu. Nada de segredo: a chave colada nunca entra aqui, e o token
// da instância é refeito no servidor a cada uso.

export const LUGARES_QR = ["onboarding", "troca"] as const;
/** Onde a tentativa começou: o passo WhatsApp do onboarding ou a troca de WhatsApp da Configuração. */
export type LugarQr = (typeof LUGARES_QR)[number];

/** A tentativa pendente: nada de segredo. */
export interface QrPendente {
  /** o id da tentativa (uuid): o mesmo do "Conectar" até o sucesso ou a volta ao formulário */
  tentativa: string;
  /** só a base do servidor (baseEvolution): sem parâmetros nem fragmento */
  serverUrl: string;
  /** o nome efetivo ("nina" quando o campo ficou vazio) */
  instanceName: string;
  /** o número como a pessoa digitou */
  numero: string;
}

/** Os limites de cada texto (os mesmos da tabela e de lerEntradaConexao). */
export const LIMITES_QR_PENDENTE = { serverUrl: 2000, instanceName: 100, numero: 40 } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ehUuid(valor: unknown): valor is string {
  return typeof valor === "string" && UUID.test(valor);
}

export function ehLugarQr(valor: unknown): valor is LugarQr {
  return typeof valor === "string" && (LUGARES_QR as readonly string[]).includes(valor);
}

/** Uma tentativa nova (uuid v4). Não é segredo: só distingue as tentativas. */
export function novaTentativa(): string {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
  } catch {
    // sem randomUUID: o uuid abaixo basta
  }
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  hex[12] = "4";
  hex[16] = ((parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * O que veio do servidor (ou de qualquer lugar), conferido campo a campo e copiando só os campos
 * permitidos (lista branca); fora do formato, null.
 */
export function lerQrPendenteDe(dado: unknown): QrPendente | null {
  if (dado === null || typeof dado !== "object" || Array.isArray(dado)) return null;
  const d = dado as Record<string, unknown>;
  const { tentativa, serverUrl, instanceName, numero } = d;
  if (!ehUuid(tentativa)) return null;
  if (typeof serverUrl !== "string" || typeof instanceName !== "string" || typeof numero !== "string") return null;
  if (!serverUrl || serverUrl.length > LIMITES_QR_PENDENTE.serverUrl) return null;
  if (!instanceName || instanceName.length > LIMITES_QR_PENDENTE.instanceName) return null;
  if (!numero || numero.length > LIMITES_QR_PENDENTE.numero) return null;
  return { tentativa: tentativa.toLowerCase(), serverUrl, instanceName, numero };
}

/** A gravação do registro, como a tela a vê (seção 10, decisão 8). */
export type GravacaoQr =
  /** chegou ao banco */
  | "gravada"
  /** o servidor recusou (outra conta, dados que não servem, falha do banco): nada foi gravado */
  | "recusada"
  /** não se sabe (a chamada falhou no caminho) ou uma tentativa mais nova tem o lugar: pode existir */
  | "incerta";

/** A conexão que outra tela salvou com a instância desta tentativa (o sem_pendente). */
export interface ConexaoSalvaEmOutraTela {
  id: string;
  nome: string;
}
