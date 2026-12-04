import { describe, expect, it, vi } from "vitest";

import {
  agruparPorPerfil,
  estadoNaTela,
  filtrarContas,
  lerContasZernio,
  podeEscolher,
} from "@/features/onboarding/lista/escolhaConta";
import { blindarFundo } from "@/features/servidor/blindagem";
import type { ContaZernioEscolha as ContaZernio } from "@/features/servidor/contrato-zernio";
import { blindar } from "@/features/servidor/http";
import { contasEmOutraNina, enderecoDaNina } from "@/features/servidor/zernio-outras-ninas";

// As peças puras da escolha do número da Zernio (spec, 4.12 e 4.13): a
// blindagem aninhada, o reconhecimento do webhook da Nina e o contrato que a tela lê.

const CHAVE = "sk_TESTEzernio0123456789abcdefZRN";

describe("blindarFundo: a blindagem que desce nos objetos", () => {
  it("troca o segredo em todo texto, em qualquer nível, e não mexe no resto", () => {
    const valor = {
      erro: "escolher_conta",
      mensagem: `eco ${CHAVE}`,
      contas: [{ id: "a1", rotulo: CHAVE, perfil: { id: "p1", nome: `perfil ${CHAVE} fim` }, estado: "conectado", n: 3, ok: false }],
    };
    const limpo = blindarFundo(valor, [CHAVE]);
    expect(JSON.stringify(limpo)).not.toContain(CHAVE);
    expect(limpo.contas[0]).toEqual({ id: "a1", rotulo: "***", perfil: { id: "p1", nome: "perfil *** fim" }, estado: "conectado", n: 3, ok: false });
    // o original fica intacto
    expect(valor.contas[0]!.rotulo).toBe(CHAVE);
  });

  it("o blindar do http.ts (que vai para a edge) segue só no 1º nível: por isso a Zernio usa o daqui", () => {
    const raso = blindar({ mensagem: CHAVE, contas: [{ rotulo: CHAVE }] }, [CHAVE]);
    expect(raso.mensagem).toBe("***");
    expect(JSON.stringify(raso.contas)).toContain(CHAVE);
  });

  it("sem segredo válido (menos de 4 caracteres), devolve o próprio valor", () => {
    const valor = { a: "abc" };
    expect(blindarFundo(valor, ["ab", " "])).toBe(valor);
  });
});

describe("enderecoDaNina: o webhook da Nina para a Zernio", () => {
  const ID = "11111111-2222-4333-8444-555555555555";
  it.each([
    [`https://abcdefghij0123456789.supabase.co/functions/v1/nina-whatsapp/zernio/${ID}`, "edge", "abcdefghij0123456789.supabase.co"],
    [`https://nina.empresa.com.br/api/public/whatsapp/zernio/${ID}`, "legado", "nina.empresa.com.br"],
    [`https://NINA.empresa.com.br/api/public/whatsapp/zernio/${ID.toUpperCase()}/`, "legado", "nina.empresa.com.br"],
  ])("%s é da Nina (%s)", (url, via, host) => {
    expect(enderecoDaNina(url)).toEqual({ via, host, conexao: ID });
  });

  it.each([
    "https://flowcrm.exemplo.com/functions/v1/zernio-webhook",
    `https://x.supabase.co/functions/v1/nina-whatsapp/meta/${ID}`,
    "https://x.supabase.co/functions/v1/nina-whatsapp/zernio/nao-e-uuid",
    `ftp://x.com/api/public/whatsapp/zernio/${ID}`,
    "não é url",
    42,
    null,
    `https://x.com/${"a".repeat(3000)}`,
  ])("%s não é", (url) => {
    expect(enderecoDaNina(url)).toBeNull();
  });

  it("as conexões desta cópia só são lidas uma vez, e só com um webhook no caminho antigo", async () => {
    const lidas = vi.fn(async () => [ID]);
    const contas = [{ id: "a1" }];
    const edge = { url: `https://zzzzzzzzzz9876543210.supabase.co/functions/v1/nina-whatsapp/zernio/${ID}` };
    expect(await contasEmOutraNina([edge, edge], contas, { ref: "abcdefghij0123456789", conexoesProprias: lidas })).toEqual(new Set(["a1"]));
    expect(lidas).not.toHaveBeenCalled();
    const legado = { url: `https://outra.lovable.app/api/public/whatsapp/zernio/${ID}` };
    expect(await contasEmOutraNina([legado, legado], contas, { ref: null, conexoesProprias: lidas })).toEqual(new Set());
    expect(lidas).toHaveBeenCalledTimes(1);
  });

  it("sem o ref desta cópia, o endereço da edge não prova que é dela: conta como outra (com a confirmação)", async () => {
    const edge = { url: `https://abcdefghij0123456789.supabase.co/functions/v1/nina-whatsapp/zernio/${ID}` };
    const r = await contasEmOutraNina([edge], [{ id: "a1" }], { ref: null, conexoesProprias: async () => [ID] });
    expect(r).toEqual(new Set(["a1"]));
  });
});

describe("lerContasZernio: o contrato que a tela lê", () => {
  it("lê o perfil, o estado, os selos e os ids da Meta", () => {
    const contas = lerContasZernio([
      {
        id: "a1",
        rotulo: "+55 11 4000-0001",
        nome: "Empresa A",
        perfil: { id: "pa", nome: "Perfil A" },
        phoneNumberId: "123",
        wabaId: "456",
        estado: "conectado",
        restrito: true,
        outraNina: "sim",
      },
      { id: "a2", rotulo: "+55 11 4000-0002", perfil: { id: "pa" }, estado: "desconectado", motivo: "desligado" },
    ]);
    expect(contas).toEqual([
      {
        id: "a1",
        rotulo: "+55 11 4000-0001",
        nome: "Empresa A",
        perfil: { id: "pa", nome: "Perfil A" },
        phoneNumberId: "123",
        wabaId: "456",
        estado: "conectado",
        restrito: true,
        outraNina: "sim",
      },
      { id: "a2", rotulo: "+55 11 4000-0002", perfil: { id: "pa" }, estado: "desconectado", motivo: "desligado" },
    ]);
  });

  it("o que vem fora do formato não vira número que se escolhe", () => {
    const contas = lerContasZernio([
      null,
      "texto",
      { id: "sem-estado", rotulo: "+55" },
      { id: "estado-estranho", rotulo: "+55", estado: "ligado" },
      { id: "", rotulo: "+55", estado: "conectado" },
      { id: "x", rotulo: "", estado: "conectado" },
      { id: "dup", rotulo: "+55 1", estado: "conectado" },
      { id: "dup", rotulo: "+55 2", estado: "conectado" },
      // os selos só valem no conectado; o motivo, só no desconectado
      { id: "b1", rotulo: "+55 3", estado: "bloqueado", outraNina: "sim", restrito: true, motivo: "reconectar" },
      { id: "c1", rotulo: "+55 4", estado: "conectado", outraNina: "talvez", restrito: "sim", motivo: "reconectar" },
    ]);
    expect(contas).toEqual([
      { id: "dup", rotulo: "+55 1", estado: "conectado" },
      { id: "b1", rotulo: "+55 3", estado: "bloqueado" },
      { id: "c1", rotulo: "+55 4", estado: "conectado" },
    ]);
    expect(lerContasZernio({ contas: [] })).toEqual([]);
  });

  it("só o conectado se escolhe", () => {
    const estados = ["conectado", "desconectado", "bloqueado", "fora_do_plano"] as const;
    expect(estados.map((estado) => podeEscolher({ id: "a", rotulo: "a", estado }))).toEqual([true, false, false, false]);
  });
});

describe("a busca, os grupos e o estado na tela", () => {
  const PA = { id: "pa", nome: "Implementação 01" };
  const PB = { id: "pb", nome: "Agência Beta" };
  const contas: ContaZernio[] = [
    { id: "b1", rotulo: "+55 21 5000-0001", nome: "Empresa B", perfil: PB, estado: "conectado" },
    { id: "a1", rotulo: "+55 11 4000-0001", nome: "Clínica São José", perfil: PA, estado: "conectado" },
    { id: "a2", rotulo: "+55 11 4000-0002", perfil: PA, estado: "bloqueado" },
    { id: "s1", rotulo: "Conta sem perfil", estado: "conectado" },
  ];

  it("os grupos seguem a ordem que o servidor mandou, um por perfil, com 'Sem perfil' para quem não tem", () => {
    expect(agruparPorPerfil(contas).map((g) => [g.titulo, g.contas.map((c) => c.id)])).toEqual([
      ["Agência Beta", ["b1"]],
      ["Implementação 01", ["a1", "a2"]],
      ["Sem perfil", ["s1"]],
    ]);
    expect(agruparPorPerfil([{ id: "z", rotulo: "z", perfil: { id: "6a8ca72e48ba2c4c" }, estado: "conectado" }])[0]!.titulo).toBe(
      "Perfil 6a8ca72e",
    );
  });

  it("a busca acha pelo número (só os dígitos), pelo nome sem acento e pelo perfil", () => {
    const ids = (busca: string) => filtrarContas(contas, busca).map((c) => c.id);
    expect(ids("")).toEqual(["b1", "a1", "a2", "s1"]);
    expect(ids("4000 0002")).toEqual(["a2"]);
    expect(ids("(21) 5000")).toEqual(["b1"]);
    expect(ids("clinica SAO")).toEqual(["a1"]);
    expect(ids("implementacao")).toEqual(["a1", "a2"]);
    expect(ids("sem perfil")).toEqual(["s1"]);
    expect(ids("nada")).toEqual([]);
  });

  it("o estado de cada número, com o motivo", () => {
    expect(estadoNaTela(contas[0]!)).toEqual({ rotulo: "Conectado", tom: "sucesso" });
    expect(estadoNaTela(contas[2]!)).toMatchObject({ rotulo: "Envio bloqueado na Meta", tom: "erro" });
    expect(estadoNaTela({ id: "d", rotulo: "d", estado: "desconectado", motivo: "desligado" })).toEqual({
      rotulo: "Desconectado na Zernio",
      tom: "neutro",
      detalhe: "Foi desligado no painel da Zernio.",
    });
    expect(estadoNaTela({ id: "f", rotulo: "f", estado: "fora_do_plano" })).toMatchObject({ rotulo: "Fora do plano da Zernio" });
    expect(estadoNaTela({ id: "o", rotulo: "o", estado: "conectado", outraNina: "sim", restrito: true })).toEqual({
      rotulo: "Pode estar em outra Nina",
      tom: "atencao",
      detalhe: "Outra Nina recebe as mensagens deste número. A Meta limita parte das mensagens deste número.",
    });
    expect(estadoNaTela({ id: "r", rotulo: "r", estado: "conectado", restrito: true })).toMatchObject({
      rotulo: "Conectado, com restrição da Meta",
      tom: "atencao",
    });
    // "nao_conferido" não muda o estado da linha (a nota fica no topo da lista)
    expect(estadoNaTela({ id: "n", rotulo: "n", estado: "conectado", outraNina: "nao_conferido" })).toEqual({
      rotulo: "Conectado",
      tom: "sucesso",
    });
  });
});
