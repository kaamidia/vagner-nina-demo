// Funções de servidor das Fotos: await garantirBucketFotos({ data: {} }) → { ok: true } (membro).
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const garantirBucketFotos = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => {
    if (entrada !== undefined && (typeof entrada !== "object" || entrada === null)) throw new Error("Pedido inválido.");
    return {};
  })
  .handler(async ({ context }) => {
    const { garantirBucketFotosLogica } = await import("./fotos.server");
    return garantirBucketFotosLogica(context.supabase);
  });
