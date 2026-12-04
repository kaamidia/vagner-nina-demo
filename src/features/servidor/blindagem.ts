// A blindagem que percorre os objetos aninhados (spec, 4.13). Fica num
// módulo só do site: o `blindar` de http.ts só olha o 1º nível e fica como está, porque http.ts
// entra nos pacotes da edge (mudar o texto dele mudaria os pacotes).
//
// Os textos que vêm do provedor (o nome do perfil, o telefone, o nome verificado) podem trazer a
// própria chave colada (um eco, um nome posto à mão): todo texto, em qualquer nível, troca cada
// ocorrência de um segredo por ***. As chaves dos objetos são nossas (o contrato) e ficam como estão.

import { apagarSegredos } from "./http";

/** Até onde a blindagem desce: o contrato da escolha tem 3 níveis; o resto é cortado, nunca repassado. */
const PROFUNDIDADE_MAX = 8;

function segredosValidos(segredos: readonly string[]): string[] {
  return segredos.map((s) => s.trim()).filter((s) => s.length >= 4);
}

function descer(valor: unknown, segredos: readonly string[], nivel: number): unknown {
  if (typeof valor === "string") return apagarSegredos(valor, segredos);
  if (valor === null || typeof valor !== "object") return valor;
  if (nivel >= PROFUNDIDADE_MAX) return undefined;
  if (Array.isArray(valor)) return valor.map((item) => descer(item, segredos, nivel + 1));
  const limpo: Record<string, unknown> = {};
  for (const [chave, item] of Object.entries(valor as Record<string, unknown>)) {
    limpo[chave] = descer(item, segredos, nivel + 1);
  }
  return limpo;
}

/**
 * Troca qualquer ocorrência de um segredo por *** em todos os textos do valor, em qualquer nível
 * (objetos e listas). Devolve uma cópia; sem segredo válido (4 caracteres ou mais), o próprio valor.
 */
export function blindarFundo<T>(valor: T, segredos: readonly string[]): T {
  const validos = segredosValidos(segredos);
  if (validos.length === 0) return valor;
  return descer(valor, validos, 0) as T;
}
