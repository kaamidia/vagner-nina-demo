// O QR da Evolution que falta ler, guardado no banco (spec, seção 10): a única
// porta para a tabela qr_pendentes, pelas 3 funções do envio nina_qr_pendente (gravar, ler e apagar),
// com o supabaseAdmin (só o service_role executa). Quem chama já conferiu o admin da sessão e passa
// o id do membro: o banco só lê e grava a linha desse membro. Nada de segredo entra aqui: a base do
// servidor, o nome da instância, o número digitado, o lugar e a tentativa.
import { baseEvolution } from "@/features/servidor/conexao";
import { ehLugarQr, lerQrPendenteDe, type LugarQr, type QrPendente } from "@/features/servidor/qr-pendente";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export interface QrPendenteLido extends QrPendente {
  lugar: LugarQr;
}

/**
 * Grava (ou substitui) a tentativa pendente do membro, e renova os 30 minutos. Os valores já vêm
 * conferidos por quem chama (a base pelo baseEvolution, o nome pelo nomeInstancia). `iniciadaEm`
 * é o "Conectar" da tentativa (ISO): outra tentativa só toma o lugar se começou depois
 * ("obsoleta" quando não toma). Lança erro_ao_gravar na falha (nunca o texto do banco).
 */
export async function gravarRegistroQr(
  membro: string,
  lugar: LugarQr,
  p: QrPendente & { iniciadaEm: string },
): Promise<"gravada" | "obsoleta"> {
  const { data, error } = await supabaseAdmin.rpc("qr_pendente_gravar", {
    p_membro: membro,
    p_lugar: lugar,
    p_tentativa: p.tentativa,
    p_iniciada_em: p.iniciadaEm,
    p_server_url: p.serverUrl,
    p_instancia: p.instanceName,
    p_numero: p.numero,
  });
  if (error) throw new Error("erro_ao_gravar");
  if (data === "gravada" || data === "obsoleta") return data;
  throw new Error("erro_ao_gravar");
}

/**
 * A tentativa pendente do membro (admin ativo, gravada há menos de 30 minutos), naquele lugar
 * (null: em qualquer um). Sem nenhuma, ou fora do formato, null. Lança erro_ao_ler na falha.
 */
export async function lerRegistroQr(membro: string, lugar: LugarQr | null): Promise<QrPendenteLido | null> {
  // sem lugar, o argumento fica de fora: o padrão do banco (null) é "em qualquer lugar"
  const { data, error } = await supabaseAdmin.rpc(
    "qr_pendente_ler",
    lugar === null ? { p_membro: membro } : { p_membro: membro, p_lugar: lugar },
  );
  if (error) throw new Error("erro_ao_ler");
  const pendente = lerQrPendenteDe(data);
  const lugarLido = data && typeof data === "object" ? (data as Record<string, unknown>)["lugar"] : null;
  if (!pendente || !ehLugarQr(lugarLido)) return null;
  return { ...pendente, lugar: lugarLido };
}

/**
 * Apaga a tentativa pendente do membro: só a daquela tentativa, quando vem (a de outra tentativa,
 * mais nova, fica). Diz se apagou. Lança erro_ao_gravar na falha.
 */
export async function apagarRegistroQr(membro: string, tentativa?: string | null): Promise<boolean> {
  // sem tentativa, o argumento fica de fora: o padrão do banco (null) apaga a linha do membro
  const { data, error } = await supabaseAdmin.rpc(
    "qr_pendente_apagar",
    tentativa != null ? { p_membro: membro, p_tentativa: tentativa } : { p_membro: membro },
  );
  if (error) throw new Error("erro_ao_gravar");
  return data === true;
}

/**
 * A conexão ativa, se ela é esta instância da Evolution (o mesmo servidor, pela base, e o mesmo
 * nome) e não está desconectada: outra tela salvou a tentativa (o sem_pendente da seção 10, decisão
 * 7). Só o id e o rótulo; nada de segredo. Lança erro_ao_ler na falha.
 */
export async function conexaoAtivaDaInstancia(
  serverUrl: string,
  instanceName: string,
): Promise<{ id: string; nome: string } | null> {
  const base = baseEvolution(serverUrl);
  if (!base) return null;
  const { data, error } = await supabaseAdmin
    .from("conexoes")
    .select("id, nome, gateway, status, id_externo, parametros")
    .eq("ativa", true)
    .maybeSingle();
  if (error) throw new Error("erro_ao_ler");
  if (!data || data.gateway !== "evolution" || data.status === "desconectada" || data.id_externo !== instanceName)
    return null;
  const p = data.parametros;
  const guardado = p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>)["serverUrl"] : null;
  const baseGuardada = typeof guardado === "string" ? baseEvolution(guardado) : null;
  if (!baseGuardada || baseGuardada.base !== base.base) return null;
  return { id: data.id, nome: data.nome ?? "" };
}
