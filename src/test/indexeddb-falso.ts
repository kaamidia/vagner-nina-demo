// Um IndexedDB de mentira para os testes do espelho durável da cópia do onboarding
// (features/onboarding/copiaDuravel.ts): só o que ele usa (open com upgrade, uma loja, get e put numa
// transação que termina sozinha quando não sobra pedido, com oncomplete). Os dados ficam num Map que
// sobrevive às "páginas" do teste, como o disco do navegador: zerar o estado da aba e voltar o
// localStorage não mexe nele. Os retornos chegam numa promessa (não num timer), então andam com os
// temporizadores falsos; `segurar` os prende até `soltar`, para montar corridas.
import { vi } from "vitest";

type Loja = Map<string, unknown>;

interface PedidoFalso {
  result: unknown;
  error: unknown;
  onsuccess: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onupgradeneeded?: ((ev: unknown) => void) | null;
  onblocked?: ((ev: unknown) => void) | null;
}

function pedido(): PedidoFalso {
  return { result: undefined, error: null, onsuccess: null, onerror: null };
}

/** Como o banco falha: a leitura não responde ou dá erro; o open dá erro, lança ou não responde. */
export type FalhaIndexedDb = "nao_responde" | "erro" | "lanca" | "abrir_nao_responde" | null;

export interface IndexedDbFalso {
  /** O que está "no disco": banco → loja → chave → valor. */
  bancos: Map<string, Map<string, Loja>>;
  /** O registro guardado de uma chave, na loja do espelho da cópia. */
  registro: (chave: string) => unknown;
  /** As opções de cada transação de escrita (a durabilidade pedida). */
  escritas: { durability?: string }[];
  /** Quantos put chegaram ao "disco". */
  gravacoes: () => number;
  /** Quantas vezes o banco foi aberto, quantas transações de leitura começaram e quantas foram abortadas. */
  contagem: () => { aberturas: number; leituras: number; abortadas: number };
  falhar: (modo: FalhaIndexedDb) => void;
  /** Prende os retornos do banco (abrir, ler, gravar) até `soltar`. */
  segurar: () => void;
  /** Solta os retornos presos, na ordem em que foram pedidos. */
  soltar: () => void;
  /** Apaga os dados (o mesmo Map continua: a conexão aberta pelo módulo segue válida). */
  limpar: () => void;
  /** Põe de novo o mesmo banco no `indexedDB` global (depois de um vi.unstubAllGlobals). */
  reinstalar: () => void;
}

/** Instala o IndexedDB de mentira no `indexedDB` global (vi.stubGlobal). */
export function instalarIndexedDbFalso(): IndexedDbFalso {
  const bancos = new Map<string, Map<string, Loja>>();
  const escritas: { durability?: string }[] = [];
  let falha: FalhaIndexedDb = null;
  let preso = false;
  let presos: (() => void)[] = [];
  let puts = 0;
  let aberturas = 0;
  let leituras = 0;
  let abortadas = 0;

  const depois = (fn: () => void) => {
    if (preso) presos.push(fn);
    else void Promise.resolve().then(fn);
  };

  function banco(lojas: Map<string, Loja>) {
    return {
      objectStoreNames: { contains: (nome: string) => lojas.has(nome) },
      createObjectStore: (nome: string) => {
        lojas.set(nome, new Map());
      },
      transaction(nome: string, modo?: string, opcoes?: { durability?: string }) {
        const loja = lojas.get(nome);
        if (!loja) throw new Error("NotFoundError");
        if (modo === "readwrite") escritas.push({ ...opcoes });
        else leituras++;
        let pendentes = 0;
        let terminada = false;
        const tx = {
          oncomplete: null as ((ev: unknown) => void) | null,
          onerror: null as ((ev: unknown) => void) | null,
          onabort: null as ((ev: unknown) => void) | null,
          objectStore: () => ({ get, put }),
          abort() {
            if (terminada) return;
            terminada = true;
            abortadas++;
            depois(() => tx.onabort?.({}));
          },
        };
        // a transação termina sozinha quando nenhum pedido sobra depois dos retornos
        const talvezTerminar = () =>
          depois(() => {
            if (pendentes > 0 || terminada) return;
            terminada = true;
            tx.oncomplete?.({});
          });
        const executar = (fn: (p: PedidoFalso) => void) => {
          const p = pedido();
          pendentes++;
          depois(() => {
            fn(p);
            pendentes--;
            talvezTerminar();
          });
          return p;
        };
        function get(chave: string) {
          return executar((p) => {
            if (falha === "nao_responde") {
              pendentes++; // nunca termina
              return;
            }
            if (falha === "erro") {
              p.error = new Error("falha de leitura");
              p.onerror?.({});
              return;
            }
            p.result = structuredClone(loja!.get(chave));
            p.onsuccess?.({});
          });
        }
        function put(valor: unknown, chave: string) {
          if (modo !== "readwrite") throw new Error("ReadOnlyError");
          return executar((p) => {
            loja!.set(chave, structuredClone(valor));
            puts++;
            p.onsuccess?.({});
          });
        }
        talvezTerminar();
        return tx;
      },
      close() {},
      onversionchange: null,
      onclose: null,
    };
  }

  const fabrica = {
    open(nome: string) {
      aberturas++;
      if (falha === "lanca") throw new Error("SecurityError");
      const p: PedidoFalso = { ...pedido(), onupgradeneeded: null, onblocked: null };
      depois(() => {
        if (falha === "abrir_nao_responde") return;
        if (falha === "erro") {
          p.error = new Error("falha ao abrir");
          p.onerror?.({});
          return;
        }
        let lojas = bancos.get(nome);
        const novo = !lojas;
        if (!lojas) {
          lojas = new Map();
          bancos.set(nome, lojas);
        }
        p.result = banco(lojas);
        if (novo) p.onupgradeneeded?.({});
        p.onsuccess?.({});
      });
      return p;
    },
  };
  vi.stubGlobal("indexedDB", fabrica);

  return {
    bancos,
    escritas,
    registro: (chave) => bancos.get("nina-onboarding")?.get("copias")?.get(chave),
    gravacoes: () => puts,
    contagem: () => ({ aberturas, leituras, abortadas }),
    falhar: (modo) => {
      falha = modo;
    },
    segurar: () => {
      preso = true;
    },
    soltar: () => {
      preso = false;
      const fila = presos;
      presos = [];
      for (const fn of fila) void Promise.resolve().then(fn);
    },
    limpar: () => {
      for (const lojas of bancos.values()) for (const loja of lojas.values()) loja.clear();
      escritas.length = 0;
      presos = [];
      preso = false;
      puts = 0;
      aberturas = 0;
      leituras = 0;
      abortadas = 0;
    },
    reinstalar: () => vi.stubGlobal("indexedDB", fabrica),
  };
}
