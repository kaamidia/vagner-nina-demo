// A lógica pura da escolha do número da Zernio (spec, 4.12): ler o contrato
// que o servidor manda (escolher_conta), agrupar por perfil, procurar e dizer o estado de cada
// número. A tela é a EscolhaConta (EscolhaConta.tsx), no onboarding e na Configuração.

import type {
  ContaZernioEscolha as ContaZernio,
  EstadoContaZernio,
  MotivoDesconexaoZernio,
} from "@/features/servidor/contrato-zernio";

import type { TomEstado } from "@/components/subido";

const ESTADOS: readonly EstadoContaZernio[] = ["conectado", "desconectado", "bloqueado", "fora_do_plano"];
const MOTIVOS: readonly MotivoDesconexaoZernio[] = ["reconectar", "desligado", "desativado"];

/** Com mais números que isto, a escolha ganha a busca no topo (spec, 4.12). */
export const LIMITE_SEM_BUSCA = 8;

function textoNaoVazio(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
}

/**
 * Os números da escolha, conferidos item a item: só os que têm id, rótulo e um estado conhecido.
 * O que vier fora do formato sai da lista (nunca vira um número que se escolhe).
 */
export function lerContasZernio(v: unknown): ContaZernio[] {
  if (!Array.isArray(v)) return [];
  const contas: ContaZernio[] = [];
  const vistos = new Set<string>();
  for (const item of v as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const id = textoNaoVazio(o["id"]);
    const rotulo = textoNaoVazio(o["rotulo"]);
    const estado = o["estado"];
    if (!id || !rotulo || vistos.has(id)) continue;
    if (typeof estado !== "string" || !(ESTADOS as readonly string[]).includes(estado)) continue;
    vistos.add(id);
    const conta: ContaZernio = { id, rotulo, estado: estado as EstadoContaZernio };
    const nome = textoNaoVazio(o["nome"]);
    if (nome) conta.nome = nome;
    const p = o["perfil"];
    if (p && typeof p === "object") {
      const pid = textoNaoVazio((p as Record<string, unknown>)["id"]);
      const pnome = textoNaoVazio((p as Record<string, unknown>)["nome"]);
      if (pid) conta.perfil = pnome ? { id: pid, nome: pnome } : { id: pid };
    }
    const phoneNumberId = textoNaoVazio(o["phoneNumberId"]);
    if (phoneNumberId) conta.phoneNumberId = phoneNumberId;
    const wabaId = textoNaoVazio(o["wabaId"]);
    if (wabaId) conta.wabaId = wabaId;
    const motivo = o["motivo"];
    if (conta.estado === "desconectado" && typeof motivo === "string" && (MOTIVOS as readonly string[]).includes(motivo)) {
      conta.motivo = motivo as MotivoDesconexaoZernio;
    }
    if (conta.estado === "conectado") {
      if (o["restrito"] === true) conta.restrito = true;
      if (o["outraNina"] === "sim" || o["outraNina"] === "nao_conferido") conta.outraNina = o["outraNina"];
    }
    contas.push(conta);
  }
  return contas;
}

/** Só o número conectado se escolhe: desconectado, bloqueado e fora do plano ficam na lista, desabilitados. */
export function podeEscolher(conta: ContaZernio): boolean {
  return conta.estado === "conectado";
}

export type GrupoPerfil = { chave: string; titulo: string; contas: ContaZernio[] };

/** O título do grupo: o nome do perfil; sem nome, o começo do id; sem perfil, "Sem perfil". */
export function tituloDoPerfil(perfil: ContaZernio["perfil"]): string {
  if (!perfil) return "Sem perfil";
  return perfil.nome ?? `Perfil ${perfil.id.slice(0, 8)}`;
}

/** Os grupos por perfil, na ordem em que aparecem (o servidor já ordena). */
export function agruparPorPerfil(contas: readonly ContaZernio[]): GrupoPerfil[] {
  const grupos: GrupoPerfil[] = [];
  const porChave = new Map<string, GrupoPerfil>();
  for (const conta of contas) {
    const chave = conta.perfil?.id ?? "";
    let grupo = porChave.get(chave);
    if (!grupo) {
      grupo = { chave, titulo: tituloDoPerfil(conta.perfil), contas: [] };
      porChave.set(chave, grupo);
      grupos.push(grupo);
    }
    grupo.contas.push(conta);
  }
  return grupos;
}

/** Sem acento, sem caixa e sem espaço sobrando: o texto como a busca compara. */
function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A busca: pelo número (só os dígitos, quando a busca tem dígitos), pelo nome e pelo perfil. Vazia,
 * a lista inteira.
 */
export function filtrarContas(contas: readonly ContaZernio[], busca: string): ContaZernio[] {
  const termo = normalizar(busca);
  if (!termo) return [...contas];
  const digitos = termo.replace(/\D/g, "");
  return contas.filter((conta) => {
    if (digitos && conta.rotulo.replace(/\D/g, "").includes(digitos)) return true;
    const texto = normalizar([conta.rotulo, conta.nome ?? "", tituloDoPerfil(conta.perfil)].join(" "));
    return texto.includes(termo);
  });
}

export type EstadoNaTela = { rotulo: string; tom: TomEstado; detalhe?: string };

const DETALHE_DESCONEXAO: Record<MotivoDesconexaoZernio, string> = {
  reconectar: "Reconecte o número no painel da Zernio.",
  desligado: "Foi desligado no painel da Zernio.",
  desativado: "Está desativado na Zernio.",
};

/** O estado de um número como a linha mostra: o selo (texto e ícone) e, se houver, a explicação. */
export function estadoNaTela(conta: ContaZernio): EstadoNaTela {
  if (conta.estado === "desconectado") {
    return {
      rotulo: "Desconectado na Zernio",
      tom: "neutro",
      detalhe: DETALHE_DESCONEXAO[conta.motivo ?? "reconectar"],
    };
  }
  if (conta.estado === "bloqueado") {
    return { rotulo: "Envio bloqueado na Meta", tom: "erro", detalhe: "A Nina não conseguiria responder por ele." };
  }
  if (conta.estado === "fora_do_plano") {
    return { rotulo: "Fora do plano da Zernio", tom: "neutro", detalhe: "O perfil passou do limite do plano." };
  }
  const restricao = conta.restrito ? "A Meta limita parte das mensagens deste número." : undefined;
  if (conta.outraNina === "sim") {
    return {
      rotulo: "Pode estar em outra Nina",
      tom: "atencao",
      detalhe: ["Outra Nina recebe as mensagens deste número.", restricao].filter(Boolean).join(" "),
    };
  }
  if (conta.restrito) return { rotulo: "Conectado, com restrição da Meta", tom: "atencao", detalhe: restricao! };
  return { rotulo: "Conectado", tom: "sucesso" };
}

/** O número como o botão diz: o rótulo (o telefone) e, se houver, o nome. */
export function textoConta(conta: Pick<ContaZernio, "rotulo" | "nome">): string {
  return conta.nome ? `${conta.rotulo} · ${conta.nome}` : conta.rotulo;
}
