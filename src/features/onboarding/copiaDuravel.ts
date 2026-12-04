/**
 * O espelho durável da cópia do progresso do onboarding (copia.ts), no IndexedDB do navegador, um
 * registro por conta (a chave é o id do usuário). Ele existe porque o localStorage não chega ao disco
 * na hora: o Chrome junta as gravações e só as escreve depois de um tempo (até cerca de um minuto).
 * Quando o navegador é encerrado à força nesse meio-tempo (travou, foi morto pelo sistema, um robô
 * de teste reiniciou o Chrome), o localStorage volta numa versão antiga, e a aba nova recomeçava a
 * conversa da pergunta 1. Cada transação do espelho pede gravação estrita (`durability: "strict"`):
 * terminada a transação (milissegundos depois da ação), ela está no disco. O que o navegador perder
 * antes de a transação terminar, ou num corte de energia no meio dela, se perde: é melhor esforço.
 *
 * O registro guarda o texto da cópia (o mesmo do localStorage, já com o carimbo `copiaEm`) e o
 * carimbo; `bruto: null` é a marca de cópia apagada (o Sair, o concluir), para que uma remoção que
 * ainda não chegou ao disco do localStorage não faça a cópia velha voltar. Quem escolhe entre o
 * localStorage e o espelho é o copia.ts (a de carimbo mais novo).
 *
 * As gravações de uma conta passam por uma fila desta página: uma transação por vez, e o que chega
 * enquanto uma está aberta fica só com o mais novo (a rajada de teclas da caixa vira uma gravação). E
 * cada transação lê o registro antes de gravar: um registro mais novo (de outra aba) não é sobrescrito
 * por uma gravação atrasada desta (`substitui`: a ordem é só a dos carimbos, e uma gravação nunca muda
 * de carimbo). O relógio do aparelho que voltou é coberto pela abertura do onboarding, que lê o espelho
 * antes de qualquer ação: o carimbo lido entra no contador, e as ações seguintes passam dele. A
 * transação que não termina em TETO_TRANSACAO_DURAVEL_MS é abortada; a gravação que falhou volta para
 * a fila, e a página tenta de novo (até 3 vezes seguidas).
 *
 * Melhor esforço, como o localStorage: sem `indexedDB` (o servidor, os testes sem ele, navegador que
 * o bloqueia), com erro ou demorando, nada é lido nem gravado, nada lança, e vale o localStorage.
 */

/** Um registro do espelho: o texto da cópia (null = apagada) e quando foi gravado (ms). */
export interface RegistroDuravel {
  bruto: string | null;
  em: number;
}

const BANCO = "nina-onboarding";
const LOJA = "copias";
const VERSAO = 1;

/** Quanto a abertura espera pela leitura do espelho antes de seguir só com o localStorage. */
export const TETO_LEITURA_DURAVEL_MS = 1_000;
/** Quanto se espera o navegador abrir o banco do espelho; passado isso, a página tenta de novo depois. */
export const TETO_ABRIR_DURAVEL_MS = 3_000;
/** Quanto uma transação de gravação pode levar: passado isso, ela é abortada e a fila segue. */
export const TETO_TRANSACAO_DURAVEL_MS = 5_000;
/** Depois de uma gravação que falhou, quanto a fila espera para tentar de novo (até 3 vezes seguidas). */
export const ESPERA_NOVA_TENTATIVA_DURAVEL_MS = 2_000;
const MAX_TENTATIVAS = 3;
// quem quer saber dos carimbos lidos no espelho (o contador do copia.ts: os próximos passam deles)
let ouvinteDeCarimbo: ((conta: string, em: number) => void) | null = null;

/** O copia.ts pede para saber de cada carimbo lido no espelho, para os carimbos seguintes passarem dele. */
export function ouvirCarimbosDoEspelho(ouvinte: (conta: string, em: number) => void): void {
  ouvinteDeCarimbo = ouvinte;
}

function viuCarimbo(conta: string, registro: RegistroDuravel | null): void {
  if (registro) ouvinteDeCarimbo?.(conta, registro.em);
}


function fabrica(): IDBFactory | null {
  try {
    return typeof indexedDB === "undefined" || !indexedDB ? null : indexedDB;
  } catch {
    return null;
  }
}

/** true quando o navegador tem IndexedDB (a abertura só espera a leitura nesse caso). */
export function copiaDuravelDisponivel(): boolean {
  return fabrica() !== null;
}

let conexao: Promise<IDBDatabase | null> | null = null;
// a conexão já aberta (a da promessa acima), para largar quando uma transação nela falha
let aberto: IDBDatabase | null = null;

function fechar(db: IDBDatabase): void {
  try {
    db.close();
  } catch {
    // já fechada
  }
}

/**
 * A conexão com o banco do espelho, aberta uma vez por página; null quando não deu (erro, bloqueio,
 * exceção ou o teto). Sem conexão, a próxima chamada tenta abrir de novo.
 */
function abrir(): Promise<IDBDatabase | null> {
  if (conexao) return conexao;
  const f = fabrica();
  if (!f) return Promise.resolve(null);
  let resolver: (db: IDBDatabase | null) => void = () => {};
  const esta = new Promise<IDBDatabase | null>((r) => {
    resolver = r;
  });
  conexao = esta;
  let feito = false;
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const fim = (db: IDBDatabase | null) => {
    if (feito) {
      // a abertura que chegou depois do teto: ninguém mais a espera
      if (db) fechar(db);
      return;
    }
    feito = true;
    clearTimeout(relogio);
    if (!db && conexao === esta) conexao = null;
    resolver(db);
  };
  relogio = setTimeout(() => fim(null), TETO_ABRIR_DURAVEL_MS);
  try {
    const pedido = f.open(BANCO, VERSAO);
    pedido.onupgradeneeded = () => {
      const db = pedido.result;
      if (!db.objectStoreNames.contains(LOJA)) db.createObjectStore(LOJA);
    };
    pedido.onsuccess = () => {
      const db = pedido.result;
      // outra aba pediu uma versão nova, ou o navegador fechou a conexão: a próxima chamada reabre
      const largar = () => {
        if (conexao === esta) conexao = null;
        if (aberto === db) aberto = null;
        fechar(db);
      };
      db.onversionchange = largar;
      db.onclose = largar;
      if (!feito) aberto = db;
      fim(db);
    };
    pedido.onerror = () => fim(null);
    pedido.onblocked = () => fim(null);
  } catch {
    fim(null);
  }
  return esta;
}

function registroValido(valor: unknown): RegistroDuravel | null {
  if (typeof valor !== "object" || valor === null) return null;
  const { bruto, em } = valor as Record<string, unknown>;
  if (typeof em !== "number" || !Number.isFinite(em)) return null;
  if (bruto !== null && typeof bruto !== "string") return null;
  return { bruto, em };
}

/**
 * `novo` passa por cima de `atual` (o que está no espelho, ou o que espera na fila)? Só se for mais
 * novo pelo carimbo; no empate (duas abas no mesmo milissegundo), a marca de apagada fica. Uma
 * gravação nunca muda de carimbo: a tentativa atrasada de uma ação velha não passa por cima do que
 * veio depois, nem a cópia, nem a marca de apagada.
 */
export function substitui(atual: RegistroDuravel | null, novo: RegistroDuravel): boolean {
  if (!atual) return true;
  if (novo.em !== atual.em) return novo.em > atual.em;
  return atual.bruto !== null;
}

/** A conexão em que uma transação falhou não é mais usada: a próxima gravação abre outra. */
function largarConexao(db: IDBDatabase): void {
  if (aberto !== db) return;
  aberto = null;
  conexao = null;
  fechar(db);
}

/**
 * Uma transação: lê o registro da conta e grava `registro` se ele for o mais novo (`substitui`). Sempre
 * termina, no máximo em TETO_TRANSACAO_DURAVEL_MS (passado isso, aborta). true quando terminou (gravou,
 * ou não precisou porque o espelho já tinha um mais novo); false quando falhou.
 */
function gravarUm(db: IDBDatabase, conta: string, registro: RegistroDuravel): Promise<boolean> {
  return new Promise((terminou) => {
    let feito = false;
    let tx: IDBTransaction | undefined;
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const fim = (ok: boolean) => {
      if (feito) return;
      feito = true;
      clearTimeout(relogio);
      terminou(ok);
    };
    relogio = setTimeout(() => {
      try {
        tx?.abort();
      } catch {
        // já terminada
      }
      fim(false);
    }, TETO_TRANSACAO_DURAVEL_MS);
    try {
      tx = db.transaction(LOJA, "readwrite", { durability: "strict" });
      tx.oncomplete = () => fim(true);
      tx.onerror = () => fim(false);
      tx.onabort = () => fim(false);
      const loja = tx.objectStore(LOJA);
      const pedido = loja.get(conta);
      pedido.onsuccess = () => {
        const atual = registroValido(pedido.result);
        viuCarimbo(conta, atual);
        if (!substitui(atual, registro)) return;
        loja.put({ bruto: registro.bruto, em: registro.em }, conta);
      };
    } catch {
      fim(false);
    }
  });
}

// a fila desta página: o registro mais novo à espera de cada conta, as contas com transação aberta,
// quantas tentativas seguidas falharam e o único temporizador da próxima tentativa de cada conta
const aEspera = new Map<string, RegistroDuravel>();
const gravando = new Set<string>();
const falhas = new Map<string, number>();
const novaTentativa = new Map<string, ReturnType<typeof setTimeout>>();

function cancelarNovaTentativa(conta: string): void {
  const t = novaTentativa.get(conta);
  if (t !== undefined) clearTimeout(t);
  novaTentativa.delete(conta);
}

/** Põe o registro na fila da conta, se nada mais novo já estiver à espera. */
function porNaFila(conta: string, registro: RegistroDuravel): void {
  const antes = aEspera.get(conta);
  if (!antes || substitui(antes, registro)) aEspera.set(conta, registro);
}

async function escoar(conta: string): Promise<void> {
  gravando.add(conta);
  cancelarNovaTentativa(conta);
  let falhou = false;
  try {
    for (let registro = aEspera.get(conta); registro; registro = aEspera.get(conta)) {
      aEspera.delete(conta);
      const db = await abrir();
      const ok = db ? await gravarUm(db, conta, registro) : false;
      if (!ok) {
        // o registro volta para a fila (se nada mais novo chegou) e a conexão que falhou sai
        porNaFila(conta, registro);
        if (db) largarConexao(db);
        falhou = true;
        break;
      }
      falhas.delete(conta);
    }
  } catch {
    falhou = true;
  } finally {
    gravando.delete(conta);
  }
  if (!falhou || !aEspera.has(conta)) {
    if (!falhou) falhas.delete(conta);
    return;
  }
  // tenta de novo daqui a pouco, até 3 vezes seguidas; depois, a próxima gravação da pessoa tenta
  const n = (falhas.get(conta) ?? 0) + 1;
  if (n > MAX_TENTATIVAS) {
    falhas.delete(conta);
    return;
  }
  falhas.set(conta, n);
  cancelarNovaTentativa(conta);
  novaTentativa.set(
    conta,
    setTimeout(() => {
      novaTentativa.delete(conta);
      if (!gravando.has(conta) && aEspera.has(conta)) void escoar(conta);
    }, ESPERA_NOVA_TENTATIVA_DURAVEL_MS),
  );
}

/** Pede a gravação do registro da conta. Não espera; nunca lança. */
export function gravarCopiaDuravel(conta: string, registro: RegistroDuravel): void {
  if (!conta || !copiaDuravelDisponivel()) return;
  porNaFila(conta, registro);
  if (!gravando.has(conta)) void escoar(conta);
}

/**
 * O registro da conta; null sem conta, sem registro, sem IndexedDB, com erro ou passado o teto (a
 * abertura não fica presa esperando o navegador). No teto, a transação de leitura é abortada (uma
 * leitura pendurada seguraria as gravações na mesma loja), e o banco que abre depois do teto não começa
 * leitura nenhuma. O carimbo lido vai para o contador do copia.ts: as ações seguintes da página passam
 * dele, mesmo com o relógio do aparelho voltado.
 */
export function lerCopiaDuravel(
  conta: string | null | undefined,
  tetoMs: number = TETO_LEITURA_DURAVEL_MS,
): Promise<RegistroDuravel | null> {
  if (!conta || !copiaDuravelDisponivel()) return Promise.resolve(null);
  return new Promise((resolver) => {
    let feito = false;
    let tx: IDBTransaction | undefined;
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const fim = (registro: RegistroDuravel | null) => {
      if (feito) return;
      feito = true;
      clearTimeout(relogio);
      viuCarimbo(conta, registro);
      resolver(registro);
    };
    relogio = setTimeout(() => {
      try {
        tx?.abort();
      } catch {
        // já terminada
      }
      fim(null);
    }, tetoMs);
    abrir().then(
      (db) => {
        if (feito) return;
        if (!db) return fim(null);
        try {
          tx = db.transaction(LOJA, "readonly");
          const pedido = tx.objectStore(LOJA).get(conta);
          pedido.onsuccess = () => fim(registroValido(pedido.result));
          pedido.onerror = () => fim(null);
        } catch {
          fim(null);
        }
      },
      () => fim(null),
    );
  });
}

/** Para os testes: esquece a conexão aberta e a fila (o banco falso de cada teste é outro). */
export function esquecerConexaoDuravel(): void {
  conexao = null;
  aberto = null;
  aEspera.clear();
  gravando.clear();
  falhas.clear();
  for (const t of novaTentativa.values()) clearTimeout(t);
  novaTentativa.clear();
}
