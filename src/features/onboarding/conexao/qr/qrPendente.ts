// O QR da Evolution que falta ler, do lado do navegador (spec, seção 10). O
// registro mora no banco (tabela qr_pendentes, só pelo servidor), e a tela guarda em memória só o
// que o servidor devolveu. Aqui ficam só duas coisas do Sair:
// - a sobra da seção 9, que guardava o registro no localStorage (nina:qr-evolution:v1): nada mais a
//   lê, e ela sai ao abrir a etapa WhatsApp e no Sair;
// - o apagar do registro no banco antes de encerrar a sessão (sem a sessão, o servidor não sabe de
//   quem é), com teto de 2 s: a falha ou a demora não seguram o Sair (o registro vence em 30 minutos).

/** A leitura retomada que terminou em outra tela, sem a conexão salva (seção 10, decisão 7). */
export const TITULO_SEM_PENDENTE = "Esta leitura do QR code terminou em outra tela.";
export const TEXTO_SEM_PENDENTE =
  "Ela foi concluída ou cancelada em outro aparelho, ou passou de 30 minutos. Para conectar daqui, cole a chave de API e clique em Conectar.";

/** Na tela retomada, o "Desconectar e ler de novo" volta ao formulário com a chave marcada. */
export const MENSAGEM_CHAVE_PARA_DESCONECTAR =
  "Para desconectar este celular, cole a chave de API de novo e clique em Conectar.";

/** A chave do registro da seção 9 no localStorage (só para apagar a sobra). */
export const CHAVE_QR_PENDENTE_ANTIGA = "nina:qr-evolution:v1";

/** Até quanto o Sair espera o apagar do registro no banco. */
export const TETO_APAGAR_NO_SAIR_MS = 2_000;

/**
 * As gravações do registro ainda no ar (de qualquer tela desta aba): o Sair espera por elas antes de
 * apagar, para a gravação que chega depois não fazer o registro voltar (dentro do teto do Sair).
 */
const gravacoesEmCurso = new Set<Promise<unknown>>();

/**
 * Quantos Sair estão em curso nesta aba: do começo do Sair até o fim do signOut, nenhuma gravação
 * nova sai (a validação que termina durante a saída não faz o registro voltar depois do apagar).
 */
let sairEmCurso = 0;

/** As gravações estão paradas (um Sair em curso): a camada de dados não chama o servidor. */
export function gravacoesQrParadas(): boolean {
  return sairEmCurso > 0;
}

/** O fim do Sair (depois do signOut, deu certo ou não): as gravações voltam a sair. */
export function liberarGravacoesQr(): void {
  if (sairEmCurso > 0) sairEmCurso -= 1;
}

/** Acompanha uma gravação do registro até ela responder (a camada de dados chama). */
export function acompanharGravacaoQr<T>(gravacao: Promise<T>): Promise<T> {
  gravacoesEmCurso.add(gravacao);
  const sair = () => {
    gravacoesEmCurso.delete(gravacao);
  };
  gravacao.then(sair, sair);
  return gravacao;
}

/** Apaga a sobra da seção 9 deste navegador (sem localStorage, nada a apagar). */
export function esquecerQrPendenteAntigo(): void {
  try {
    if (typeof window !== "undefined") window.localStorage.removeItem(CHAVE_QR_PENDENTE_ANTIGA);
  } catch {
    // bloqueado: nada a apagar
  }
}

/** Até quanto o Sair espera as gravações ainda no ar (o resto do teto fica para o apagar). */
export const TETO_GRAVACOES_NO_SAIR_MS = 1_500;

/** Espera a promessa até `ms` (a que falha conta como respondida). */
async function ate(promessa: Promise<unknown>, ms: number): Promise<void> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promessa.then(
        () => undefined,
        () => undefined,
      ),
      new Promise<void>((resolver) => {
        relogio = setTimeout(resolver, Math.max(0, ms));
      }),
    ]);
  } finally {
    if (relogio !== undefined) clearTimeout(relogio);
  }
}

/**
 * O Sair clicado: a sobra da seção 9 sai na hora, e o registro do banco (`apagar`) sai antes de a
 * sessão acabar. Antes, as gravações ainda no ar (até TETO_GRAVACOES_NO_SAIR_MS), para a que chega
 * depois não fazer o registro voltar; o apagar sai sempre, mesmo com uma gravação presa. Tudo em no
 * máximo TETO_APAGAR_NO_SAIR_MS. Nunca rejeita. Daqui em diante nenhuma gravação nova sai, até quem
 * chamou chamar o liberarGravacoesQr depois do signOut (sempre: num finally).
 */
export async function apagarQrPendenteAntesDeSair(apagar?: () => Promise<unknown>): Promise<void> {
  esquecerQrPendenteAntigo();
  // daqui até o liberarGravacoesQr (o fim do signOut), nenhuma gravação nova
  sairEmCurso += 1;
  if (!apagar) return;
  const limite = Date.now() + TETO_APAGAR_NO_SAIR_MS;
  if (gravacoesEmCurso.size > 0) await ate(Promise.allSettled([...gravacoesEmCurso]), TETO_GRAVACOES_NO_SAIR_MS);
  await ate(Promise.resolve().then(apagar), limite - Date.now());
}
