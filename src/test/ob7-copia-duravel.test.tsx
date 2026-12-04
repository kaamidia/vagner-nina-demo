import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Onboarding } from "@/features/onboarding/Onboarding";
import {
  apagarCopiaDaConta,
  carimboDaCopia,
  carimboDaCopiaApagada,
  chaveDaCopiaApagada,
  conhecerCarimbo,
  escolherCopia,
  gravarCopiaBruta,
} from "@/features/onboarding/copia";
import {
  ESPERA_NOVA_TENTATIVA_DURAVEL_MS,
  TETO_ABRIR_DURAVEL_MS,
  TETO_LEITURA_DURAVEL_MS,
  TETO_TRANSACAO_DURAVEL_MS,
  esquecerConexaoDuravel,
  gravarCopiaDuravel,
  lerCopiaDuravel,
  substitui,
  type RegistroDuravel,
} from "@/features/onboarding/copiaDuravel";
import {
  CHAVE_DONO_ONBOARDING,
  CHAVE_SESSION_STORAGE,
  ESTADO_INICIAL,
  abrirProgresso,
  chaveDaCopia,
  estadoParaRecomecar,
  gravarEstadoOnboarding,
  lerCopiaDoNavegador,
  limparEstadoOnboarding,
} from "@/features/onboarding/estado";
import {
  criarDadosOnboardingMemoria,
  type GravadoOnboarding,
} from "@/features/plataforma/dados/onboarding";

import { instalarIndexedDbFalso } from "./indexeddb-falso";

// O espelho durável da cópia do onboarding (copiaDuravel.ts, no IndexedDB): cada gravação da cópia vai
// também para ele, com o carimbo; apagar deixa a marca de apagada; a aba sem estado fica com a mais
// nova entre o localStorage e o espelho. O caso de ponta a ponta (o navegador encerrado à força) está
// no ob6.

vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signOut: vi.fn() } } }));
const voo = vi.hoisted(() => ({
  ativo: false,
  pousar: vi.fn(),
  voar: vi.fn(() => Promise.resolve()),
  mudarEstado: vi.fn(),
  legenda: vi.fn(),
  soltar: vi.fn(),
}));
vi.mock("@/components/nina/VooNina", async (original) => ({
  ...(await original<typeof import("@/components/nina/VooNina")>()),
  useVooNina: () => voo,
}));
const etapaFalsa = vi.hoisted(() => (titulo: string) => {
  return function EtapaFalsa() {
    return (
      <section>
        <h1 tabIndex={-1}>{titulo}</h1>
      </section>
    );
  };
});
vi.mock("@/features/onboarding/conexao", () => ({ EtapaConexao: etapaFalsa("WhatsApp") }));
vi.mock("@/features/onboarding/cerebro", () => ({ EtapaCerebro: etapaFalsa("Cérebro") }));
vi.mock("@/features/onboarding/despertar", () => ({ EtapaDespertar: etapaFalsa("Nina") }));
vi.mock("@/features/onboarding/voz", () => ({ EtapaVoz: etapaFalsa("Voz") }));
vi.mock("@/features/onboarding/conversa", () => ({ EtapaConversa: etapaFalsa("Conversa") }));
vi.mock("@/features/onboarding/preparando", () => ({ EtapaPreparando: etapaFalsa("Preparo") }));

const idb = instalarIndexedDbFalso();
const GRAVADO: GravadoOnboarding = {
  conexao: { gateway: "evolution", nome: "+55 11 90000-0000" },
  cerebro: { provedor: "openai", modelo: "gpt-teste", ultimos4: "abcd" },
  voz: null,
  escuta: false,
  contexto: null,
};

const local = (conta = "u1") => window.localStorage.getItem(chaveDaCopia(conta));
const espelho = (conta = "u1") => idb.registro(conta) as RegistroDuravel | undefined;
const agir = () => fireEvent.keyDown(document.body, { key: "Shift" });
/** Deixa as gravações do espelho (promessas) terminarem. */
const esvaziar = () =>
  act(async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  });
const texto = (estado: object, em?: number) =>
  JSON.stringify({ ...ESTADO_INICIAL, ...estado, ...(em === undefined ? {} : { copiaEm: em }) });

/** Põe um registro no espelho (o banco é criado na primeira abertura). */
async function porNoEspelho(conta: string, registro: unknown) {
  await lerCopiaDuravel(conta);
  idb.bancos.get("nina-onboarding")!.get("copias")!.set(conta, registro);
}

beforeEach(async () => {
  limparEstadoOnboarding();
  // a marca de apagada que o limpar deixou chega antes de zerar o banco
  await esvaziar();
  window.sessionStorage.clear();
  window.localStorage.clear();
  idb.falhar(null);
  idb.limpar();
  idb.reinstalar();
  esquecerConexaoDuravel();
  window.sessionStorage.setItem(CHAVE_DONO_ONBOARDING, "u1");
  abrirProgresso("u1");
  agir();
});
afterEach(() => {
  vi.useRealTimers();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe("a escolha entre o localStorage e o espelho", () => {
  it("vale a de carimbo mais novo; no empate, o localStorage", () => {
    expect(escolherCopia("u1", null)).toBeNull();
    window.localStorage.setItem(chaveDaCopia("u1"), texto({ etapa: "voz" }, 100));
    // sem espelho lido: o localStorage
    expect(escolherCopia("u1")).toBe(local());
    expect(escolherCopia("u1", null)).toBe(local());
    // espelho mais velho ou igual: o localStorage
    expect(escolherCopia("u1", { bruto: texto({ etapa: "cerebro" }, 90), em: 90 })).toBe(local());
    expect(escolherCopia("u1", { bruto: texto({ etapa: "cerebro" }, 100), em: 100 })).toBe(local());
    // espelho mais novo (o localStorage voltou velho do disco): o espelho
    const novo = texto({ etapa: "conversa" }, 200);
    expect(escolherCopia("u1", { bruto: novo, em: 200 })).toBe(novo);
    // sem localStorage (bloqueado ou apagado), o espelho
    window.localStorage.clear();
    expect(escolherCopia("u1", { bruto: novo, em: 200 })).toBe(novo);
    // sem conta, nada
    expect(escolherCopia(null, { bruto: novo, em: 200 })).toBeNull();
  });

  it("a cópia sem carimbo (código de antes do espelho) conta como a mais velha: sozinha vale; contra o espelho ou uma marca, perde", async () => {
    const antiga = (estado: object) =>
      window.localStorage.setItem(chaveDaCopia("u1"), texto(estado));
    antiga({ etapa: "conversa", conversa: { respostas: {}, confirmado: false } });
    const disco = local()!;
    expect(carimboDaCopia(disco)).toBeNull();
    expect(escolherCopia("u1")).toBe(disco);
    // o código novo grava por cima: a pessoa respondeu e voltou à Voz
    const respondeu = { respostas: { empresa_oferta: "Loja" }, confirmado: false };
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "conversa", conversa: respondeu });
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "voz", conversa: respondeu });
    await esvaziar();
    // o navegador encerrado à força: o disco volta com a cópia antiga, e vale o espelho
    window.localStorage.setItem(chaveDaCopia("u1"), disco);
    expect(lerCopiaDoNavegador("u1", espelho())).toMatchObject({ etapa: "voz", conversa: respondeu });
    // a de uma aba aberta antes da atualização também perde para o espelho (limite aceito: a própria
    // aba antiga continua com o que respondeu)
    antiga({ etapa: "conversa", conversa: { respostas: { cliente_ideal: "Famílias" }, confirmado: false } });
    expect(lerCopiaDoNavegador("u1", espelho())).toMatchObject({ etapa: "voz", conversa: respondeu });
    // apagada (no espelho ou no localStorage): nada
    expect(escolherCopia("u1", { bruto: null, em: 200 })).toBeNull();
    window.localStorage.setItem(chaveDaCopiaApagada("u1"), "150");
    expect(escolherCopia("u1")).toBeNull();
  });

  it("a marca de apagada mais nova vence (a cópia não volta); a mais velha, não", () => {
    window.localStorage.setItem(chaveDaCopia("u1"), texto({ etapa: "voz" }, 100));
    expect(escolherCopia("u1", { bruto: null, em: 150 })).toBeNull();
    expect(lerCopiaDoNavegador("u1", { bruto: null, em: 150 })).toBeNull();
    expect(escolherCopia("u1", { bruto: null, em: 50 })).toBe(local());
  });

  it("a aba com estado próprio não olha nenhuma das duas; a aba sem estado fica com a mais nova", () => {
    window.localStorage.setItem(chaveDaCopia("u1"), texto({ etapa: "voz" }, 100));
    const duravel = { bruto: texto({ etapa: "conversa" }, 200), em: 200 };
    expect(abrirProgresso("u1", duravel)).toMatchObject({ temAba: true, estado: { etapa: "conversa" } });
    expect(estadoParaRecomecar(duravel)).toMatchObject({ temAba: true, estado: { etapa: "conversa" } });
    // o espelho não fica guardado no módulo: sem ele, o localStorage
    expect(estadoParaRecomecar()).toMatchObject({ temAba: true, estado: { etapa: "voz" } });
    window.sessionStorage.setItem(CHAVE_SESSION_STORAGE, texto({ etapa: "cerebro" }));
    expect(estadoParaRecomecar(duravel)).toMatchObject({ temAba: true, estado: { etapa: "cerebro" } });
    // a página que não sabe a conta não lê espelho nenhum
    window.sessionStorage.removeItem(CHAVE_SESSION_STORAGE);
    expect(abrirProgresso(null, duravel)).toEqual({ estado: ESTADO_INICIAL, temAba: false });
  });
});

describe("a gravação no espelho", () => {
  it("cada gravação da cópia vai também para o espelho, com o mesmo texto e o carimbo", async () => {
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "voz" });
    await esvaziar();
    const primeiro = espelho();
    expect(primeiro).toEqual({ bruto: local(), em: carimboDaCopia(local()) });
    expect(primeiro!.em).toBeGreaterThan(0);
    // nenhum segredo entra no espelho (a mesma lista branca)
    gravarEstadoOnboarding({
      ...ESTADO_INICIAL,
      etapa: "conversa",
      cerebro: { provedor: "openai", modelo: "gpt-teste", ultimos4: "sk-proj-abcdefgh1234" },
    });
    await esvaziar();
    expect(espelho()!.em).toBeGreaterThan(primeiro!.em);
    expect(espelho()!.bruto).toBe(local());
    expect(espelho()!.bruto).not.toContain("sk-proj");
  });

  it("sem ação da pessoa (abrir, juntar com o banco), nada vai para o espelho", async () => {
    abrirProgresso("u1");
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "voz" });
    await esvaziar();
    expect(espelho()).toBeUndefined();
    expect(local()).toBeNull();
  });

  it("o Sair e o concluir deixam a marca de apagada: a cópia velha que voltar do disco não vale", async () => {
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "conversa" });
    await esvaziar();
    const velha = local()!;
    limparEstadoOnboarding("u1");
    await esvaziar();
    expect(local()).toBeNull();
    expect(espelho()).toMatchObject({ bruto: null });
    expect(espelho()!.em).toBeGreaterThan(carimboDaCopia(velha)!);
    // a marca de apagada também fica no localStorage, ao lado (toda aba a vê na hora)
    expect(carimboDaCopiaApagada("u1")).toBe(espelho()!.em);
    // o navegador fechou à força antes de a remoção do localStorage chegar ao disco
    window.localStorage.setItem(chaveDaCopia("u1"), velha);
    expect(lerCopiaDoNavegador("u1", espelho())).toBeNull();

    // o concluir
    abrirProgresso("u1");
    agir();
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "preparando" });
    await esvaziar();
    expect(espelho()).toMatchObject({ bruto: expect.any(String) });
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "preparando", concluidoEm: "2026-12-01T03:00:00Z" });
    await esvaziar();
    expect(espelho()).toMatchObject({ bruto: null });
  });

  it("com o localStorage bloqueado, o espelho ainda guarda e a aba sem estado recomeça dele", async () => {
    const original = Storage.prototype.setItem;
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      k: string,
      v: string,
    ) {
      if (this === window.localStorage) throw new Error("bloqueado");
      original.call(this, k, v);
    });
    try {
      gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "voz" });
      await esvaziar();
    } finally {
      setItem.mockRestore();
    }
    expect(local()).toBeNull();
    expect(lerCopiaDoNavegador("u1", espelho())).toMatchObject({ etapa: "voz" });
  });
});

describe("as corridas entre abas e com o espelho", () => {
  /** Outra aba grava direto no "disco" do espelho (a fila dela é outra). */
  const outraAbaGrava = (registro: RegistroDuravel) =>
    idb.bancos.get("nina-onboarding")!.get("copias")!.set("u1", registro);

  it("a gravação atrasada desta aba não passa por cima da mais nova de outra", async () => {
    await lerCopiaDuravel("u1");
    idb.segurar();
    gravarCopiaDuravel("u1", { bruto: "desta aba", em: 100 });
    outraAbaGrava({ bruto: "da outra aba", em: 200 });
    idb.soltar();
    await esvaziar();
    expect(espelho()).toEqual({ bruto: "da outra aba", em: 200 });
    // e a marca de apagada da outra aba também não é desfeita por uma cópia atrasada
    outraAbaGrava({ bruto: null, em: 300 });
    gravarCopiaDuravel("u1", { bruto: "atrasada", em: 250 });
    await esvaziar();
    expect(espelho()).toEqual({ bruto: null, em: 300 });
  });

  it("no empate de carimbo, a marca de apagada fica (no espelho e na escolha)", async () => {
    expect(substitui({ bruto: null, em: 5 }, { bruto: "x", em: 5 })).toBe(false);
    expect(substitui({ bruto: "x", em: 5 }, { bruto: null, em: 5 })).toBe(true);
    expect(substitui({ bruto: "x", em: 5 }, { bruto: "y", em: 4 })).toBe(false);
    expect(substitui(null, { bruto: "y", em: 4 })).toBe(true);
    window.localStorage.setItem(chaveDaCopia("u1"), texto({ etapa: "voz" }, 100));
    expect(escolherCopia("u1", { bruto: null, em: 100 })).toBeNull();
  });

  it("a fila: uma transação por vez, a rajada de teclas vira a gravação mais nova, e a escrita é estrita", async () => {
    idb.segurar();
    for (const etapa of ["cerebro", "despertar", "voz"] as const) {
      gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa });
    }
    idb.soltar();
    await esvaziar();
    expect(lerCopiaDoNavegador("u1", espelho())).toMatchObject({ etapa: "voz" });
    expect(espelho()!.bruto).toBe(local());
    expect(idb.gravacoes()).toBeLessThanOrEqual(2);
    expect(idb.escritas.length).toBeGreaterThan(0);
    expect(idb.escritas.every((e) => e.durability === "strict")).toBe(true);
  });

  it("a cópia apagada por outra aba enquanto esta abre não volta (a marca do localStorage vence o espelho lido)", async () => {
    gravarCopiaBruta("u1", texto({ etapa: "voz" }));
    await esvaziar();
    const lido = await lerCopiaDuravel("u1");
    expect(lido?.bruto).toBe(local());
    // outra aba: Sair (ou concluir)
    apagarCopiaDaConta("u1");
    expect(local()).toBeNull();
    expect(window.localStorage.getItem(chaveDaCopiaApagada("u1"))).not.toBeNull();
    // esta aba termina de abrir com o espelho que leu antes
    expect(lerCopiaDoNavegador("u1", lido)).toBeNull();
  });

  it("o carimbo passa o das outras abas que já está no localStorage", () => {
    const futuro = Date.now() + 60_000;
    window.localStorage.setItem(chaveDaCopia("u1"), texto({ etapa: "voz" }, futuro));
    gravarCopiaBruta("u1", texto({ etapa: "conversa" }));
    expect(carimboDaCopia(local())).toBeGreaterThan(futuro);
    window.localStorage.setItem(chaveDaCopiaApagada("u1"), String(futuro + 120_000));
    window.localStorage.removeItem(chaveDaCopia("u1"));
    gravarCopiaBruta("u1", texto({ etapa: "cerebro" }));
    expect(carimboDaCopia(local())).toBeGreaterThan(futuro + 120_000);
    // gravar a cópia tira a marca de apagada
    expect(window.localStorage.getItem(chaveDaCopiaApagada("u1"))).toBeNull();
  });

  it("o relógio voltou: a abertura leu o espelho, e as ações passam dele", async () => {
    const futuro = Date.now() + 3_600_000;
    await porNoEspelho("u1", { bruto: texto({ etapa: "conversa" }, futuro), em: futuro });
    window.localStorage.clear();
    window.sessionStorage.clear();
    const registro = await lerCopiaDuravel("u1");
    abrirProgresso("u1", registro);
    agir();
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "conversa", conversa: { respostas: { preco: "R$ 1" }, confirmado: false } });
    await esvaziar();
    expect(carimboDaCopia(local())).toBeGreaterThan(futuro);
    expect(lerCopiaDoNavegador("u1", espelho())?.conversa.respostas).toEqual({ preco: "R$ 1" });
  });

  it("uma gravação nunca muda de carimbo: a tentativa atrasada não passa por cima do que veio depois", async () => {
    // o registro de lá é mais novo: nem a cópia nem a marca de apagada mais velhas gravam
    expect(substitui({ bruto: "c", em: 500 }, { bruto: "x", em: 100 })).toBe(false);
    expect(substitui({ bruto: "c", em: 500 }, { bruto: null, em: 100 })).toBe(false);
    expect(substitui({ bruto: null, em: 500 }, { bruto: "x", em: 100 })).toBe(false);
  });

  it("o Sair atrasado de uma aba não apaga o progresso que a pessoa fez depois em outra", async () => {
    vi.useFakeTimers();
    await lerCopiaDuravel("u1");
    // a aba A sai, mas o banco falha e a marca fica na fila
    idb.falhar("erro");
    esquecerConexaoDuravel();
    gravarCopiaDuravel("u1", { bruto: null, em: 100 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    // a pessoa entra pela aba B e responde (o espelho de B grava)
    idb.falhar(null);
    idb.bancos.get("nina-onboarding")!.get("copias")!.set("u1", { bruto: "progresso de B", em: 200 });
    // a nova tentativa de A chega
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESPERA_NOVA_TENTATIVA_DURAVEL_MS + 10);
    });
    expect(espelho()).toEqual({ bruto: "progresso de B", em: 200 });
  });

  it("a gravação velha que espera nova tentativa não ressuscita a cópia apagada depois, nem com uma nova abertura", async () => {
    vi.useFakeTimers();
    await lerCopiaDuravel("u1");
    idb.falhar("erro");
    esquecerConexaoDuravel();
    gravarCopiaDuravel("u1", { bruto: "velha de A", em: 100 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    // B sai (marca mais nova), e A abre o onboarding de novo, lendo a marca
    idb.falhar(null);
    idb.bancos.get("nina-onboarding")!.get("copias")!.set("u1", { bruto: null, em: 300 });
    await lerCopiaDuravel("u1");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESPERA_NOVA_TENTATIVA_DURAVEL_MS + 10);
    });
    expect(espelho()).toEqual({ bruto: null, em: 300 });
  });

  it("duas abas: a tentativa atrasada de uma não desfaz a marca de apagada da outra", async () => {
    await porNoEspelho("u1", { bruto: texto({ etapa: "voz" }, 100), em: 100 });
    const futuro = Date.now() + 3_600_000;
    idb.bancos.get("nina-onboarding")!.get("copias")!.set("u1", { bruto: null, em: futuro });
    gravarCopiaDuravel("u1", { bruto: "de A", em: 150 });
    await esvaziar();
    expect(espelho()).toEqual({ bruto: null, em: futuro });
  });

  it("o contador de carimbos é por conta", () => {
    const futuro = Date.now() + 500 * 3_600_000;
    conhecerCarimbo("u3", futuro);
    gravarCopiaBruta("u4", texto({ etapa: "voz" }));
    expect(carimboDaCopia(window.localStorage.getItem(chaveDaCopia("u4")))).toBeLessThan(futuro);
    gravarCopiaBruta("u3", texto({ etapa: "voz" }));
    expect(carimboDaCopia(window.localStorage.getItem(chaveDaCopia("u3")))).toBeGreaterThan(futuro);
  });

  it("um só temporizador de nova tentativa por conta: as falhas seguidas param em 3", async () => {
    vi.useFakeTimers();
    idb.falhar("erro");
    esquecerConexaoDuravel();
    gravarCopiaDuravel("u1", { bruto: "1", em: 1 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    // uma gravação nova durante as falhas não deixa um segundo temporizador para trás
    gravarCopiaDuravel("u1", { bruto: "2", em: 2 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * ESPERA_NOVA_TENTATIVA_DURAVEL_MS);
    });
    // a 1ª, a 2ª e as duas novas tentativas que faltavam para as 3 seguidas
    expect(idb.contagem().aberturas).toBe(4);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * ESPERA_NOVA_TENTATIVA_DURAVEL_MS);
    });
    expect(idb.contagem().aberturas).toBe(4);
  });

  it("a leitura que passa do teto é abortada, e o banco que abre depois do teto não começa leitura", async () => {
    vi.useFakeTimers();
    await lerCopiaDuravel("u1");
    const antes = idb.contagem();
    idb.falhar("nao_responde");
    void lerCopiaDuravel("u1");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_LEITURA_DURAVEL_MS + 10);
    });
    expect(idb.contagem().abortadas).toBe(antes.abortadas + 1);
    // o banco abre só depois do teto
    idb.falhar(null);
    esquecerConexaoDuravel();
    idb.segurar();
    let lido: RegistroDuravel | null | "esperando" = "esperando";
    void lerCopiaDuravel("u1").then((r) => (lido = r));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_LEITURA_DURAVEL_MS + 10);
    });
    expect(lido).toBeNull();
    const leiturasAntes = idb.contagem().leituras;
    idb.soltar();
    await esvaziar();
    expect(idb.contagem().leituras).toBe(leiturasAntes);
  });

  it("a transação que não termina é abortada no teto e a fila segue", async () => {
    vi.useFakeTimers();
    await lerCopiaDuravel("u1");
    idb.falhar("nao_responde");
    gravarCopiaDuravel("u1", { bruto: "presa", em: 10 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_TRANSACAO_DURAVEL_MS + 10);
    });
    idb.falhar(null);
    gravarCopiaDuravel("u1", { bruto: "depois", em: 20 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(espelho()).toEqual({ bruto: "depois", em: 20 });
  });

  it("a última gravação não fica abandonada quando o banco falha: a página tenta de novo sozinha", async () => {
    vi.useFakeTimers();
    idb.falhar("erro");
    esquecerConexaoDuravel();
    gravarCopiaDuravel("u1", { bruto: "a última", em: 30 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(espelho()).toBeUndefined();
    // o banco volta, e ninguém grava nada de novo
    idb.falhar(null);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESPERA_NOVA_TENTATIVA_DURAVEL_MS + 10);
    });
    expect(espelho()).toEqual({ bruto: "a última", em: 30 });
  });

  it("o open que lança na hora não deixa conexão quebrada: lê nada, grava nada, e depois volta a funcionar", async () => {
    idb.falhar("lanca");
    esquecerConexaoDuravel();
    await expect(lerCopiaDuravel("u1")).resolves.toBeNull();
    expect(() => gravarCopiaDuravel("u1", { bruto: "x", em: 1 })).not.toThrow();
    await esvaziar();
    idb.falhar(null);
    gravarCopiaDuravel("u1", { bruto: "depois", em: 2 });
    await esvaziar();
    expect(espelho()).toEqual({ bruto: "depois", em: 2 });
  });

  it("o open que não responde: a leitura desiste no teto, a fila esvazia, e a página tenta de novo depois", async () => {
    vi.useFakeTimers();
    idb.falhar("abrir_nao_responde");
    esquecerConexaoDuravel();
    let lido: RegistroDuravel | null | "esperando" = "esperando";
    void lerCopiaDuravel("u1").then((r) => (lido = r));
    gravarCopiaDuravel("u1", { bruto: "perdida", em: 1 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_LEITURA_DURAVEL_MS + 10);
    });
    expect(lido).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_ABRIR_DURAVEL_MS);
    });
    idb.falhar(null);
    gravarCopiaDuravel("u1", { bruto: "depois", em: 2 });
    await esvaziar();
    expect(espelho()).toEqual({ bruto: "depois", em: 2 });
  });
});

describe("a leitura do espelho", () => {
  it("só a da conta pedida; sem conta, sem registro ou com registro estranho, nada", async () => {
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "voz" });
    await esvaziar();
    await expect(lerCopiaDuravel("u1")).resolves.toEqual(espelho());
    await expect(lerCopiaDuravel("u2")).resolves.toBeNull();
    await expect(lerCopiaDuravel(null)).resolves.toBeNull();
    await porNoEspelho("u3", { bruto: 42, em: "ontem" });
    await expect(lerCopiaDuravel("u3")).resolves.toBeNull();
  });

  it("com erro ao abrir ou ao ler, nada (e nada lança)", async () => {
    idb.falhar("erro");
    esquecerConexaoDuravel();
    await expect(lerCopiaDuravel("u1")).resolves.toBeNull();
    // a gravação com o banco falhando também não lança
    expect(() => gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "voz" })).not.toThrow();
    await esvaziar();
  });

  it("sem resposta do navegador, desiste no teto", async () => {
    vi.useFakeTimers();
    await lerCopiaDuravel("u1");
    idb.falhar("nao_responde");
    let lido: RegistroDuravel | null | "esperando" = "esperando";
    void lerCopiaDuravel("u1").then((r) => (lido = r));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_LEITURA_DURAVEL_MS - 10);
    });
    expect(lido).toBe("esperando");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(lido).toBeNull();
  });
});

describe("a abertura do onboarding com o espelho", () => {
  function abrir() {
    const dados = criarDadosOnboardingMemoria({ gravado: GRAVADO, dono: "u1" });
    return render(<Onboarding aoConcluir={vi.fn()} dados={dados} dono="u1" />);
  }

  it("a aba sem estado espera o espelho e recomeça dele quando ele é o mais novo", async () => {
    window.localStorage.setItem(chaveDaCopia("u1"), texto({ etapa: "voz" }, 100));
    await porNoEspelho("u1", { bruto: texto({ etapa: "conversa" }, 200), em: 200 });
    window.sessionStorage.clear();
    abrir();
    // antes do espelho chegar, a tela ainda não abriu nenhuma etapa
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(await screen.findByRole("heading", { level: 1, name: "Conversa" })).toBeInTheDocument();
  });

  it("o espelho que não responde não prende a tela: passado o teto, abre com o localStorage", async () => {
    vi.useFakeTimers();
    await lerCopiaDuravel("u1");
    idb.falhar("nao_responde");
    window.localStorage.setItem(chaveDaCopia("u1"), texto({ etapa: "voz" }, 100));
    window.sessionStorage.clear();
    abrir();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_LEITURA_DURAVEL_MS - 100);
    });
    expect(screen.queryByRole("heading", { level: 1, name: "Voz" })).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(screen.getByRole("heading", { level: 1, name: "Voz" })).toBeInTheDocument();
  });

  it("a cópia apagada por outra aba enquanto o espelho é lido: a aba abre do começo, sem a cópia", async () => {
    gravarCopiaBruta("u1", texto({ etapa: "voz" }));
    await esvaziar();
    window.sessionStorage.clear();
    idb.segurar();
    abrir();
    // outra aba sai (o Sair) enquanto esta lê o espelho
    apagarCopiaDaConta("u1");
    idb.soltar();
    // sem cópia, a aba recomeça pelo que falta no banco: o despertar ("Nina")
    expect(await screen.findByRole("heading", { level: 1, name: "Nina" })).toBeInTheDocument();
  });

  it("a aba com estado próprio também espera o espelho (nenhuma ação antes dele), e as ações passam do carimbo dele", async () => {
    const futuro = Date.now() + 200 * 3_600_000;
    await porNoEspelho("u1", { bruto: texto({ etapa: "voz" }, futuro), em: futuro });
    window.sessionStorage.setItem(CHAVE_SESSION_STORAGE, texto({ etapa: "voz" }));
    idb.segurar();
    abrir();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    idb.soltar();
    expect(await screen.findByRole("heading", { level: 1, name: "Voz" })).toBeInTheDocument();
    agir();
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "conversa" });
    expect(carimboDaCopia(local())).toBeGreaterThan(futuro);
    await esvaziar();
    expect(lerCopiaDoNavegador("u1", espelho())?.etapa).toBe("conversa");
  });

  it("a aba com estado próprio e o espelho que não responde: abre no teto", async () => {
    vi.useFakeTimers();
    await lerCopiaDuravel("u1");
    idb.falhar("nao_responde");
    window.sessionStorage.setItem(CHAVE_SESSION_STORAGE, texto({ etapa: "voz" }));
    abrir();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_LEITURA_DURAVEL_MS + 10);
    });
    expect(screen.getByRole("heading", { level: 1, name: "Voz" })).toBeInTheDocument();
  });
});
