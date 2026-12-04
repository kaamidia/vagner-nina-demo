// Funções de servidor do QR code da Z-API e da Evolution (só admin). Uso no navegador:
//   await pedirQrConexao({ data: { gateway, campos, pedir } })   (campos colados na tela)
//   await pedirQrConexaoGuardada({ data: { pedir } })             (dados da conexão ativa)
//     → { ok: true, conectado: true, rotulo }
//     | { ok: true, conectado: false, qr, passkey }   (qr: data:image/...;base64, ou null)
// pedir "situacao" só confere; "qr", sem conexão, pede também a imagem.
// Falha: { ok: false, erro, mensagem?, campo? }; sem admin, { ok: false, erro: "sem_acesso" }.
//   await desconectarCelular({ data: { gateway, campos, tentativa? } })   (tira o celular da instância;
//     com a tentativa, só se o registro pendente ainda é dela)
//     → { ok: true } | { ok: true, ficou: true } | { ok: false, erro, mensagem, campo? }
// O QR da Evolution pendente (outra aba, outro aparelho e a troca; só o que não é segredo, guardado
// no banco; o servidor refaz o token da instância; não há desconectar por aqui):
//   await lerQrPendente({ data: { lugar } })                         → { ok: true, pendente | null }
//   await marcarQrPendente({ data: { lugar, dono, tentativa, serverUrl, instanceName, numero } })
//   await apagarQrPendente({ data: { tentativa } | { dono } })        (com o dono: o Sair, só daquele membro)
//   await conexaoDaTentativa({ data: { serverUrl, instanceName } })   (o sem_pendente: outra tela salvou?)
//   await pedirQrEvolutionRetomada({ data: { lugar, tentativa, pedir } })   (como o pedirQrConexao)
//   await salvarEvolutionRetomada({ data: { lugar, tentativa, numero } })   (como o salvarConexao)
// A retomada sem o registro daquela tentativa responde { ok: false, erro: "sem_pendente" }. Só o
// salvarEvolutionRetomada grava a conexão (como o salvarConexao), e nenhuma credencial volta. A
// lógica fica em qr.server.ts, que entra por import() dentro do handler para não ir ao navegador.
// Spec: spec (seções 9 e 10).
import { createServerFn } from "@tanstack/react-start";

import { lerEntradaConexao } from "@/features/servidor/conexao";
import {
  ehGatewayQr,
  lerEntradaQr,
  type EntradaDesconectarCelular,
  type EntradaQr,
} from "@/features/servidor/qr-conexao";
import {
  ehLugarQr,
  ehUuid,
  LIMITES_QR_PENDENTE,
  type LugarQr,
} from "@/features/servidor/qr-pendente";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type {
  EntradaApagarQrPendente,
  EntradaConexaoDaTentativa,
  EntradaDesconectarCelularTela,
  EntradaLerQrPendente,
  EntradaMarcarQrPendente,
  EntradaPedirQrGuardada,
  EntradaPedirQrRetomada,
  EntradaSalvarRetomada,
} from "./qr.server";

export type {
  EntradaDesconectarCelular,
  EntradaQr,
  GatewayQr,
  PedidoQr,
  ResultadoDesconectarCelular,
  ResultadoQr,
} from "@/features/servidor/qr-conexao";
export type {
  EntradaApagarQrPendente,
  EntradaConexaoDaTentativa,
  EntradaDesconectarCelularTela,
  EntradaLerQrPendente,
  EntradaMarcarQrPendente,
  EntradaPedirQrGuardada,
  EntradaPedirQrRetomada,
  EntradaSalvarRetomada,
  ResultadoApagarQrPendente,
  ResultadoConexaoDaTentativa,
  ResultadoDesconectarCelularConexao,
  ResultadoLerQrPendente,
  ResultadoMarcarQrPendente,
  ResultadoPedirQr,
  ResultadoPedirQrGuardada,
  ResultadoPedirQrRetomada,
  ResultadoSalvarRetomada,
  SemPendente,
} from "./qr.server";
export type { ConexaoSalvaEmOutraTela, LugarQr, QrPendente } from "@/features/servidor/qr-pendente";

/** Aceita só { pedir: "qr" | "situacao" }. Erro genérico, sem nenhum valor da entrada. */
export function lerEntradaPedirQrGuardada(entrada: unknown): EntradaPedirQrGuardada {
  if (entrada === null || typeof entrada !== "object" || Array.isArray(entrada)) {
    throw new Error("Pedido inválido.");
  }
  const e = entrada as Record<string, unknown>;
  const pedido = e["pedir"];
  if (Object.keys(e).length !== 1 || (pedido !== "qr" && pedido !== "situacao")) {
    throw new Error("Pedido inválido: pedir.");
  }
  return { pedir: pedido };
}

/**
 * Aceita só { gateway: "zapi" | "evolution", campos, tentativa? } (os mesmos limites de
 * lerEntradaConexao; a tentativa, um uuid). Erro genérico, sem nenhum valor da entrada.
 */
export function lerEntradaDesconectarCelular(entrada: unknown): EntradaDesconectarCelularTela {
  if (entrada === null || typeof entrada !== "object" || Array.isArray(entrada)) {
    throw new Error("Pedido inválido.");
  }
  const e = entrada as Record<string, unknown>;
  const gateway = e["gateway"];
  if (Object.keys(e).some((k) => k !== "gateway" && k !== "campos" && k !== "tentativa"))
    throw new Error("Pedido inválido.");
  if (typeof gateway !== "string" || !ehGatewayQr(gateway))
    throw new Error("Pedido inválido: gateway.");
  const tentativa = e["tentativa"];
  if (tentativa !== undefined && !ehUuid(tentativa)) throw new Error("Pedido inválido: tentativa.");
  const { campos } = lerEntradaConexao({ gateway, campos: e["campos"] });
  return tentativa === undefined ? { gateway, campos } : { gateway, campos, tentativa };
}

export const desconectarCelular = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaDesconectarCelular | EntradaDesconectarCelularTela) =>
    lerEntradaDesconectarCelular(entrada),
  )
  .handler(async ({ data, context }) => {
    const { desconectarCelularConexaoLogica } = await import("./qr.server");
    return desconectarCelularConexaoLogica(
      { supabase: context.supabase, userId: context.userId },
      data,
    );
  });

export const pedirQrConexao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaQr) => lerEntradaQr(entrada))
  .handler(async ({ data, context }) => {
    const { pedirQrConexaoLogica } = await import("./qr.server");
    return pedirQrConexaoLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const pedirQrConexaoGuardada = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaPedirQrGuardada) => lerEntradaPedirQrGuardada(entrada))
  .handler(async ({ data, context }) => {
    const { pedirQrGuardadaLogica } = await import("./qr.server");
    return pedirQrGuardadaLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

// ---------- o QR da Evolution pendente: outra aba, outro aparelho e a troca (seções 9 e 10) ----------

/** A entrada como objeto com só as chaves `aceitas`. Erro genérico, sem nenhum valor da entrada. */
function lerObjeto(entrada: unknown, aceitas: readonly string[]): Record<string, unknown> {
  if (entrada === null || typeof entrada !== "object" || Array.isArray(entrada)) {
    throw new Error("Pedido inválido.");
  }
  const e = entrada as Record<string, unknown>;
  if (Object.keys(e).some((k) => !aceitas.includes(k))) throw new Error("Pedido inválido.");
  return e;
}

/** Um texto dentro do limite; ausente vale vazio (o servidor confere o endereço e o nome depois). */
function textoAte(e: Record<string, unknown>, nome: keyof typeof LIMITES_QR_PENDENTE): string {
  const v = e[nome];
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" || v.length > LIMITES_QR_PENDENTE[nome]) throw new Error(`Pedido inválido: ${nome}.`);
  return v;
}

function lugarDe(e: Record<string, unknown>): LugarQr {
  const lugar = e["lugar"];
  if (!ehLugarQr(lugar)) throw new Error("Pedido inválido: lugar.");
  return lugar;
}

function uuidDe(e: Record<string, unknown>, nome: "tentativa" | "dono"): string {
  const v = e[nome];
  if (!ehUuid(v)) throw new Error(`Pedido inválido: ${nome}.`);
  return v;
}

/** Aceita só { lugar }. */
export function lerEntradaLerQrPendente(entrada: unknown): EntradaLerQrPendente {
  return { lugar: lugarDe(lerObjeto(entrada, ["lugar"])) };
}

/** Uma data ISO (o "Conectar" da tentativa), até 40 caracteres. */
function dataDe(e: Record<string, unknown>, nome: "iniciadaEm"): string {
  const v = e[nome];
  if (typeof v !== "string" || v.length > 40 || !Number.isFinite(Date.parse(v))) throw new Error(`Pedido inválido: ${nome}.`);
  return v;
}

/** Aceita só { lugar, dono, tentativa, iniciadaEm, serverUrl, instanceName, numero }: nunca a chave. */
export function lerEntradaMarcarQrPendente(entrada: unknown): EntradaMarcarQrPendente {
  const e = lerObjeto(entrada, ["lugar", "dono", "tentativa", "iniciadaEm", "serverUrl", "instanceName", "numero"]);
  return {
    lugar: lugarDe(e),
    dono: uuidDe(e, "dono"),
    tentativa: uuidDe(e, "tentativa"),
    iniciadaEm: dataDe(e, "iniciadaEm"),
    serverUrl: textoAte(e, "serverUrl"),
    instanceName: textoAte(e, "instanceName"),
    numero: textoAte(e, "numero"),
  };
}

/** Aceita só { serverUrl, instanceName } (o que a tela já tinha do registro): nunca a chave. */
export function lerEntradaConexaoDaTentativa(entrada: unknown): EntradaConexaoDaTentativa {
  const e = lerObjeto(entrada, ["serverUrl", "instanceName"]);
  return { serverUrl: textoAte(e, "serverUrl"), instanceName: textoAte(e, "instanceName") };
}

/** Aceita só { tentativa } ou { dono } (o Sair, que apaga o registro daquele membro), um dos dois. */
export function lerEntradaApagarQrPendente(entrada: unknown): EntradaApagarQrPendente {
  const e = lerObjeto(entrada, ["tentativa", "dono"]);
  if (e["tentativa"] !== undefined && e["dono"] === undefined) return { tentativa: uuidDe(e, "tentativa") };
  if (e["dono"] !== undefined && e["tentativa"] === undefined) return { dono: uuidDe(e, "dono") };
  throw new Error("Pedido inválido.");
}

/** Aceita só { lugar, tentativa, pedir: "qr" | "situacao" }: nunca a chave nem o endereço. */
export function lerEntradaPedirQrRetomada(entrada: unknown): EntradaPedirQrRetomada {
  const e = lerObjeto(entrada, ["lugar", "tentativa", "pedir"]);
  const pedido = e["pedir"];
  if (pedido !== "qr" && pedido !== "situacao") throw new Error("Pedido inválido: pedir.");
  return { lugar: lugarDe(e), tentativa: uuidDe(e, "tentativa"), pedir: pedido };
}

/** Aceita só { lugar, tentativa, numero }: nunca a chave nem o endereço. */
export function lerEntradaSalvarRetomada(entrada: unknown): EntradaSalvarRetomada {
  const e = lerObjeto(entrada, ["lugar", "tentativa", "numero"]);
  return { lugar: lugarDe(e), tentativa: uuidDe(e, "tentativa"), numero: textoAte(e, "numero") };
}

export const lerQrPendente = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaLerQrPendente) => lerEntradaLerQrPendente(entrada))
  .handler(async ({ data, context }) => {
    const { lerQrPendenteLogica } = await import("./qr.server");
    return lerQrPendenteLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const marcarQrPendente = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaMarcarQrPendente) => lerEntradaMarcarQrPendente(entrada))
  .handler(async ({ data, context }) => {
    const { marcarQrPendenteLogica } = await import("./qr.server");
    return marcarQrPendenteLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const apagarQrPendente = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaApagarQrPendente) => lerEntradaApagarQrPendente(entrada))
  .handler(async ({ data, context }) => {
    const { apagarQrPendenteLogica } = await import("./qr.server");
    return apagarQrPendenteLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const conexaoDaTentativa = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaConexaoDaTentativa) => lerEntradaConexaoDaTentativa(entrada))
  .handler(async ({ data, context }) => {
    const { conexaoDaTentativaLogica } = await import("./qr.server");
    return conexaoDaTentativaLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const pedirQrEvolutionRetomada = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaPedirQrRetomada) => lerEntradaPedirQrRetomada(entrada))
  .handler(async ({ data, context }) => {
    const { pedirQrRetomadaLogica } = await import("./qr.server");
    return pedirQrRetomadaLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const salvarEvolutionRetomada = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaSalvarRetomada) => lerEntradaSalvarRetomada(entrada))
  .handler(async ({ data, context }) => {
    const { salvarRetomadaLogica } = await import("./qr.server");
    const resultado = await salvarRetomadaLogica({ supabase: context.supabase, userId: context.userId }, data);
    // como o salvarConexao: conexão ativa pede um toque no motor pela edge, sem mudar a resposta
    if (resultado.ok) {
      try {
        const { tocarMotorDoSite } = await import("./motor-site.server");
        await tocarMotorDoSite();
      } catch {
        // o motor acorda na próxima mensagem
      }
    }
    return resultado;
  });
