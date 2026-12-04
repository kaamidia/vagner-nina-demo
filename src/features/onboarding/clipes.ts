/**
 * Os clipes curtos do "Ver onde achar": a tela do provedor, gravada sem som, mostrando onde fica a
 * chave que o campo pede. O link aparece perto do campo (no onboarding e na troca da Configuração)
 * só quando o clipe daquele provedor está aqui; sem ele, o campo fica como sempre foi.
 *
 * Um id é um vídeo. O provedor pode ter mais de um: cada campo do gateway aponta o dele (`clipe` em
 * src/features/onboarding/lista/dados.ts), o webhook tem o seu (`clipeWebhook`) e a pergunta de antes
 * dos campos também (`preparo`, o "Ainda não tem o app?" da Meta). Dois campos mostrados no mesmo
 * vídeo apontam o mesmo id (os dois IDs da Meta; o endereço e a chave da Evolution).
 *
 * Cada entrada entra junto com os arquivos dela, no mesmo commit:
 * - `public/clipes/<id>.mp4`: MP4 sem som, faststart (o `moov` antes do `mdat`), até 3 MB (a janela só
 *   carrega o vídeo quando abre, então o peso não pesa na tela);
 * - `public/clipes/<id>.jpg`: a capa, mostrada enquanto o vídeo carrega.
 * `video` e `cartaz` levam `?v=<gravadoEm>`: um clipe regravado troca a data, e o navegador não
 * mostra o antigo do cache. O vídeo é H.264 (toca em todo navegador), por exemplo
 * `ffmpeg -i gravacao.mov -an -c:v libx264 -crf 28 -pix_fmt yuv420p -movflags +faststart <id>.mp4`.
 *
 * Antes de pôr a entrada: olhe os quadros e a capa (nenhuma chave de verdade, nenhum dado pessoal) e
 * rode `npx vitest run src/test/cl2-clipes-catalogo.test.tsx`, que confere os arquivos e, onde há
 * ffmpeg, decodifica o vídeo inteiro. A `descricao` são os passos em texto que a janela mostra.
 */

/**
 * Os clipes possíveis: o do provedor (o id do motor, do transcritor, da voz ou do gateway) ou um
 * nome próprio, quando o provedor tem mais de um (os da Meta, os da Zernio, o `evolution-contratar`). Um id novo
 * também ganha o texto dele em TEXTO_CLIPE.
 */
export type IdClipe =
  | "openai"
  | "anthropic"
  | "openrouter"
  | "groq"
  | "elevenlabs"
  | "zernio"
  | "zernio-numero"
  | "zernio-coexistencia"
  | "zernio-outro-provedor"
  | "zapi"
  | "evolution"
  | "evolution-contratar"
  | "meta-app"
  | "meta-ids"
  | "meta-token"
  | "meta-segredo"
  | "meta-webhook";

export interface ClipeOnboarding {
  id: IdClipe;
  /** `/clipes/<id>.mp4?v=<gravadoEm>` */
  video: string;
  /** `/clipes/<id>.jpg?v=<gravadoEm>` */
  cartaz: string;
  /** O que o vídeo mostra, passo a passo, em texto: é o nome do vídeo para o leitor de tela. */
  descricao: string;
  /** O dia da gravação (AAAA-MM-DD). */
  gravadoEm: string;
}

/**
 * O catálogo. Exemplo de entrada:
 *
 *   {
 *     id: "zernio",
 *     video: "/clipes/zernio.mp4?v=2026-12-01",
 *     cartaz: "/clipes/zernio.jpg?v=2026-12-01",
 *     descricao: "No painel da Zernio, o clique em ... e a chave copiada.",
 *     gravadoEm: "2026-12-01",
 *   },
 */
export const CLIPES_ONBOARDING: readonly ClipeOnboarding[] = [
  {
    id: "openai",
    video: "/clipes/openai.mp4?v=2026-12-01",
    cartaz: "/clipes/openai.jpg?v=2026-12-01",
    descricao:
      "Na OpenAI (platform.openai.com), abra API Keys no menu da esquerda e clique em Create new secret key. Dê um nome à chave (por exemplo, Nina), escolha a validade Nunca e deixe as permissões em All. Clique em Create secret key, depois em Copy, e cole a chave aqui: ela só aparece essa vez. Feche com Done. Conta nova também precisa de créditos, porque a API é pré-paga e, sem crédito, a Nina não responde: abra Settings no menu da esquerda, Organization settings no alto à direita e Billing, clique em Buy credits, ponha o valor (o mínimo é US$ 5, que já basta para começar), escolha o cartão e clique em Continue.",
    gravadoEm: "2026-12-01",
  },
  {
    id: "anthropic",
    video: "/clipes/anthropic.mp4?v=2026-12-02",
    cartaz: "/clipes/anthropic.jpg?v=2026-12-02",
    descricao:
      "Na Anthropic (platform.claude.com), abra Chaves no menu da esquerda e clique em Criar chave. Escolha Em outro lugar, dê um nome à chave (por exemplo, Nina), escolha a validade Nunca, para a Nina não parar (o aviso amarelo lembra que a chave não vence: guarde-a só na Nina) e deixe o espaço de trabalho padrão. Clique em Criar chave, depois em Copiar chave, e cole a chave aqui: ela só aparece essa vez. Feche com Concluído. Conta nova também precisa de créditos, porque a API é pré-paga e, sem crédito, a Nina não responde: clique em Claude Console para voltar ao Painel, clique em Adicionar saldo e em Outro, ponha o valor (o mínimo é US$ 5, que já basta para começar), escolha o cartão e clique em Comprar.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "openrouter",
    video: "/clipes/openrouter.mp4?v=2026-12-02",
    cartaz: "/clipes/openrouter.jpg?v=2026-12-02",
    descricao:
      "Na OpenRouter (openrouter.ai), clique em Get API key e depois em New key. Dê um nome à chave (por exemplo, Nina) e escolha Expiration: No expiration, para a Nina não parar. Em Credit limit, deixe No limit ou ponha um teto mensal que caiba no seu orçamento; se o teto acabar, a Nina para de responder. O aviso amarelo lembra que essa chave pode gastar o seu saldo: guarde-a só na Nina, nunca em público. Clique em Create, copie a chave e cole aqui: ela só aparece essa vez. Feche a janela no X. Conta nova também precisa de créditos, porque a OpenRouter é pré-paga e, sem crédito, a Nina não responde: clique em Account, depois em Credits e em Add credits, ponha o valor (o mínimo é US$ 5, que já basta para começar), escolha o cartão e clique em Purchase.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "groq",
    video: "/clipes/groq.mp4?v=2026-12-02",
    cartaz: "/clipes/groq.jpg?v=2026-12-02",
    descricao:
      "Na Groq (console.groq.com), abra API Keys e clique em Create API Key. Dê um nome à chave (por exemplo, Nina), deixe a validade em No expiration, marque Confirme que é humano e clique no botão de criar que aparece. Copie a chave e cole aqui: ela só aparece essa vez. Não precisa pôr crédito: o plano Free da Groq basta para começar.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "elevenlabs",
    video: "/clipes/elevenlabs.mp4?v=2026-12-02",
    cartaz: "/clipes/elevenlabs.jpg?v=2026-12-02",
    descricao:
      "Na ElevenLabs (elevenlabs.io), abra Desenvolvedores no pé do menu da esquerda, a aba Chaves de API e clique em Criar chave. Dê o nome Nina e ligue os acessos que a Nina usa: Text to Speech em Acesso, Fala para Texto em Acesso, Vozes em Ler e Usuário em Acesso. Se for usar ligações pelo WhatsApp, marque também Webhooks em Acesso e ElevenAgents em Escrita. Clique em Criar chave e depois em Copiar para a Área de Transferência, e cole a chave aqui: ela só aparece essa vez. Conta nova não vem com voz: abra Vozes no menu da esquerda, busque \"português\", clique no + da voz que quiser e confira a voz em Minhas Vozes. Voz da biblioteca não funciona pela API no plano grátis; o plano pago mais barato, o Starter, custa US$ 6 por mês.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "zernio",
    video: "/clipes/zernio.mp4?v=2026-12-01",
    cartaz: "/clipes/zernio.jpg?v=2026-12-01",
    descricao:
      "O seu WhatsApp precisa estar conectado na Zernio: os números conectados aparecem em WhatsApp, e o botão Connect WhatsApp conecta um novo. Para a chave, volte ao menu principal, abra API Keys e clique em Create key. Dê um nome (por exemplo, Nina) e deixe Read and write e All profiles, que fazem a chave valer para todos os seus números. Clique em Create key, copie a chave e cole aqui: ela só aparece essa vez. Com a chave colada, a Nina lista os números de cada perfil, e você escolhe o seu.",
    gravadoEm: "2026-12-01",
  },
  {
    id: "zernio-numero",
    video: "/clipes/zernio-numero.mp4?v=2026-12-02",
    cartaz: "/clipes/zernio-numero.jpg?v=2026-12-02",
    descricao:
      "Use este caminho se o número não está em nenhum app de WhatsApp (se está no WhatsApp Business, use a coexistência). Na Zernio, abra WhatsApp e clique em Connect WhatsApp. Escolha Use my own number, depois It's with another provider or on the API (vale também para número novo) e clique em Next. Assista ao vídeo, marque a caixa e clique em Continue to WhatsApp setup. Na janela da Meta, entre com o Facebook que administra a empresa e clique em Continue. Mantenha Enter a new phone number, escolha Brazil (+55) no campo do país, digite o seu número, deixe Text message e clique em Next: a Meta manda um código por SMS. Depois do código, escolha o portfólio da empresa e a conta do WhatsApp e confirme. Por fim, ponha a forma de pagamento: no Meta Business, abra Settings › Billing & payments, a aba Messaging accounts, e clique em Add payment method na linha da conta do seu WhatsApp.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "zernio-coexistencia",
    video: "/clipes/zernio-coexistencia.mp4?v=2026-12-02",
    cartaz: "/clipes/zernio-coexistencia.jpg?v=2026-12-02",
    descricao:
      "Para o número que já está no app WhatsApp Business: ele continua funcionando no celular. O WhatsApp comum não serve; passe o número para o Business antes. Na Zernio, abra WhatsApp, clique em Connect WhatsApp, escolha Use my own number, depois I chat from the WhatsApp Business app, e clique em Next. Assista ao vídeo, marque a caixa e clique em Continue to WhatsApp setup. Na janela da Meta, entre com o Facebook e clique em Continue, digite o número no campo sem abrir a lista e confira os dados da empresa. Aparece um QR code: no celular, abra no WhatsApp Business a conversa do Facebook Business e toque em Connect (sem a conversa: Configurações › Conta › Business Platform). Escolha se leva o histórico, escaneie o QR (ou use o código de acesso) e confirme os dados da conta. Por fim, no Meta Business, abra Billing & payments, a aba Messaging accounts, e clique em Add payment method na linha da conta do seu WhatsApp.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "zernio-outro-provedor",
    video: "/clipes/zernio-outro-provedor.mp4?v=2026-12-02",
    cartaz: "/clipes/zernio-outro-provedor.jpg?v=2026-12-02",
    descricao:
      "Para quem já usa a API do WhatsApp em outro lugar (Twilio, 360dialog ou a própria Meta). Na Zernio, abra WhatsApp, clique em Connect WhatsApp, escolha Use my own number, depois It's with another provider or on the API, e clique em Next. Assista ao vídeo, marque a caixa e clique em Continue to WhatsApp setup. Na janela da Meta, entre com o Facebook que administra a empresa, escolha o portfólio e a conta do WhatsApp que já têm o número, e revise e aprove o Social Media Connector (é a Zernio). A Meta conecta a conta e você volta à Zernio: clique em Finish. Confira se a conta já tem forma de pagamento no Billing & payments da Meta.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "evolution-contratar",
    video: "/clipes/evolution-contratar.mp4?v=2026-12-01",
    cartaz: "/clipes/evolution-contratar.jpg?v=2026-12-01",
    descricao:
      "Na Cloudfy (cloudfy.space), crie sua conta e entre: ela abre na tela Escolha sua infra. A Evolution é o servidor que liga a Nina ao WhatsApp pelo QR code, e a Cloudfy deixa ele pronto. Clique em Mensal e escolha o plano Starter: ele já traz a WhatsApp API (Evolution), que é o que a Nina usa. O limite de 3 workflows é do n8n, que a Nina não usa. O preço aparece em dólar (US$ 9 por mês), mas a cobrança sai em reais. Clique em Escolher infra no Starter. Na tela de serviços, deixe marcada a Evolution API no Conector WhatsApp (ela já vem marcada; não troque pelo WAHA) e clique em Próximo. Na página de pagamento aparece o Cloud Starter Mensal em reais (R$ 49,90 por mês na gravação). Preencha seu nome e CPF ou CNPJ, depois o número do cartão, a validade e o código de segurança. O nome do titular e o documento já vêm preenchidos com os seus dados: troque se o cartão for de outra pessoa. Clique em Assinar. A cobrança se repete todo mês, até você cancelar.",
    gravadoEm: "2026-12-01",
  },
  {
    id: "evolution",
    video: "/clipes/evolution.mp4?v=2026-12-02",
    cartaz: "/clipes/evolution.jpg?v=2026-12-02",
    descricao:
      "Na Cloudfy (cloudfy.space), entre na sua conta: ela abre na Visão geral da sua infra. Na lista de aplicações, clique na seta da Evolution API. Na janela que abre, clique na aba Admin e confira que o Status está Executando: o servidor precisa ficar sempre no ar. Em URL de Conexão, clique em Copiar e cole em URL do servidor, aqui na Nina: o botão já copia com o https://. Em Chave do Evolution, clique em Copiar e cole em Chave de API. Guarde essa chave como uma senha. Deixe o nome da instância vazio: a Nina usa a instância “nina” e cria se ela não existir.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "meta-app",
    video: "/clipes/meta-app.mp4?v=2026-12-02",
    cartaz: "/clipes/meta-app.jpg?v=2026-12-02",
    descricao:
      "Em developers.facebook.com, abra Meus apps e clique em Criar aplicativo. Dê um nome ao app, como Nina, e clique em Avançar. Marque Conectar-se com clientes pelo WhatsApp e avance. Escolha o portfólio da sua empresa, o mesmo do seu número de WhatsApp, e avance. A verificação da empresa e a análise do app ficam para depois: avance e clique em Criar aplicativo. Se você já tem um app com o WhatsApp, pule este passo.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "meta-ids",
    video: "/clipes/meta-ids.mp4?v=2026-12-02",
    cartaz: "/clipes/meta-ids.jpg?v=2026-12-02",
    descricao:
      "No painel do app, abra o caso de uso do WhatsApp e clique em Configuração da API. Em De, escolha o seu número. Se a lista for longa, procure pelo nome ou pelo número. Copie a Identificação do número de telefone e cole na Nina, no campo Phone Number ID. Volte à Meta, copie a Identificação da conta de mensagens e cole no campo ID da conta do WhatsApp Business. No vídeo aparece o número de teste que a Meta dá a todo app novo; na Nina, use o seu número de verdade.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "meta-token",
    video: "/clipes/meta-token.mp4?v=2026-12-02",
    cartaz: "/clipes/meta-token.jpg?v=2026-12-02",
    descricao:
      "Nas Configurações do negócio, abra Usuários do sistema e clique no seu usuário. Se ainda não tiver um, crie em Adicionar, com acesso de Admin. Confira se o seu app e a conta do WhatsApp aparecem com Acesso total. Se faltar algum, adicione pelos três pontos, em Atribuir ativos. Atualize a página e clique em Gerar token. Escolha o seu app e avance. Em Expiração do token, marque Nunca: é isso que deixa o token permanente. Avance, confira as permissões whatsapp_business_messaging e whatsapp_business_management e clique em Gerar token. Se a Meta pedir a aprovação de outro admin do portfólio, espere ele aprovar. Quando o token aparecer, copie e cole na Nina antes de fechar a janela: ele só aparece uma vez.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "meta-segredo",
    video: "/clipes/meta-segredo.mp4?v=2026-12-02",
    cartaz: "/clipes/meta-segredo.jpg?v=2026-12-02",
    descricao:
      "No menu do app, em Configurações do app, clique em Básico. Em Chave Secreta do Aplicativo, clique em Mostrar. A Meta pede a sua senha do Facebook: digite e clique em Confirmar, e depois em Confirmar mais uma vez. A chave aparece no campo: copie e cole na Nina, no campo App Secret. Não clique em Redefinir, o botão que aparece no lugar do Mostrar, porque a chave antiga para de valer.",
    gravadoEm: "2026-12-02",
  },
  {
    id: "meta-webhook",
    video: "/clipes/meta-webhook.mp4?v=2026-12-02",
    cartaz: "/clipes/meta-webhook.jpg?v=2026-12-02",
    descricao:
      "Depois de clicar em Conectar, a Nina mostra o endereço do webhook e o verify token. No caso de uso do WhatsApp, clique em Configuração. Cole o endereço em URL de callback e o verify token em Verificar token, e clique em Verificar e salvar: a Meta testa o endereço na hora. Em Campos do webhook, confira se a linha messages está como Assinado. Se não estiver, ligue: sem isso, as mensagens não chegam à Nina. Para receber mensagens reais, publique o app da Meta (modo Live).",
    gravadoEm: "2026-12-02",
  },
];

/**
 * O texto do link e da janela de cada clipe. `titulo` é o título da janela do vídeo. O link diz
 * "Ver onde achar" e o `assunto` completa o nome dele para o leitor de tela ("Ver onde achar a chave
 * da OpenAI"). O clipe que não mostra onde achar um valor troca o texto do link pela `chamada`: ela
 * aparece inteira, e o `assunto`, quando há, ainda completa o nome ("Ver onde colar" + "o webhook no
 * app da Meta"). Sem `assunto`, a `chamada` já diz tudo ("Ver como contratar na Cloudfy").
 */
export type TextoClipe =
  | { titulo: string; assunto: string; chamada?: string }
  | { titulo: string; chamada: string; assunto?: undefined };

export const TEXTO_CLIPE: Readonly<Record<IdClipe, TextoClipe>> = {
  openai: { titulo: "Onde criar a chave da OpenAI e pôr créditos", assunto: "a chave da OpenAI" },
  anthropic: { titulo: "Onde criar a chave da Anthropic e pôr créditos", assunto: "a chave da Anthropic" },
  openrouter: { titulo: "Onde criar a chave da OpenRouter e pôr créditos", assunto: "a chave da OpenRouter" },
  groq: { titulo: "Onde criar a chave da Groq", assunto: "a chave da Groq" },
  elevenlabs: {
    titulo: "Onde criar a chave da ElevenLabs e pôr uma voz",
    assunto: "a chave da ElevenLabs",
  },
  zernio: { titulo: "Onde achar a chave da Zernio", assunto: "a chave da Zernio" },
  // os 3 de quem ainda não conectou o número na Zernio (o preparo da Zernio, em dados.ts): a chamada é
  // curta, porque os três dividem a linha da pergunta, e o assunto completa o nome para o leitor de tela
  "zernio-numero": {
    titulo: "Como conectar o seu número na Zernio pela API oficial",
    chamada: "Número fora do WhatsApp",
    assunto: "(como conectar o seu número na Zernio)",
  },
  "zernio-coexistencia": {
    titulo: "Como conectar o número do WhatsApp Business na Zernio (coexistência)",
    chamada: "Número no WhatsApp Business",
    assunto: "(como conectar na Zernio sem tirar o número do app)",
  },
  "zernio-outro-provedor": {
    titulo: "Como trazer para a Zernio a conta que já está em outro provedor",
    chamada: "Vindo de outro provedor",
    assunto: "(como trazer a conta para a Zernio)",
  },
  zapi: {
    titulo: "Onde achar o ID, o token e o Client-Token da Z-API",
    assunto: "o ID, o token e o Client-Token da Z-API",
  },
  evolution: {
    titulo: "Onde achar o endereço do servidor e a chave da Evolution",
    assunto: "o endereço do servidor e a chave da Evolution",
  },
  "evolution-contratar": { titulo: "Como contratar a Evolution API na Cloudfy", chamada: "Ver como contratar na Cloudfy" },
  "meta-app": { titulo: "Como criar o app na Meta", chamada: "Ver como criar", assunto: "o app na Meta" },
  "meta-ids": {
    titulo: "Onde achar os IDs do número e da conta na Meta",
    assunto: "os IDs do número e da conta",
  },
  "meta-token": {
    titulo: "Como gerar o token permanente da Meta",
    assunto: "o token permanente da Meta",
  },
  "meta-segredo": { titulo: "Onde achar a Chave Secreta do app da Meta", assunto: "a Chave Secreta do app" },
  "meta-webhook": {
    titulo: "Como configurar o webhook na Meta",
    chamada: "Ver onde colar",
    assunto: "o webhook na Meta",
  },
};

/** O nome do link de um clipe, como o leitor de tela lê: a chamada (ou "Ver onde achar") e o assunto. */
export function nomeDoLink(id: IdClipe): string {
  const { chamada, assunto } = TEXTO_CLIPE[id];
  return [chamada ?? "Ver onde achar", assunto].filter(Boolean).join(" ");
}

/**
 * O clipe de um id (o do provedor, ou o próprio do clipe), ou `null` quando ele não tem clipe no
 * catálogo. `catalogo` é só para os testes.
 */
export function clipeDe(
  id: string | null | undefined,
  catalogo: readonly ClipeOnboarding[] = CLIPES_ONBOARDING,
): ClipeOnboarding | null {
  if (!id) return null;
  return catalogo.find((c) => c.id === id) ?? null;
}
