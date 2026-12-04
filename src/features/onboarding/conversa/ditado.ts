// A resposta falada da conversa do onboarding (o microfone da caixa): o miolo é o ditado comum
// (src/components/ditado/ditado.ts), e o texto vai para o fim da caixa, sem enviar (EtapaConversa).
// Aqui fica só o que é do onboarding: as mensagens de erro, que falam de "resposta" e do admin (só o
// admin faz o onboarding).
import { textoErroDitado as textoErroComum, type ErroDitado } from "@/components/ditado/ditado";

export * from "@/components/ditado/ditado";

/** O que a conversa diz quando o ditado não deu texto: o que houve e o que fazer. */
export function textoErroDitado(erro: ErroDitado): string {
  switch (erro) {
    case "permissao":
      return "O navegador não deixou usar o microfone. Libere o microfone para este site (no cadeado, ao lado do endereço) e tente de novo, ou escreva a resposta.";
    case "sem_microfone":
      return "Nenhum microfone encontrado neste aparelho. Escreva a resposta.";
    case "microfone":
      return "Não deu para usar o microfone agora. Tente de novo ou escreva a resposta.";
    case "gravador":
      return "Este navegador não conseguiu gravar o áudio. Escreva a resposta.";
    case "interrompida":
      return "A gravação foi interrompida (o microfone parou de responder). O áudio foi descartado: grave de novo ou escreva a resposta.";
    case "vazio":
      return "A gravação ficou vazia. Tente gravar de novo.";
    case "curto":
      return "A gravação ficou curta demais. Aperte o microfone, fale a resposta e aperte de novo para terminar.";
    case "outra_pergunta":
      return "A resposta falada era da pergunta anterior e não entrou na caixa.";
    case "sem_acesso":
      return "Só o admin da empresa pode responder falando. Escreva a resposta.";
    case "sem_chave":
      return "Nenhuma chave desta Nina transcreve áudio. Escreva a resposta.";
    case "fora_do_lovable":
      // sem chave que transcreva, quem ouve é a IA do Lovable, que só existe dentro do Lovable
      return "Sem uma chave que transcreva, quem ouve o áudio é a IA do Lovable, que só funciona dentro do Lovable: na prévia ou no site publicado. Aqui, escreva a resposta.";
    case "grande":
      return "O áudio ficou grande demais (o limite é de 2 minutos de fala). Grave uma resposta mais curta ou escreva.";
    case "formato":
      return "O áudio veio num formato que a transcrição não aceita. Escreva a resposta.";
    case "chave_recusada":
      return "O provedor recusou a chave que transcreve o áudio. Escreva a resposta e, depois, confira a chave em Configuração.";
    case "sem_credito":
      return "A conta que transcreve o áudio está sem crédito (pela IA do Lovable, os créditos do workspace acabaram). Escreva a resposta, ou recarregue e tente de novo.";
    case "falha":
      return "Não deu para transcrever agora. Tente de novo ou escreva a resposta.";
    default:
      // rede, ocupado, nao_entendi e demorou: o texto comum já serve
      return textoErroComum(erro);
  }
}
