// O servidor das Fotos: cria o bucket privado 'fotos' na primeira vez (o remix não copia buckets).
// Só membro ativo. Não toca no motor da Nina.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";

import { MAX_BYTES_FOTO, TIPOS_FOTO } from "./regras";

export const BUCKET_FOTOS = "fotos";

export type ResultadoBucketFotos = { ok: true } | { ok: false; erro: "sem_acesso" | "falha" };

let pronto: Promise<void> | null = null;

async function criar(): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.storage.createBucket(BUCKET_FOTOS, {
    public: false,
    fileSizeLimit: MAX_BYTES_FOTO,
    allowedMimeTypes: [...TIPOS_FOTO],
  });
  const e = error as { status?: number; statusCode?: string; message?: string } | null;
  const jaExiste = e && (e.status === 409 || e.statusCode === "409" || /already exists/i.test(e.message ?? ""));
  if (e && !jaExiste) throw new Error("bucket_indisponivel");
  const { data } = await supabaseAdmin.storage.getBucket(BUCKET_FOTOS);
  if (!data || data.public !== false) throw new Error("bucket_publico");
}

export async function garantirBucketFotosLogica(supabase: SupabaseClient<Database>): Promise<ResultadoBucketFotos> {
  try {
    const r = await supabase.rpc("eh_membro");
    if (r.error || r.data !== true) return { ok: false, erro: "sem_acesso" };
    if (!pronto) pronto = criar().catch((e) => { pronto = null; throw e; });
    await pronto;
    return { ok: true };
  } catch (erro) {
    console.error("[fotos] bucket", erro instanceof Error ? erro.message : "erro");
    return { ok: false, erro: "falha" };
  }
}
