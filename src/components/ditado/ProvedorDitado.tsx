// Quem transcreve o ditado dos campos de texto (Ditar.tsx) e a vez de cada um. A plataforma monta o
// provedor com a função de servidor de qualquer membro (Layout); o onboarding, com a dele (só admin).
// Sem provedor (ou sem `transcrever`), nenhum campo mostra o botão Ditar.
import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";

import type { TranscreverDitado } from "./ditado";

export interface ContextoDitado {
  transcrever: TranscreverDitado;
  /**
   * Um ditado por vez na tela (o microfone é um só): quem começa a gravar para o que estava em curso.
   * `cancelar` é o do dono, chamado se outro campo tomar a vez.
   */
  tomarVez: (dono: object, cancelar: () => void) => void;
  /** O dono terminou (ou saiu da tela): a vez fica livre. */
  soltarVez: (dono: object) => void;
}

const Contexto = createContext<ContextoDitado | null>(null);

export function ProvedorDitado({
  transcrever,
  children,
}: {
  /** Sem ela, os campos ficam sem o botão (a tela de exemplo sem servidor, os testes). */
  transcrever: TranscreverDitado | undefined;
  children: ReactNode;
}) {
  const vez = useRef<{ dono: object; cancelar: () => void } | null>(null);
  // a função muda de identidade a cada render de quem monta o provedor: o contexto lê a mais nova
  const atual = useRef(transcrever);
  atual.current = transcrever;
  const ligado = !!transcrever;
  const valor = useMemo<ContextoDitado | null>(
    () =>
      ligado
        ? {
            transcrever: (e) =>
              atual.current ? atual.current(e) : Promise.reject(new Error("sem_transcrever")),
            tomarVez: (dono, cancelar) => {
              const antes = vez.current;
              vez.current = { dono, cancelar };
              if (antes && antes.dono !== dono) antes.cancelar();
            },
            soltarVez: (dono) => {
              if (vez.current?.dono === dono) vez.current = null;
            },
          }
        : null,
    [ligado],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

/** O provedor do ditado em volta (null = sem ditado aqui). */
export function useProvedorDitado(): ContextoDitado | null {
  return useContext(Contexto);
}
