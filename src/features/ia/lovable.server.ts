// A chave da IA do Lovable (spec): a LOVABLE_API_KEY que o Lovable põe no
// ambiente do servidor do site e das funções da edge. Fora do Lovable (rodando local, nos testes) ela
// não existe: quem chama trata o null como "fora do Lovable". Só servidor; a chave nunca sai daqui
// para log, erro nem resposta.

/** A chave do ambiente, sem espaços. null = fora do Lovable. */
export function chaveDoLovable(): string | null {
  let valor: string | undefined;
  try {
    valor = typeof process === "undefined" ? undefined : process.env["LOVABLE_API_KEY"];
  } catch {
    valor = undefined;
  }
  const limpa = (valor ?? "").trim();
  return limpa ? limpa : null;
}
