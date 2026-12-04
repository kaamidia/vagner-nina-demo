-- Repara as seis linhas omitidas ao enviar a migration nina_desativar_membro_travas.
-- A funcao resultante deve ter exatamente o hash do arquivo original 0076.
do $reparo$
declare
  v_def text;
begin
  select pg_catalog.pg_get_functiondef('public.tg_mensagens_apos_inserir()'::regprocedure) into v_def;
  v_def := replace(v_def, $antes$    v_conv.nao_lidas := v_conv.nao_lidas + 1;
    v_conv.ultima_do_lead_em$antes$, $depois$    v_conv.nao_lidas := v_conv.nao_lidas + 1;
    -- novo (permissao no chat, v4): a resposta ao pedido de permissao para ligar conta a parte tambem
    -- (o Dashboard tira estas das nao lidas da conversa; a marcar_lida zera as duas). As duas mudam
    -- juntas, sob a trava da conversa
    if new.tipo = 'permissao_ligacao' then
      v_conv.nao_lidas_permissao := v_conv.nao_lidas_permissao + 1;
    end if;
    v_conv.ultima_do_lead_em$depois$);
  execute v_def;
  if (select md5(prosrc) from pg_catalog.pg_proc where oid = 'public.tg_mensagens_apos_inserir()'::regprocedure) <> '42ef63170d9f0d548943449468282119' then
    raise exception 'hash_divergente_apos_reparo';
  end if;
end;
$reparo$;
