/* O ditado: o texto falado entra no campo (spec). O miolo (gravar, mandar, juntar o
   texto) fica em ditado.ts; o botão, a faixa e o Esc, em Ditar.tsx; quem transcreve, no provedor. */
export {
  AVISO_CAMPO_FECHADO,
  AVISO_DITADO_CORTADO,
  AVISO_DITADO_NAO_COUBE,
  BotaoDitar,
  FaixaDitado,
  ROTULO_DITAR,
  colocarNoCampo,
  useDitarCampo,
  type CampoDeTexto,
  type DitadoDoCampo,
  type OpcoesDitarCampo,
} from "./Ditar";
export { ProvedorDitado, useProvedorDitado, type ContextoDitado } from "./ProvedorDitado";
export {
  inserirDitado,
  textoErroDitado,
  type AudioDitado,
  type ResultadoDitado,
  type TranscreverDitado,
} from "./ditado";
