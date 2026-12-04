// Lógica das funções de servidor do QR code (qr.functions.ts), só para o admin (membroAdmin). Pede
// o QR da Z-API ou da Evolution com os campos colados na tela (onboarding e troca de WhatsApp) ou
// com os dados guardados da conexão ativa (conserto do número caído). A conexão continua sendo
// gravada só por salvarConexao ou conferirConexao; o salvar da Evolution retomada (outra aba, outro
// aparelho) só chama o salvarConexaoLogica. A exceção é o registro do QR pendente da Evolution
// (tabela qr_pendentes, só pelo qr-pendente.server), que não é a conexão. Spec:
// spec (seções 9 e 10).
import { baseEvolution, nomeInstancia, validarConexaoLogica } from "@/features/servidor/conexao";
import type { OpcoesValidacao } from "@/features/servidor/http";
import {
  desconectarCelularLogica,
  ehGatewayQr,
  pedirQrLogica,
  type EntradaDesconectarCelular,
  type EntradaQr,
  type PedidoQr,
  type ResultadoDesconectarCelular,
  type ResultadoQr,
} from "@/features/servidor/qr-conexao";
import {
  LIMITES_QR_PENDENTE,
  type ConexaoSalvaEmOutraTela,
  type LugarQr,
  type QrPendente,
} from "@/features/servidor/qr-pendente";

import {
  membroAdmin,
  salvarConexaoLogica,
  type ContextoUsuario,
  type OpcoesSalvarConexao,
  type ResultadoSalvarConexao,
  type SemAcesso,
} from "./configuracao.server";
import { camposGuardados, type ErroLeitura } from "./configuracao/acoes.server";
import { conexaoAtiva } from "./nucleo/conexoes.server";
import { apagarRegistroQr, conexaoAtivaDaInstancia, gravarRegistroQr, lerRegistroQr } from "./qr-pendente.server";
import { tokenDaInstanciaEvolution } from "./nucleo/token-evolution.server";
import type { ConexaoServidor } from "./nucleo/tipos";

const SEM_ACESSO: SemAcesso = { ok: false, erro: "sem_acesso" };

export type EntradaPedirQrGuardada = { pedir: PedidoQr };

export type ResultadoPedirQr = ResultadoQr | SemAcesso;
export type ResultadoPedirQrGuardada =
  ResultadoQr | SemAcesso | { ok: false; erro: "sem_conexao" | "nao_e_qr" | ErroLeitura };

/** O QR com os campos colados na tela. */
export async function pedirQrConexaoLogica(
  ctx: ContextoUsuario,
  entrada: EntradaQr,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoPedirQr> {
  if (!(await membroAdmin(ctx))) return SEM_ACESSO;
  return pedirQrLogica(entrada, opcoes);
}

/** O QR com os dados guardados da conexão ativa (sem colar nada). */
export async function pedirQrGuardadaLogica(
  ctx: ContextoUsuario,
  entrada: EntradaPedirQrGuardada,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoPedirQrGuardada> {
  if (!(await membroAdmin(ctx))) return SEM_ACESSO;
  let c: ConexaoServidor | null;
  try {
    c = await conexaoAtiva();
  } catch (falhou) {
    const msg = falhou instanceof Error ? falhou.message : "";
    return {
      ok: false,
      erro: msg === "cifra_indisponivel" || msg === "cifra_invalida" ? msg : "erro_ao_ler",
    };
  }
  if (!c) return { ok: false, erro: "sem_conexao" };
  if (!ehGatewayQr(c.gateway)) return { ok: false, erro: "nao_e_qr" };
  return pedirQrLogica(
    { gateway: c.gateway, campos: camposGuardados(c), pedir: entrada.pedir },
    opcoes,
  );
}

export type ResultadoDesconectarCelularConexao =
  | ResultadoDesconectarCelular
  | SemAcesso
  | { ok: true; ficou: true };

/** O desconectar da tela que colou a chave; com a `tentativa`, só a saída sozinha (seção 10, decisão 8). */
export type EntradaDesconectarCelularTela = EntradaDesconectarCelular & { tentativa?: string };

/**
 * "Desconectar e ler de novo" (onboarding e troca, spec-qr-whatsapp seção 8): tira o celular da
 * instância com os campos colados na tela, sem apagar a instância. Nada é gravado no banco.
 *
 * Com a `tentativa` (a saída sozinha do aviso do outro número, decisão 5 da seção 8), só desconecta
 * se o registro pendente do membro ainda é dessa tentativa (seção 10, decisão 8): se outra aba ou
 * outro aparelho salvou com esse celular, ou voltou ao formulário, o registro saiu, e o celular fica
 * ({ ok: true, ficou: true }, sem chamar o gateway). Na dúvida (a leitura falhou), também fica.
 */
export async function desconectarCelularConexaoLogica(
  ctx: ContextoUsuario,
  entrada: EntradaDesconectarCelularTela,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoDesconectarCelularConexao> {
  const membro = await membroAdmin(ctx);
  if (!membro) return SEM_ACESSO;
  const { tentativa, ...pedido } = entrada;
  if (tentativa !== undefined) {
    let registro: Awaited<ReturnType<typeof lerRegistroQr>>;
    try {
      registro = await lerRegistroQr(membro, null);
    } catch {
      return { ok: true, ficou: true };
    }
    if (!registro || registro.tentativa !== tentativa.toLowerCase()) return { ok: true, ficou: true };
  }
  return desconectarCelularLogica(pedido, opcoes);
}

// ---------- o QR da Evolution pendente: outra aba, outro aparelho e a troca (seções 9 e 10) ----------
//
// A tela que colou a chave grava o registro pendente (só o que não é segredo: a base do servidor, o
// nome da instância, o número, o lugar e a tentativa) ao entrar no QR da Evolution. Qualquer aba ou
// aparelho do mesmo admin lê o registro e retoma: o servidor refaz o token próprio da instância
// (token-evolution.server, o mesmo do "Conectar" que criou a instância), pede o QR, confere a
// situação e salva. A retomada manda só o lugar e a tentativa: o endereço e o nome saem do registro
// do membro da sessão, nunca do pedido. Não há desconectar por aqui: a retomada nunca tira o celular
// da instância. O token nunca volta ao navegador, e a chave colada nunca é pedida aqui. Só a
// instância que a Nina criou aceita o token: a que já existia recusa, e a tela pede a chave
// (MENSAGEM_SEM_CHAVE_AQUI).

/** O registro da tentativa pendente não existe mais (ou é de outra tentativa, ou venceu). */
export type SemPendente = { ok: false; erro: "sem_pendente" };
const SEM_PENDENTE: SemPendente = { ok: false, erro: "sem_pendente" };
const ERRO_AO_LER = { ok: false, erro: "erro_ao_ler" } as const;

export type EntradaLerQrPendente = { lugar: LugarQr };
export type EntradaMarcarQrPendente = QrPendente & {
  lugar: LugarQr;
  /** o membro que a tela conhece (o Eu do "Conectar"): o servidor recusa se não for o da sessão */
  dono: string;
  /** quando a tentativa começou (o "Conectar", ISO, no relógio da tela): ordena as tentativas */
  iniciadaEm: string;
};
/**
 * Com a tentativa, só a dela. Sem a tentativa (o Sair), o `dono`, o membro que está saindo: o servidor
 * recusa se a sessão já for de outra conta (que entrou em outra aba no meio do Sair).
 */
export type EntradaApagarQrPendente = { tentativa: string } | { dono: string };
export type EntradaPedirQrRetomada = { lugar: LugarQr; tentativa: string; pedir: PedidoQr };
export type EntradaSalvarRetomada = { lugar: LugarQr; tentativa: string; numero: string };
export type EntradaConexaoDaTentativa = Pick<QrPendente, "serverUrl" | "instanceName">;

export type ResultadoLerQrPendente =
  | { ok: true; pendente: QrPendente | null }
  | SemAcesso
  | { ok: false; erro: "erro_ao_ler" };
export type ResultadoMarcarQrPendente =
  | { ok: true }
  | SemAcesso
  /** obsoleta: uma tentativa que começou depois tem o lugar; nada mudou */
  | { ok: false; erro: "dados_invalidos" | "erro_ao_gravar" | "obsoleta" };
export type ResultadoConexaoDaTentativa =
  | { ok: true; conexao: ConexaoSalvaEmOutraTela | null }
  | SemAcesso
  | { ok: false; erro: "erro_ao_ler" };
export type ResultadoApagarQrPendente = { ok: true; apagou: boolean } | SemAcesso | { ok: false; erro: "erro_ao_gravar" };

/** A tentativa pendente do admin naquele lugar (a tela abre o QR com ela). Não grava. */
export async function lerQrPendenteLogica(
  ctx: ContextoUsuario,
  entrada: EntradaLerQrPendente,
): Promise<ResultadoLerQrPendente> {
  const membro = await membroAdmin(ctx);
  if (!membro) return SEM_ACESSO;
  try {
    const r = await lerRegistroQr(membro, entrada.lugar);
    return {
      ok: true,
      pendente: r ? { tentativa: r.tentativa, serverUrl: r.serverUrl, instanceName: r.instanceName, numero: r.numero } : null,
    };
  } catch {
    return ERRO_AO_LER;
  }
}

/**
 * Grava (ou regrava) a tentativa pendente do admin: o endereço passa pela regra de sempre
 * (baseEvolution: só https, sem usuário e senha, sem rede interna) e fica só a base; o nome vazio
 * vira "nina". Outra conta na sessão (o `dono` não é o membro dela) não herda a tentativa.
 */
export async function marcarQrPendenteLogica(
  ctx: ContextoUsuario,
  entrada: EntradaMarcarQrPendente,
): Promise<ResultadoMarcarQrPendente> {
  const membro = await membroAdmin(ctx);
  if (!membro || membro !== entrada.dono) return SEM_ACESSO;
  const base = baseEvolution(entrada.serverUrl);
  const numero = entrada.numero.trim();
  if (!base || base.base.length > LIMITES_QR_PENDENTE.serverUrl || !numero || numero.length > LIMITES_QR_PENDENTE.numero) {
    return { ok: false, erro: "dados_invalidos" };
  }
  const iniciada = Date.parse(entrada.iniciadaEm);
  try {
    const r = await gravarRegistroQr(membro, entrada.lugar, {
      tentativa: entrada.tentativa.toLowerCase(),
      // sem data que sirva, vale o agora do banco (o banco também prende o início perto do agora)
      iniciadaEm: Number.isFinite(iniciada) ? new Date(iniciada).toISOString() : new Date().toISOString(),
      serverUrl: base.base,
      instanceName: nomeInstancia(entrada.instanceName),
      numero,
    });
    return r === "gravada" ? { ok: true } : { ok: false, erro: "obsoleta" };
  } catch {
    return { ok: false, erro: "erro_ao_gravar" };
  }
}

/**
 * O sem_pendente da retomada (seção 10, decisão 7): a conexão ativa é a instância desta tentativa
 * (o mesmo servidor e o mesmo nome) e não está desconectada? Então outra tela salvou. A tela manda
 * só o que já tinha do registro (nada de segredo); a resposta traz só o id e o rótulo. Não grava.
 */
export async function conexaoDaTentativaLogica(
  ctx: ContextoUsuario,
  entrada: EntradaConexaoDaTentativa,
): Promise<ResultadoConexaoDaTentativa> {
  if (!(await membroAdmin(ctx))) return SEM_ACESSO;
  try {
    return { ok: true, conexao: await conexaoAtivaDaInstancia(entrada.serverUrl, nomeInstancia(entrada.instanceName)) };
  } catch {
    return ERRO_AO_LER;
  }
}

/**
 * Apaga a tentativa pendente do admin (a volta ao formulário, o Descartar, o salvar que deu certo
 * na tela que colou a chave): só a daquela tentativa, quando vem; sem ela (o Sair), a do membro.
 */
export async function apagarQrPendenteLogica(
  ctx: ContextoUsuario,
  entrada: EntradaApagarQrPendente,
): Promise<ResultadoApagarQrPendente> {
  const membro = await membroAdmin(ctx);
  if (!membro) return SEM_ACESSO;
  // o Sair: só o registro do membro que está saindo, nunca o de outra conta que entrou no meio
  if ("dono" in entrada && entrada.dono !== membro) return SEM_ACESSO;
  try {
    const tentativa = "tentativa" in entrada ? entrada.tentativa.toLowerCase() : null;
    return { ok: true, apagou: await apagarRegistroQr(membro, tentativa) };
  } catch {
    return { ok: false, erro: "erro_ao_gravar" };
  }
}

/** O token da instância não abriu: ela não foi criada pela Nina (ou o servidor quer a chave global). */
export const MENSAGEM_SEM_CHAVE_AQUI =
  "Para ver o QR code nesta tela, cole a chave de API de novo. Esta instância não foi criada pela Nina, então só a chave dela, ou a chave global do servidor, abre a instância.";

const SEM_CIFRA = { ok: false, erro: "cifra_indisponivel" } as const;

type FalhaRetomada = { ok: false; erro: string; campo?: string; mensagem?: string };

/**
 * O registro desta tentativa, do admin da sessão, naquele lugar. Sem ele (outro aparelho salvou ou
 * voltou ao formulário, venceu, ou é de outra conta), sem_pendente.
 */
async function registroDaTentativa(
  membro: string,
  lugar: LugarQr,
  tentativa: string,
): Promise<{ ok: true; registro: QrPendente } | SemPendente | typeof ERRO_AO_LER> {
  let r: Awaited<ReturnType<typeof lerRegistroQr>>;
  try {
    r = await lerRegistroQr(membro, lugar);
  } catch {
    return ERRO_AO_LER;
  }
  if (!r || r.tentativa !== tentativa.toLowerCase()) return SEM_PENDENTE;
  return { ok: true, registro: r };
}

/**
 * Os campos da Evolution com o token da instância no lugar da chave. A URL que não serve (a mesma
 * regra de sempre: só https, sem rede interna) volta com a frase da validação, sem chamar nada.
 * Sem a variável da cifra, cifra_indisponivel.
 */
async function camposRetomada(
  d: Pick<QrPendente, "serverUrl" | "instanceName">,
): Promise<{ ok: true; campos: Record<string, string> } | FalhaRetomada> {
  const base = baseEvolution(d.serverUrl);
  const nome = nomeInstancia(d.instanceName);
  if (!base) {
    // sem chave, a validação para na URL e só devolve a frase dela, sem chamar nada
    const r = await validarConexaoLogica({ gateway: "evolution", campos: { serverUrl: d.serverUrl } });
    return r.ok ? SEM_CIFRA : { ok: false, erro: r.erro, ...(r.campo ? { campo: r.campo } : {}), mensagem: r.mensagem };
  }
  let token: string;
  try {
    token = await tokenDaInstanciaEvolution(base.base, nome);
  } catch {
    return SEM_CIFRA;
  }
  return { ok: true, campos: { serverUrl: d.serverUrl, instanceName: nome, apiKey: token } };
}

/** A chave recusada (401/403, ou a criação que pede a chave global) vira o pedido da chave. */
function semChaveAqui<R extends { ok: boolean }>(
  r: R,
): R | { ok: false; erro: "credencial_invalida"; campo: "apiKey"; mensagem: string } {
  if (!r.ok && (r as { erro?: unknown }).erro === "credencial_invalida") {
    return { ok: false, erro: "credencial_invalida", campo: "apiKey", mensagem: MENSAGEM_SEM_CHAVE_AQUI };
  }
  return r;
}

export type ResultadoPedirQrRetomada =
  | ResultadoQr
  | SemAcesso
  | SemPendente
  | { ok: false; erro: "cifra_indisponivel" | "erro_ao_ler" };

/** O QR (ou só a situação) da Evolution pendente, com o token que o servidor refaz. Não grava. */
export async function pedirQrRetomadaLogica(
  ctx: ContextoUsuario,
  entrada: EntradaPedirQrRetomada,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoPedirQrRetomada> {
  const membro = await membroAdmin(ctx);
  if (!membro) return SEM_ACESSO;
  const lido = await registroDaTentativa(membro, entrada.lugar, entrada.tentativa);
  if (!lido.ok) return lido;
  const c = await camposRetomada(lido.registro);
  if (!c.ok) return c as ResultadoPedirQrRetomada;
  return semChaveAqui(await pedirQrLogica({ gateway: "evolution", campos: c.campos, pedir: entrada.pedir }, opcoes));
}

export type ResultadoSalvarRetomada = ResultadoSalvarConexao | SemPendente | { ok: false; erro: "erro_ao_ler" };

/**
 * O celular leu o QR na retomada: salva a conexão como o "Conectar" salvaria, com o token da
 * instância no lugar da chave colada (o mesmo que o salvar guardaria numa instância da Nina) e o
 * número da tela (o "Usar o …" troca o número). As recusas são as do salvarConexao
 * (numero_diferente, instancia_desconectada…). Salvo, o registro sai na mesma chamada.
 */
export async function salvarRetomadaLogica(
  ctx: ContextoUsuario,
  entrada: EntradaSalvarRetomada,
  opcoes?: OpcoesSalvarConexao,
): Promise<ResultadoSalvarRetomada> {
  const membro = await membroAdmin(ctx);
  if (!membro) return SEM_ACESSO;
  const lido = await registroDaTentativa(membro, entrada.lugar, entrada.tentativa);
  if (!lido.ok) return lido;
  const c = await camposRetomada(lido.registro);
  if (!c.ok) return c as ResultadoSalvarConexao;
  const r = await salvarConexaoLogica(
    ctx,
    { gateway: "evolution", campos: { numero: entrada.numero, ...c.campos } },
    opcoes,
  );
  if (r.ok) {
    try {
      await apagarRegistroQr(membro, lido.registro.tentativa);
    } catch {
      // a conexão já está salva: o registro vence em 30 minutos, e a retomada que sobrar acha a
      // instância conectada e salva de novo a mesma conexão
    }
  }
  return semChaveAqui(r) as ResultadoSalvarConexao;
}
