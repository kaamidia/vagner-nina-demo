-- nina_desativar_membro_travas (30/11/2026): as travas do membro e da conversa (o desativar_membro
-- com quem mexe numa conversa do mesmo membro). O conserto em docs/spec-conversa-travas.md, secao
-- "As travas do membro".
-- O desativar_membro trava o membro (for update) e depois devolve as conversas dele. Quem trava uma
-- dessas conversas e depois pede o membro pela chave estrangeira (key share) esperava o for update,
-- e o desativar_membro esperava a conversa: o PostgreSQL desfazia um dos dois (40P01 deadlock
-- detected). Acontecia com o Assumir de outra pessoa (o evento grava de quem a conversa veio) e com
-- o Devolver do proprio membro (o evento grava quem devolveu), no instante em que o admin desativa.
-- E entre tres: o Devolver de X (na conversa de Z) segura a conversa e pede X pela chave
-- estrangeira; o trocar_papel_membro(X), tirando X de admin, segura X (for update) e espera a trava
-- do ultimo admin; o desativar_membro(Z), tirando outro admin, segura essa trava e espera a conversa.
-- Conserto, em 4 funcoes, a partir do texto mais recente de cada uma na base, com a mesma
-- assinatura, os mesmos atributos e os mesmos grants (os acrescimos marcados "novo (travas do
-- membro)"):
--   1. tg_mensagens_apos_inserir (base 0071): a mensagem da equipe pela tela confere o autor
--      (for share) antes de travar a conversa, e nao depois. A ordem da casa passa a ser: trava do
--      modo teste, membro, contato, conversa, rodada, bolhas.
--   2. desativar_membro (base 0069): o membro com for no key update, e nao for update. Ele nao
--      espera a chave estrangeira (key share) de quem ja segura uma conversa do membro e continua
--      exclusivo contra o for share de quem confere que o membro esta ativo (o Assumir e a mensagem
--      da equipe), que pega o membro antes da conversa. E trava as conversas do membro antes de
--      devolver sem nunca esperar uma conversa: tenta travar todas (na ordem do id, com nowait);
--      com uma ocupada, solta todas e tenta de novo depois de uma pausa curta; depois de 80
--      tentativas (cerca de 3 s), recusa com conversas_ocupadas e nada muda. O update dele as
--      travava uma a uma, esperando, numa ordem qualquer, e quem trava varias conversas (outro
--      desativar_membro, a pegar_envios, o Desconectar do WhatsApp) fechava ciclo com ele.
--   3. trocar_papel_membro (base 0009): o membro com for no key update, e nao for update (o ciclo de
--      tres acima). 4. reativar_membro (base 0009): o mesmo, pela regra (reativar nao pega a trava do
--      ultimo admin). Depois deste envio, nenhuma funcao pega membro com for update: a chave
--      estrangeira para um membro nunca espera quem muda o membro.
-- A 1 vai antes da 2 neste arquivo: a 1 sozinha nao muda nada para o desativar_membro de hoje, e a
-- 2 sem a 1 deixaria a mensagem da equipe pedir o membro depois da conversa contra um
-- desativar_membro que ja nao espera a chave estrangeira dela. A 3 e a 4 nao dependem da ordem.
-- Nenhum gatilho muda. Nenhuma tabela nem coluna muda, nada e semeado, sem tempo real, sem gatilho
-- em auth.users e sem cron: a preparar_copia() nao muda. So acrescenta (as recriadas mantem a
-- assinatura). Pode rodar duas vezes. Sem BEGIN/COMMIT. So ASCII.
-- Depende de: nina_conversa_travas_1 (o texto de partida do gatilho) e do modo teste inteiro (o
-- desativar_membro de partida e o do nina_modo_teste_regras_4); o trocar_papel_membro e o
-- reativar_membro de partida sao os da base 0009. Independe do
-- nina_conversa_travas_2, do nina_ia_lovable e do nina_etapas_criar_arquivar.
-- Antes e depois de aplicar, conferir em producao, por SELECT puro (uma instrucao):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado from (values
--   ('tg_mensagens_apos_inserir()', '456d272787fe225a14a5f8f8008f0b3b', '42ef63170d9f0d548943449468282119'),
--   ('desativar_membro(uuid)', '173c2fa0ccba38aac15cbe62935884b9', '5e8bf5792703d5d31913c0231a7b6c1b'),
--   ('trocar_papel_membro(uuid, public.papel_membro)', '0e8bad5276c8f238975ea884dff4dacf', 'af43df5447a02846266769637b90af4c'),
--   ('reativar_membro(uuid)', '0de094786354b5cbef7eb762d30cd303', '0a8e18edb602f4baa03198a502dedfde'))
--   e(nome, hp, he) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   order by 1
-- Antes: as 4 'partida'. Depois: as 4 'envio'. Se o agente do Lovable reformatar um corpo, sai
-- 'outro': comparar o arquivo de drizzle/ com este e so seguir se a diferenca for de forma.

-- ---------------------------------------------------------------------
-- Trava: sem o nina_conversa_travas_1 (o gatilho de inserir com o texto de antes dele), para
-- (falta_nina_conversa_travas_1). Sem o 4o envio do modo teste (o desativar_membro com o texto da
-- base 0009), para (falta_nina_modo_teste_regras_4). Com uma das 4 recriadas mudada por outra
-- entrega (nem o texto de partida nem o deste envio, ou com outros atributos de execucao), para
-- (funcao_mudou_antes_das_travas_do_membro).
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if exists (select 1 from pg_catalog.pg_proc p
              where p.oid = to_regprocedure('public.tg_mensagens_apos_inserir()')
                and md5(p.prosrc) = '3d3017e47e09cd194639962c88a7176a') then
    raise exception using message = 'falta_nina_conversa_travas_1',
      hint = 'Aplique antes o nina_conversa_travas_1 (docs/spec-conversa-travas.md).';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p
              where p.oid = to_regprocedure('public.desativar_membro(uuid)')
                and md5(p.prosrc) = '6f98007a403a1b5f9350be80ba325a0d') then
    raise exception using message = 'falta_nina_modo_teste_regras_4',
      hint = 'Aplique antes os envios do modo teste (nina_modo_teste_enums a nina_modo_teste_regras_5).';
  end if;
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('tg_mensagens_apos_inserir()', '456d272787fe225a14a5f8f8008f0b3b', '42ef63170d9f0d548943449468282119', 't v f u f 100 0 search_path=""'),
      ('desativar_membro(uuid)', '173c2fa0ccba38aac15cbe62935884b9', '5e8bf5792703d5d31913c0231a7b6c1b', 't v f u f 100 0 search_path=""'),
      ('trocar_papel_membro(uuid, public.papel_membro)', '0e8bad5276c8f238975ea884dff4dacf', 'af43df5447a02846266769637b90af4c', 't v f u f 100 0 search_path=""'),
      ('reativar_membro(uuid)', '0de094786354b5cbef7eb762d30cd303', '0a8e18edb602f4baa03198a502dedfde', 't v f u f 100 0 search_path=""')
    ) e(nome, h_partida, h_envio, atributos)
    left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where p.oid is null
      or md5(p.prosrc) not in (e.h_partida, e.h_envio)
      or concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
                   p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ','))
         is distinct from e.atributos;
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_das_travas_do_membro',
      hint = 'Estas funcoes nao estao com o texto de partida nem com o deste envio: ' || v_mudou
             || '. Refaca este arquivo a partir do texto mais recente de cada uma na base (CLAUDE.md, item 12).';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. tg_mensagens_apos_inserir (base 0071): o autor da mensagem da equipe pela tela (for share)
-- antes da conversa.
-- ---------------------------------------------------------------------
create or replace function public.tg_mensagens_apos_inserir()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conv public.conversas%rowtype;
  v_espera integer;
  v_teto integer;
  v_primeira timestamptz;
  v_de text;
  v_canceladas integer;
  v_autor_ativo boolean; -- novo (travas do membro)
begin
  -- novo (travas do membro): o autor da mensagem da equipe pela tela, antes da conversa. O
  -- desativar_membro trava o membro e depois devolve as conversas dele; conferir o autor depois de
  -- travar a conversa era a ordem inversa (docs/spec-conversa-travas.md, "As travas do membro").
  -- O for share espera o desativar_membro que estiver rodando e segura o membro ativo ate o fim
  -- desta transacao. A decisao fica mais abaixo, sob a trava da conversa, e so vale quando a
  -- conversa esta sem responsavel (a conversa vai para quem mandou).
  if new.origem = 'humano_tela' and new.autor_membro_id is not null then
    perform 1 from public.membros mb
     where mb.id = new.autor_membro_id and mb.ativo
       for share;
    v_autor_ativo := found;
  end if;

  -- novo (travas da conversa): no key update, e nao for update. Quem insere a mensagem (a entrada
  -- do lead, a equipe, a Nina) ja segura a conversa pela chave estrangeira (key share) quando este
  -- gatilho roda; o for update esperava a chave estrangeira da outra, e as duas se esperavam
  -- (deadlock). O no key update nao espera a chave estrangeira e continua exclusivo entre quem
  -- escreve na conversa.
  select * into v_conv from public.conversas c where c.id = new.conversa_id for no key update;
  if not found then
    return null;
  end if;

  -- Previa: so a mensagem mais recente (pelo momento) e nao cancelada.
  if new.status <> 'cancelada'
     and (v_conv.ultima_mensagem_em is null or new.momento >= v_conv.ultima_mensagem_em) then
    v_conv.ultima_mensagem_em := new.momento;
    v_conv.ultima_mensagem_id := new.id; -- novo
    v_conv.ultima_mensagem_preview := left(
      coalesce(nullif(btrim(new.texto), ''), '[' || new.tipo::text || ']'), 140);
  end if;

  if new.direcao = 'entrada' then
    v_conv.nao_lidas := v_conv.nao_lidas + 1;
    -- novo (permissao no chat, v4): a resposta ao pedido de permissao para ligar conta a parte tambem
    -- (o Dashboard tira estas das nao lidas da conversa; a marcar_lida zera as duas). As duas mudam
    -- juntas, sob a trava da conversa
    if new.tipo = 'permissao_ligacao' then
      v_conv.nao_lidas_permissao := v_conv.nao_lidas_permissao + 1;
    end if;
    v_conv.ultima_do_lead_em := greatest(v_conv.ultima_do_lead_em, new.momento);
    if v_conv.modo = 'nina' then
      select cf.espera_lote_s, cf.espera_lote_max_s into v_espera, v_teto
      from public.configuracao cf where cf.id = 1;
      -- 1a pendente do lote. Sem nada armado, o lote comeca nesta mensagem. Senao,
      -- conta so as entradas soltas que chegaram depois da ultima rodada: as que
      -- ficaram soltas no modo humano ou numa rodada que falhou ou foi cancelada
      -- nao podem puxar o teto para o passado. Um armado vencido ha mais que o teto
      -- (a conversa esperou armada sem conexao ativa ou com a janela oficial
      -- fechada) conta como nada armado: o lote recomeca nesta mensagem.
      if v_conv.responder_apos is not null
         and v_conv.responder_apos < now() - make_interval(secs => coalesce(v_teto, 60)) then
        v_conv.responder_apos := null;
      end if;
      if v_conv.responder_apos is null then
        v_primeira := now();
      else
        select min(m.criado_em) into v_primeira
        from public.mensagens m
        where m.conversa_id = new.conversa_id and m.direcao = 'entrada' and m.rodada_id is null
          -- novo (permissao no chat, v4): a resposta ao pedido de permissao para ligar nao e a 1a
          -- do lote (ela nao arma a Nina): solta e antiga, ela puxava o teto para o passado, e a
          -- fala seguinte do lead nao renovava os 8 s
          and m.tipo <> 'permissao_ligacao'
          -- novo (permissao no chat, v5): a rodada mais recente que nao e administrativa (a que o
          -- banco cria ja concluida so para dar rodada a mensagem de origem 'nina': sem passos, sem
          -- retorno, sem entrada e com a saida que carrega; o pedido de permissao, base 0041, e o
          -- aviso de ligacao nao completada, base 0028). Ela nao leu nada: o pedido no meio do lote
          -- reiniciava o teto de 60 s. A vazia da D7 cujo registro foi solto continua (sem saida)
          and m.criado_em > coalesce((select r.iniciada_em from public.rodadas r
                                      where r.conversa_id = new.conversa_id
                                        and not (r.status = 'concluida' and r.passos = 0
                                                 and r.retorno_id is null
                                                 and not exists (select 1 from public.mensagens e0
                                                                  where e0.rodada_id = r.id
                                                                    and e0.direcao = 'entrada')
                                                 and exists (select 1 from public.mensagens s0
                                                              where s0.rodada_id = r.id
                                                                and s0.direcao = 'saida'))
                                      order by r.iniciada_em desc
                                      limit 1), '-infinity'::timestamptz);
      end if;
      -- 8 s que recomecam a cada mensagem, com teto de 60 s desde a 1a pendente.
      -- Um re-armado que ja esta mais adiante (falha passageira: +30 s) e mantido.
      v_conv.responder_apos := greatest(
        coalesce(v_conv.responder_apos, '-infinity'::timestamptz),
        least(
          now() + make_interval(secs => coalesce(v_espera, 8)),
          coalesce(v_primeira, now()) + make_interval(secs => coalesce(v_teto, 60))
        )
      );
    elsif v_conv.responsavel_id is null and v_conv.aguardando_humano_desde is null then
      -- novo (decisao 4): conversa humana sem ninguem (atendida pelo celular): o lead
      -- que escreve entra em "Precisam de voce".
      v_conv.aguardando_humano_desde := now();
    end if;
  elsif new.origem in ('humano_tela', 'humano_celular') then
    -- novo: de onde a conversa vem, antes de mudar.
    v_de := case when v_conv.modo = 'nina' then 'nina'
                 when v_conv.responsavel_id is not null then 'outro'
                 when v_conv.aguardando_humano_desde is null then 'celular'
                 else 'espera' end;
    if new.origem = 'humano_tela' and v_de <> 'outro' then
      -- Mandar pela tela tira a conversa da Nina, da espera ou do celular (com outra
      -- pessoa, o responsavel continua quem estava: nao e assumir).
      insert into public.conversa_eventos (conversa_id, tipo, membro_id, de, por_envio)
      values (new.conversa_id, 'assumiu', new.autor_membro_id, v_de, true);
    elsif new.origem = 'humano_celular' and v_de in ('nina', 'espera') then
      -- O celular tirou a conversa da Nina ou da espera (ja no celular ou com uma
      -- pessoa, nao muda de maos: sem evento).
      insert into public.conversa_eventos (conversa_id, tipo, de)
      values (new.conversa_id, 'celular', v_de);
    end if;

    if new.origem = 'humano_tela' and v_conv.responsavel_id is null
       and new.autor_membro_id is not null then
      -- novo: a conversa vai para quem mandou, que tem de continuar ativa; senao ela
      -- ficaria com uma conversa depois de desativada.
      -- novo (travas do membro): a trava (for share) e a conferencia de que a pessoa continua
      -- ativa vieram para o comeco, antes da conversa (v_autor_ativo); aqui fica a decisao.
      if not coalesce(v_autor_ativo, false) then
        raise exception using message = 'sem_acesso', errcode = 'P0001';
      end if;
    end if;
    if v_conv.modo = 'nina' then
      v_conv.motivo_humano := new.origem::text::public.motivo_humano;
    end if;
    v_conv.modo := 'humano';
    v_conv.responsavel_id := coalesce(v_conv.responsavel_id, new.autor_membro_id);
    v_conv.aguardando_humano_desde := null;
    v_conv.responder_apos := null;
    update public.mensagens m
    set status = 'cancelada', status_em = now()
    where m.conversa_id = new.conversa_id and m.origem = 'nina' and m.status = 'na_fila';
    get diagnostics v_canceladas = row_count;
    if v_canceladas > 0 then
      -- novo: o gatilho mensagens_apos_atualizar pode ter refeito a previa sem as
      -- canceladas (so quando a cancelada era a ultima); vale a da tabela. Quando
      -- a ultima era outra, a tabela ainda tem a previa de antes desta mensagem:
      -- a regra da mensagem nova vale de novo por cima.
      select c.ultima_mensagem_em, c.ultima_mensagem_id, c.ultima_mensagem_preview
        into v_conv.ultima_mensagem_em, v_conv.ultima_mensagem_id, v_conv.ultima_mensagem_preview
        from public.conversas c where c.id = new.conversa_id;
      if new.status <> 'cancelada'
         and (v_conv.ultima_mensagem_em is null or new.momento >= v_conv.ultima_mensagem_em) then
        v_conv.ultima_mensagem_em := new.momento;
        v_conv.ultima_mensagem_id := new.id;
        v_conv.ultima_mensagem_preview := left(
          coalesce(nullif(btrim(new.texto), ''), '[' || new.tipo::text || ']'), 140);
      end if;
    end if;
    -- A rodada que ainda esta rodando foi atropelada pelo humano: fica 'cancelada'
    -- (o concluir_rodada grava as respostas dela como canceladas) e solta as entradas.
    with canceladas as (
      update public.rodadas r
         set status = 'cancelada', terminada_em = now()
       where r.conversa_id = new.conversa_id and r.status = 'rodando'
      returning r.id
    )
    update public.mensagens m
       set rodada_id = null
      from canceladas k
     where m.rodada_id = k.id and m.direcao = 'entrada';
  end if;

  update public.conversas c
  set ultima_mensagem_em = v_conv.ultima_mensagem_em,
      ultima_mensagem_id = v_conv.ultima_mensagem_id,
      ultima_mensagem_preview = v_conv.ultima_mensagem_preview,
      nao_lidas = v_conv.nao_lidas,
      nao_lidas_permissao = v_conv.nao_lidas_permissao, -- novo (permissao no chat, v4)
      ultima_do_lead_em = v_conv.ultima_do_lead_em,
      responder_apos = v_conv.responder_apos,
      modo = v_conv.modo,
      motivo_humano = v_conv.motivo_humano,
      responsavel_id = v_conv.responsavel_id,
      aguardando_humano_desde = v_conv.aguardando_humano_desde
  where c.id = new.conversa_id;
  return null;
end;
$$;
revoke execute on function public.tg_mensagens_apos_inserir() from public, anon, authenticated, service_role;
grant execute on function public.tg_mensagens_apos_inserir() to postgres;

-- ---------------------------------------------------------------------
-- 2. desativar_membro (base 0069): o membro com for no key update.
-- ---------------------------------------------------------------------
create or replace function public.desativar_membro(p_membro uuid)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu     uuid;
  v_alvo   public.membros%rowtype;
  v_ids    uuid[];
  v_travou boolean := false; -- novo (travas do membro)
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transacao terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();
  if p_membro = v_eu then
    raise exception using message = 'proprio_membro', errcode = 'P0001';
  end if;

  -- novo (travas do membro): for no key update, e nao for update. Quem trava uma conversa deste
  -- membro e depois pede o membro pela chave estrangeira (key share: o evento do Assumir de outra
  -- pessoa e o do Devolver, a conversa atualizada duas vezes na mesma transacao) esperava o for
  -- update daqui, e esta funcao esperava aquela conversa (deadlock). O no key update nao espera a
  -- chave estrangeira e continua exclusivo contra o for share de quem confere que o membro esta
  -- ativo (o Assumir e a mensagem da equipe, que pegam o membro antes da conversa) e contra outra
  -- troca do mesmo membro (reativar, trocar o papel, desativar de novo).
  select m.* into v_alvo from public.membros m where m.id = p_membro for no key update;
  if not found then
    raise exception using message = 'nao_encontrado', errcode = 'P0001';
  end if;

  if v_alvo.ativo then
    update public.membros m set ativo = false where m.id = p_membro;
  end if;

  -- novo (travas do membro): as conversas do membro, travadas antes de devolver, sem nunca esperar
  -- uma conversa. O update abaixo as travaria uma a uma, esperando, numa ordem
  -- qualquer (e o PostgreSQL trava a versao nova da conversa que mudou de dono depois da foto do
  -- update, mesmo quando a descarta): quem tambem trava varias conversas (outro desativar_membro, a
  -- pegar_envios, o Desconectar do WhatsApp, pelos gatilhos das bolhas) fechava ciclo com ele
  -- (deadlock). Cada tentativa trava todas, na ordem do id, com nowait; com uma ocupada, o bloco
  -- desfaz a tentativa (solta as que travou), e ele dorme um pouco e tenta de novo. Quem segurava a
  -- conversa nao espera nada desta transacao numa conversa e termina nesse meio tempo. Depois de
  -- 80 tentativas (cerca de 3 s, so com as conversas do membro ocupadas o tempo todo), recusa com
  -- conversas_ocupadas: a transacao inteira volta atras (o membro continua ativo e com as
  -- conversas), e o admin tenta de novo. Esperar ali fecharia o ciclo de novo. Nenhuma conversa
  -- nova vai para este membro enquanto esta transacao segura o membro (o Assumir e a mensagem da
  -- equipe pegam o membro com for share antes da conversa): o update abaixo so devolve conversas
  -- travadas aqui.
  for v_tentativa in 1..80 loop
    begin
      perform 1 from public.conversas c
       where c.responsavel_id = p_membro
       order by c.id
         for no key update nowait;
      v_travou := true;
      exit;
    exception when lock_not_available then
      perform pg_sleep(0.02 + random() * 0.03);
    end;
  end loop;
  if not v_travou then
    raise exception using message = 'conversas_ocupadas', errcode = 'P0001',
      hint = 'Uma conversa da pessoa ficou ocupada o tempo todo; nada mudou. Tente de novo.';
  end if;

  with devolvidas as (
    update public.conversas c
       set responsavel_id = null,
           aguardando_humano_desde = now()
     where c.responsavel_id = p_membro
    returning c.id
  ), eventos as (
    insert into public.conversa_eventos (conversa_id, tipo, de, de_membro_id)
    select d.id, 'voltou_para_fila', 'outro', p_membro from devolvidas d
    returning conversa_id
  )
  select coalesce(array_agg(e.conversa_id order by e.conversa_id), '{}'::uuid[])
    into v_ids
    from eventos e;

  if v_alvo.ativo or cardinality(v_ids) > 0 then
    insert into public.auditoria (ator_membro_id, acao, alvo, detalhe)
    values (v_eu, 'membro_desativado', p_membro::text,
            jsonb_build_object('nome', v_alvo.nome, 'conversas_devolvidas', cardinality(v_ids)));
  end if;

  return v_ids;
end;
$$;

revoke execute on function public.desativar_membro(uuid) from public, anon;
grant execute on function public.desativar_membro(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. trocar_papel_membro (base 0009): o membro com for no key update.
-- ---------------------------------------------------------------------
create or replace function public.trocar_papel_membro(p_membro uuid, p_papel public.papel_membro)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu   uuid;
  v_alvo public.membros%rowtype;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();
  if p_membro = v_eu then
    raise exception using message = 'proprio_membro', errcode = 'P0001';
  end if;
  if p_papel is null then
    raise exception using message = 'nao_encontrado', errcode = 'P0001';
  end if;

  -- novo (travas do membro): for no key update, e nao for update (como o desativar_membro). O for
  -- update esperava a chave estrangeira (key share) de quem segura uma conversa e grava uma linha
  -- que aponta para este membro (o evento do Devolver e do Assumir); com a trava do ultimo admin no
  -- meio, os tres se esperavam (o Devolver, este e o desativar_membro de outro admin). O no key
  -- update continua exclusivo contra o for share de quem confere o membro e contra outra troca do
  -- mesmo membro.
  select m.* into v_alvo from public.membros m where m.id = p_membro for no key update;
  if not found then
    raise exception using message = 'nao_encontrado', errcode = 'P0001';
  end if;
  if v_alvo.papel = p_papel then
    return;
  end if;

  update public.membros m set papel = p_papel where m.id = p_membro;

  insert into public.auditoria (ator_membro_id, acao, alvo, detalhe)
  values (v_eu, 'membro_papel_trocado', p_membro::text,
          jsonb_build_object('nome', v_alvo.nome, 'de', v_alvo.papel, 'para', p_papel));
end;
$$;

revoke execute on function public.trocar_papel_membro(uuid, public.papel_membro) from public, anon;
grant execute on function public.trocar_papel_membro(uuid, public.papel_membro) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. reativar_membro (base 0009): o membro com for no key update.
-- ---------------------------------------------------------------------
create or replace function public.reativar_membro(p_membro uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu   uuid;
  v_alvo public.membros%rowtype;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();
  if p_membro = v_eu then
    raise exception using message = 'proprio_membro', errcode = 'P0001';
  end if;

  -- novo (travas do membro): for no key update, e nao for update (como o desativar_membro e o
  -- trocar_papel_membro). Reativar nao tira admin nem pega a trava do ultimo admin; muda pela regra
  -- de que ninguem pega membro com for update: com ele, a chave estrangeira (key share) de quem
  -- segura uma conversa e grava uma linha que aponta para este membro (o evento do Devolver e do
  -- Assumir) voltaria a esperar quem muda o membro. O no key update continua exclusivo contra o for
  -- share de quem confere o membro e contra outra troca do mesmo membro.
  select m.* into v_alvo from public.membros m where m.id = p_membro for no key update;
  if not found then
    raise exception using message = 'nao_encontrado', errcode = 'P0001';
  end if;
  if v_alvo.ativo then
    return;
  end if;

  update public.membros m set ativo = true where m.id = p_membro;

  insert into public.auditoria (ator_membro_id, acao, alvo, detalhe)
  values (v_eu, 'membro_reativado', p_membro::text, jsonb_build_object('nome', v_alvo.nome));
end;
$$;

revoke execute on function public.reativar_membro(uuid) from public, anon;
grant execute on function public.reativar_membro(uuid) to authenticated, service_role;
