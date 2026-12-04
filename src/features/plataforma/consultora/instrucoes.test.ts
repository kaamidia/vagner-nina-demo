// As instruções, o histórico, as telas e a entrada da função de servidor da Nina consultora
// (spec, seções 4, 7 e 8).
import { describe, expect, it, vi } from "vitest";

import { lerEntradaPerguntar } from "./consultora.functions";
import {
  historicoParaModelo,
  instrucoesDaConsultora,
  mascararForaDasReferencias,
  mascararNumeros,
  MAX_HISTORICO,
  mensagemDaCorrecao,
  mensagemDaPergunta,
} from "./instrucoes";
import { conferirResposta, type ChamadaRegistrada } from "./referencias";
import { telasDaResposta } from "./telas";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@tanstack/react-start", () => {
  const cadeia: Record<string, unknown> = {};
  cadeia["middleware"] = () => cadeia;
  cadeia["validator"] = () => cadeia;
  cadeia["handler"] = () => () => Promise.resolve();
  return { createServerFn: () => cadeia, createMiddleware: () => cadeia };
});

describe("consultora: as instruções", () => {
  it("fixas por papel (sem hora nem nome); o mapa do atendente sem a Configuração", () => {
    const admin = instrucoesDaConsultora("admin");
    const atendente = instrucoesDaConsultora("atendente");
    expect(instrucoesDaConsultora("admin")).toBe(admin);
    expect(admin).toContain("(admin)");
    expect(atendente).toContain("(atendente)");
    expect(admin).toContain("- configuracao (Configuração)");
    expect(atendente).not.toContain("- configuracao (");
    expect(admin).toContain("{{m:c1.leads_novos}}");
    // o mapa vem das áreas, sem algarismo
    const mapa = admin.slice(admin.indexOf("Mapa da plataforma"));
    expect(mapa).not.toMatch(/[0-9]/);
  });

  it("sem algarismo nenhum (o modelo não copia número), e o período fica com o modelo", () => {
    for (const papel of ["admin", "atendente"] as const) {
      const t = instrucoesDaConsultora(papel);
      // fora das referências de exemplo ({{m:c1…}})
      expect(t.replace(/\{\{[^}]*\}\}/g, "")).not.toMatch(/[0-9]/);
      expect(t).toContain('O período, escreva você na frase, com as palavras do campo "periodo"');
      // o exemplo serve a qualquer quantidade: sem verbo no plural colado à referência ("chegaram
      // 1 lead novo"), e o zero também vem da métrica (ensaio de 30/11/2026)
      expect(t).toContain(
        "Hoje a Nina recebeu {{m:c1.leads_novos}}, {{m:c1.leads_novos_variacao}}.",
      );
      expect(t).toContain("Agora há {{m:c2.aguardando}}.");
      expect(t).not.toContain("chegaram {{m:");
    }
  });

  it("a referência já traz o nome do que conta, e o marcador de tela fica no fim (ensaio de 30/11/2026)", () => {
    for (const papel of ["admin", "atendente"] as const) {
      const t = instrucoesDaConsultora(papel);
      // o que a referência vira, com o rótulo de verdade das ferramentas
      expect(t).toContain('{{m:c1.leads_novos}} vira o número seguido de "leads novos"');
      expect(t).toContain('{{m:c2.aguardando}}, de "conversas esperando alguém da equipe"');
      // os erros do ensaio, como exemplos do que não fazer
      expect(t).toContain(
        'Errado: "leads novos: {{m:c1.leads_novos}}", "{{m:c1.leads_novos}} leads" e "{{m:c2.aguardando}} conversas esperando a equipe".',
      );
      // a lista sem o nome em volta
      expect(t).toContain('"Hoje a Nina teve {{m:c1.conversas}} e {{m:c1.recebidas}}."');
      // a tela na frase é pelo nome; o marcador vai no fim
      expect(t).toContain(
        "No fim, depois do texto, se ajudar, indique até duas telas com [[tela:<id>]]",
      );
      expect(t).toContain(
        'Na frase, escreva o nome da tela ("no Dashboard", "no Chat"), nunca o marcador.',
      );
    }
  });

  it("a pergunta e o histórico vão ao modelo sem e-mail, telefone nem CPF (S6)", () => {
    const m = mensagemDaPergunta(
      "Quantas conversas o joao.silva@empresa.com.br teve? Liga no (11) 98765-4321, CPF 123.456.789-09",
      new Date("2026-11-27T15:04:00-03:00"),
    );
    expect(m).toContain(
      "Pergunta: Quantas conversas o [e-mail] teve? Liga no [telefone], CPF [CPF]",
    );
    expect(m).not.toMatch(/joao|98765|123\.456/);
    const msgs = historicoParaModelo([
      {
        pergunta: "E a maria@loja.com, respondeu? O número dela é 11987654321",
        resposta: "Não leio dados de pessoas, como maria@loja.com: isso fica no Chat.",
      },
    ]);
    const tudo = msgs.map((x) => String(x.content)).join("\n");
    expect(tudo).not.toMatch(/maria@|987654321/);
    expect(tudo).toContain("E a [e-mail], respondeu? O número dela é [telefone]");
    expect(tudo).toContain("Não leio dados de pessoas, como [e-mail]: isso fica no Chat.");
  });

  it("a última mensagem leva a hora de Brasília e a pergunta, cortada em 500", () => {
    const m = mensagemDaPergunta(` ${"a".repeat(600)} `, new Date("2026-11-27T15:04:00-03:00"));
    expect(m).toMatch(/^Agora: .*15:04 \(horário de Brasília\)\nPergunta: a{500}$/);
  });

  it("o histórico: os números das respostas viram #, até 4.000 letras das mais novas", () => {
    expect(mascararNumeros("Chegaram 12 leads, 3,5 dias, às 15:30 e US$ 1,23.")).toBe(
      "Chegaram # leads, # dias, às # e US$ #.",
    );
    // qualquer escrita, não só o ASCII (S9, rodada 2): um horário de largura total do Contexto
    expect(mascararNumeros("O horário é “\uFF11\uFF12:\uFF13\uFF10” e ½ hora.")).toBe(
      "O horário é “#” e # hora.",
    );
    const longas = Array.from({ length: 10 }, (_, i) => ({
      pergunta: `pergunta ${i} ${"p".repeat(300)}`,
      resposta: "r".repeat(600),
    }));
    const msgs = historicoParaModelo(longas);
    const total = msgs.reduce((s, m) => s + String(m.content).length, 0);
    expect(total).toBeLessThanOrEqual(MAX_HISTORICO);
    // fica a mais nova
    expect(String(msgs[msgs.length - 2]!.content)).toContain("pergunta 9");
    expect(msgs.map((m) => m.role).slice(0, 2)).toEqual(["user", "assistant"]);
  });
});

describe("consultora: as telas", () => {
  it("as marcadas primeiro, depois as das ferramentas; sem o que o papel não vê; no máximo 2", () => {
    expect(
      telasDaResposta(["kanban", "inexistente"], ["resumo_periodo", "agora"], "admin"),
    ).toEqual([
      { area: "kanban", botao: "Abrir o Kanban" },
      { area: "dashboard", botao: "Abrir o Dashboard" },
    ]);
    expect(telasDaResposta(["configuracao"], ["situacao"], "atendente")).toEqual([
      { area: "dashboard", botao: "Abrir o Dashboard" },
    ]);
    expect(telasDaResposta([], ["situacao"], "admin")).toEqual([
      { area: "configuracao", botao: "Abrir a Configuração" },
    ]);
    expect(
      telasDaResposta(["ligacoes", "equipe", "chat"], [], "admin").map((t) => t.botao),
    ).toEqual(["Abrir as Ligações", "Abrir a Equipe"]);
  });
});

describe("consultora: a entrada da pergunta", () => {
  it("aceita a pergunta, o histórico (até 10, cortado) e a geração", () => {
    const historico = Array.from({ length: 12 }, (_, i) => ({
      pergunta: `q${i}`,
      resposta: "r".repeat(700),
    }));
    const e = lerEntradaPerguntar({ pergunta: "  Como foi?  ", historico, geracao: 2 });
    expect(e.pergunta).toBe("Como foi?");
    expect(e.historico).toHaveLength(10);
    expect(e.historico[0]!.pergunta).toBe("q2");
    expect(e.historico[0]!.resposta).toHaveLength(600);
  });

  it.each([
    [null],
    [{ pergunta: "", geracao: 1 }],
    [{ pergunta: "x".repeat(501), geracao: 1 }],
    [{ pergunta: "Oi", geracao: -1 }],
    [{ pergunta: "Oi", geracao: 1, historico: "x" }],
    [{ pergunta: "Oi", geracao: 1, historico: [{ pergunta: 1, resposta: "r" }] }],
  ])("recusa %j", (entrada) => {
    expect(() => lerEntradaPerguntar(entrada)).toThrow(/Pedido inválido/);
  });
});

// Nina v1 (01/12/2026): a mensagem da 2ª tentativa (seção 4 da spec) e o texto da 1ª que volta ao
// modelo, com os números trocados por # fora das referências.
describe("consultora: a mensagem da 2ª tentativa (decisão 21)", () => {
  const c1: ChamadaRegistrada = {
    id: "c1",
    ferramenta: "resumo_periodo",
    periodo: "hoje",
    metricas: { leads_novos: { valor: "0", rotulo: "leads novos" } },
    textos: {},
  };
  const chamadas = new Map([["c1", c1]]);
  const correcao = (escrito: string) => mensagemDaCorrecao(conferirResposta(escrito, chamadas));
  const COMECO = "A sua resposta não foi mostrada: ela não passou na conferência dos números.";

  it("sem 2ª tentativa: a resposta que passa limpa e a vazia", () => {
    expect(correcao("Hoje a Nina recebeu {{m:c1.leads_novos}}.")).toBeNull();
    expect(correcao("[[tela:dashboard]]")).toBeNull();
  });

  it("o quantificador e o número por extenso: o trecho, a métrica também no zero, e nada de nenhum", () => {
    const nenhum = correcao("Nenhum lead chegou.")!;
    expect(nenhum.startsWith(COMECO)).toBe(true);
    expect(nenhum).toContain('"nenhum lead"');
    expect(nenhum).toContain("também quando ela vale zero");
    expect(nenhum).toContain("{{m:<chamada>.<chave>}}");
    expect(nenhum).toContain("diga que não tem o número e indique a tela");
    expect(correcao("Ninguém está esperando a equipe.")).toContain('"ninguem"');
  });

  it("o algarismo: sem o número que o modelo escreveu", () => {
    const m = correcao("Chegaram 12 leads.")!;
    expect(m.startsWith(COMECO)).toBe(true);
    expect(m).toContain("algarismo");
    expect(m).not.toContain("12");
  });

  it("a referência desconhecida: a referência e onde achar as certas", () => {
    const m = correcao("Chegaram {{m:c4.leads_novos}}.")!;
    expect(m).toContain('"{{m:c4.leads_novos}}" não existe nesta pergunta');
    expect(m).toContain('o id que veio no campo "chamada" de cada resultado');
  });

  it("a referência malformada não volta na mensagem: o número de dentro dela não chega ao modelo (S3)", () => {
    for (const escrito of [
      "Chegaram {{m:12 leads}}.",
      "Chegaram {{m:resumo_periodo.leads_novos}}.",
      `Chegaram {{m:c1.${"x".repeat(100)}}}.`,
    ]) {
      const m = correcao(escrito)!;
      expect(m).toContain(
        "Uma referência está malformada, incompleta ou não existe nesta pergunta.",
      );
      expect(m).not.toContain("12");
      expect(m).not.toContain("resumo_periodo");
    }
  });

  it("o nome repetido: a referência, as palavras e o lado", () => {
    const depois = correcao("Hoje chegaram {{m:c1.leads_novos}} leads.")!;
    expect(depois.startsWith(COMECO)).toBe(false);
    expect(depois).toContain('Logo depois de {{m:c1.leads_novos}}, você escreveu "leads"');
    expect(depois).toContain("sem o nome do que ela conta em volta");
    const antes = correcao("Hoje, leads novos: {{m:c1.leads_novos}}.")!;
    expect(antes).toContain('Logo antes de {{m:c1.leads_novos}}, você escreveu "leads novos"');
  });

  it("nenhuma mensagem tem algarismo fora das referências", () => {
    for (const escrito of [
      "Nenhum lead chegou.",
      "Ninguém está esperando a equipe.",
      "Chegaram 12 leads.",
      "Chegaram doze leads.",
      "Chegaram {{m:c4.leads_novos}}.",
      "Hoje chegaram {{m:c1.leads_novos}} leads.",
      "Hoje, leads novos: {{m:c1.leads_novos}}.",
    ]) {
      const m = correcao(escrito)!;
      expect(m.replace(/\{\{[^}]*\}\}/g, "")).not.toMatch(/\p{N}/u);
    }
  });
});

describe("consultora: o texto da 1ª tentativa que volta ao modelo", () => {
  it("os números viram #, de qualquer escrita, e as referências ficam intactas", () => {
    expect(
      mascararForaDasReferencias(
        "Tem 2 conversas, {{m:c1.leads_novos}} e {{ m : c12.etapa_3.leads }} às 15:30, \u0661\u0662 leads.",
      ),
    ).toBe("Tem # conversas, {{m:c1.leads_novos}} e {{ m : c12.etapa_3.leads }} às #, # leads.");
    expect(mascararForaDasReferencias("Sem número.")).toBe("Sem número.");
  });

  it("a referência malformada não protege o número dentro dela (S3, rodada 1)", () => {
    expect(mascararForaDasReferencias("Chegaram {{m:12 leads}} e {{m:c1.leads_novos}}.")).toBe(
      "Chegaram {{m:# leads}} e {{m:c1.leads_novos}}.",
    );
    expect(mascararForaDasReferencias("{{m:resumo_periodo.leads_novos}} 3")).toBe(
      "{{m:resumo_periodo.leads_novos}} #",
    );
  });
});
