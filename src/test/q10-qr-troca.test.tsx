import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MENSAGEM_CHAVE_PARA_DESCONECTAR,
  TEXTO_SEM_PENDENTE,
  TITULO_SEM_PENDENTE,
} from "@/features/onboarding/conexao/qr/qrPendente";
import { TEXTOS_QR } from "@/features/onboarding/conexao/qr/PassoQr";
import { TelaConfiguracao } from "@/features/plataforma/configuracao";
import { TITULO_TROCA_PENDENTE } from "@/features/plataforma/configuracao/CartaoWhats";
import { RELER_QR_PENDENTE_MS, ServidorConfiguracaoContexto, type ServidorConfiguracao } from "@/features/plataforma/dados/configuracao";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { criarClienteFalso, type Consulta } from "@/features/plataforma/dados/testes/clienteFalso";
import type { ChaveIA } from "@/features/plataforma/exemplo";
import { ProvedorPapel } from "@/features/plataforma/papel";
import type { QrPendente } from "@/features/servidor/qr-pendente";

// Q10: o QR da Evolution na troca de WhatsApp da Configuração, em outro aparelho (spec-qr-whatsapp,
// seção 10). A troca com a chave colada grava no banco (pelo servidor) só o que não é segredo; o
// cartão do WhatsApp de qualquer aba ou aparelho do mesmo admin mostra a troca pendente, com "Mostrar
// o QR code da troca" (abre a troca direto no QR, pela retomada) e "Descartar". A conexão atual
// continua valendo até a nova salvar, e a retomada nunca desconecta o celular. O cliente do Supabase
// e o servidor são de mentira: nada vai à rede nem ao banco.

vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return { ...real, movimentoReduzido: () => true, rolarAteEMedir: () => Promise.resolve(null) };
});

const AGORA = new Date("2026-11-30T15:00:00-03:00");
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EU_ID = "9d1c7a20-0000-4000-8000-000000000001";
const EU = {
  id: EU_ID,
  nome: "Ana",
  email: "ana@teste.com",
  papel: "admin",
  ativo: true,
  user_id: UID,
  criado_em: "2026-10-01T12:00:00.000Z",
  vistos: {},
};
const minAtras = (m: number) => new Date(AGORA.getTime() - m * 60_000).toISOString();
const IMAGEM = "data:image/png;base64,QUJDRA==";
const TITULO_QR = "Leia o QR code com o WhatsApp do celular";
const CHAVE_COLADA = "chave-evo-global-q10-0123456789";

/** O WhatsApp atual: uma Z-API conectada, que continua atendendo durante a troca. */
const ATUAL = {
  id: "cx-1",
  nome: "+55 11 91234-5678",
  gateway: "zapi",
  status: "conectada",
  ativa: true,
  oficial: false,
  id_externo: null,
  ultimo_erro: null,
  criado_em: "2026-10-20T12:00:00.000Z",
  atualizado_em: "2026-10-20T12:00:00.000Z",
};
/** A Evolution da troca, salva por outra tela. */
const NOVA = {
  ...ATUAL,
  id: "cx-9",
  nome: "+55 21 99876-5432",
  gateway: "evolution",
  id_externo: "vendas",
  atualizado_em: "2026-11-30T18:00:00.000Z",
};
const CHAVE_RESPOSTA = {
  id: "k-1",
  finalidade: "resposta",
  provedor: "anthropic",
  modelo: "claude-haiku-5-5",
  status: "ativa",
  ultimos4: "TSTE",
  ultimo_erro: null,
  validada_em: minAtras(60),
  atualizada_em: minAtras(60),
  atualizada_por: null,
} as ChaveIA;
const CONFIG = {
  id: 1,
  espera_lote_s: 8,
  espera_lote_max_s: 60,
  onboarding_concluido_em: "2026-10-21T12:00:00.000Z",
  atualizado_em: minAtras(1),
  worker_visto_em: minAtras(0.5),
};
const CAMPOS = { numero: "21 99876-5432", serverUrl: "https://evo.teste.com", instanceName: "vendas" };
const DESCONECTADA = { ok: false, erro: "instancia_desconectada", mensagem: "" };
const SALVA = {
  ok: true,
  conexao_id: "cx-9",
  nome: "+55 21 99876-5432",
  gateway: "evolution",
  url_webhook: "https://ref.supabase.co/functions/v1/nina-whatsapp/evolution/cx-9",
  avisos: [],
};
const CONECTADO = "+55 11 95555-0000";
const DIFERENTE = {
  ok: false,
  erro: "numero_diferente",
  numero_conectado: CONECTADO,
  numero_informado: "+55 21 99876-5432",
  mensagem: `Este celular é do ${CONECTADO}, não do +55 21 99876-5432 que você informou.`,
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** O celular do teste: enquanto `leu` for falso, a instância espera o QR. */
const celular = { leu: false };

/** O banco e o servidor de mentira: o registro do membro, a conexão e os celulares tirados. */
const banco = {
  registro: null as (QrPendente & { lugar: string }) | null,
  conexao: ATUAL as Record<string, unknown> | null,
  desconectados: 0,
};
const registroDa = (tentativa: string) => !!banco.registro && banco.registro.tentativa === tentativa;

function servidorFalso(sobre: Partial<Record<keyof ServidorConfiguracao, unknown>> = {}) {
  const ok = (extra: Record<string, unknown> = {}) => vi.fn(async () => ({ ok: true, ...extra }));
  const qr = (pedir: string) =>
    celular.leu
      ? { ok: true, conectado: true, rotulo: "+55 21 99876-5432" }
      : { ok: true, conectado: false, qr: pedir === "qr" ? IMAGEM : null, passkey: false };
  const s = {
    salvarConexao: vi.fn(async () => SALVA),
    verSegredoGerado: ok({ valor: "verify" }),
    desconectarConexao: ok({ conexao_id: "cx-1" }),
    conferirConexao: ok({ conexao_id: "cx-1", gateway: "zapi", nome: ATUAL.nome, status: "conectada" }),
    consertarCampoConexao: ok(),
    salvarChaveIA: ok({ ultimos4: "ABCD", status: "ativa" }),
    revalidarChaveIA: ok({ status: "ativa" }),
    listarModelosDaChave: ok({ modelos: [], origem: "provedor" }),
    trocarModeloIA: ok({ modelo: "x" }),
    removerChaveIA: ok(),
    salvarRitmo: ok({ espera: 8, teto: 60 }),
    listarModelos: ok({ modelos: [], origem: "provedor" }),
    pedirQrConexao: vi.fn(async (d: { pedir: string }) => qr(d.pedir)),
    pedirQrConexaoGuardada: vi.fn(async (d: { pedir: string }) => qr(d.pedir)),
    desconectarCelular: vi.fn(async (d: { tentativa?: string }) => {
      if (d.tentativa && !registroDa(d.tentativa)) return { ok: true, ficou: true };
      banco.desconectados += 1;
      return { ok: true };
    }),
    lerQrPendente: vi.fn(async (d: { lugar: string }) => {
      const r = banco.registro;
      return {
        ok: true,
        pendente:
          r && r.lugar === d.lugar
            ? { tentativa: r.tentativa, serverUrl: r.serverUrl, instanceName: r.instanceName, numero: r.numero }
            : null,
      };
    }),
    marcarQrPendente: vi.fn(async (d: QrPendente & { lugar: string; dono: string }) => {
      if (d.dono !== EU_ID) return { ok: false, erro: "sem_acesso" };
      banco.registro = {
        tentativa: d.tentativa,
        lugar: d.lugar,
        serverUrl: d.serverUrl,
        instanceName: d.instanceName || "nina",
        numero: d.numero,
      };
      return { ok: true };
    }),
    apagarQrPendente: vi.fn(async (d: { tentativa?: string }) => {
      const apagou = !!banco.registro && (!d.tentativa || banco.registro.tentativa === d.tentativa);
      if (apagou) banco.registro = null;
      return { ok: true, apagou };
    }),
    pedirQrEvolutionRetomada: vi.fn(async (d: { tentativa: string; pedir: string }) =>
      registroDa(d.tentativa) ? qr(d.pedir) : { ok: false, erro: "sem_pendente" },
    ),
    salvarEvolutionRetomada: vi.fn(async (d: { tentativa: string }) => {
      if (!registroDa(d.tentativa)) return { ok: false, erro: "sem_pendente" };
      const r = await s.respostaRetomada();
      if (r.ok) {
        banco.registro = null;
        banco.conexao = NOVA;
      }
      return r;
    }),
    // o sem_pendente: o servidor confere a instância e o servidor da tentativa na conexão ativa
    conexaoDaTentativa: vi.fn(async (d: { serverUrl: string; instanceName: string }) => {
      const c = banco.conexao as typeof NOVA | null;
      return {
        ok: true,
        conexao:
          c && c.gateway === "evolution" && c.id_externo === d.instanceName && d.serverUrl === CAMPOS.serverUrl
            ? { id: c.id, nome: c.nome }
            : null,
      };
    }),
    /** o que o salvar da retomada devolve quando o registro existe */
    respostaRetomada: vi.fn(async (): Promise<Record<string, unknown> & { ok: boolean }> => SALVA),
    ...sobre,
  };
  return s as unknown as ServidorConfiguracao &
    Record<keyof ServidorConfiguracao | "respostaRetomada", ReturnType<typeof vi.fn>>;
}

function montar(servidor = servidorFalso()) {
  const f = criarClienteFalso({
    uid: UID,
    consulta: (c: Consulta) => {
      switch (c.tabela) {
        case "membros":
          return { data: EU, error: null };
        case "conexoes":
          return { data: banco.conexao, error: null };
        case "conexao_eventos":
          return { data: null, error: null };
        case "ia_chaves":
          return { data: [CHAVE_RESPOSTA], error: null };
        case "configuracao":
          return { data: CONFIG, error: null };
        case "auditoria":
          return { data: null, error: null };
        default:
          return undefined;
      }
    },
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ProvedorPapel papel="admin">
        <Suspense fallback={<p>suspenso</p>}>
          <ProvedorDados fonte="banco" cliente={f.cliente}>
            <ServidorConfiguracaoContexto.Provider value={servidor}>
              <TelaConfiguracao />
            </ServidorConfiguracaoContexto.Provider>
          </ProvedorDados>
        </Suspense>
      </ProvedorPapel>
    </QueryClientProvider>,
  );
  return { servidor, qc };
}

async function andar(ms: number) {
  for (let feito = 0; feito < ms; feito += 100) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(100, ms - feito));
    });
  }
}

async function carregar() {
  for (let i = 0; i < 6; i++) await andar(5);
}

const cartao = () => document.getElementById("cfg-card-whats")!;
const fluxo = () => document.getElementById("cfg-fluxo");
const botao = (nome: string | RegExp, dentro: HTMLElement = document.body) => within(dentro).getByRole("button", { name: nome });
const linhaPendente = () => within(cartao()).queryByText(TITULO_TROCA_PENDENTE);

/** Outro aparelho: a tela montada de novo, com o mesmo banco. */
async function outroAparelho(servidor = servidorFalso()) {
  cleanup();
  const r = montar(servidor);
  await carregar();
  return r;
}

/** A troca com a chave colada: Evolution, os 4 campos e o "Conectar"; o servidor diz "desconectada". */
async function trocarParaEvolution(servidor: ReturnType<typeof servidorFalso>) {
  servidor.salvarConexao.mockResolvedValueOnce(DESCONECTADA);
  fireEvent.click(botao("Trocar de WhatsApp", cartao()));
  const f = fluxo()!;
  fireEvent.click(within(f).getByRole("button", { name: /^Não oficial/ }));
  fireEvent.click(within(f).getByRole("button", { name: /^Evolution/ }));
  fireEvent.change(within(f).getByLabelText("Número do WhatsApp"), { target: { value: CAMPOS.numero } });
  fireEvent.change(within(f).getByLabelText("URL do servidor"), { target: { value: CAMPOS.serverUrl } });
  fireEvent.change(within(f).getByLabelText("Nome da instância (opcional)"), { target: { value: CAMPOS.instanceName } });
  fireEvent.change(within(f).getByLabelText("Chave de API"), { target: { value: CHAVE_COLADA } });
  await andar(400);
  fireEvent.click(botao("Conectar", f));
  await andar(1600);
  expect(within(f).getByRole("heading", { name: TITULO_QR })).toBeInTheDocument();
  return f;
}

/** O registro da troca, gravado por outra tela (o banco de mentira). */
function pendenteGravado(): QrPendente {
  banco.registro = { tentativa: "11111111-1111-4111-8111-111111111111", lugar: "troca", ...CAMPOS };
  return banco.registro;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
  celular.leu = false;
  banco.registro = null;
  banco.conexao = ATUAL;
  banco.desconectados = 0;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a troca com a chave colada grava o QR pendente", () => {
  it("a Evolution no QR grava pelo servidor só o que não é segredo, com o membro; a conexão atual continua", async () => {
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    await trocarParaEvolution(servidor);
    expect(servidor.marcarQrPendente).toHaveBeenCalledTimes(1);
    const gravado = servidor.marcarQrPendente.mock.calls[0]![0] as Record<string, string>;
    expect(Object.keys(gravado).sort()).toEqual(["dono", "iniciadaEm", "instanceName", "lugar", "numero", "serverUrl", "tentativa"]);
    expect(Number.isFinite(Date.parse(gravado["iniciadaEm"]!))).toBe(true);
    expect(gravado).toMatchObject({ lugar: "troca", dono: EU_ID, ...CAMPOS });
    expect(gravado["tentativa"]).toMatch(UUID);
    expect(JSON.stringify(servidor.marcarQrPendente.mock.calls)).not.toContain(CHAVE_COLADA);
    // nada mexeu na conexão atual
    expect(servidor.desconectarConexao).not.toHaveBeenCalled();
    expect(banco.conexao).toBe(ATUAL);
  });

  // até 01/12/2026, aqui a troca para a Z-API conferia que ela não grava o QR pendente; a Z-API saiu
  // das conexões novas, e o QR da troca é só o da Evolution
  it("a troca não oferece a Z-API: o QR pendente é só o da Evolution", async () => {
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    fireEvent.click(botao("Trocar de WhatsApp", cartao()));
    const f = fluxo()!;
    fireEvent.click(within(f).getByRole("button", { name: /^Não oficial/ }));
    expect(within(f).queryByRole("button", { name: /^Z-API/ })).not.toBeInTheDocument();
    expect(servidor.marcarQrPendente).not.toHaveBeenCalled();
  });

  it("a gravação no meio da primeira leitura do cartão não fica com a resposta velha: a linha aparece sem esperar os 30 s", async () => {
    const servidor = servidorFalso();
    const lerDeVerdade = servidor.lerQrPendente.getMockImplementation() as (d: { lugar: string }) => Promise<unknown>;
    let soltar: () => void = () => {};
    // a primeira leitura (sem nenhuma troca ainda) fica no ar
    servidor.lerQrPendente.mockImplementationOnce(async (d: { lugar: string }) => {
      const r = await lerDeVerdade(d);
      await new Promise<void>((ok) => (soltar = ok));
      return r;
    });
    montar(servidor);
    await carregar();
    const f = await trocarParaEvolution(servidor);
    expect(banco.registro).not.toBeNull();
    // a resposta velha (sem a troca) chega depois da gravação
    await act(async () => soltar());
    await andar(200);
    fireEvent.click(botao("Cancelar", f));
    await andar(300);
    expect(linhaPendente()).toBeInTheDocument();
  });

  it("fechar a troca (Cancelar) não apaga o registro: o cartão mostra a troca pendente", async () => {
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    const f = await trocarParaEvolution(servidor);
    fireEvent.click(botao("Cancelar", f));
    await andar(300);
    expect(fluxo()).toBeNull();
    expect(servidor.apagarQrPendente).not.toHaveBeenCalled();
    expect(banco.registro).not.toBeNull();
    expect(linhaPendente()).toBeInTheDocument();
    expect(within(cartao()).getByText(/instância “vendas”/)).toBeInTheDocument();
    expect(within(cartao()).getByText("+55 21 99876-5432")).toBeInTheDocument();
    expect(botao("Mostrar o QR code da troca", cartao())).toBeEnabled();
  });

  it("'Corrigir os dados' apaga o registro desta tentativa; o salvar que dá certo também", async () => {
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    let f = await trocarParaEvolution(servidor);
    const id = banco.registro!.tentativa;
    fireEvent.click(botao("Corrigir os dados", f));
    await andar(400);
    expect(servidor.apagarQrPendente).toHaveBeenCalledWith({ tentativa: id });
    expect(banco.registro).toBeNull();

    fireEvent.click(botao("Cancelar", f));
    await andar(300);
    f = await trocarParaEvolution(servidor);
    const id2 = banco.registro!.tentativa;
    expect(id2).not.toBe(id);
    celular.leu = true;
    await andar(3000);
    await andar(1500);
    expect(within(f).getByRole("heading", { name: "Tudo certo, WhatsApp conectado." })).toBeInTheDocument();
    expect(servidor.apagarQrPendente).toHaveBeenLastCalledWith({ tentativa: id2 });
    expect(banco.registro).toBeNull();
  });
});

describe("o cartão do outro aparelho retoma a troca", () => {
  it("'Mostrar o QR code da troca' abre a troca direto no QR, com o que não é segredo e a chave vazia", async () => {
    const r = pendenteGravado();
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    expect(servidor.lerQrPendente).toHaveBeenCalledWith({ lugar: "troca" });
    expect(linhaPendente()).toBeInTheDocument();
    fireEvent.click(botao("Mostrar o QR code da troca", cartao()));
    await andar(300);
    const f = fluxo()!;
    const titulo = within(f).getByRole("heading", { level: 3, name: TITULO_QR });
    expect(document.activeElement).toBe(titulo);
    expect(within(f).getByRole("img", { name: TEXTOS_QR.alt })).toHaveAttribute("src", IMAGEM);
    expect(servidor.pedirQrEvolutionRetomada).toHaveBeenCalledWith({ lugar: "troca", tentativa: r.tentativa, pedir: "qr" });
    expect(servidor.pedirQrConexao).not.toHaveBeenCalled();
    expect(screen.getByRole("img", { name: "Nina, conferindo" })).toBeInTheDocument();
    expect(f.textContent).toContain("+55 21 99876-5432");
  });

  it("o celular lê: salva pela retomada, sem a chave; 'WhatsApp trocado…' e a linha some", async () => {
    const r = pendenteGravado();
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    fireEvent.click(botao("Mostrar o QR code da troca", cartao()));
    await andar(300);
    const f = fluxo()!;
    celular.leu = true;
    await andar(3000);
    await andar(1500);
    expect(servidor.salvarEvolutionRetomada).toHaveBeenCalledWith({ lugar: "troca", tentativa: r.tentativa, numero: CAMPOS.numero });
    expect(servidor.salvarConexao).not.toHaveBeenCalled();
    expect(within(f).getByRole("heading", { name: "Tudo certo, WhatsApp conectado." })).toBeInTheDocument();
    expect(within(f).getByText("Número +55 21 99876-5432")).toBeInTheDocument();
    fireEvent.click(botao("Voltar para a Configuração", f));
    await andar(300);
    expect(screen.getAllByText("WhatsApp trocado. A conexão anterior foi desativada.").length).toBeGreaterThan(0);
    expect(linhaPendente()).toBeNull();
    expect(servidor.desconectarCelular).not.toHaveBeenCalled();
  });

  it("'Descartar' apaga o registro sem desconectar nada, e a linha some", async () => {
    const r = pendenteGravado();
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    fireEvent.click(botao("Descartar", cartao()));
    await andar(300);
    expect(servidor.apagarQrPendente).toHaveBeenCalledWith({ tentativa: r.tentativa });
    expect(linhaPendente()).toBeNull();
    expect(servidor.desconectarCelular).not.toHaveBeenCalled();
    expect(servidor.desconectarConexao).not.toHaveBeenCalled();
  });

  it("o Descartar confirmado tira a linha mesmo se a releitura falhar; e a leitura em erro não mostra linha guardada", async () => {
    pendenteGravado();
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    expect(linhaPendente()).toBeInTheDocument();
    servidor.lerQrPendente.mockImplementation(async () => {
      throw new Error("rede");
    });
    fireEvent.click(botao("Descartar", cartao()));
    await andar(300);
    expect(servidor.apagarQrPendente).toHaveBeenCalled();
    expect(linhaPendente()).toBeNull();

    // a leitura que falha (sem nenhum descarte daqui) também não mostra a linha guardada
    cleanup();
    pendenteGravado();
    const outro = servidorFalso();
    montar(outro);
    await carregar();
    expect(linhaPendente()).toBeInTheDocument();
    outro.lerQrPendente.mockImplementation(async () => {
      throw new Error("rede");
    });
    await andar(RELER_QR_PENDENTE_MS + 200);
    expect(linhaPendente()).toBeNull();
  });

  it("a linha some sozinha quando outro aparelho descarta (a leitura relê a cada 30 s)", async () => {
    pendenteGravado();
    montar();
    await carregar();
    expect(linhaPendente()).toBeInTheDocument();
    banco.registro = null;
    await andar(RELER_QR_PENDENTE_MS + 200);
    expect(linhaPendente()).toBeNull();
  });

  it("a leitura da troca é de cada membro: a chave leva o membro, e outra conta não herda a guardada", async () => {
    pendenteGravado();
    const { qc } = montar();
    await carregar();
    expect(linhaPendente()).toBeInTheDocument();
    expect(qc.getQueryData(["qr-pendente", "troca", EU_ID])).toMatchObject({ instanceName: "vendas" });
    expect(qc.getQueriesData({ queryKey: ["qr-pendente", "troca"] })).toHaveLength(1);
  });

  it("o registro do onboarding não aparece na Configuração", async () => {
    banco.registro = { tentativa: "11111111-1111-4111-8111-111111111111", lugar: "onboarding", ...CAMPOS };
    montar();
    await carregar();
    expect(linhaPendente()).toBeNull();
  });
});

describe("a troca retomada nunca desconecta o celular", () => {
  async function retomadaNoDiferente(servidor: ReturnType<typeof servidorFalso>) {
    pendenteGravado();
    servidor.respostaRetomada.mockResolvedValueOnce(DIFERENTE);
    montar(servidor);
    await carregar();
    fireEvent.click(botao("Mostrar o QR code da troca", cartao()));
    await andar(300);
    celular.leu = true;
    await andar(3000);
    await andar(1500);
    const f = fluxo()!;
    expect(within(f).getByRole("heading", { name: TEXTOS_QR.diferenteTitulo })).toBeInTheDocument();
    return f;
  }

  it("'Desconectar e ler de novo' volta ao formulário com a chave marcada; nada sai da instância e o registro sai", async () => {
    const servidor = servidorFalso();
    const f = await retomadaNoDiferente(servidor);
    fireEvent.click(botao(TEXTOS_QR.desconectar, f));
    await andar(400);
    expect(within(f).queryByRole("heading", { name: TEXTOS_QR.diferenteTitulo })).toBeNull();
    const chave = within(f).getByLabelText("Chave de API");
    expect(chave).toHaveValue("");
    expect(chave).toHaveAttribute("aria-invalid", "true");
    expect(within(f).getAllByText(MENSAGEM_CHAVE_PARA_DESCONECTAR).length).toBeGreaterThan(0);
    expect(within(f).getByLabelText("URL do servidor")).toHaveValue(CAMPOS.serverUrl);
    expect(servidor.desconectarCelular).not.toHaveBeenCalled();
    expect(banco.registro).toBeNull();
  });

  it("'Cancelar', o Esc e o 'Corrigir os dados' não desconectam", async () => {
    let servidor = servidorFalso();
    let f = await retomadaNoDiferente(servidor);
    fireEvent.click(botao("Cancelar", f));
    await andar(300);
    expect(fluxo()).toBeNull();
    expect(servidor.desconectarCelular).not.toHaveBeenCalled();

    cleanup();
    servidor = servidorFalso();
    celular.leu = false;
    f = await retomadaNoDiferente(servidor);
    fireEvent.keyDown(f, { key: "Escape" });
    await andar(300);
    expect(servidor.desconectarCelular).not.toHaveBeenCalled();

    cleanup();
    servidor = servidorFalso();
    celular.leu = false;
    f = await retomadaNoDiferente(servidor);
    fireEvent.click(botao("Corrigir os dados", f));
    await andar(400);
    expect(servidor.desconectarCelular).not.toHaveBeenCalled();
    expect(banco.registro).toBeNull();
  });

  it("'Usar o …' salva pela retomada com o número que leu", async () => {
    const servidor = servidorFalso();
    const f = await retomadaNoDiferente(servidor);
    const tentativa = (servidor.salvarEvolutionRetomada.mock.calls[0]![0] as { tentativa: string }).tentativa;
    fireEvent.click(botao(TEXTOS_QR.usarConectado(CONECTADO), f));
    await andar(1600);
    expect(servidor.salvarEvolutionRetomada).toHaveBeenLastCalledWith({ lugar: "troca", tentativa, numero: CONECTADO });
    expect(within(f).getByRole("heading", { name: "Tudo certo, WhatsApp conectado." })).toBeInTheDocument();
  });
});

describe("sem_pendente na troca retomada", () => {
  it("a mesma instância salva em outro servidor da Evolution não conta como sucesso", async () => {
    pendenteGravado();
    const servidor = servidorFalso();
    servidor.conexaoDaTentativa.mockImplementation(async () => ({ ok: true, conexao: null }));
    montar(servidor);
    await carregar();
    fireEvent.click(botao("Mostrar o QR code da troca", cartao()));
    await andar(300);
    const f = fluxo()!;
    banco.registro = null;
    banco.conexao = NOVA;
    await andar(3300);
    expect(servidor.conexaoDaTentativa).toHaveBeenCalledWith({ serverUrl: CAMPOS.serverUrl, instanceName: CAMPOS.instanceName });
    expect(within(f).getByRole("heading", { name: TITULO_SEM_PENDENTE })).toBeInTheDocument();
  });

  it("outro aparelho salvou esta instância: a troca termina como no sucesso", async () => {
    pendenteGravado();
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    fireEvent.click(botao("Mostrar o QR code da troca", cartao()));
    await andar(300);
    const f = fluxo()!;
    banco.registro = null;
    banco.conexao = NOVA;
    await andar(3300);
    expect(within(f).getByRole("heading", { name: "Tudo certo, WhatsApp conectado." })).toBeInTheDocument();
    expect(within(f).getByText("Número +55 21 99876-5432")).toBeInTheDocument();
    expect(servidor.salvarEvolutionRetomada).not.toHaveBeenCalled();
    fireEvent.click(botao("Voltar para a Configuração", f));
    await andar(300);
    expect(screen.getAllByText("WhatsApp trocado. A conexão anterior foi desativada.").length).toBeGreaterThan(0);
    // as leituras foram relidas: o cartão mostra o número novo, e a troca não volta como pendente
    expect(within(cartao()).getByRole("heading", { name: "+55 21 99876-5432" })).toBeInTheDocument();
    expect(linhaPendente()).toBeNull();
  });

  it("sem a conexão salva: o aviso, sem 'Tentar de novo', e 'Corrigir os dados' volta à chave", async () => {
    pendenteGravado();
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    fireEvent.click(botao("Mostrar o QR code da troca", cartao()));
    await andar(300);
    const f = fluxo()!;
    banco.registro = null;
    await andar(3300);
    expect(within(f).getByRole("heading", { name: TITULO_SEM_PENDENTE })).toBeInTheDocument();
    expect(within(f).getByText(new RegExp(TEXTO_SEM_PENDENTE.slice(0, 40)))).toBeInTheDocument();
    expect(within(f).queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    fireEvent.click(botao("Corrigir os dados", f));
    await andar(400);
    const chave = within(f).getByLabelText("Chave de API");
    expect(document.activeElement).toBe(chave);
    expect(chave).toHaveAttribute("aria-invalid", "true");
    expect(banco.conexao).toBe(ATUAL);
  });
});

describe("a troca com a chave colada só tira sozinha o celular de outro número se o registro ainda existe", () => {
  async function coladaNoDiferente(servidor: ReturnType<typeof servidorFalso>) {
    montar(servidor);
    await carregar();
    const f = await trocarParaEvolution(servidor);
    servidor.salvarConexao.mockResolvedValueOnce(DIFERENTE);
    celular.leu = true;
    await andar(3000);
    await andar(1500);
    expect(within(f).getByRole("heading", { name: TEXTOS_QR.diferenteTitulo })).toBeInTheDocument();
    return f;
  }

  it("o registro existe: 'Cancelar' desconecta (seção 8), pedindo com a tentativa", async () => {
    const servidor = servidorFalso();
    const f = await coladaNoDiferente(servidor);
    const id = banco.registro!.tentativa;
    fireEvent.click(botao("Cancelar", f));
    await andar(300);
    expect(servidor.desconectarCelular).toHaveBeenCalledWith(expect.objectContaining({ gateway: "evolution", tentativa: id }));
    expect(banco.desconectados).toBe(1);
  });

  it("o outro aparelho salvou (o registro saiu): 'Corrigir os dados' pede com a tentativa, e o servidor não desconecta", async () => {
    const servidor = servidorFalso();
    const f = await coladaNoDiferente(servidor);
    banco.registro = null;
    fireEvent.click(botao("Corrigir os dados", f));
    await andar(400);
    expect(servidor.desconectarCelular).toHaveBeenCalledTimes(1);
    expect(banco.desconectados).toBe(0);
  });

  it("sem o registro gravado (o servidor recusou antes de gravar), vale a seção 8: desconecta sem a tentativa", async () => {
    const servidor = servidorFalso({ marcarQrPendente: vi.fn(async () => ({ ok: false, erro: "dados_invalidos" })) });
    const f = await coladaNoDiferente(servidor);
    fireEvent.click(botao("Cancelar", f));
    await andar(300);
    expect(servidor.desconectarCelular).toHaveBeenCalledTimes(1);
    expect(servidor.desconectarCelular.mock.calls[0]![0]).not.toHaveProperty("tentativa");
    expect(banco.desconectados).toBe(1);
  });
});

describe("as corridas da troca com a chave colada", () => {
  async function coladaNoDiferente(servidor: ReturnType<typeof servidorFalso>) {
    montar(servidor);
    await carregar();
    const f = await trocarParaEvolution(servidor);
    servidor.salvarConexao.mockResolvedValueOnce(DIFERENTE);
    celular.leu = true;
    await andar(3000);
    await andar(1500);
    expect(within(f).getByRole("heading", { name: TEXTOS_QR.diferenteTitulo })).toBeInTheDocument();
    return f;
  }

  it("a gravação ainda no ar: o 'Cancelar' espera por ela e desconecta com a tentativa (o outro aparelho salvou nesse meio-tempo)", async () => {
    let responder!: (r: { ok: boolean }) => void;
    const servidor = servidorFalso({
      marcarQrPendente: vi.fn(
        (d: QrPendente & { lugar: string }) =>
          new Promise((ok) => {
            banco.registro = { ...d, instanceName: d.instanceName || "nina" };
            responder = ok;
          }),
      ),
    });
    const f = await coladaNoDiferente(servidor);
    const id = banco.registro!.tentativa;
    fireEvent.click(botao("Cancelar", f));
    await andar(300);
    expect(servidor.desconectarCelular).not.toHaveBeenCalled();
    banco.registro = null;
    await act(async () => responder({ ok: true }));
    await andar(200);
    expect(servidor.desconectarCelular).toHaveBeenCalledWith(expect.objectContaining({ tentativa: id }));
    expect(banco.desconectados).toBe(0);
  });

  it("o erro_ao_gravar (a resposta do banco pode ter se perdido) conta como 'pode existir': o desconectar vai com a tentativa", async () => {
    const servidor = servidorFalso({
      marcarQrPendente: vi.fn(async (d: QrPendente & { lugar: string }) => {
        banco.registro = { ...d, instanceName: d.instanceName || "nina" };
        return { ok: false, erro: "erro_ao_gravar" };
      }),
    });
    const f = await coladaNoDiferente(servidor);
    const id = banco.registro!.tentativa;
    banco.registro = null;
    fireEvent.click(botao("Cancelar", f));
    await andar(300);
    expect(servidor.desconectarCelular).toHaveBeenCalledWith(expect.objectContaining({ tentativa: id }));
    expect(banco.desconectados).toBe(0);
  });

  it("a gravação que falhou no caminho conta como 'pode existir': o desconectar vai com a tentativa", async () => {
    const servidor = servidorFalso({
      marcarQrPendente: vi.fn(async (d: QrPendente & { lugar: string }) => {
        banco.registro = { ...d, instanceName: d.instanceName || "nina" };
        throw new Error("rede");
      }),
    });
    const f = await coladaNoDiferente(servidor);
    const id = banco.registro!.tentativa;
    banco.registro = null;
    fireEvent.click(botao("Corrigir os dados", f));
    await andar(400);
    expect(servidor.desconectarCelular).toHaveBeenCalledWith(expect.objectContaining({ tentativa: id }));
    expect(banco.desconectados).toBe(0);
  });

  it("'Corrigir os dados': o apagar do registro só sai depois que o desconectar responde", async () => {
    const ordem: string[] = [];
    let soltar!: () => void;
    const servidor = servidorFalso();
    servidor.desconectarCelular.mockImplementationOnce(
      (d: { tentativa?: string }) =>
        new Promise((ok) => {
          ordem.push("desconectar:pedido");
          soltar = () => {
            const achou = !!d.tentativa && registroDa(d.tentativa);
            if (achou) banco.desconectados += 1;
            ordem.push(achou ? "desconectar:desconectou" : "desconectar:ficou");
            ok(achou ? { ok: true } : { ok: true, ficou: true });
          };
        }),
    );
    servidor.apagarQrPendente.mockImplementation(async (d: { tentativa?: string }) => {
      ordem.push("apagar");
      const apagou = !!banco.registro && (!d.tentativa || banco.registro.tentativa === d.tentativa);
      if (apagou) banco.registro = null;
      return { ok: true, apagou };
    });
    const f = await coladaNoDiferente(servidor);
    fireEvent.click(botao("Corrigir os dados", f));
    await andar(400);
    expect(ordem).toEqual(["desconectar:pedido"]);
    await act(async () => soltar());
    await andar(200);
    expect(ordem).toEqual(["desconectar:pedido", "desconectar:desconectou", "apagar"]);
    expect(banco.desconectados).toBe(1);
  });
});

describe("outro aparelho", () => {
  it("a troca começada num aparelho aparece no cartão do outro, que a conclui", async () => {
    const servidor = servidorFalso();
    montar(servidor);
    await carregar();
    await trocarParaEvolution(servidor);
    const id = banco.registro!.tentativa;
    const outro = servidorFalso();
    await outroAparelho(outro);
    expect(linhaPendente()).toBeInTheDocument();
    fireEvent.click(botao("Mostrar o QR code da troca", cartao()));
    await andar(300);
    expect(outro.pedirQrEvolutionRetomada).toHaveBeenCalledWith({ lugar: "troca", tentativa: id, pedir: "qr" });
    celular.leu = true;
    await andar(3000);
    await andar(1500);
    expect(within(fluxo()!).getByRole("heading", { name: "Tudo certo, WhatsApp conectado." })).toBeInTheDocument();
    expect(banco.registro).toBeNull();
  });
});
