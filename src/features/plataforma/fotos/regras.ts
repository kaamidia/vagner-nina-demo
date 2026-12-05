// As regras das Fotos (fase 1): o arquivo que a equipe pode subir e as etiquetas de cada foto.
// Os mesmos limites da tabela public.fotos e do bucket 'fotos' (base 0078): só JPG ou PNG de até
// 5 MB (o teto da Meta para imagem), categoria de 1 a 60 letras, detalhe até 60, legenda até 200.

export const MAX_BYTES_FOTO = 5 * 1024 * 1024;
export const TIPOS_FOTO = ["image/jpeg", "image/png"] as const;
export const MAX_CATEGORIA = 60;
export const MAX_DETALHE = 60;
export const MAX_LEGENDA = 200;

export type TipoFoto = (typeof TIPOS_FOTO)[number];

export interface Etiquetas {
  categoria: string;
  detalhe: string | null;
  legenda: string | null;
}

/** O erro do arquivo, em palavras da tela; null quando pode subir. */
export function erroDoArquivo(arquivo: { type: string; size: number }): string | null {
  if (!(TIPOS_FOTO as readonly string[]).includes(arquivo.type)) return "Só fotos JPG ou PNG.";
  if (arquivo.size <= 0) return "O arquivo está vazio.";
  if (arquivo.size > MAX_BYTES_FOTO) return "A foto passa de 5 MB. Diminua e tente de novo.";
  return null;
}

/** Limpa as etiquetas digitadas; devolve o erro quando falta a categoria ou algo passa do tamanho. */
export function lerEtiquetas(entrada: {
  categoria: string;
  detalhe?: string | null;
  legenda?: string | null;
}): { ok: true; valor: Etiquetas } | { ok: false; erro: string } {
  const categoria = entrada.categoria.trim().replace(/\s+/g, " ");
  const detalhe = (entrada.detalhe ?? "").trim() || null;
  const legenda = (entrada.legenda ?? "").trim() || null;
  if (!categoria) return { ok: false, erro: "Escreva a categoria." };
  if (categoria.length > MAX_CATEGORIA) return { ok: false, erro: `A categoria vai até ${MAX_CATEGORIA} letras.` };
  if (detalhe && detalhe.length > MAX_DETALHE) return { ok: false, erro: `O detalhe vai até ${MAX_DETALHE} letras.` };
  if (legenda && legenda.length > MAX_LEGENDA) return { ok: false, erro: `A legenda vai até ${MAX_LEGENDA} letras.` };
  return { ok: true, valor: { categoria, detalhe, legenda } };
}

/** A chave de comparação da categoria: sem maiúsculas e sem acento ("Virilha" = "virilha"). */
export function chaveCategoria(c: string): string {
  return c.trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export interface FiltroFotos {
  categoria: string | null;
  situacao: "todas" | "ativas" | "pausadas";
  busca: string;
}

/** As fotos que o filtro mostra. */
export function filtrarFotos<T extends Etiquetas & { pausada: boolean }>(fotos: readonly T[], f: FiltroFotos): T[] {
  const busca = chaveCategoria(f.busca);
  return fotos.filter((foto) => {
    if (f.categoria && chaveCategoria(foto.categoria) !== chaveCategoria(f.categoria)) return false;
    if (f.situacao === "ativas" && foto.pausada) return false;
    if (f.situacao === "pausadas" && !foto.pausada) return false;
    if (busca) {
      const texto = chaveCategoria([foto.categoria, foto.detalhe ?? "", foto.legenda ?? ""].join(" "));
      if (!texto.includes(busca)) return false;
    }
    return true;
  });
}

/** As categorias que existem, sem repetir, na ordem alfabética (com a grafia da 1ª foto). */
export function categoriasDe(fotos: readonly { categoria: string }[]): string[] {
  const vistas = new Map<string, string>();
  for (const f of fotos) {
    const k = chaveCategoria(f.categoria);
    if (!vistas.has(k)) vistas.set(k, f.categoria);
  }
  return [...vistas.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
}
