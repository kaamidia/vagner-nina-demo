// Os dados das Fotos pelo cliente do navegador, sob RLS (todo membro lê, sobe, edita e apaga).
// O arquivo vai para o bucket privado 'fotos' com o nome = o id da linha em public.fotos.
// Sem banco (modo exemplo dos testes), a lista vazia e nenhuma ação.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { Tables } from "@/integrations/supabase/types";

import type { ClienteSupabase } from "../dados/colunas";
import { useClienteDados } from "../dados/ProvedorDados";
import { garantirBucketFotos } from "./fotos.functions";
import type { Etiquetas } from "./regras";

export const BUCKET_FOTOS = "fotos";
const CHAVE = ["fotos"] as const;
const LINK_S = 3600;

export type Foto = Pick<
  Tables<"fotos">,
  "id" | "categoria" | "detalhe" | "legenda" | "mime" | "tamanho" | "pausada" | "criado_em"
> & { url: string | null };

export function useFotos() {
  const cliente = useClienteDados() as ClienteSupabase | null;
  return useQuery({
    queryKey: CHAVE,
    enabled: cliente !== null,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Foto[]> => {
      const c = cliente as ClienteSupabase;
      const { data, error } = await c
        .from("fotos")
        .select("id, categoria, detalhe, legenda, mime, tamanho, pausada, criado_em")
        .order("criado_em", { ascending: false });
      if (error) throw error;
      const linhas = data ?? [];
      if (!linhas.length) return [];
      const { data: links } = await c.storage.from(BUCKET_FOTOS).createSignedUrls(
        linhas.map((l) => l.id),
        LINK_S,
      );
      const porId = new Map((links ?? []).map((l) => [l.path, l.signedUrl]));
      return linhas.map((l) => ({ ...l, url: porId.get(l.id) ?? null }));
    },
  });
}

let bucketConferido = false;

export function useAcoesFotos() {
  const cliente = useClienteDados() as ClienteSupabase | null;
  const qc = useQueryClient();
  const atualizar = () => qc.invalidateQueries({ queryKey: CHAVE });
  const exigir = () => {
    if (!cliente) throw new Error("Sem conexão com o banco.");
    return cliente;
  };

  const subir = useMutation({
    mutationFn: async ({ arquivo, etiquetas }: { arquivo: File; etiquetas: Etiquetas }) => {
      const c = exigir();
      if (!bucketConferido) {
        const b = await garantirBucketFotos({ data: {} });
        if (!b.ok) throw new Error("Não deu para preparar o lugar das fotos.");
        bucketConferido = true;
      }
      const id = crypto.randomUUID();
      const up = await c.storage.from(BUCKET_FOTOS).upload(id, arquivo, { contentType: arquivo.type, upsert: false });
      if (up.error) throw new Error("Não deu para guardar o arquivo.");
      const { error } = await c.from("fotos").insert({ id, ...etiquetas, mime: arquivo.type, tamanho: arquivo.size });
      if (error) {
        await c.storage.from(BUCKET_FOTOS).remove([id]);
        throw new Error("Não deu para salvar a foto.");
      }
    },
    onSettled: atualizar,
  });

  const editar = useMutation({
    mutationFn: async ({ id, ...mudanca }: { id: string } & Partial<Etiquetas & { pausada: boolean }>) => {
      const { error } = await exigir().from("fotos").update(mudanca).eq("id", id);
      if (error) throw new Error("Não deu para salvar a mudança.");
    },
    onSettled: atualizar,
  });

  const apagar = useMutation({
    mutationFn: async (id: string) => {
      const c = exigir();
      const { error } = await c.from("fotos").delete().eq("id", id);
      if (error) throw new Error("Não deu para apagar a foto.");
      await c.storage.from(BUCKET_FOTOS).remove([id]);
    },
    onSettled: atualizar,
  });

  return { subir, editar, apagar, conectado: cliente !== null };
}
