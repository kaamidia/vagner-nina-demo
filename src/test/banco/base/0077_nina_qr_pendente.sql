-- nina_qr_pendente (30/11/2026, envio unico; docs/spec-qr-whatsapp.md, secao 10). A tentativa de
-- conectar a Evolution que falta ler o QR code, guardada no banco para outra aba ou outro aparelho
-- do mesmo admin retomar o QR (o onboarding e a troca de WhatsApp da Configuracao). Guarda so o que
-- nao e segredo: o lugar, a tentativa, a base do servidor, o nome da instancia e o numero digitado.
-- Nunca a chave nem o token (o servidor refaz o token da instancia a cada uso).
--   1. qr_pendentes: uma linha por membro (a chave primaria). A tentativa nova do mesmo membro
--      substitui a anterior. iniciada_em e quando a tentativa comecou (o "Conectar"); gravado_em e
--      a hora da ultima gravacao: o registro vale 30 minutos.
--   2. qr_pendente_gravar(p_membro, p_lugar, p_tentativa, p_iniciada_em, p_server_url, p_instancia,
--      p_numero): grava ou substitui a linha do membro, com gravado_em = now(), e devolve 'gravada'.
--      A mesma tentativa renova os 30 minutos e guarda o inicio da primeira gravacao. Outra
--      tentativa so substitui a linha se comecou estritamente depois da que esta la (ou se a que esta
--      la venceu); senao, nada muda e volta 'obsoleta' (a gravacao atrasada, ou a regravacao, de uma
--      tentativa mais velha nao apaga a mais nova). O inicio e o "Conectar" no relogio da tela, o
--      mesmo em todas as gravacoes da tentativa (sem inicio, vale o agora do banco). O membro tem de
--      ser admin ativo; senao, sem_acesso (nada gravado).
--   3. qr_pendente_ler(p_membro, p_lugar default null): {tentativa, lugar, serverUrl, instanceName,
--      numero} do membro admin ativo, naquele lugar (null = qualquer um), gravado ha menos de 30
--      minutos; senao, null.
--   4. qr_pendente_apagar(p_membro, p_tentativa default null): apaga a linha do membro (so a daquela
--      tentativa, quando vem). Devolve se apagou.
-- As 3 funcoes sao security definer e so o servidor chama (service_role, pelo supabaseAdmin), depois
-- de conferir o admin da sessao. A tabela fica com RLS ligada, sem policy, e sem nenhum privilegio
-- para anon, authenticated nem service_role (como a consultora_perguntas).
-- Depende de: a base 0000 (membros e o enum papel_membro; a trava confere). Ordem: sozinho; pode
-- ir antes ou depois de qualquer outro envio. Com o codigo de hoje no ar, nada muda: ninguem le
-- nem grava a tabela. O types.ts ganha a tabela e as 3 funcoes.
-- Nada e semeado, sem enum novo, sem tempo real, sem gatilho em auth.users e sem cron: a
-- preparar_copia() nao muda; o remix leva a tabela vazia, que e o comeco certo da copia. So
-- acrescenta. Pode rodar duas vezes. Sem BEGIN/COMMIT. Todo o texto e ASCII.
-- Antes e depois de aplicar, conferir em producao, por SELECT puro (uma instrucao; nao le a tabela):
--   select 'tabela' as o, concat_ws(' ', c.relrowsecurity, (select count(*) from
--   pg_catalog.pg_policy p where p.polrelid = c.oid), has_table_privilege('authenticated', c.oid,
--   'select'), has_table_privilege('service_role', c.oid, 'select')) as a from pg_catalog.pg_class c
--   where c.oid = to_regclass('public.qr_pendentes') union all select e.nome, case when p.oid is
--   null then 'ausente' when md5(p.prosrc) = e.h then 'envio' else 'outro' end || ' ' ||
--   coalesce(concat_ws(' ', p.prosecdef, p.provolatile, array_to_string(p.proconfig, ','),
--   has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role',
--   p.oid, 'execute')), '') from (values
--   ('qr_pendente_gravar(uuid, text, uuid, timestamptz, text, text, text)', '8dd21ab882e17bcc1731c072912c2cb5'),
--   ('qr_pendente_ler(uuid, text)', 'f4a616ef2255fdca7c153a0a9200f355'),
--   ('qr_pendente_apagar(uuid, uuid)', '33b8e72eed58eda7f1a50006e5b5991c')) e(nome, h) left join pg_catalog.pg_proc p
--   on p.oid = to_regprocedure('public.' || e.nome) order by 1
-- Antes: so as 3 funcoes, 'ausente'. Depois: a tabela 't 0 f f' e as 3 'envio t v search_path=""
-- f t' (a qr_pendente_ler com 's' no lugar do 'v'). Se o agente do Lovable
-- reformatar um corpo, sai 'outro': comparar o arquivo de drizzle/ com este e so seguir se a
-- diferenca for de forma.

-- ---------------------------------------------------------------------
-- Trava: sem a tabela membros ou o enum papel_membro (base 0000), para. Tambem para se a tabela
-- qr_pendentes ja existir com outras colunas, ou se uma das 3 funcoes ja existir com outro texto:
-- outra entrega mexeu nelas, e este envio desfaria a mudanca. Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_colunas text;
  v_mudou text;
begin
  if to_regclass('public.membros') is null or to_regtype('public.papel_membro') is null then
    raise exception using message = 'falta_a_estrutura_inicial',
      hint = 'Este banco precisa da tabela public.membros e do enum public.papel_membro (base 0000).';
  end if;
  if to_regclass('public.qr_pendentes') is not null then
    select string_agg(a.attname || ' ' || pg_catalog.format_type(a.atttypid, a.atttypmod), ', '
                      order by a.attnum)
      into v_colunas
      from pg_catalog.pg_attribute a
     where a.attrelid = 'public.qr_pendentes'::regclass and a.attnum > 0 and not a.attisdropped;
    if v_colunas is distinct from 'membro_id uuid, lugar text, tentativa uuid, iniciada_em timestamp '
       || 'with time zone, server_url text, instancia text, numero text, gravado_em timestamp with '
       || 'time zone' then
      raise exception using message = 'qr_pendentes_de_outra_entrega',
        hint = 'A tabela public.qr_pendentes ja existe com outras colunas: ' || coalesce(v_colunas, '');
    end if;
  end if;
  select string_agg(e.nome, ', ' order by e.nome)
    into v_mudou
    from (values
      ('qr_pendente_gravar(uuid, text, uuid, timestamptz, text, text, text)', '8dd21ab882e17bcc1731c072912c2cb5'),
      ('qr_pendente_ler(uuid, text)', 'f4a616ef2255fdca7c153a0a9200f355'),
      ('qr_pendente_apagar(uuid, uuid)', '33b8e72eed58eda7f1a50006e5b5991c')
    ) e(nome, h)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where md5(p.prosrc) <> e.h;
  if v_mudou is not null then
    raise exception using message = 'qr_pendente_de_outra_entrega',
      hint = 'Ja existem com outro texto: ' || v_mudou;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. qr_pendentes
-- ---------------------------------------------------------------------
create table if not exists public.qr_pendentes (
  membro_id uuid primary key references public.membros (id) on delete cascade,
  lugar text not null,
  tentativa uuid not null,
  iniciada_em timestamptz not null,
  server_url text not null,
  instancia text not null,
  numero text not null,
  gravado_em timestamptz not null default now(),
  constraint qr_pendentes_lugar check (lugar in ('onboarding', 'troca')),
  constraint qr_pendentes_server_url check (
    server_url like 'https://%' and char_length(server_url) <= 2000),
  constraint qr_pendentes_instancia check (char_length(instancia) between 1 and 100),
  constraint qr_pendentes_numero check (char_length(numero) between 1 and 40)
);

-- so as funcoes abaixo (security definer) leem e gravam: nem o servidor faz SELECT
alter table public.qr_pendentes enable row level security;
revoke all on table public.qr_pendentes from public, anon, authenticated, service_role;
-- GRANT explicito (regra do agente do Lovable para toda tabela nova): so para o postgres, o dono
-- das funcoes que leem e gravam a tabela. Nenhum papel do app ganha acesso.
grant select, insert, update, delete on table public.qr_pendentes to postgres;

-- ---------------------------------------------------------------------
-- 2. A gravacao (servidor): a entrada no QR da Evolution e cada volta a ele
-- ---------------------------------------------------------------------
-- O servidor confere o admin da sessao, confere o endereco (so https, sem rede interna) e passa o
-- id do membro, a base do servidor e o inicio da tentativa (o "Conectar", no relogio da tela, o mesmo
-- em todas as gravacoes dela). Na mesma escrita (sem janela entre ler e gravar): a mesma tentativa
-- renova os 30 minutos e guarda o inicio de antes; outra tentativa so toma o lugar se comecou
-- estritamente depois da que esta la, ou se a que esta la venceu. Senao, 'obsoleta': a gravacao
-- atrasada, ou a regravacao, de uma tentativa mais velha nao apaga a mais nova. Os relogios de dois
-- aparelhos do mesmo admin so importam quando os dois comecam tentativas quase ao mesmo tempo.
create or replace function public.qr_pendente_gravar(
  p_membro uuid,
  p_lugar text,
  p_tentativa uuid,
  p_iniciada_em timestamptz,
  p_server_url text,
  p_instancia text,
  p_numero text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agora timestamptz := pg_catalog.now();
  v_inicio timestamptz := coalesce(p_iniciada_em, pg_catalog.now());
  v_gravadas integer;
begin
  if p_membro is null
     or not exists (select 1 from public.membros m
                     where m.id = p_membro and m.ativo and m.papel = 'admin') then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  insert into public.qr_pendentes as q
    (membro_id, lugar, tentativa, iniciada_em, server_url, instancia, numero, gravado_em)
  values (p_membro, p_lugar, p_tentativa, v_inicio, p_server_url, p_instancia, p_numero, v_agora)
  on conflict (membro_id) do update
     set lugar = excluded.lugar,
         tentativa = excluded.tentativa,
         iniciada_em = case when q.tentativa = excluded.tentativa then q.iniciada_em
                            else excluded.iniciada_em end,
         server_url = excluded.server_url,
         instancia = excluded.instancia,
         numero = excluded.numero,
         gravado_em = excluded.gravado_em
   where q.tentativa = excluded.tentativa
      or q.iniciada_em < excluded.iniciada_em
      or q.gravado_em <= v_agora - interval '30 minutes';
  get diagnostics v_gravadas = row_count;
  return case when v_gravadas > 0 then 'gravada' else 'obsoleta' end;
end;
$$;
revoke execute on function public.qr_pendente_gravar(uuid, text, uuid, timestamptz, text, text, text)
  from public, anon, authenticated;
grant execute on function public.qr_pendente_gravar(uuid, text, uuid, timestamptz, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------
-- 3. A leitura (servidor): a retomada e a linha da troca pendente
-- ---------------------------------------------------------------------
-- So a linha do membro admin ativo, naquele lugar (null = qualquer um, para o desconectar conferir
-- a tentativa), gravada ha menos de 30 minutos. A vencida nao volta e fica ate a proxima gravacao
-- ou o proximo apagar do mesmo membro.
create or replace function public.qr_pendente_ler(p_membro uuid, p_lugar text default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
           'tentativa', q.tentativa,
           'lugar', q.lugar,
           'serverUrl', q.server_url,
           'instanceName', q.instancia,
           'numero', q.numero)
    from public.qr_pendentes q
    join public.membros m on m.id = q.membro_id and m.ativo and m.papel = 'admin'
   where q.membro_id = p_membro
     and (p_lugar is null or q.lugar = p_lugar)
     and q.gravado_em > pg_catalog.now() - interval '30 minutes'
$$;
revoke execute on function public.qr_pendente_ler(uuid, text) from public, anon, authenticated;
grant execute on function public.qr_pendente_ler(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- 4. O apagar (servidor): o salvar que deu certo, a volta ao formulario, o Descartar e o Sair
-- ---------------------------------------------------------------------
-- Com a tentativa, so apaga a linha se ela ainda e dessa tentativa (a de outra tentativa, mais
-- nova, fica). Sem a tentativa (o Sair), apaga a linha do membro.
create or replace function public.qr_pendente_apagar(p_membro uuid, p_tentativa uuid default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_apagadas integer;
begin
  delete from public.qr_pendentes q
   where q.membro_id = p_membro
     and (p_tentativa is null or q.tentativa = p_tentativa);
  get diagnostics v_apagadas = row_count;
  return v_apagadas > 0;
end;
$$;
revoke execute on function public.qr_pendente_apagar(uuid, uuid) from public, anon, authenticated;
grant execute on function public.qr_pendente_apagar(uuid, uuid) to service_role;
