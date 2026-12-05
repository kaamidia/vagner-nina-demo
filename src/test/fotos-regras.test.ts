import { describe, expect, it } from "vitest";

import { categoriasDe, erroDoArquivo, filtrarFotos, lerEtiquetas } from "@/features/plataforma/fotos/regras";

describe("Fotos: regras", () => {
  it("aceita só JPG ou PNG de até 5 MB", () => {
    expect(erroDoArquivo({ type: "image/jpeg", size: 5 * 1024 * 1024 })).toBeNull();
    expect(erroDoArquivo({ type: "image/png", size: 5 * 1024 * 1024 + 1 })).not.toBeNull();
    expect(erroDoArquivo({ type: "image/webp", size: 1000 })).not.toBeNull();
  });
  it("exige categoria e limita a legenda a 200 letras", () => {
    expect(lerEtiquetas({ categoria: "  " }).ok).toBe(false);
    expect(lerEtiquetas({ categoria: "virilha", legenda: "a".repeat(201) }).ok).toBe(false);
    expect(lerEtiquetas({ categoria: " virilha ", detalhe: " ", legenda: "x" })).toEqual({
      ok: true,
      valor: { categoria: "virilha", detalhe: null, legenda: "x" },
    });
  });
  it("filtra por categoria sem ligar para maiúscula e acento, e pela pausa", () => {
    const fotos = [
      { categoria: "Virilha", detalhe: "2 sessões", legenda: null, pausada: false },
      { categoria: "axila", detalhe: null, legenda: null, pausada: true },
    ];
    expect(filtrarFotos(fotos, { categoria: "virilha", situacao: "todas", busca: "" })).toHaveLength(1);
    expect(filtrarFotos(fotos, { categoria: null, situacao: "ativas", busca: "" })).toHaveLength(1);
    expect(filtrarFotos(fotos, { categoria: null, situacao: "todas", busca: "sessoes" })).toHaveLength(1);
    expect(categoriasDe([...fotos, { categoria: "VIRILHA" }])).toEqual(["axila", "Virilha"]);
  });
});
