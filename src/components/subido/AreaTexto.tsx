import { useRef, type ReactNode, type Ref, type TextareaHTMLAttributes } from "react";
import { BotaoDitar, FaixaDitado, useDitarCampo, type OpcoesDitarCampo } from "@/components/ditado/Ditar";
import { MensagemCampo, classesCampo as campo } from "./Campo";
import { cx, type Classes } from "./cx";
import estilos from "./AreaTexto.module.css";

const s = estilos as Classes<"area" | "contador" | "topoFim">;

/** O ditado do campo: o limite (quando não é o `maxCaracteres`) e de quem é o texto. */
export type DitarAreaTexto = boolean | Pick<OpcoesDitarCampo, "limite" | "chave">;

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id" | "rows" | "maxLength"> & {
  id: string;
  rotulo: string;
  erro?: string | undefined;
  dica?: ReactNode;
  /** Altura inicial em linhas (padrão 4). Onde há `field-sizing`, cresce com o texto. */
  linhas?: number | undefined;
  /** Limite de caracteres. Com `value` controlado, mostra "n/máx"; sem ele, "Até máx". */
  maxCaracteres?: number | undefined;
  /**
   * O botão Ditar na linha do rótulo: o texto falado entra no cursor, sem passar do `maxCaracteres`
   * (ou do `limite` dado). Só em campo de frase, nunca em nome, telefone, e-mail ou número. Aparece só
   * com um ProvedorDitado em volta e num navegador que grava áudio.
   */
  ditar?: DitarAreaTexto | undefined;
};

/**
 * Texto longo. Raio de item e não pílula: pílula com três linhas lê como balão.
 * O contador só conta quando o pai controla o valor.
 */
export function AreaTexto({ ditar, ...props }: Props) {
  if (ditar) return <AreaTextoDitavel {...props} opcoes={ditar === true ? {} : ditar} />;
  return <Area {...props} />;
}

function AreaTextoDitavel({
  opcoes,
  ...props
}: Omit<Props, "ditar"> & { opcoes: Pick<OpcoesDitarCampo, "limite" | "chave"> }) {
  const campoRef = useRef<HTMLTextAreaElement>(null);
  const ditado = useDitarCampo({
    campo: campoRef,
    ...opcoes,
    desligado: !!props.disabled || !!props.readOnly,
  });
  return (
    <Area
      {...props}
      campoRef={campoRef}
      acao={<BotaoDitar ditado={ditado} />}
      faixa={<FaixaDitado ditado={ditado} />}
    />
  );
}

function Area({
  id,
  rotulo,
  erro,
  dica,
  linhas = 4,
  maxCaracteres,
  className,
  campoRef,
  acao,
  faixa,
  ...area
}: Omit<Props, "ditar"> & {
  campoRef?: Ref<HTMLTextAreaElement> | undefined;
  /** O controle na linha do rótulo, antes do contador (o Ditar). */
  acao?: ReactNode;
  /** O que fica logo abaixo da caixa, antes da dica (a faixa do ditado). */
  faixa?: ReactNode;
}) {
  const idContador = `${id}-contador`;
  const descricao = [
    erro ? `${id}-erro` : dica ? `${id}-dica` : null,
    maxCaracteres ? idContador : null,
  ]
    .filter(Boolean)
    .join(" ");
  const usados = typeof area.value === "string" ? area.value.length : null;
  const perto = maxCaracteres && usados !== null && usados >= maxCaracteres * 0.9;

  const contador = maxCaracteres ? (
    <span
      id={idContador}
      className={s.contador}
      data-perto={perto || undefined}
      aria-live={perto ? "polite" : undefined}
    >
      {usados !== null ? `${usados}/${maxCaracteres}` : `Até ${maxCaracteres} caracteres`}
    </span>
  ) : null;

  return (
    <div className={cx(campo.campo, className)} data-campo data-invalido={erro ? "" : undefined}>
      <div className={campo.topo}>
        <label htmlFor={id} className={campo.rotulo}>
          {rotulo}
        </label>
        {acao ? (
          <span className={s.topoFim}>
            {acao}
            {contador}
          </span>
        ) : (
          contador
        )}
      </div>
      <textarea
        {...area}
        ref={campoRef}
        id={id}
        rows={linhas}
        maxLength={maxCaracteres}
        className={s.area}
        aria-invalid={erro ? true : undefined}
        aria-describedby={descricao || undefined}
      />
      {faixa}
      <MensagemCampo id={id} erro={erro} dica={dica} />
    </div>
  );
}
