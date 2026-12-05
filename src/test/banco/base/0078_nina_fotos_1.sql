-- nina_fotos_1 (Fotos, fase 1): a tabela das fotos com etiquetas e as regras do bucket privado
-- 'fotos'. Só acrescenta; nada do motor (nina-worker, nina-whatsapp, nina-ligacoes) lê isto ainda.
-- O id é também o nome do arquivo no bucket 'fotos' (sem pasta e sem extensão).
create table if not exists public.fotos (
  id uuid primary key,
  categoria text not null check (char_length(btrim(categoria)) between 1 and 60),
  detalhe text check (detalhe is null or char_length(detalhe) <= 60),
  legenda text check (legenda is null or char_length(legenda) <= 200),
  mime text not null check (mime in ('image/jpeg', 'image/png')),
  tamanho integer not null check (tamanho between 1 and 5242880),
  pausada boolean not null default false,
  criado_por uuid references public.membros (id) on delete set null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create index if not exists fotos_categoria_idx on public.fotos (lower(categoria));
create index if not exists fotos_criado_por_idx on public.fotos (criado_por);

grant select, insert, update, delete on table public.fotos to authenticated;
grant all on table public.fotos to service_role;
alter table public.fotos enable row level security;

drop policy if exists fotos_membro_le on public.fotos;
create policy fotos_membro_le on public.fotos
  for select to authenticated using ((select public.eh_membro()));
drop policy if exists fotos_membro_cria on public.fotos;
create policy fotos_membro_cria on public.fotos
  for insert to authenticated with check ((select public.eh_membro()));
drop policy if exists fotos_membro_edita on public.fotos;
create policy fotos_membro_edita on public.fotos
  for update to authenticated using ((select public.eh_membro())) with check ((select public.eh_membro()));
drop policy if exists fotos_membro_apaga on public.fotos;
create policy fotos_membro_apaga on public.fotos
  for delete to authenticated using ((select public.eh_membro()));

-- quem subiu e a hora da edição vêm do banco, não da tela; o arquivo (id, tipo, tamanho) não muda
create or replace function public.fotos_antes_gravar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.categoria := btrim(new.categoria);
  new.detalhe := nullif(btrim(coalesce(new.detalhe, '')), '');
  new.legenda := nullif(btrim(coalesce(new.legenda, '')), '');
  if tg_op = 'INSERT' then
    new.criado_por := (select m.id from public.membros m where m.user_id = auth.uid() and m.ativo limit 1);
    new.criado_em := now();
  else
    new.id := old.id;
    new.mime := old.mime;
    new.tamanho := old.tamanho;
    new.criado_por := old.criado_por;
    new.criado_em := old.criado_em;
  end if;
  new.atualizado_em := now();
  return new;
end;
$$;
revoke execute on function public.fotos_antes_gravar() from public, anon, authenticated;

drop trigger if exists fotos_antes_gravar on public.fotos;
create trigger fotos_antes_gravar before insert or update on public.fotos
  for each row execute function public.fotos_antes_gravar();

-- Storage: bucket privado 'fotos' ({foto_id}, sem pasta). Todo membro lê, sobe e apaga.
drop policy if exists fotos_membro_le on storage.objects;
create policy fotos_membro_le on storage.objects
  for select to authenticated
  using (bucket_id = 'fotos' and (select public.eh_membro()));
drop policy if exists fotos_membro_grava on storage.objects;
create policy fotos_membro_grava on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'fotos'
    and (select public.eh_membro())
    and coalesce(array_length(storage.foldername(name), 1), 0) = 0
    and name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );
drop policy if exists fotos_membro_apaga on storage.objects;
create policy fotos_membro_apaga on storage.objects
  for delete to authenticated
  using (bucket_id = 'fotos' and (select public.eh_membro()));