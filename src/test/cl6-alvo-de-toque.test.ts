// Os alvos de toque dos links da pergunta de antes dos campos (a Zernio tem 3 links, que quebram de
// linha no celular estreito) não podem se sobrepor: tocar embaixo de um abriria o vídeo do seguinte.
// O jsdom não calcula layout; aqui a regra fica presa ao CSS: o alvo do VerOndeAchar (o ::before)
// tem var(--sb-esp-8) de altura, e o vão entre as linhas dos links é o que falta da linha (1lh) até
// essa altura. A medida no navegador (280, 320 e 390 px, sem sobreposição) está no corpo do PR #51.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const LISTA = path.join(process.cwd(), "src/features/onboarding/lista");
const css = (nome: string) => readFileSync(path.join(LISTA, nome), "utf8");
/** O corpo de uma regra do CSS, pelo seletor exato. */
const regra = (fonte: string, seletor: string) => {
  const m = fonte.match(new RegExp(`(^|\\n)${seletor.replace(/[.:]/g, "\\$&")} \\{([^}]*)\\}`));
  expect(m, seletor).not.toBeNull();
  return m![2];
};

describe("o alvo de toque dos links da pergunta (AntesDosCampos)", () => {
  it("o alvo do VerOndeAchar tem var(--sb-esp-8) de altura e cresce var(--via-space-1_5) dos lados", () => {
    expect(regra(css("VerOndeAchar.module.css"), ".link::before")).toMatch(
      /inset:\s*calc\(\(var\(--sb-esp-8\) - 100%\) \/ -2\) calc\(-1 \* var\(--via-space-1_5\)\)/,
    );
  });

  it("entre as linhas, o vão completa a linha até o alvo; entre os links, o vão cobre os dois lados", () => {
    const opcoes = regra(css("AntesDosCampos.module.css"), ".opcoes");
    expect(opcoes).toMatch(/row-gap:\s*max\(var\(--sb-esp-1\), calc\(var\(--sb-esp-8\) - 1lh\)\)/);
    // o alvo cresce var(--via-space-1_5) de cada lado: 2 × 1,5 = 3, o vão da coluna
    expect(opcoes).toMatch(/column-gap:\s*var\(--sb-esp-3\)/);
  });
});
