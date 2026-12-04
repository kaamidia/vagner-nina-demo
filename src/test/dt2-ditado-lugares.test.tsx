import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProvedorDitado, textoErroDitado, type TranscreverDitado } from "@/components/ditado";
import {
  TEXTO_PEDIDO_PADRAO,
  type ModeloPedidoTela,
  type PedidoDeLigacaoTela,
} from "@/features/mensageria/ligacoes/pedido-permissao";
import { Conversa } from "@/features/plataforma/chat/Conversa";
import { Ficha } from "@/features/plataforma/chat/Ficha";
import { CaixaEscrever } from "@/features/plataforma/comum/CaixaEscrever";
import { Gaveta } from "@/features/plataforma/comum/Gaveta";
import { AbaFicha } from "@/features/plataforma/contatos/AbaFicha";
import { Ensinar } from "@/features/plataforma/contexto/Ensinar";
import { reiniciarContexto } from "@/features/plataforma/contexto/loja";
import { primeiroAlvo, Secao } from "@/features/plataforma/contexto/Secao";
import type { Alvo, GrupoId } from "@/features/plataforma/contexto/tipos";
import type { AcoesLigacoes } from "@/features/plataforma/dados/ligacoes";
import { limparDemoSaida } from "@/features/plataforma/dados/ligarSaida";
import {
  ServidorPedidoLigacaoContexto,
  type ServidorPedidoLigacao,
} from "@/features/plataforma/dados/pedidoLigacao";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { criarClienteFalso } from "@/features/plataforma/dados/testes/clienteFalso";
import {
  criarEstadoInicial,
  idContato,
  idConversa,
  type ChaveIA,
  type EstadoBase,
} from "@/features/plataforma/exemplo";
import { GavetaLead } from "@/features/plataforma/kanban/GavetaLead";
import { EditorAgente } from "@/features/plataforma/ligacoes/EditorAgente";
import { PedidoPermissao } from "@/features/plataforma/ligacoes/PedidoPermissao";
import { camposPadrao } from "@/features/plataforma/ligacoes/tipos";
import { PainelNina } from "@/features/plataforma/PainelNina";
import { useExemplo } from "@/features/plataforma/exemplo/ProvedorExemplo";
import { ProvedorPapel } from "@/features/plataforma/papel";

import { faixas, instalarMicrofone, tirarMicrofone } from "./microfone-falso";

// O botão Ditar em cada lugar onde se escreve texto livre (spec), e nunca nos campos
// estruturados (nome, e-mail, telefone, busca, a pergunta curta do Contexto). O Esc cancela o ditado
// sem fechar a gaveta, o balão ou o diálogo em volta. Microfone, gravador e transcrição são falsos.

const navegar = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navegar,
}));

const AGORA = new Date("2026-10-30T17:45:00.000Z");
let transcrever: ReturnType<typeof vi.fn<TranscreverDitado>>;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(AGORA);
  transcrever = vi.fn<TranscreverDitado>(async () => ({ ok: true, texto: "ditado de teste" }));
  instalarMicrofone();
  reiniciarContexto();
  limparDemoSaida();
});

afterEach(() => {
  cleanup();
  tirarMicrofone();
  vi.useRealTimers();
  reiniciarContexto();
});

async function esvaziar() {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

async function passar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function comecar(botao: HTMLElement) {
  fireEvent.pointerDown(botao);
  fireEvent.click(botao);
  await esvaziar();
}

async function ditarPor(botao: HTMLElement) {
  await comecar(botao);
  await passar(1500);
  fireEvent.click(botao);
  await esvaziar();
}

function Exemplo({ children, papel = "admin", estado }: { children: ReactNode; papel?: "admin" | "atendente"; estado?: () => EstadoBase }) {
  return (
    <ProvedorPapel inicial={papel}>
      <ProvedorDados exemplo={estado ?? (() => criarEstadoInicial(AGORA))} progredirEnvios={false} relogio={() => AGORA}>
        <ProvedorDitado transcrever={transcrever}>{children}</ProvedorDitado>
      </ProvedorDados>
    </ProvedorPapel>
  );
}

const ditares = (dentro: HTMLElement = document.body) => within(dentro).queryAllByRole("button", { name: "Ditar" });
/** O bloco do campo (o que tem o campo e o Ditar dele). */
const blocoDe = (campo: HTMLElement, seletor: string) => campo.closest<HTMLElement>(seletor)!;

/* ---------------- a caixa de escrever do Chat ---------------- */

describe("Chat: a caixa de escrever, com o Ditar e o microfone do áudio", () => {
  function caixa(extra: Partial<Parameters<typeof CaixaEscrever>[0]> = {}) {
    const aoEnviar = vi.fn();
    render(
      <ProvedorDitado transcrever={transcrever}>
        <CaixaEscrever conversaId="cv-ditado" aoEnviar={aoEnviar} destinatario="Ricardo" {...extra} />
      </ProvedorDitado>,
    );
    return { aoEnviar };
  }

  it("dois botões distintos: o Ditar (a fala vira texto) e o Gravar áudio (o áudio vai para o lead)", async () => {
    caixa();
    await esvaziar();
    const ditar = screen.getByRole("button", { name: "Ditar" });
    const audio = screen.getByRole("button", { name: "Gravar áudio: segure e solte, ou clique para gravar" });
    expect(ditar).not.toBe(audio);
    // ícones diferentes: o do ditado não é o microfone
    expect(ditar.querySelector(".lucide-audio-lines")).not.toBeNull();
    expect(ditar.querySelector(".lucide-mic")).toBeNull();
    expect(audio.querySelector(".lucide-mic")).not.toBeNull();
    expect(ditar).toHaveTextContent("Ditar");
  });

  it("ditando, o texto continua à vista, sem o vermelho do áudio, e o microfone do áudio fica parado; o texto entra sem enviar", async () => {
    const { aoEnviar } = caixa();
    await esvaziar();
    const campo = screen.getByRole("textbox");
    fireEvent.change(campo, { target: { value: "Oi Ricardo," } });
    const ditar = screen.getByRole("button", { name: "Ditar" });
    await comecar(ditar);
    const audio = screen.getByRole("button", { name: /Gravar áudio/ });
    expect(screen.getByRole("textbox")).toHaveValue("Oi Ricardo,");
    expect(ditar).toHaveAttribute("aria-pressed", "true");
    expect(audio).toBeDisabled();
    expect(audio).not.toHaveAttribute("data-gravando");
    expect(document.querySelector("[data-estado=gravando]")).toBeNull();
    expect(document.querySelector("[data-ditado-faixa]")).toHaveTextContent(/^Gravando 0:00/);

    await passar(1500);
    fireEvent.click(ditar);
    await esvaziar();
    expect(screen.getByRole("textbox")).toHaveValue("Oi Ricardo, ditado de teste");
    expect(aoEnviar).not.toHaveBeenCalled();
    expect(audio).toBeEnabled();
  });

  it("enviar no meio do ditado para o ditado: o texto ditado não entra junto do que saiu", async () => {
    let terminarEnvio!: () => void;
    const aoEnviar = vi.fn(() => new Promise<void>((ok) => (terminarEnvio = ok)));
    render(
      <ProvedorDitado transcrever={transcrever}>
        <CaixaEscrever conversaId="cv-ditado-envio" aoEnviar={aoEnviar} />
      </ProvedorDitado>,
    );
    await esvaziar();
    const campo = screen.getByRole("textbox");
    fireEvent.change(campo, { target: { value: "Já mando" } });
    const ditar = screen.getByRole("button", { name: "Ditar" });
    await comecar(ditar);
    await passar(1500);
    fireEvent.keyDown(campo, { key: "Enter" });
    await esvaziar();
    expect(aoEnviar).toHaveBeenCalledTimes(1);
    expect(ditar).toHaveAttribute("aria-pressed", "false");
    expect(transcrever).not.toHaveBeenCalled();
    await act(async () => terminarEnvio());
    await esvaziar();
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("o envio síncrono (sem promessa) também para o ditado", async () => {
    const aoEnviar = vi.fn(() => undefined);
    render(
      <ProvedorDitado transcrever={transcrever}>
        <CaixaEscrever conversaId="cv-ditado-sincrono" aoEnviar={aoEnviar} />
      </ProvedorDitado>,
    );
    await esvaziar();
    const campo = screen.getByRole("textbox");
    fireEvent.change(campo, { target: { value: "Já mando" } });
    const ditar = screen.getByRole("button", { name: "Ditar" });
    await comecar(ditar);
    await passar(1500);
    fireEvent.keyDown(campo, { key: "Enter" });
    await esvaziar();
    expect(aoEnviar).toHaveBeenCalledTimes(1);
    expect(ditar).toHaveAttribute("aria-pressed", "false");
    expect(transcrever).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("gravando um áudio para mandar, o Ditar some", async () => {
    caixa();
    await esvaziar();
    fireEvent.click(screen.getByRole("button", { name: /Gravar áudio/ }));
    await esvaziar();
    expect(screen.queryByRole("button", { name: "Ditar" })).toBeNull();
  });

  it("o Esc no meio do ditado só cancela: a citação continua", async () => {
    const aoTirarCitacao = vi.fn();
    caixa({ citando: { id: "m-1", de: "Ricardo", texto: "Oi" }, aoTirarCitacao });
    await esvaziar();
    await comecar(screen.getByRole("button", { name: "Ditar" }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    await esvaziar();
    expect(aoTirarCitacao).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Ditar" })).toHaveAttribute("aria-pressed", "false");
    expect(transcrever).not.toHaveBeenCalled();
  });
});

/* ---------------- Ficha do Chat ---------------- */

describe("Chat: as observações da Ficha", () => {
  function FichaTrocavel() {
    const [lead, setLead] = useState("ricardo");
    return (
      <>
        <button type="button" onClick={() => setLead("aline")}>
          outra conversa
        </button>
        <Ficha conversaId={idConversa(lead)} modo="coluna" aoFechar={vi.fn()} aoApagado={vi.fn()} avisar={vi.fn()} agora={AGORA.getTime()} />
      </>
    );
  }

  it("as observações têm o Ditar; os dados do lead (nome, e-mail, empresa) não", async () => {
    render(
      <Exemplo>
        <FichaTrocavel />
      </Exemplo>,
    );
    await esvaziar();
    expect(ditares()).toHaveLength(1);
    const obs = screen.getByRole("textbox", { name: "Observações da equipe" });
    await ditarPor(ditares()[0]!);
    expect((obs as HTMLTextAreaElement).value).toMatch(/ditado de teste$/);
    // editar o nome abre um campo de linha, sem Ditar
    fireEvent.click(screen.getByRole("button", { name: "Editar o nome" }));
    expect(screen.getByRole("textbox", { name: "Nome" })).toBeInTheDocument();
    expect(ditares()).toHaveLength(1);
  });

  it("trocar de conversa no meio: o texto não vai para o outro lead", async () => {
    render(
      <Exemplo>
        <FichaTrocavel />
      </Exemplo>,
    );
    await esvaziar();
    const antes = (screen.getByRole("textbox", { name: "Observações da equipe" }) as HTMLTextAreaElement).value;
    await comecar(ditares()[0]!);
    await passar(1500);
    fireEvent.click(screen.getByRole("button", { name: "outra conversa" }));
    await esvaziar();
    const obs = screen.getByRole("textbox", { name: "Observações da equipe" });
    expect((obs as HTMLTextAreaElement).value).not.toContain("ditado de teste");
    expect(transcrever).not.toHaveBeenCalled();
    expect(document.querySelector("[data-tom][data-compacto]")).toHaveTextContent(textoErroDitado("outra_pergunta"));
    expect(antes).not.toContain("ditado de teste");
  });
});

/* ---------------- Kanban ---------------- */

describe("Kanban: as observações da gaveta do lead", () => {
  function ComGaveta({ aoFechar }: { aoFechar: () => void }) {
    const [aberto, setAberto] = useState<string | null>(idContato("fernando"));
    return (
      <GavetaLead
        contatoId={aberto}
        aoFechar={() => {
          aoFechar();
          setAberto(null);
        }}
      />
    );
  }

  it("o texto ditado que entra com a pessoa escrevendo na conversa já fica gravado nas observações", async () => {
    const visto: { obs?: string | null | undefined } = {};
    function Espiao() {
      visto.obs = useExemplo().estado.contatos.find((c) => c.id === idContato("fernando"))?.observacoes;
      return null;
    }
    render(
      <Exemplo>
        <Espiao />
        <ComGaveta aoFechar={vi.fn()} />
      </Exemplo>,
    );
    await esvaziar();
    const obs = screen.getByRole("textbox", { name: "Observações da equipe" });
    const ditar = within(blocoDe(obs, "section")).getByRole("button", { name: "Ditar" });
    await comecar(ditar);
    await passar(1500);
    fireEvent.click(ditar);
    // a transcrição ainda não voltou: a pessoa foi escrever na caixa da conversa
    const caixa = screen.getByRole("textbox", { name: /^Mensagem/ });
    act(() => caixa.focus());
    await esvaziar();
    await esvaziar();
    expect(caixa).toHaveFocus();
    expect((obs as HTMLTextAreaElement).value).toMatch(/ditado de teste$/);
    expect(visto.obs).toMatch(/ditado de teste$/);
  });

  it("com o foco nas observações, o texto ditado se grava ao sair do campo, como a digitação", async () => {
    const visto: { obs?: string | null | undefined } = {};
    function Espiao() {
      visto.obs = useExemplo().estado.contatos.find((c) => c.id === idContato("fernando"))?.observacoes;
      return null;
    }
    render(
      <Exemplo>
        <Espiao />
        <ComGaveta aoFechar={vi.fn()} />
      </Exemplo>,
    );
    await esvaziar();
    const antes = visto.obs;
    const obs = screen.getByRole("textbox", { name: "Observações da equipe" });
    await ditarPor(within(blocoDe(obs, "section")).getByRole("button", { name: "Ditar" }));
    expect(obs).toHaveFocus();
    expect((obs as HTMLTextAreaElement).value).toMatch(/ditado de teste$/);
    // ainda no campo: nada gravado (um Ctrl+Z antes de sair não fica para trás)
    expect(visto.obs).toBe(antes);
    fireEvent.blur(obs);
    await esvaziar();
    expect(visto.obs).toMatch(/ditado de teste$/);
  });

  it("as observações têm o Ditar; o Esc no meio cancela o ditado e não fecha a gaveta", async () => {
    const aoFechar = vi.fn();
    render(
      <Exemplo>
        <ComGaveta aoFechar={aoFechar} />
      </Exemplo>,
    );
    await esvaziar();
    const obs = screen.getByRole("textbox", { name: "Observações da equipe" });
    const ditar = within(blocoDe(obs, "section")).getByRole("button", { name: "Ditar" });
    await comecar(ditar);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await esvaziar();
    expect(aoFechar).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(ditar).toHaveAttribute("aria-pressed", "false");

    // ditado de verdade: o texto entra nas observações
    await ditarPor(ditar);
    expect((obs as HTMLTextAreaElement).value).toMatch(/ditado de teste$/);
    // o texto entrou com o foco no campo: sair dele grava as observações, como a digitação
    expect(obs).toHaveFocus();

    // parado, o Esc volta a fechar a gaveta
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });
});

/* ---------------- Contatos ---------------- */

describe("Contatos: a Ficha em edição", () => {
  it("só as observações têm o Ditar: nome, e-mail e empresa não", async () => {
    function Editando() {
      const [editando, setEditando] = useState(true);
      return (
        <AbaFicha
          contatoId={idContato("juliana")}
          agora={AGORA.getTime()}
          irParaAba={vi.fn()}
          verNaConversa={vi.fn()}
          avisar={vi.fn()}
          editando={editando}
          aoEditar={setEditando}
        />
      );
    }
    render(
      <Exemplo>
        <Editando />
      </Exemplo>,
    );
    await esvaziar();
    expect(screen.getByRole("textbox", { name: "Nome" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "E-mail" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Empresa" })).toBeInTheDocument();
    expect(ditares()).toHaveLength(1);
    const obs = screen.getByRole("textbox", { name: "Observações da equipe" });
    expect(within(blocoDe(obs, "[data-campo]")).getByRole("button", { name: "Ditar" })).toBe(ditares()[0]);
    await ditarPor(ditares()[0]!);
    expect((obs as HTMLTextAreaElement).value).toMatch(/ditado de teste$/);
  });
});

/* ---------------- Contexto ---------------- */

describe("Contexto: Ensinar, o texto do campo, a caixa e a resposta livre", () => {
  function ComEnsinar({ aoFechar }: { aoFechar: () => void }) {
    const [aberto, setAberto] = useState(true);
    return (
      <Ensinar
        aberto={aberto}
        pensarMs={0}
        aoFechar={() => {
          setAberto(false);
          aoFechar();
        }}
        aoDescobrir={vi.fn()}
        aoAbrirAlvo={vi.fn()}
      />
    );
  }

  function Tela({ grupo: g0, alvo: a0 }: { grupo: GrupoId; alvo?: Alvo }) {
    const [alvo, setAlvo] = useState<Alvo>(a0 ?? primeiroAlvo(g0));
    return <Secao grupo={g0} alvo={alvo} estreita={false} aoEscolher={setAlvo} aoTrocarGrupo={vi.fn()} aoVoltar={vi.fn()} />;
  }

  const montar = (ui: ReactNode) =>
    render(
      <ProvedorPapel inicial="admin">
        <ProvedorDitado transcrever={transcrever}>{ui}</ProvedorDitado>
      </ProvedorPapel>,
    );

  it("Ensinar algo novo: a caixa tem o Ditar; o Esc no meio cancela e não fecha o balão", async () => {
    const aoFechar = vi.fn();
    montar(<ComEnsinar aoFechar={aoFechar} />);
    await passar(10);
    const balao = screen.getByRole("dialog");
    const caixa = within(balao).getByRole("textbox", { name: "O que a Nina precisa saber" });
    const ditar = within(balao).getByRole("button", { name: "Ditar" });
    await comecar(ditar);
    fireEvent.keyDown(caixa, { key: "Escape" });
    await esvaziar();
    expect(aoFechar).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(ditar).toHaveAttribute("aria-pressed", "false");

    await ditarPor(ditar);
    expect(caixa).toHaveValue("ditado de teste");

    fireEvent.keyDown(caixa, { key: "Escape" });
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });

  it("um campo: a caixa \"Conte algo novo\" e, editando, o texto do campo têm o Ditar", async () => {
    montar(<Tela grupo="oferta" alvo="cliente_ideal" />);
    await esvaziar();
    const editor = document.querySelector<HTMLElement>("#ctx-editor")!;
    expect(ditares(editor)).toHaveLength(1);
    const caixa = within(editor).getByRole("textbox", { name: /Mandar para a Nina sobre/ });
    await ditarPor(ditares(editor)[0]!);
    expect(caixa).toHaveValue("ditado de teste");

    fireEvent.click(within(editor).getByRole("button", { name: "Editar texto" }));
    await esvaziar();
    expect(ditares(editor)).toHaveLength(2);
    const texto = within(editor).getByRole("textbox", { name: /O que a Nina sabe sobre/ }) as HTMLTextAreaElement;
    // o "Editar texto" põe o foco no campo, com o cursor no começo: sem a pessoa escolher o lugar,
    // o ditado vai para o fim
    expect(texto).toHaveFocus();
    const antes = texto.value;
    await ditarPor(ditares(editor)[0]!);
    expect(texto.value).toBe(`${antes} ditado de teste`);
  });

  it("\"Terminar edição\" no meio do ditado o para: o microfone não fica ligado escondido", async () => {
    montar(<Tela grupo="oferta" alvo="cliente_ideal" />);
    await esvaziar();
    const editor = document.querySelector<HTMLElement>("#ctx-editor")!;
    fireEvent.click(within(editor).getByRole("button", { name: "Editar texto" }));
    await esvaziar();
    const ditarTexto = ditares(editor)[0]!;
    await comecar(ditarTexto);
    expect(faixas.at(-1)!.stop).not.toHaveBeenCalled();
    fireEvent.click(within(editor).getByRole("button", { name: "Terminar edição" }));
    await esvaziar();
    expect(faixas.at(-1)!.stop).toHaveBeenCalled();
    await passar(130_000);
    expect(transcrever).not.toHaveBeenCalled();
  });

  it("uma pergunta livre: a resposta tem o Ditar; a pergunta (uma linha) não", async () => {
    montar(<Tela grupo="livres" alvo="livre-novo" />);
    await esvaziar();
    const editor = document.querySelector<HTMLElement>("#ctx-editor")!;
    expect(within(editor).getByRole("textbox", { name: "Pergunta" })).toBeInTheDocument();
    expect(ditares(editor)).toHaveLength(1);
    const resposta = within(editor).getByRole("textbox", { name: "Resposta" });
    expect(within(blocoDe(resposta, "[class*=fCampo]")).getByRole("button", { name: "Ditar" })).toBe(ditares(editor)[0]);
    await ditarPor(ditares(editor)[0]!);
    expect(resposta).toHaveValue("ditado de teste");
  });

  it("o atendente só lê o Contexto: nenhum Ditar", async () => {
    render(
      <ProvedorPapel inicial="atendente">
        <ProvedorDitado transcrever={transcrever}>
          <Tela grupo="oferta" alvo="cliente_ideal" />
        </ProvedorDitado>
      </ProvedorPapel>,
    );
    await esvaziar();
    expect(ditares()).toHaveLength(0);
  });
});

/* ---------------- Consultora ---------------- */

describe("Consultora: a pergunta do painel Fale com a Nina", () => {
  it("o campo tem o Ditar; o Esc no meio cancela e não minimiza o painel", async () => {
    const aoMinimizar = vi.fn();
    render(
      <ProvedorDitado transcrever={transcrever}>
        <PainelNina
          fase="aberto"
          telaCheia={false}
          mensagens={[]}
          digitando={false}
          falando={false}
          sugestoes={[]}
          consultora={{ disponivel: true, restantes: null, aviso: null }}
          primeiroNome="Ana"
          empresa={null}
          aoSugestao={vi.fn()}
          aoPerguntar={vi.fn()}
          aoAbrirArea={vi.fn()}
          aoMinimizar={aoMinimizar}
          aoFechar={vi.fn()}
        />
      </ProvedorDitado>,
    );
    await esvaziar();
    const painel = screen.getByRole("dialog");
    const campo = within(painel).getByRole("textbox");
    const ditar = within(painel).getByRole("button", { name: "Ditar" });
    await comecar(ditar);
    fireEvent.keyDown(campo, { key: "Escape" });
    await esvaziar();
    expect(aoMinimizar).not.toHaveBeenCalled();
    expect(ditar).toHaveAttribute("aria-pressed", "false");

    await ditarPor(ditar);
    expect(campo).toHaveValue("ditado de teste");

    fireEvent.keyDown(campo, { key: "Escape" });
    expect(aoMinimizar).toHaveBeenCalledTimes(1);
  });
});

/* ---------------- Ligações ---------------- */

describe("Ligações: o agente, o pedido de permissão e o Ligar", () => {
  it("o agente (na gaveta): Instruções, Regras próprias e Saudação têm o Ditar; o nome não; o Esc no meio não fecha a gaveta", async () => {
    const aoFechar = vi.fn();
    const acoes = {} as AcoesLigacoes;
    render(
      <ProvedorDitado transcrever={transcrever}>
        <Gaveta aberta aoFechar={aoFechar} rotulo="Novo agente">
          <EditorAgente
            agente={null}
            inicial={camposPadrao()}
            listarVozes={async () => ({ ok: true, vozes: [] }) as never}
            acoes={acoes}
            aoFechar={aoFechar}
            aoTerminar={vi.fn()}
          />
        </Gaveta>
      </ProvedorDitado>,
    );
    await esvaziar();
    expect(screen.getByRole("textbox", { name: "Nome" })).toBeInTheDocument();
    expect(ditares()).toHaveLength(2);
    fireEvent.click(screen.getByRole("radio", { name: /Regras próprias/ }));
    await esvaziar();
    expect(ditares()).toHaveLength(3);
    for (const nome of ["Instruções", "Quando este agente passa para a equipe", "Saudação"]) {
      const campo = screen.getByRole("textbox", { name: nome });
      expect(within(blocoDe(campo, "[data-campo]")).getByRole("button", { name: "Ditar" })).toBeInTheDocument();
    }
    expect(blocoDe(screen.getByRole("textbox", { name: "Nome" }), "[data-campo]").querySelector("[data-ditar]")).toBeNull();

    const instrucoes = screen.getByRole("textbox", { name: "Instruções" });
    const ditar = within(blocoDe(instrucoes, "[data-campo]")).getByRole("button", { name: "Ditar" });
    await comecar(ditar);
    fireEvent.keyDown(instrucoes, { key: "Escape" });
    await esvaziar();
    expect(aoFechar).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Novo agente" })).toBeInTheDocument();

    await ditarPor(ditar);
    expect(instrucoes).toHaveValue("ditado de teste");
  });

  it("o pedido de permissão: o texto padrão tem o Ditar", async () => {
    const modelo: ModeloPedidoTela = {
      estado: "aprovado",
      motivo: null,
      texto: TEXTO_PEDIDO_PADRAO,
      categoria: "utilidade",
      editarDeNovoEm: null,
    };
    const pedido: PedidoDeLigacaoTela = { texto: TEXTO_PEDIDO_PADRAO, doProduto: true, modelo, modeloDesatualizado: false };
    const servidor = {
      ler: vi.fn(async () => ({ ok: true, pedido })),
      salvar: vi.fn(async () => ({ ok: true, pedido })),
      enviarModelo: vi.fn(async () => ({ ok: true, pedido })),
    } as unknown as ServidorPedidoLigacao;
    const f = criarClienteFalso({ uid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ProvedorDados fonte="banco" cliente={f.cliente}>
          <ServidorPedidoLigacaoContexto.Provider value={servidor}>
            <ProvedorDitado transcrever={transcrever}>
              <PedidoPermissao avisar={vi.fn()} />
            </ProvedorDitado>
          </ServidorPedidoLigacaoContexto.Provider>
        </ProvedorDados>
      </QueryClientProvider>,
    );
    await esvaziar();
    await esvaziar();
    const campo = screen.getByRole("textbox", { name: "Texto padrão do pedido" });
    const ditar = within(blocoDe(campo, "[data-campo]")).getByRole("button", { name: "Ditar" });
    await ditarPor(ditar);
    expect((campo as HTMLTextAreaElement).value.endsWith(" ditado de teste")).toBe(true);
  });

  it("o Ligar: o objetivo tem o Ditar, e o Esc no meio não fecha o painel", async () => {
    const CHAVE_VOZ = {
      id: "k-voz",
      finalidade: "voz",
      provedor: "elevenlabs",
      modelo: "",
      status: "ativa",
      ultimos4: "EL11",
      ultimo_erro: null,
      validada_em: AGORA.toISOString(),
      atualizada_em: AGORA.toISOString(),
      atualizada_por: null,
    } as ChaveIA;
    const estado = (): EstadoBase => {
      const base = criarEstadoInicial(AGORA);
      return {
        ...base,
        conexao: { ...base.conexao!, gateway: "meta", oficial: true },
        chaves: [...base.chaves.filter((k) => k.finalidade !== "voz"), CHAVE_VOZ],
        configuracao: { ...base.configuracao, voz_id: "v1", voz_nome: "Voz" },
        ligacoes: { ativadaEm: AGORA.toISOString() },
      };
    };
    render(
      <Exemplo papel="atendente" estado={estado}>
        <Conversa conversaId={idConversa("ricardo")} fichaAberta={false} onAlternarFicha={() => {}} avisar={vi.fn()} />
      </Exemplo>,
    );
    await esvaziar();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Ricardo Menezes" }));
    await esvaziar();
    const painel = document.querySelector<HTMLElement>("[data-lgr-painel]")!;
    expect(painel).not.toBeNull();
    const objetivo = within(painel).getByRole("textbox", { name: "Objetivo da ligação (opcional)" });
    const ditar = within(blocoDe(objetivo, "[data-campo]")).getByRole("button", { name: "Ditar" });
    await comecar(ditar);
    fireEvent.keyDown(objetivo, { key: "Escape" });
    await esvaziar();
    expect(document.querySelector("[data-lgr-painel]")).not.toBeNull();
    expect(ditar).toHaveAttribute("aria-pressed", "false");

    await ditarPor(ditar);
    expect(objetivo).toHaveValue("ditado de teste");
  });
});
