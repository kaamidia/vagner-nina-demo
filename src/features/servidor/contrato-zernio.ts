// O contrato da escolha do número da Zernio entre o servidor e a tela (spec,
// 4.12 e 4.13). Só tipos, e só do site: conexao.ts entra nos pacotes da edge, e qualquer texto novo
// nele (até um tipo ou um comentário) muda os nomes curtos que o minificador escolhe no pacote do
// nina-worker. Por isso o que é novo na escolha mora aqui, e o ContaZernio e o ErroConexao de lá
// ficam como estão: a conta da escolha é um ContaZernio com mais campos, e os dois códigos novos
// só a Zernio dá (conexao-zernio.ts).

import type { ContaZernio, ResultadoConexao } from "./conexao";

/** O estado de um número na escolha. Só o "conectado" pode ser escolhido. */
export type EstadoContaZernio = "conectado" | "desconectado" | "bloqueado" | "fora_do_plano";

/** Por que o número está desconectado na Zernio (o motivo da linha desabilitada). */
export type MotivoDesconexaoZernio = "reconectar" | "desligado" | "desativado";

/**
 * Um número de WhatsApp da chave da Zernio, como a escolha mostra (nunca a credencial). Os textos
 * vêm de fora e passam pela blindagem aninhada (blindagem.ts) antes de sair do servidor.
 */
export type ContaZernioEscolha = ContaZernio & {
  /** o perfil da Zernio do número; sem perfil na lista, ausente */
  perfil?: { id: string; nome?: string };
  /** os ids da Meta do número (metadata da Zernio), quando vêm */
  phoneNumberId?: string;
  wabaId?: string;
  estado: EstadoContaZernio;
  /** só no desconectado */
  motivo?: MotivoDesconexaoZernio;
  /** conectado, mas com uma restrição parcial da Meta: pode ser escolhido, com o aviso */
  restrito?: true;
  /**
   * sim: outro webhook da Nina, de outra instalação, recebe este número (pode estar em outra Nina);
   * nao_conferido: não deu para ler os webhooks da chave. Ausente: conferido, nenhuma outra Nina.
   */
  outraNina?: "sim" | "nao_conferido";
};

/**
 * As recusas que só a Zernio dá (F18 e F17): o envio do número bloqueado na Meta, e o perfil dele
 * acima do plano. O número não pode ser escolhido.
 */
export type ErroSoZernio = "numero_bloqueado" | "fora_do_plano";
export type FalhaSoZernio = { ok: false; erro: ErroSoZernio; campo?: string; mensagem: string };

/** A escolha (escolher_conta) com os números do contrato novo. */
export type EscolhaZernio = {
  ok: false;
  erro: "escolher_conta";
  campo?: never;
  mensagem: string;
  contas: ContaZernioEscolha[];
};

/**
 * O resultado da validação como o site o lê: o de conexao.ts, mais as recusas da Zernio. O
 * validarConexaoLogica declara o tipo de conexao.ts; quem chama no site o lê como este (o de lá cabe
 * aqui sem conversão).
 */
export type ResultadoConexaoSite = ResultadoConexao | FalhaSoZernio | EscolhaZernio;

/**
 * As opções da validação da Zernio, além das de conexao.ts. Sem accountId (a lista da escolha):
 * o que diz quais webhooks da Nina são desta instalação, para o selo "Pode estar em outra Nina"
 * (F9). ref: o ref do Supabase desta cópia (o endereço da edge); conexoesProprias: os ids das
 * conexões desta cópia (o caminho antigo do site, de qualquer host), lidos só quando aparece um
 * webhook nesse caminho; null = não deu para ler. Ausente = os webhooks não são lidos, e cada
 * número sai "nao_conferido".
 */
export type OpcoesZernio = {
  zernio?: {
    ref: string | null;
    conexoesProprias: () => Promise<readonly string[] | null>;
  };
};
