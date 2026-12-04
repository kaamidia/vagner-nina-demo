-- nina_etapas_criar_arquivar (30/11/2026, envio único; docs/spec-etapas-criar-arquivar.md).
-- O admin cria etapas do Kanban e arquiva uma etapa que ainda tem leads, levando os leads para outra
-- etapa do mesmo tipo no mesmo passo. Apagar etapa continua proibido (apagar é arquivar), e
-- restaurar continua sendo o update direto de arquivada (agora sujeito ao teto).
--   1. etapas_teto_abertas(): o teto, 10 etapas abertas não arquivadas. Mudar o número = recriar
--      esta função numa migration nova. Só as funções abaixo chamam.
--   2. tg_etapas_teto() e o gatilho etapas_teto (before insert or update of arquivada, tipo): a
--      etapa que passa a ser aberta e ativa (criada, restaurada ou que virou aberta) só entra com
--      vaga; senão, limite_etapas. As etapas do dado inicial (com chave) não passam por ele na
--      inserção, para a preparar_copia() nunca parar aqui.
--   3. criar_etapa(p_nome, p_cor default null) (admin): a etapa nova, aberta, sem a Nina poder
--      mover para ela, depois da última aberta ativa (e das arquivadas que vêm logo depois dela) e
--      antes de Ganho e Perdido, arquivados ou não. Sem espaço na ordem, empurra as seguintes de 10
--      em 10. Sem cor, o tom
--      seguinte ao da última aberta no rodízio da tela (e diferente do da etapa seguinte). Devolve o
--      id. Erros: sem_acesso, nome_vazio, limite_tamanho (mais de 32 letras), cor_invalida,
--      limite_etapas.
--   4. arquivar_etapa(p_etapa, p_destino default null) (admin): leva os leads da etapa (se houver)
--      para o destino e arquiva, tudo na mesma transação. O destino é outra etapa, não arquivada e
--      do mesmo tipo (aberta com aberta). Devolve quantos leads foram levados (0 sem leads, e 0 se
--      a etapa já estava arquivada). Erros: sem_acesso, nao_encontrado, etapa_com_leads (tem leads
--      e veio sem destino), destino_invalido, sem_etapa_de_entrada (a última aberta, do gatilho
--      tg_etapas_arquivar).
--   5. tg_contatos_historico recriada (base 0000): o movimento feito pela arquivar_etapa (a marca
--      nina.arquivando_etapa, só dentro dela) fica no histórico com ator 'sistema' e o membro que
--      arquivou em membro_id. Os outros movimentos ficam como antes.
--   6. nina_mover_etapa recriada (base 0006): a trava da decisão 3 olha o último movimento da Nina
--      ou de pessoa, sem contar os do sistema. Assim o arquivamento não tira o lead da Nina nem o
--      devolve a ela: quem cuidava continua cuidando. Hoje o único movimento do sistema é a chegada
--      do lead (o 1º do histórico), que já não travava; nada muda para os dados que existem.
-- Todas com a mesma trava da ordem das etapas (pg_advisory_xact_lock(hashtext('nina.etapas')), a
-- do tg_etapas_arquivar e da reordenar_etapas): criar, arquivar, reordenar e restaurar não se
-- cruzam.
-- Depende de: a base até a 0072 (a trava confere o gatilho etapas_arquivar e o texto de partida das
-- duas recriadas). Ordem: sozinho; pode ir antes ou depois de qualquer outro envio que não recrie
-- a tg_contatos_historico nem a nina_mover_etapa.
-- Com o código de hoje no ar, nada muda: a tela não chama as funções novas, o teto (10) fica acima
-- das 4 abertas do dado inicial, e o histórico e a trava da Nina dão o mesmo de antes para todo
-- movimento que a tela e a Nina fazem hoje. O types.ts ganha criar_etapa, arquivar_etapa e
-- etapas_teto_abertas.
-- Nada é semeado, sem tabela nem coluna nova, sem enum novo, sem tempo real, sem gatilho em
-- auth.users e sem cron: a preparar_copia() não muda. Só acrescenta (as recriadas mantêm a
-- assinatura, o resultado, o security definer, o volatile, o search_path vazio e os grants). Pode
-- rodar duas vezes. Sem BEGIN/COMMIT.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado, concat_ws(' ', p.prosecdef,
--   p.provolatile, p.proisstrict, p.proparallel, p.proleakproof, p.procost, p.prorows,
--   array_to_string(p.proconfig, ',')) as a from (values
--   ('tg_contatos_historico()', 'a470eb3f5c2f630a93784c7f9147a5d3', 'a3d7619a0fba32ae7db8da468ba85a82'),
--   ('nina_mover_etapa(uuid, uuid)', '18bbe3e207cdaa77a632c24c3a23970a', 'c0846217fef4844adc57bff6286c2b65'),
--   ('etapas_teto_abertas()', null, '8523e8ecb8e05b14d06addabafcfa7f3'),
--   ('tg_etapas_teto()', null, '7995b9388184e6b6c1a9441ff7c15616'),
--   ('criar_etapa(text, text)', null, 'c5b2e2cf84d2409c831345789aab7139'),
--   ('arquivar_etapa(uuid, uuid)', null, '64c4d6d7f9b9a74fcb6dd0ea297d0af6')) e(nome, hp, he)
--   left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome) order by 1
-- Antes: as 2 recriadas 'partida' e as 4 novas 'ausente'. Depois: as 6 'envio'. Na coluna a,
-- depois: 'f i f u f 100 0 search_path=""' na etapas_teto_abertas e 't v f u f 100 0
-- search_path=""' nas outras 5. E o gatilho: select tgname, tgenabled from pg_catalog.pg_trigger
-- where tgrelid = 'public.etapas'::regclass and not tgisinternal order by 1 (depois: etapas_arquivar
-- e etapas_teto, os dois 'O'). Se o agente do Lovable reformatar um corpo, sai 'outro': comparar o
-- arquivo de drizzle/ com este e só seguir se a diferença for de forma.

-- ---------------------------------------------------------------------
-- Trava: sem o gatilho etapas_arquivar (base 0000), para. Também para se a tg_contatos_historico
-- ou a nina_mover_etapa não tiverem nem o texto de partida (bases 0000 e 0006) nem o deste envio,
-- se uma das funções novas já existir com outro texto, ou se uma delas tiverem outros atributos de
-- execução: foram mudadas por outra entrega, e este envio desfaria a mudança dela. Nada muda antes
-- dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if to_regprocedure('public.tg_etapas_arquivar()') is null
     or to_regprocedure('public.eh_admin()') is null
     or not exists (select 1 from pg_catalog.pg_trigger tg
                     where tg.tgrelid = 'public.etapas'::regclass
                       and tg.tgname = 'etapas_arquivar' and not tg.tgisinternal) then
    raise exception using message = 'falta_etapas_arquivar',
      hint = 'O banco nao tem o gatilho etapas_arquivar da base 0000: confira a estrutura antes deste envio.';
  end if;
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('tg_contatos_historico()', 'a470eb3f5c2f630a93784c7f9147a5d3', 'a3d7619a0fba32ae7db8da468ba85a82', 't v f u f 100 0 search_path=""'),
      ('nina_mover_etapa(uuid, uuid)', '18bbe3e207cdaa77a632c24c3a23970a', 'c0846217fef4844adc57bff6286c2b65', 't v f u f 100 0 search_path=""'),
      ('etapas_teto_abertas()', null, '8523e8ecb8e05b14d06addabafcfa7f3', 'f i f u f 100 0 search_path=""'),
      ('tg_etapas_teto()', null, '7995b9388184e6b6c1a9441ff7c15616', 't v f u f 100 0 search_path=""'),
      ('criar_etapa(text, text)', null, 'c5b2e2cf84d2409c831345789aab7139', 't v f u f 100 0 search_path=""'),
      ('arquivar_etapa(uuid, uuid)', null, '64c4d6d7f9b9a74fcb6dd0ea297d0af6', 't v f u f 100 0 search_path=""')
    ) e(nome, h_partida, h_envio, atributos)
    left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where (p.oid is null and e.h_partida is not null)
      or (p.oid is not null
          and ((md5(p.prosrc) is distinct from e.h_partida and md5(p.prosrc) is distinct from e.h_envio)
               or concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
                            p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ','))
                  is distinct from e.atributos));
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_das_etapas',
      hint = 'Recriadas ou alteradas por outra entrega depois do texto de partida deste envio, no corpo ou nos atributos (ou sem a funcao): ' || v_mudou
             || '. Refaca este envio a partir do texto e dos atributos em vigor de cada uma (CLAUDE.md, item 12) e troque os hashes e os atributos da lista.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. O teto: 10 etapas abertas não arquivadas (Ganho, Perdido e as arquivadas não contam).
-- ---------------------------------------------------------------------
create or replace function public.etapas_teto_abertas()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 10
$$;
revoke execute on function public.etapas_teto_abertas() from public, anon, authenticated, service_role;
-- GRANT explícito (regra do agente do Lovable): só o postgres, dono das funções que a chamam.
grant execute on function public.etapas_teto_abertas() to postgres;

-- ---------------------------------------------------------------------
-- 2. O gatilho do teto: toda etapa que passa a ser aberta e ativa (a criada pela criar_etapa, a
-- restaurada, a inserida direto ou a que trocou de tipo) confere a vaga, com a trava das etapas.
-- A inserção com chave é a do dado inicial (a tela e o admin não gravam chave): fica de fora, para
-- a preparar_copia() nunca parar aqui.
-- ---------------------------------------------------------------------
create or replace function public.tg_etapas_teto()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.tipo <> 'aberta' or new.arquivada then
    return new;
  end if;
  if tg_op = 'INSERT' and new.chave is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.tipo = 'aberta' and not old.arquivada then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('nina.etapas'));
  if (select count(*) from public.etapas e
       where e.tipo = 'aberta' and not e.arquivada and e.id <> new.id) >= public.etapas_teto_abertas() then
    raise exception using message = 'limite_etapas', errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.tg_etapas_teto() from public, anon, authenticated, service_role;
-- GRANT explícito em toda função nova (regra do agente do Lovable, como na base 0064): só o postgres.
grant execute on function public.tg_etapas_teto() to postgres;

create or replace trigger etapas_teto
  before insert or update of arquivada, tipo on public.etapas
  for each row execute function public.tg_etapas_teto();

-- ---------------------------------------------------------------------
-- 3. criar_etapa (admin). Lugar da nova: logo antes da 1ª etapa de outro tipo (Ganho), arquivada
-- ou não, que vem depois da última aberta ativa (um Ganho arquivado e restaurado depois continua
-- depois da nova), e depois de toda etapa que vem antes dela (as abertas arquivadas que estão
-- entre elas também), com a ordem = a maior antes + 10. Se não couber, as etapas dali em
-- diante (Ganho, Perdido e as arquivadas depois deles) andam de 10 em 10, só as que precisam. A
-- ordem relativa de todas, arquivadas inclusive, não muda. Ordem do quadro: (ordem, criado_em, id).
-- Cor: a passada (um dos 5 ids da tela) ou, sem cor, o tom seguinte ao da última aberta no
-- rodízio cinza, azul, menta, rosa, areia, pulando um se der o da coluna que aparece depois da
-- nova (a 1ª etapa ativa de outro tipo, Ganho ou, com ele arquivado, Perdido). A cor de uma
-- etapa sem cor gravada é a que a tela mostra (COR_PADRAO, src/features/plataforma/kanban/Coluna.tsx).
-- ---------------------------------------------------------------------
create or replace function public.criar_etapa(p_nome text, p_cor text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nome   text := btrim(coalesce(p_nome, ''));
  v_cores  text[] := array['cinza', 'azul', 'menta', 'rosa', 'areia'];
  v_ult    public.etapas;
  v_prox   public.etapas;
  v_viz    public.etapas;
  v_antes  integer;
  v_ordem  integer;
  v_cor    text := p_cor;
  v_c_ult  text;
  v_c_prox text;
  v_i      integer;
  v_e      record;
  v_id     uuid;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  if v_nome = '' then
    raise exception using message = 'nome_vazio', errcode = 'P0001';
  end if;
  if char_length(v_nome) > 32 then
    raise exception using message = 'limite_tamanho', errcode = 'P0001';
  end if;
  if p_cor is not null and not (p_cor = any (v_cores)) then
    raise exception using message = 'cor_invalida', errcode = 'P0001';
  end if;

  -- the same lock as tg_etapas_arquivar and reordenar_etapas: one change of the board at a time
  perform pg_advisory_xact_lock(hashtext('nina.etapas'));

  if (select count(*) from public.etapas e
       where e.tipo = 'aberta' and not e.arquivada) >= public.etapas_teto_abertas() then
    raise exception using message = 'limite_etapas', errcode = 'P0001';
  end if;

  -- the last active open stage, and the first stage of another type after it (archived or not:
  -- a Ganho restored later must stay after the new one)
  select * into v_ult from public.etapas e
   where e.tipo = 'aberta' and not e.arquivada
   order by e.ordem desc, e.criado_em desc, e.id desc
   limit 1;
  select * into v_prox from public.etapas e
   where e.tipo <> 'aberta'
     and (v_ult.id is null
          or (e.ordem, e.criado_em, e.id) > (v_ult.ordem, v_ult.criado_em, v_ult.id))
   order by e.ordem, e.criado_em, e.id
   limit 1;

  -- the new one goes right before v_prox (or at the end), after every stage before it
  if v_prox.id is null then
    select max(e.ordem) into v_antes from public.etapas e;
  else
    select max(e.ordem) into v_antes from public.etapas e
     where (e.ordem, e.criado_em, e.id) < (v_prox.ordem, v_prox.criado_em, v_prox.id);
  end if;
  v_ordem := coalesce(v_antes, 0) + 10;

  -- no room: from v_prox on, each stage moves to 10 after the one before it, only while needed
  if v_prox.id is not null and v_prox.ordem <= v_ordem then
    v_i := v_ordem;
    for v_e in
      select e.id, e.ordem from public.etapas e
       where (e.ordem, e.criado_em, e.id) >= (v_prox.ordem, v_prox.criado_em, v_prox.id)
       order by e.ordem, e.criado_em, e.id
    loop
      exit when v_e.ordem > v_i;
      v_i := v_i + 10;
      update public.etapas e set ordem = v_i where e.id = v_e.id;
    end loop;
  end if;

  -- the color: the next tone after the last open stage, skipping the one of the column shown
  -- after the new one (the first active stage of another type; v_prox may be archived)
  if v_cor is null then
    select * into v_viz from public.etapas e
     where e.tipo <> 'aberta' and not e.arquivada
     order by e.ordem, e.criado_em, e.id
     limit 1;
    v_c_ult := case when v_ult.cor = any (v_cores) then v_ult.cor
                    when v_ult.chave = 'em_qualificacao' then 'azul'
                    when v_ult.chave in ('qualificado', 'ganho') then 'menta'
                    when v_ult.chave = 'em_negociacao' then 'rosa'
                    else 'cinza' end;
    v_i := array_position(v_cores, v_c_ult) % 5 + 1;
    if v_viz.id is not null then
      v_c_prox := case when v_viz.cor = any (v_cores) then v_viz.cor
                       when v_viz.chave = 'em_qualificacao' then 'azul'
                       when v_viz.chave in ('qualificado', 'ganho') then 'menta'
                       when v_viz.chave = 'em_negociacao' then 'rosa'
                       else 'cinza' end;
      if v_cores[v_i] = v_c_prox then
        v_i := v_i % 5 + 1;
      end if;
    end if;
    v_cor := v_cores[v_i];
  end if;

  insert into public.etapas (nome, cor, ordem, tipo, nina_pode_mover)
  values (v_nome, v_cor, v_ordem, 'aberta', false)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.criar_etapa(text, text) from public, anon, service_role;
grant execute on function public.criar_etapa(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. arquivar_etapa (admin). Com a trava das etapas, trava a etapa (for no key update): quem leva
-- um lead para ela espera (o tg_contatos_antes pede a etapa com for share) e, depois, recebe
-- etapa_arquivada; quem tira um lead dela ao mesmo tempo termina antes, e o lead não é levado (a
-- chave estrangeira do histórico pede a etapa com key share, que o no key update não segura; com
-- for update, os dois se esperariam). Os
-- leads vão para o destino num update só, com a marca nina.arquivando_etapa (o histórico grava
-- ator 'sistema' e o membro que arquivou; a marca some antes do fim). Depois, o arquivamento passa
-- pelo gatilho etapas_arquivar de sempre (sem leads; sobra uma aberta).
-- ---------------------------------------------------------------------
create or replace function public.arquivar_etapa(p_etapa uuid, p_destino uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.etapas;
  v_d public.etapas;
  v_n integer := 0;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;

  -- the same lock as tg_etapas_arquivar and reordenar_etapas: one change of the board at a time
  perform pg_advisory_xact_lock(hashtext('nina.etapas'));

  -- no key update: blocks the for share of a move into the stage, not the key share of the
  -- history foreign key of a move out of it (for update would deadlock with that move)
  select * into v_e from public.etapas e where e.id = p_etapa for no key update;
  if not found then
    raise exception using message = 'nao_encontrado', errcode = 'P0001';
  end if;
  if v_e.arquivada then
    return 0;
  end if;

  if exists (select 1 from public.contatos c where c.etapa_id = p_etapa) then
    if p_destino is null then
      raise exception using message = 'etapa_com_leads', errcode = 'P0001';
    end if;
    -- the destination: another stage, not archived, of the same type (open with open)
    select * into v_d from public.etapas e where e.id = p_destino;
    if not found or v_d.id = v_e.id or v_d.arquivada or v_d.tipo <> v_e.tipo then
      raise exception using message = 'destino_invalido', errcode = 'P0001';
    end if;

    -- tg_contatos_historico reads this mark: actor sistema, with the member who archived
    perform set_config('nina.arquivando_etapa', p_etapa::text, true);
    update public.contatos c set etapa_id = p_destino where c.etapa_id = p_etapa;
    get diagnostics v_n = row_count;
    perform set_config('nina.arquivando_etapa', '', true);
  end if;

  update public.etapas e set arquivada = true where e.id = p_etapa;
  return v_n;
end;
$$;
revoke execute on function public.arquivar_etapa(uuid, uuid) from public, anon, service_role;
grant execute on function public.arquivar_etapa(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. tg_contatos_historico (base 0000), com as mudanças marcadas "novo (etapas)": o movimento da
-- arquivar_etapa fica com ator 'sistema', sem rodada, e com o membro que arquivou.
-- ---------------------------------------------------------------------
create or replace function public.tg_contatos_historico()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rodada uuid;
  v_membro uuid;
  v_ator public.historico_ator;
  v_arquivando boolean;  -- novo (etapas)
begin
  if tg_op = 'UPDATE' and new.etapa_id is not distinct from old.etapa_id then
    return null;
  end if;

  v_rodada := nullif(current_setting('nina.rodada_id', true), '')::uuid;
  -- novo (etapas): the move made by arquivar_etapa (the mark lives only inside it)
  v_arquivando := nullif(current_setting('nina.arquivando_etapa', true), '') is not null;
  if v_rodada is not null and not v_arquivando then
    v_ator := 'nina';
  else
    v_rodada := null;  -- novo (etapas)
    if auth.uid() is not null then
      select m.id into v_membro from public.membros m where m.user_id = auth.uid();
    end if;
    v_ator := case when v_membro is not null and not v_arquivando then 'membro' else 'sistema' end;
  end if;

  insert into public.contato_etapa_historico (contato_id, de_etapa_id, para_etapa_id, ator, membro_id, rodada_id)
  values (
    new.id,
    case when tg_op = 'UPDATE' then old.etapa_id end,
    new.etapa_id,
    v_ator,
    v_membro,
    v_rodada
  );
  return null;
end;
$$;
revoke execute on function public.tg_contatos_historico() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. nina_mover_etapa (base 0006), com a mudança marcada "novo (etapas)": a trava da decisão 3
-- olha o último movimento da Nina ou de pessoa; o do sistema (a chegada, o arquivamento) não conta.
-- ---------------------------------------------------------------------
create or replace function public.nina_mover_etapa(p_rodada uuid, p_etapa uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.rodadas := public.rodada_rodando(p_rodada);
  v_contato uuid;
  v_devolvida timestamptz;
  v_atual uuid;
  v_tipo public.etapa_tipo;
  v_ator public.historico_ator;
  v_movido_em timestamptz;
begin
  if not exists (select 1 from public.etapas e
                 where e.id = p_etapa and e.nina_pode_mover and not e.arquivada) then
    raise exception using message = 'etapa_nao_permitida', errcode = 'P0001';
  end if;

  select c.contato_id, c.devolvida_em into v_contato, v_devolvida
  from public.conversas c where c.id = v_r.conversa_id;

  -- the locks of decision 3 (the contact stays locked until the end, against a
  -- move by a person at the same time)
  select ct.etapa_id, e.tipo into v_atual, v_tipo
  from public.contatos ct
  join public.etapas e on e.id = ct.etapa_id
  where ct.id = v_contato
  for update of ct;

  if v_atual is not distinct from p_etapa then
    return;
  end if;
  if v_tipo in ('ganho', 'perdido') then
    raise exception using message = 'etapa_travada', errcode = 'P0001';
  end if;

  -- novo (etapas): the system moves (arrival, archiving) do not change who handles the lead
  select h.ator, h.criado_em into v_ator, v_movido_em
  from public.contato_etapa_historico h
  where h.contato_id = v_contato
    and h.ator <> 'sistema'
  order by h.criado_em desc, h.id desc
  limit 1;
  if v_ator = 'membro' and (v_devolvida is null or v_devolvida <= v_movido_em) then
    raise exception using message = 'etapa_travada', errcode = 'P0001';
  end if;

  -- o gatilho de historico le esta marca e grava ator = nina
  perform set_config('nina.rodada_id', p_rodada::text, true);

  update public.contatos c
     set etapa_id = p_etapa, etapa_desde = now(), atualizado_em = now()
   where c.id = v_contato and c.etapa_id is distinct from p_etapa;
end;
$$;
revoke execute on function public.nina_mover_etapa(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nina_mover_etapa(uuid, uuid) to service_role;
