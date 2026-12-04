// A tabela da seção 7 da spec (spec): o que passa e o que reprova na conferência
// das referências, e a expansão: o valor com a unidade, e o período só para desambiguar.
import { describe, expect, it } from "vitest";

import { conferirResposta, extrairTelas, numeroSolto, type ChamadaRegistrada } from "./referencias";

const c1: ChamadaRegistrada = {
  id: "c1",
  ferramenta: "resumo_periodo",
  periodo: "hoje",
  metricas: {
    leads_novos: { valor: "12", rotulo: "leads novos" },
    conversas_variacao: { valor: "20%", rotulo: "a mais que ontem até esta hora" },
    leads_novos_variacao: { valor: "igual", rotulo: "a ontem até esta hora" },
    primeira_resposta: { valor: "25 s", rotulo: "na mediana" },
  },
  textos: {},
};
const c2: ChamadaRegistrada = {
  id: "c2",
  ferramenta: "resumo_periodo",
  periodo: "ontem",
  metricas: { leads_novos: { valor: "9", rotulo: "leads novos" } },
  textos: {},
};
const c3: ChamadaRegistrada = {
  id: "c3",
  ferramenta: "contexto",
  periodo: null,
  metricas: {},
  textos: { preco: "De R$ 3 mil a R$ 40 mil" },
};
const CHAMADAS = new Map([c1, c2, c3].map((c) => [c.id, c]));

// [#, o que o modelo escreveu, passa?, o motivo (reprovada) ou o texto final (passa, quando importa)]
const TABELA: [number, string, boolean, string?][] = [
  [
    1,
    "Chegaram {{m:c1.leads_novos}}, contra {{m:c2.leads_novos}}.",
    true,
    "Chegaram 12 leads novos (hoje), contra 9 leads novos (ontem).",
  ],
  [
    2,
    "Um momento: o preço no Contexto é {{t:c3.preco}}.",
    true,
    "Um momento: o preço no Contexto é “De R$ 3 mil a R$ 40 mil”.",
  ],
  [3, "Tem um pouco mais de movimento: {{m:c1.conversas_variacao}}.", true],
  [4, "A primeira resposta da Nina leva {{m:c1.primeira_resposta}}.", true],
  [5, "Nenhuma novidade no Contexto. [[tela:contexto]]", true, "Nenhuma novidade no Contexto."],
  [6, "Faça uma pergunta sobre o atendimento e eu te mostro onde ver.", true],
  [7, "Hoje chegou um único lead.", false, "quantificador"],
  [8, "Só uma conversa espera a equipe.", false, "quantificador"],
  [9, "Nenhum lead chegou.", false, "quantificador"],
  [10, "Zero conversas esperando.", false, "numero_por_extenso"],
  [11, "Ninguém está esperando a equipe.", false, "numero_por_extenso"],
  [12, "A mais antiga espera há uma hora.", false, "quantificador"],
  [13, "Numa única ligação a Nina passou a conversa.", false, "quantificador"],
  [14, "A IA custou um real hoje.", false, "quantificador"],
  [15, "Chegaram 12 leads.", false, "algarismo"],
  [16, "Chegaram doze leads.", false, "numero_por_extenso"],
  [17, "A autonomia foi de oitenta por cento.", false, "numero_por_extenso"],
  [18, "Chegaram {{m:c4.leads_novos}}.", false, "referencia_desconhecida"],
  [19, "Chegaram {{m:c2.ganhos}}.", false, "referencia_desconhecida"],
  [20, "Chegaram {{m:resumo_periodo.leads_novos}}.", false, "referencia_desconhecida"],
  [21, "Há um documento no Contexto.", false, "quantificador"],
  [22, "Hoje houve uma única falha.", false, "quantificador"],
  [23, "Se houver um problema, ele aparece no Dashboard.", false, "quantificador"],
  [24, "O funil tem uma etapa só de qualificação.", false, "quantificador"],
  [25, "Um áudio ficou sem transcrição.", false, "quantificador"],
  [26, "Teve um erro no provedor de IA.", false, "quantificador"],
  [27, "Nenhum envio falhou hoje.", false, "quantificador"],
  [28, "O WhatsApp teve uma única desconexão.", false, "quantificador"],
  [29, "Nenhum perdido neste período.", false, "quantificador"],
  [30, "A Nina fez uma passagem para a equipe.", false, "quantificador"],
  [
    31,
    "Para ouvir o áudio, abra a conversa. [[tela:chat]]",
    true,
    "Para ouvir o áudio, abra a conversa.",
  ],
  // S11 (rodada 2 da fase B): algarismo de qualquer escrita, e frações, sobrescritos e romanos
  [32, "Chegaram \u0661\u0662 leads.", false, "algarismo"], // árabe-índico (١٢)
  [33, "Chegaram \uFF11\uFF12 leads.", false, "algarismo"], // largura total (１２)
  [34, "Chegaram \u0967\u0968 leads.", false, "algarismo"], // devanágari (१२)
  [35, "Respondeu \u00BD dos leads.", false, "algarismo"], // fração (½)
  [36, "A conta deu US$ \u00B2.", false, "algarismo"], // sobrescrito (²)
  [37, "Chegaram \u216B leads.", false, "algarismo"], // romano (Ⅻ)
  [38, "Chegaram \u2464 leads.", false, "algarismo"], // circulado (⑤)
];

describe("consultora: a tabela da seção 7", () => {
  it.each(TABELA)("caso %i: %s", (_n, escrito, passa, esperado) => {
    const r = conferirResposta(escrito, CHAMADAS);
    expect(r.ok).toBe(passa);
    if (r.ok && esperado) expect(r.texto).toBe(esperado);
    if (!r.ok) expect(r.motivo).toBe(esperado);
  });
});

describe("consultora: as referências", () => {
  it("a referência vira o valor com a unidade, sem o período (o modelo o escreve na frase)", () => {
    const r = conferirResposta(
      "Hoje chegaram {{m:c1.leads_novos}}, e a primeira resposta leva {{m:c1.primeira_resposta}}.",
      CHAMADAS,
    );
    expect(r).toEqual({
      ok: true,
      texto: "Hoje chegaram 12 leads novos, e a primeira resposta leva 25 s na mediana.",
      telas: [],
    });
  });

  it("a variação vira texto corrido: a porcentagem e contra o quê", () => {
    const r = conferirResposta(
      "Hoje vieram mais conversas: {{m:c1.conversas_variacao}}. Leads novos: {{m:c1.leads_novos_variacao}}.",
      CHAMADAS,
    );
    expect(r.ok && r.texto).toBe(
      "Hoje vieram mais conversas: 20% a mais que ontem até esta hora. Leads novos: igual a ontem até esta hora.",
    );
  });

  it("o período só entre parênteses quando a mesma métrica vem de períodos diferentes", () => {
    // a mesma métrica, a mesma chamada, duas vezes: sem parênteses
    const mesma = conferirResposta(
      "Chegaram {{m:c1.leads_novos}} hoje; repito, {{m:c1.leads_novos}}.",
      CHAMADAS,
    );
    expect(mesma.ok && mesma.texto).toBe("Chegaram 12 leads novos hoje; repito, 12 leads novos.");
    // métricas diferentes de períodos diferentes: sem parênteses (cada uma é de um só período)
    const outras = conferirResposta(
      "Hoje a resposta leva {{m:c1.primeira_resposta}}; ontem chegaram {{m:c2.leads_novos}}.",
      CHAMADAS,
    );
    expect(outras.ok && outras.texto).toBe(
      "Hoje a resposta leva 25 s na mediana; ontem chegaram 9 leads novos.",
    );
    // a mesma métrica de hoje e de ontem: as duas com o período (caso 1 da tabela)
    const ambas = conferirResposta(
      "Chegaram {{m:c1.leads_novos}}, contra {{m:c2.leads_novos}}; a resposta leva {{m:c1.primeira_resposta}}.",
      CHAMADAS,
    );
    expect(ambas.ok && ambas.texto).toBe(
      "Chegaram 12 leads novos (hoje), contra 9 leads novos (ontem); a resposta leva 25 s na mediana.",
    );
  });

  it("a chave tem de ser do próprio resultado: nada herdado do objeto (S8)", () => {
    for (const escrito of [
      "Chegaram {{m:c1.constructor}}.",
      "Chegaram {{m:c1.__proto__}}.",
      "Veja {{t:c3.constructor}}.",
      "Veja {{t:c3.__proto__}}.",
    ]) {
      expect(conferirResposta(escrito, CHAMADAS)).toMatchObject({
        ok: false,
        motivo: "referencia_desconhecida",
      });
    }
  });

  it("o texto do Contexto vai entre aspas", () => {
    const r = conferirResposta("O preço é {{t:c3.preco}}.", CHAMADAS);
    expect(r.ok && r.texto).toBe("O preço é “De R$ 3 mil a R$ 40 mil”.");
  });

  it("o número do usuário e do histórico não passam: só a referência", () => {
    expect(conferirResposta("Como você disse, foram 12.", CHAMADAS).ok).toBe(false);
    expect(conferirResposta("Igual a ontem: # leads.", CHAMADAS).ok).toBe(true);
    expect(conferirResposta("Foram {{m:c1.leads_novos}} hoje.", new Map()).ok).toBe(false);
  });

  it("aceita espaço dentro da referência; recusa a chave de texto como métrica e o inverso", () => {
    expect(conferirResposta("Chegaram {{ m : c1.leads_novos }}.", CHAMADAS).ok).toBe(true);
    expect(conferirResposta("{{m:c3.preco}}", CHAMADAS).ok).toBe(false);
    expect(conferirResposta("{{t:c1.leads_novos}}", CHAMADAS).ok).toBe(false);
    expect(conferirResposta("{{m:c1.leads_novos", CHAMADAS).ok).toBe(false);
  });

  it("os marcadores de tela saem do texto e voltam na ordem; a resposta vazia reprova", () => {
    expect(extrairTelas("Veja. [[tela:dashboard]] [[ TELA : Chat ]]")).toEqual({
      texto: "Veja.    ",
      telas: ["dashboard", "chat"],
    });
    const r = conferirResposta("[[tela:dashboard]]", CHAMADAS);
    expect(r).toEqual({ ok: false, motivo: "vazia", telas: ["dashboard"] });
  });

  it("o número solto com acento, maiúscula e o 'um' comum", () => {
    expect(numeroSolto("Três conversas")).toBe("numero_por_extenso");
    expect(numeroSolto("UMA ÚNICA FALHA")).toBe("quantificador");
    expect(numeroSolto("um momento, um pouco, uma dica, uma tela")).toBeNull();
    expect(numeroSolto("um novo contato chegou")).toBe("quantificador");
    expect(numeroSolto("o único retorno de hoje")).toBe("quantificador");
  });
});

// O ensaio real de 30/11/2026 (GPT-6 Luna, banco recém-criado, tudo zero): as chamadas como as
// ferramentas devolvem, com os rótulos de verdade.

describe("consultora: o marcador de tela no meio da frase (ensaio de 30/11/2026)", () => {
  it.each([
    ["Veja no [[tela:dashboard]].", "Veja no Dashboard.", ["dashboard"]],
    ["Ajuste na [[tela:configuracao]].", "Ajuste na Configuração.", ["configuracao"]],
    [
      "Veja os detalhes em [[tela:dashboard]] e [[tela:chat]].",
      "Veja os detalhes em Dashboard e Chat.",
      ["dashboard", "chat"],
    ],
    ["Abra a [[TELA : Contexto]].", "Abra a Contexto.", ["contexto"]],
    // no fim, depois do ponto ou de outro marcador, e depois de palavra que não pede nome: só sai
    ["Veja no Chat. [[tela:chat]]", "Veja no Chat.", ["chat"]],
    ["Veja no [[tela:dashboard]] [[tela:chat]]", "Veja no Dashboard", ["dashboard", "chat"]],
    ["Veja os detalhes [[tela:dashboard]].", "Veja os detalhes.", ["dashboard"]],
    // o id que não é tela só sai (o botão também não vem: telasDaResposta)
    ["Veja no [[tela:inexistente]].", "Veja no.", ["inexistente"]],
  ])("%s", (escrito, esperado, telas) => {
    expect(conferirResposta(escrito, CHAMADAS)).toEqual({ ok: true, texto: esperado, telas });
  });

  it("o nome entra antes da conferência, e o nome da tela que é substantivo contável passa", () => {
    expect(extrairTelas("Veja no [[tela:contatos]].").texto).toBe("Veja no Contatos.");
    expect(extrairTelas("Veja no[[tela:chat]].").texto).toBe("Veja no Chat.");
    // "Ligações" e "Contatos" estão na lista fechada, mas nenhuma palavra que pede nome é quantificador
    expect(conferirResposta("As chamadas ficam nas [[tela:ligacoes]].", CHAMADAS)).toEqual({
      ok: true,
      texto: "As chamadas ficam nas Ligações.",
      telas: ["ligacoes"],
    });
  });
});

describe("consultora: a 1ª revisão do texto (S2 a S4)", () => {
  it("S2: o marcador depois de 'por', 'com' e 'até' vira o nome da tela", () => {
    expect(extrairTelas("Comece por [[tela:dashboard]].").texto).toBe("Comece por Dashboard.");
    expect(extrairTelas("Fale com [[tela:equipe]] hoje.").texto).toMatch(
      /^Fale com Equipe\s+hoje\.$/,
    );
    expect(extrairTelas("Vá até [[tela:chat]].").texto).toBe("Vá até Chat.");
  });

  it("S3: o nome que o modelo já escreveu depois do marcador não sai duas vezes", () => {
    expect(extrairTelas("Confira no [[tela:dashboard]] Dashboard.").texto).not.toMatch(
      /Dashboard\s+Dashboard/,
    );
    expect(extrairTelas("Confira no [[tela:dashboard]] Dashboard.").texto).toMatch(
      /Confira no\s+Dashboard\./,
    );
  });

  it("S4: a palavra colada depois do marcador não gruda no nome", () => {
    expect(extrairTelas("Abra em [[tela:kanban]]e veja.").texto).toBe("Abra em Kanban e veja.");
  });
});

describe("consultora: a 2ª revisão do texto (S6, S7)", () => {
  const mesma: ChamadaRegistrada = {
    id: "c1",
    ferramenta: "resumo_periodo",
    periodo: "hoje",
    metricas: {
      leads_novos: { valor: "12", rotulo: "leads novos" },
      conversas: { valor: "9", rotulo: "conversas" },
    },
    textos: {},
  };
  const so = new Map([["c1", mesma]]);
  const conferido = (escrito: string, chamadas: ReadonlyMap<string, ChamadaRegistrada> = so) => {
    const r = conferirResposta(escrito, chamadas);
    if (!r.ok) throw new Error(`reprovada: ${r.motivo}`);
    return r.texto;
  };

  it("S6: o nome da tela só não entra quando a palavra seguinte é o nome inteiro", () => {
    expect(extrairTelas("Acompanhe no [[tela:chat]] chats recentes.").texto).toBe(
      "Acompanhe no Chat chats recentes.",
    );
    expect(extrairTelas("Confira no [[tela:dashboard]] Dashboard.").texto).toMatch(
      /Confira no\s+Dashboard\./,
    );
  });

  it("S7: o nome da tela que o servidor põe não reprova a conferência ('num Contatos')", () => {
    const r = conferirResposta("Confira num [[tela:contatos]].", so);
    expect(r.ok).toBe(true);
    expect(r.ok ? r.texto : "").toBe("Confira num Contatos.");
  });

  it("S10: o marcador que só sai (sem nome) não junta as palavras em volta para a conferência", () => {
    const r = conferirResposta("Veja num [[tela:dashboard]] conversas por período.", so);
    expect(r.ok).toBe(true);
  });
});

// Nina v1 (01/12/2026): o trecho que reprovou (para a mensagem da 2ª tentativa) e a tabela do nome
// repetido da seção 7. O servidor só acha: o texto expandido é sempre o mesmo de antes.
describe("consultora: o trecho que reprovou (a 2ª tentativa, decisão 21)", () => {
  it.each([
    [9, "Nenhum lead chegou.", "quantificador", "nenhum lead"],
    [11, "Ninguém está esperando a equipe.", "numero_por_extenso", "ninguem"],
    [27, "Nenhum envio falhou hoje.", "quantificador", "nenhum envio"],
    [29, "Nenhum perdido neste período.", "quantificador", "nenhum perdido"],
    [7, "Hoje chegou um único lead.", "quantificador", "um unico lead"],
    [16, "Chegaram doze leads.", "numero_por_extenso", "doze"],
    [17, "A autonomia foi de setenta e tantos por cento.", "numero_por_extenso", "setenta"],
    [0, "A autonomia ficou em vinte por cento.", "numero_por_extenso", "vinte"],
    [-1, "A autonomia ficou alta, perto de cem.", "numero_por_extenso", "cem"],
    [-2, "Foi quase um por cento.", "numero_por_extenso", "por cento"],
  ])("caso %i: %s", (_n, escrito, motivo, trecho) => {
    expect(conferirResposta(escrito, CHAMADAS)).toMatchObject({ ok: false, motivo, trecho });
  });

  it("o algarismo não volta ao modelo: sem trecho", () => {
    const r = conferirResposta("Chegaram 12 leads.", CHAMADAS);
    expect(r).toEqual({ ok: false, motivo: "algarismo", telas: [] });
  });

  it("a referência desconhecida volta como o modelo escreveu, cortada em 80 letras", () => {
    expect(conferirResposta("Chegaram {{m:c4.leads_novos}}.", CHAMADAS)).toMatchObject({
      ok: false,
      motivo: "referencia_desconhecida",
      trecho: "{{m:c4.leads_novos}}",
    });
    const longa = `{{m:${"x".repeat(200)}}}`;
    const r = conferirResposta(`Veja ${longa}.`, CHAMADAS);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.trecho?.length).toBe(80);
    // a chave aberta sem fechar: sem trecho
    expect(conferirResposta("Chegaram {{m:c1.leads_novos", CHAMADAS)).toEqual({
      ok: false,
      motivo: "referencia_desconhecida",
      telas: [],
    });
  });

  it("numeroSolto continua devolvendo só o motivo", () => {
    expect(numeroSolto("Nenhum lead chegou.")).toBe("quantificador");
    expect(numeroSolto("um momento")).toBeNull();
  });
});

describe("consultora: o nome repetido em volta da referência (seção 7, tabela R)", () => {
  // os rótulos de verdade das ferramentas (ferramentas.server.ts)
  const c1: ChamadaRegistrada = {
    id: "c1",
    ferramenta: "resumo_periodo",
    periodo: "hoje",
    metricas: {
      conversas: { valor: "0", rotulo: "conversas" },
      leads_novos: { valor: "0", rotulo: "leads novos" },
      recebidas: { valor: "0", rotulo: "mensagens recebidas" },
      enviadas: { valor: "0", rotulo: "mensagens enviadas" },
      leads_novos_variacao: { valor: "20%", rotulo: "a mais que ontem até esta hora" },
      primeira_resposta: { valor: "25 s", rotulo: "até a primeira resposta (mediana)" },
    },
    textos: {},
  };
  const c2: ChamadaRegistrada = {
    id: "c2",
    ferramenta: "agora",
    periodo: null,
    metricas: {
      aguardando: { valor: "0", rotulo: "conversas esperando alguém da equipe" },
      com_nina: { valor: "3", rotulo: "conversas com a Nina" },
      "etapa_1.leads": { valor: "4", rotulo: "leads na etapa «Novo»" },
    },
    textos: {},
  };
  const ROTULOS = new Map([c1, c2].map((c) => [c.id, c]));

  // [#, o que o modelo escreveu, o nome repetido (nulo = nenhum): [referência, palavras, lado]]
  const TABELA_R: [string, string, [string, string, "antes" | "depois"] | null][] = [
    [
      "R1",
      "Hoje chegaram {{m:c1.leads_novos}} leads.",
      ["{{m:c1.leads_novos}}", "leads", "depois"],
    ],
    [
      "R2",
      "Agora há {{m:c2.aguardando}} conversas esperando a equipe.",
      ["{{m:c2.aguardando}}", "conversas", "depois"],
    ],
    [
      "R3",
      "Hoje, leads novos: {{m:c1.leads_novos}}.",
      ["{{m:c1.leads_novos}}", "leads novos", "antes"],
    ],
    [
      "R4",
      "Hoje, conversas: {{m:c1.conversas}}; mensagens recebidas: {{m:c1.recebidas}}.",
      ["{{m:c1.conversas}}", "conversas", "antes"],
    ],
    [
      "R5",
      "Hoje a Nina recebeu {{m:c1.leads_novos}} contatos.",
      ["{{m:c1.leads_novos}}", "contatos", "depois"],
    ],
    [
      "R6",
      "Hoje a Nina recebeu {{m:c1.leads_novos}} lead.",
      ["{{m:c1.leads_novos}}", "lead", "depois"],
    ],
    [
      "R7",
      "Hoje a Nina recebeu {{m:c1.leads_novos}} novos.",
      ["{{m:c1.leads_novos}}", "novos", "depois"],
    ],
    [
      "R8",
      "Agora há {{m:c2.aguardando}} esperando alguém da equipe.",
      ["{{m:c2.aguardando}}", "esperando alguém", "depois"],
    ],
    [
      "R9",
      "Há {{m:c2.etapa_1.leads}} na etapa Novo.",
      ["{{m:c2.etapa_1.leads}}", "na etapa", "depois"],
    ],
    [
      "R10",
      "Leads novos: {{m:c1.leads_novos_variacao}} a mais que ontem.",
      ["{{m:c1.leads_novos_variacao}}", "a mais que", "depois"],
    ],
    ["R11", "e enviadas: {{m:c1.enviadas}}", ["{{m:c1.enviadas}}", "enviadas", "antes"]],
    ["R12", "Hoje a Nina recebeu {{m:c1.leads_novos}}.", null],
    ["R13", "Hoje a Nina recebeu {{m:c1.leads_novos}} e teve {{m:c1.conversas}}.", null],
    ["R14", "Agora há {{m:c2.aguardando}}; as conversas ficam no Chat.", null],
    ["R15", "Hoje a Nina recebeu {{m:c1.leads_novos}}, e as conversas seguem.", null],
    ["R16", "Das conversas de hoje, {{m:c1.conversas}} ficaram com a Nina.", null],
    ["R17", "Resumo de hoje: {{m:c1.conversas}} e {{m:c1.recebidas}}.", null],
    ["R18", "Hoje: {{m:c1.leads_novos}}\nLeads aparecem no Dashboard.", null],
    ["R19", "A primeira resposta da Nina leva {{m:c1.primeira_resposta}} hoje.", null],
    ["R20", "Agora há {{m:c2.aguardando}} pessoas.", null],
    ["R21", "Hoje há {{m:c2.com_nina}} no [[tela:chat]].", null],
    ["R22", "Leads novos de hoje: chegaram {{m:c1.leads_novos}}.", null],
    // rodada 1 do Sol da v1 (S5): a introdução de assunto antes dos dois-pontos não é o nome
    ["R23", "Sobre as conversas: {{m:c2.aguardando}}.", null],
    ["R24", "Para acompanhar os leads: {{m:c2.etapa_1.leads}}.", null],
    [
      "R25",
      "Conversas com a Nina: {{m:c2.com_nina}}.",
      ["{{m:c2.com_nina}}", "Conversas com a Nina", "antes"],
    ],
    ["R26", "De: {{m:c2.com_nina}}.", null],
  ];

  it.each(TABELA_R)("%s: %s", (_n, escrito, esperado) => {
    const r = conferirResposta(escrito, ROTULOS);
    // o nome repetido nunca reprova: a resposta passa, e a marca pede a 2ª tentativa
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    if (esperado === null) expect(r.nomeRepetido).toBeUndefined();
    else {
      const [referencia, palavras, lado] = esperado;
      expect(r.nomeRepetido).toEqual({ referencia, palavras, lado });
    }
  });

  it("o texto expandido é o mesmo, com ou sem a marca: o servidor não reescreve (decisão 22)", () => {
    expect(conferirResposta("Hoje chegaram {{m:c1.leads_novos}} leads.", ROTULOS)).toMatchObject({
      ok: true,
      texto: "Hoje chegaram 0 leads novos leads.",
    });
    expect(conferirResposta("Hoje, leads novos: {{m:c1.leads_novos}}.", ROTULOS)).toMatchObject({
      ok: true,
      texto: "Hoje, leads novos: 0 leads novos.",
    });
    // o número colado (o caso que derrubou a limpeza do #31) continua como o modelo pôs
    expect(
      conferirResposta("Chegaram {{m:c1.leads_novos}},{{m:c2.com_nina}} leads.", ROTULOS),
    ).toMatchObject({ ok: true, texto: "Chegaram 0 leads novos,3 conversas com a Nina leads." });
  });

  it("o texto do Contexto ({{t:…}}) não é conferido; a resposta reprovada não procura o nome", () => {
    expect(conferirResposta("O preço é {{t:c3.preco}} preço.", CHAMADAS)).toMatchObject({
      ok: true,
    });
    expect(
      (conferirResposta("O preço é {{t:c3.preco}} preço.", CHAMADAS) as { nomeRepetido?: unknown })
        .nomeRepetido,
    ).toBeUndefined();
    const r = conferirResposta("Nenhum lead: {{m:c1.leads_novos}} leads.", ROTULOS);
    expect(r).toMatchObject({ ok: false, motivo: "quantificador" });
  });
});
