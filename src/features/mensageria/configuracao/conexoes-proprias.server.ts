// Os ids das conexões da Zernio desta cópia, para o selo "Pode estar em outra Nina" da escolha do
// número (spec, F9; servidor/zernio-outras-ninas.ts). Um webhook da Nina no
// caminho antigo do site (/api/public/whatsapp/zernio/<conexão>) é desta cópia só se o id for de uma
// conexão dela: o remix não copia os dados, então o id não se repete entre cópias.
// Só do site: usa o supabaseAdmin (ignora RLS) e só entra pelo salvarConexaoLogica.
import { supabaseAdmin } from "@/integrations/supabase/client.server";

/** Os ids (inclusive das inativas); null = não deu para ler, e quem chama trata como desconhecido. */
export async function idsDasConexoesZernio(): Promise<string[] | null> {
  try {
    const { data, error } = await supabaseAdmin.from("conexoes").select("id").eq("gateway", "zernio");
    if (error || !data) return null;
    return data.map((linha) => linha.id);
  } catch {
    return null;
  }
}
