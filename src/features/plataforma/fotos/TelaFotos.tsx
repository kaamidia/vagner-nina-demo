import { useId, useRef, useState, type FormEvent } from "react";
import { ImagePlus, Pause, Pencil, Play, Trash2, X } from "lucide-react";

import { Aviso, Botao, Campo } from "@/components/subido";
import { type Classes } from "@/components/subido/cx";

import { VistaArea } from "../AreaVazia";
import { Carregando, ErroLeitura } from "../dados/estados";
import { useAcoesFotos, useFotos, type Foto } from "./dados";
import {
  MAX_DETALHE,
  MAX_LEGENDA,
  categoriasDe,
  erroDoArquivo,
  filtrarFotos,
  lerEtiquetas,
  type FiltroFotos,
} from "./regras";
import estilos from "./TelaFotos.module.css";

const s = estilos as Classes<"acoes" | "barra" | "botoes" | "busca" | "cartao" | "categoria" | "chip" | "chips" | "confirmar" | "conta" | "corpo" | "detalhe" | "etiquetas" | "fechar" | "grade" | "imagem" | "legenda" | "nada" | "oculto" | "painel" | "painelTitulo" | "painelTopo" | "rotulo" | "select" | "selo" | "soltar" | "texto" | "vazio">;

// A área Fotos (fase 1): a equipe sobe fotos com categoria, detalhe e legenda, filtra, pausa,
// edita e apaga. A Nina ainda não usa as fotos (a ferramenta de enviar fica para a fase 2).

type Formulario = { categoria: string; detalhe: string; legenda: string };
const VAZIO: Formulario = { categoria: "", detalhe: "", legenda: "" };

function Etiquetas({
  valor,
  mudar,
  categorias,
}: {
  valor: Formulario;
  mudar: (v: Formulario) => void;
  categorias: string[];
}) {
  const id = useId();
  return (
    <>
      <Campo
        id={`${id}-cat`}
        rotulo="Categoria"
        placeholder="Ex.: virilha, axila, moto"
        list={`${id}-lista`}
        maxLength={60}
        required
        value={valor.categoria}
        onChange={(e) => mudar({ ...valor, categoria: e.target.value })}
      />
      <datalist id={`${id}-lista`}>
        {categorias.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <Campo
        id={`${id}-det`}
        rotulo="Detalhe (opcional)"
        placeholder="Ex.: 2 sessões"
        maxLength={MAX_DETALHE}
        value={valor.detalhe}
        onChange={(e) => mudar({ ...valor, detalhe: e.target.value })}
      />
      <label className={s.rotulo} htmlFor={`${id}-leg`}>
        Legenda (vai junto no WhatsApp)
      </label>
      <textarea
        id={`${id}-leg`}
        className={s.texto}
        rows={3}
        maxLength={MAX_LEGENDA}
        placeholder="Ex.: Antes e depois de 2 sessões na virilha"
        value={valor.legenda}
        onChange={(e) => mudar({ ...valor, legenda: e.target.value })}
      />
      <span className={s.conta}>
        {valor.legenda.length}/{MAX_LEGENDA}
      </span>
    </>
  );
}

function FormSubir({ categorias, fechar }: { categorias: string[]; fechar: () => void }) {
  const { subir } = useAcoesFotos();
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [valor, setValor] = useState<Formulario>(VAZIO);
  const [erro, setErro] = useState<string | null>(null);
  const [feitas, setFeitas] = useState(0);
  const entrada = useRef<HTMLInputElement>(null);

  const escolher = (lista: FileList | null) => {
    const todos = [...(lista ?? [])];
    const ruim = todos.map(erroDoArquivo).find((e) => e);
    setErro(ruim ?? null);
    setArquivos(ruim ? [] : todos);
  };

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!arquivos.length) return setErro("Escolha pelo menos uma foto.");
    const et = lerEtiquetas(valor);
    if (!et.ok) return setErro(et.erro);
    setErro(null);
    setFeitas(0);
    try {
      for (const arquivo of arquivos) {
        await subir.mutateAsync({ arquivo, etiquetas: et.valor });
        setFeitas((n) => n + 1);
      }
      fechar();
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não deu para subir.");
    }
  };

  return (
    <form className={s.painel} onSubmit={enviar} aria-label="Subir fotos">
      <div className={s.painelTopo}>
        <h2 className={s.painelTitulo}>Subir fotos</h2>
        <button type="button" className={s.fechar} onClick={fechar} aria-label="Fechar">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <label className={s.soltar}>
        <ImagePlus size={22} aria-hidden="true" />
        <span>{arquivos.length ? `${arquivos.length} foto(s) escolhida(s)` : "Escolher fotos (JPG ou PNG, até 5 MB)"}</span>
        <input
          ref={entrada}
          type="file"
          accept="image/jpeg,image/png"
          multiple
          className={s.oculto}
          aria-label="Escolher fotos"
          onChange={(e) => escolher(e.target.files)}
        />
      </label>
      <Etiquetas valor={valor} mudar={setValor} categorias={categorias} />
      {erro ? <Aviso tom="erro" compacto>{erro}</Aviso> : null}
      <div className={s.acoes}>
        <Botao type="button" variante="contorno" onClick={fechar}>
          Cancelar
        </Botao>
        <Botao type="submit" carregando={subir.isPending}>
          {subir.isPending ? `Subindo ${feitas + 1} de ${arquivos.length}` : "Subir"}
        </Botao>
      </div>
    </form>
  );
}

function CartaoFoto({ foto, categorias }: { foto: Foto; categorias: string[] }) {
  const { editar, apagar } = useAcoesFotos();
  const [editando, setEditando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [valor, setValor] = useState<Formulario>(VAZIO);
  const [erro, setErro] = useState<string | null>(null);

  const abrir = () => {
    setValor({ categoria: foto.categoria, detalhe: foto.detalhe ?? "", legenda: foto.legenda ?? "" });
    setErro(null);
    setEditando(true);
  };
  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    const et = lerEtiquetas(valor);
    if (!et.ok) return setErro(et.erro);
    try {
      await editar.mutateAsync({ id: foto.id, ...et.valor });
      setEditando(false);
    } catch (f) {
      setErro(f instanceof Error ? f.message : "Não deu para salvar.");
    }
  };

  return (
    <li className={s.cartao} data-pausada={foto.pausada || undefined} aria-label={`Foto ${foto.categoria}`}>
      <div className={s.imagem}>
        {foto.url ? <img src={foto.url} alt={foto.legenda ?? foto.categoria} loading="lazy" /> : null}
        {foto.pausada ? <span className={s.selo}>Pausada</span> : null}
      </div>
      {editando ? (
        <form className={s.corpo} onSubmit={salvar} aria-label="Editar etiquetas">
          <Etiquetas valor={valor} mudar={setValor} categorias={categorias} />
          {erro ? <Aviso tom="erro" compacto>{erro}</Aviso> : null}
          <div className={s.acoes}>
            <Botao type="button" variante="contorno" tamanho="compacto" onClick={() => setEditando(false)}>
              Cancelar
            </Botao>
            <Botao type="submit" tamanho="compacto" carregando={editar.isPending}>
              Salvar
            </Botao>
          </div>
        </form>
      ) : (
        <div className={s.corpo}>
          <div className={s.etiquetas}>
            <span className={s.categoria}>{foto.categoria}</span>
            {foto.detalhe ? <span className={s.detalhe}>{foto.detalhe}</span> : null}
          </div>
          <p className={s.legenda}>{foto.legenda ?? "Sem legenda"}</p>
          {confirmar ? (
            <div className={s.confirmar} role="alert">
              <span>Apagar esta foto de vez?</span>
              <div className={s.acoes}>
                <Botao variante="contorno" tamanho="compacto" onClick={() => setConfirmar(false)}>
                  Não
                </Botao>
                <Botao variante="perigo" tamanho="compacto" carregando={apagar.isPending} onClick={() => apagar.mutate(foto.id)}>
                  Apagar
                </Botao>
              </div>
            </div>
          ) : (
            <div className={s.botoes}>
              <Botao variante="suave" tamanho="compacto" icone={<Pencil size={16} />} onClick={abrir}>
                Editar
              </Botao>
              <Botao
                variante="suave"
                tamanho="compacto"
                icone={foto.pausada ? <Play size={16} /> : <Pause size={16} />}
                carregando={editar.isPending}
                onClick={() => editar.mutate({ id: foto.id, pausada: !foto.pausada })}
              >
                {foto.pausada ? "Ativar" : "Pausar"}
              </Botao>
              <Botao variante="discreto" tamanho="compacto" icone={<Trash2 size={16} />} onClick={() => setConfirmar(true)}>
                Apagar
              </Botao>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function TelaFotos() {
  const fotos = useFotos();
  const { conectado } = useAcoesFotos();
  const [subindo, setSubindo] = useState(false);
  const [filtro, setFiltro] = useState<FiltroFotos>({ categoria: null, situacao: "todas", busca: "" });
  const idBusca = useId();

  const todas = fotos.data ?? [];
  const categorias = categoriasDe(todas);
  const vistas = filtrarFotos(todas, filtro);

  return (
    <VistaArea area="fotos">
      <div className={s.barra}>
        <Botao icone={<ImagePlus size={18} />} onClick={() => setSubindo(true)} disabled={!conectado || subindo}>
          Subir fotos
        </Botao>
        <Campo
          id={idBusca}
          rotulo="Buscar"
          rotuloOculto
          placeholder="Buscar por categoria, detalhe ou legenda"
          value={filtro.busca}
          onChange={(e) => setFiltro({ ...filtro, busca: e.target.value })}
          className={s.busca}
        />
        <select
          aria-label="Situação"
          className={s.select}
          value={filtro.situacao}
          onChange={(e) => setFiltro({ ...filtro, situacao: e.target.value as FiltroFotos["situacao"] })}
        >
          <option value="todas">Todas</option>
          <option value="ativas">Só ativas</option>
          <option value="pausadas">Só pausadas</option>
        </select>
      </div>
      {categorias.length ? (
        <div className={s.chips} role="group" aria-label="Categorias">
          {[null, ...categorias].map((c) => (
            <button
              key={c ?? "todas"}
              type="button"
              className={s.chip}
              aria-pressed={filtro.categoria === c}
              onClick={() => setFiltro({ ...filtro, categoria: c })}
            >
              {c ?? "Todas as categorias"}
            </button>
          ))}
        </div>
      ) : null}
      {subindo ? <FormSubir categorias={categorias} fechar={() => setSubindo(false)} /> : null}
      {fotos.isPending && conectado ? (
        <Carregando forma="cartao" quantos={3} rotulo="Carregando as fotos" />
      ) : fotos.isError ? (
        <ErroLeitura tentarDeNovo={() => void fotos.refetch()} erro={null} />
      ) : !todas.length ? (
        <div className={s.vazio}>
          <h2>Nenhuma foto ainda</h2>
          <p>Suba fotos com uma categoria (ex.: virilha) e uma legenda curta. A Nina ainda não envia fotos: isso chega na próxima etapa.</p>
        </div>
      ) : !vistas.length ? (
        <p className={s.nada}>Nenhuma foto com esse filtro.</p>
      ) : (
        <ul className={s.grade}>
          {vistas.map((f) => (
            <CartaoFoto key={f.id} foto={f} categorias={categorias} />
          ))}
        </ul>
      )}
    </VistaArea>
  );
}
