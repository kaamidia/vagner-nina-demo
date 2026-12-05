import { createFileRoute } from "@tanstack/react-router";

import { CarregandoArea, ESPERA_ESQUELETO_MS } from "@/features/plataforma/AreaVazia";
import { TelaFotos } from "@/features/plataforma/fotos";

// As Fotos da equipe (fase 1: guardar e etiquetar; a Nina ainda não envia).
export const Route = createFileRoute("/app/fotos")({
  component: TelaFotos,
  pendingComponent: () => <CarregandoArea area="fotos" />,
  pendingMs: ESPERA_ESQUELETO_MS,
  pendingMinMs: 0,
});
