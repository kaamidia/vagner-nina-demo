# AGENTS.md

- Fotos (src/features/plataforma/fotos): table public.fotos + private bucket "fotos" (file name = row id); any active member reads/uploads/edits/deletes under RLS from the browser. Why: the team, not only admins, manages the photos.
- Fotos phase 1 must not touch src/edge, supabase/functions or the Nina engine; the "enviar foto" tool, Meta sending, 24h window and history come in phase 2. Why: the owner requires the Nina to keep replying exactly as before.
- New Drizzle migrations are copied verbatim to src/test/banco/base with the next number (base.test.ts checks it). Why: remixes drop drizzle/migrations.
