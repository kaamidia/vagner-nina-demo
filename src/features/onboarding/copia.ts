import { gravarCopiaDuravel, ouvirCarimbosDoEspelho, type RegistroDuravel } from "./copiaDuravel";

/**
 * A cópia do progresso do onboarding no navegador (localStorage), uma por conta: a chave leva o id do
 * usuário da sessão (`nina:onboarding:copia:v2:<id>`). Quem lê e grava é o estado do onboarding
 * (estado.ts), sempre com a conta da página; uma conta nunca lê nem apaga a cópia de outra. Aqui só se
 * guarda o texto: o que entra já passou pela lista branca do estado (nunca chave nem segredo).
 *
 * Cada gravação leva um carimbo (`copiaEm`, em ms) e vai também para o espelho durável no IndexedDB
 * (copiaDuravel.ts): o localStorage só chega ao disco depois de um tempo, e o navegador encerrado à
 * força nesse meio-tempo voltava com a cópia antiga. Apagar tira a cópia do localStorage, deixa ao
 * lado dela a marca de apagada com o carimbo (`nina:onboarding:copia-apagada:v2:<id>`, que toda aba
 * vê na hora) e grava no espelho a mesma marca. A aba sem estado fica com o mais novo dos três
 * (escolherCopia). Os carimbos só crescem: cada um passa os que já estão no localStorage da conta.
 *
 * Sem `window` (o servidor) ou com o localStorage bloqueado (modo privado, cota cheia), nada é lido nem
 * gravado no localStorage, e nada lança: vale o espelho, se houver, ou só o estado da aba.
 */
export const PREFIXO_COPIA_NAVEGADOR = "nina:onboarding:copia:v2:";
/** A marca de apagada da cópia de cada conta, com o carimbo de quando foi apagada. */
export const PREFIXO_COPIA_APAGADA = "nina:onboarding:copia-apagada:v2:";

/** O campo do carimbo no texto da cópia. O estado não o lê (sanearEstado só copia a lista branca). */
export const CAMPO_CARIMBO_COPIA = "copiaEm";
/** A chave da cópia da conta `conta` no localStorage. */
export function chaveDaCopia(conta: string): string {
  return PREFIXO_COPIA_NAVEGADOR + conta;
}

/** A chave da marca de apagada da cópia da conta `conta` no localStorage. */
export function chaveDaCopiaApagada(conta: string): string {
  return PREFIXO_COPIA_APAGADA + conta;
}

function navegador(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function ler(chave: string): string | null {
  try {
    return navegador()?.getItem(chave) ?? null;
  } catch {
    return null;
  }
}

/** O carimbo do texto de uma cópia; null sem carimbo (a cópia gravada antes do espelho) ou ilegível. */
export function carimboDaCopia(bruto: string | null): number | null {
  if (bruto === null) return null;
  try {
    const valor = (JSON.parse(bruto) as Record<string, unknown> | null)?.[CAMPO_CARIMBO_COPIA];
    return typeof valor === "number" && Number.isFinite(valor) ? valor : null;
  } catch {
    return null;
  }
}

/** O carimbo da marca de apagada da conta no localStorage; 0 sem marca. */
export function carimboDaCopiaApagada(conta: string): number {
  const valor = Number(ler(chaveDaCopiaApagada(conta)));
  return Number.isFinite(valor) && valor > 0 ? valor : 0;
}

// o último carimbo desta página, por conta
const ultimoCarimbo = new Map<string, number>();

/**
 * Um carimbo que só cresce, por conta: passa o último desta página, os carimbos lidos no espelho e o
 * da cópia e o da marca de apagada da conta que já estão no localStorage (gravados por qualquer aba).
 * Assim, entre duas abas, a ação que vem depois leva o carimbo maior.
 */
function carimbo(conta: string): number {
  const visto = Math.max(carimboDaCopia(lerCopiaBruta(conta)) ?? 0, carimboDaCopiaApagada(conta));
  const em = Math.max(Date.now(), (ultimoCarimbo.get(conta) ?? 0) + 1, visto + 1);
  ultimoCarimbo.set(conta, em);
  return em;
}

/**
 * A página viu no espelho o carimbo `em` da conta: os próximos carimbos dela para essa conta passam
 * dele (o relógio do aparelho pode ter voltado depois que ele foi gravado).
 */
export function conhecerCarimbo(conta: string, em: number): void {
  if (conta && Number.isFinite(em)) ultimoCarimbo.set(conta, Math.max(ultimoCarimbo.get(conta) ?? 0, em));
}

// todo carimbo lido no espelho (a abertura, as gravações) entra no contador da conta
ouvirCarimbosDoEspelho(conhecerCarimbo);

/** O texto da cópia da conta no localStorage; null sem conta, sem cópia ou sem localStorage. */
export function lerCopiaBruta(conta: string | null | undefined): string | null {
  return conta ? ler(chaveDaCopia(conta)) : null;
}

/**
 * A cópia que vale para a conta (o texto), ou null quando não há cópia ou ela foi apagada. As
 * candidatas são a cópia do localStorage, a marca de apagada do localStorage e o espelho durável
 * (`duravel`, lido antes pela abertura, que também pode ser uma marca de apagada); vale a de carimbo
 * mais novo. No empate, a marca de apagada vence a cópia, e o localStorage vence o espelho (é o mesmo
 * texto).
 *
 * A cópia do localStorage sem carimbo foi gravada pelo código de antes do espelho (na passagem de
 * versão) e conta como a mais velha: sozinha, vale; contra o espelho ou uma marca de apagada, perde.
 * Ela pode ter voltado do disco (o navegador encerrado à força depois da atualização), e o espelho é o
 * que chegou ao disco. O caso contrário (uma aba aberta antes da atualização que respondeu depois do
 * espelho) perde essas respostas só na aba nova; a própria aba antiga continua com elas.
 */
export function escolherCopia(
  conta: string | null | undefined,
  duravel?: RegistroDuravel | null,
): string | null {
  if (!conta) return null;
  const local = lerCopiaBruta(conta);
  // o peso decide o empate: a marca de apagada, depois o localStorage, depois o espelho
  const candidatas: { texto: string | null; em: number; peso: number }[] = [];
  if (local !== null) candidatas.push({ texto: local, em: carimboDaCopia(local) ?? 0, peso: 1 });
  const apagadaEm = carimboDaCopiaApagada(conta);
  if (apagadaEm > 0) candidatas.push({ texto: null, em: apagadaEm, peso: 2 });
  if (duravel) {
    candidatas.push({ texto: duravel.bruto, em: duravel.em, peso: duravel.bruto === null ? 2 : 0 });
  }
  candidatas.sort((a, b) => b.em - a.em || b.peso - a.peso);
  return candidatas[0]?.texto ?? null;
}

/**
 * Grava a cópia da conta (o estado já saneado, em texto JSON de um objeto), com o carimbo, no
 * localStorage e no espelho. A marca de apagada da conta sai (a cópia nova é mais nova que ela).
 * Melhor esforço.
 */
export function gravarCopiaBruta(conta: string, bruto: string): void {
  if (!conta) return;
  const em = carimbo(conta);
  let comCarimbo: string;
  try {
    comCarimbo = JSON.stringify({ ...(JSON.parse(bruto) as object), [CAMPO_CARIMBO_COPIA]: em });
  } catch {
    return;
  }
  try {
    const alvo = navegador();
    alvo?.setItem(chaveDaCopia(conta), comCarimbo);
    alvo?.removeItem(chaveDaCopiaApagada(conta));
  } catch {
    // sem localStorage: vale o espelho, ou só a aba
  }
  gravarCopiaDuravel(conta, { bruto: comCarimbo, em });
}

/**
 * Apaga a cópia da conta (o Sair, o concluir, e o onboarding que o banco diz concluído), e só a dela:
 * sai do localStorage, fica a marca de apagada com o carimbo, e o espelho grava a mesma marca. Sem
 * conta, nada sai. Melhor esforço.
 */
export function apagarCopiaDaConta(conta: string | null | undefined): void {
  if (!conta) return;
  const em = carimbo(conta);
  try {
    const alvo = navegador();
    alvo?.removeItem(chaveDaCopia(conta));
    alvo?.setItem(chaveDaCopiaApagada(conta), String(em));
  } catch {
    // sem localStorage: vale o espelho
  }
  gravarCopiaDuravel(conta, { bruto: null, em });
}
