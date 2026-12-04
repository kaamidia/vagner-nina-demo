// O microfone e o gravador falsos dos testes do ditado (os mesmos do mf2): o getUserMedia entrega um
// stream com uma faixa, e o MediaRecorder entrega um pedaço de áudio no stop().
import { vi } from "vitest";

export const faixas: { stop: ReturnType<typeof vi.fn>; onended?: (() => void) | null }[] = [];
export const gravadores: GravadorFalso[] = [];

export class GravadorFalso {
  static isTypeSupported = vi.fn((t: string) => t === "audio/webm;codecs=opus");
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  dados: BlobPart = "opus-falso";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  constructor(_stream: unknown, opcoes?: { mimeType?: string }) {
    this.mimeType = opcoes?.mimeType ?? "audio/webm";
    gravadores.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([this.dados], { type: this.mimeType }) });
    this.onstop?.();
  }
}

function streamFalso() {
  const faixa = { stop: vi.fn() };
  faixas.push(faixa);
  return { getTracks: () => [faixa] } as unknown as MediaStream;
}

/** Liga o microfone falso (o navegador "grava"). */
export function instalarMicrofone(): { getUserMedia: ReturnType<typeof vi.fn> } {
  const getUserMedia = vi.fn(() => Promise.resolve(streamFalso()));
  vi.stubGlobal("MediaRecorder", GravadorFalso);
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  return { getUserMedia };
}

/** Desliga: o navegador volta a não gravar (o jsdom não tem MediaRecorder). */
export function tirarMicrofone(): void {
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
  faixas.length = 0;
  gravadores.length = 0;
}
