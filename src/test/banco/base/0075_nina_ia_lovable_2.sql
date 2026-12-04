-- lovable-cron-fallback-reviewed: a preparar_copia recriada mantem o job nina-retornos a cada minuto (comando SQL puro, select public.relogio_retornos()), o mesmo da nina_retornos_relogio (base 0047); este envio nao muda o agendamento
-- nina_ia_lovable_2 (30/11/2026, envio 2 de 2 da IA do Lovable; docs/spec-ia-do-lovable.md).
-- A IA do Lovable e o gateway de IA do Lovable, com a LOVABLE_API_KEY que cada projeto do Lovable
-- Cloud ja tem: o 1o motor do cerebro (sem chave para colar) e a reserva da escuta (quando nenhuma
-- chave desta Nina transcreve audio). O uso sai dos creditos do workspace do Lovable.
-- Este envio:
--   1. as regras de ia_chaves para a linha da IA do Lovable: so no cerebro (resposta) e na escuta
--      (transcricao), nunca na voz (ia_chaves_lovable_resposta_ou_escuta; a voz ja so aceita a
--      ElevenLabs, ia_chaves_voz_so_elevenlabs da 0012, que fica como esta), e sempre sem chave
--      guardada: sem chave cifrada, sem os 4 ultimos e sem workspace (ia_chaves_lovable_sem_chave).
--      A chave e a do ambiente, lida pelo servidor a cada uso. Um ALTER so por regra, atomico, que
--      pode rodar duas vezes;
--   2. os precos dos modelos da IA do Lovable em ia_precos, com o provedor lovable e o mesmo preco
--      do modelo no fabricante (a documentacao do Lovable, https://docs.lovable.dev/features/ai, diz
--      que o uso e cobrado com base no custo do provedor). O gateway nao informa custo: a Nina
--      estima por esta tabela (custo_origem tabela). Os modelos: os 3 do cerebro (Claude Haiku 5.5,
--      com a faixa acima de 100 mil tokens; Claude Sonnet 5.5; GPT-6 Luna, com a faixa acima de 272
--      mil tokens, sem preco como na 0001) e o GPT Transcribe da escuta (o Gemini 3.5 Transcribe, a
--      reserva da escuta quando o gateway recusa o GPT Transcribe, fica sem preco: custo sem_preco);
--   3. a preparar_copia() com esses precos (a regra do CLAUDE.md: dado inicial novo tambem entra na
--      preparar_copia), para a copia de quem remixar ganhar o mesmo no primeiro acesso.
-- Depende de: nina_ia_lovable_1 (o valor lovable no enum ia_provedor, base 0073), aplicado antes em
-- outro envio (o valor novo so pode ser usado depois que a transacao que o criou termina). A trava
-- abaixo confere.
-- Ordem: depois do nina_ia_lovable_1. Pode ir antes ou depois de publicar o codigo da IA do
-- Lovable: o codigo funciona sem este envio (sem os precos, o custo fica sem_preco), e este envio
-- nao muda nada para quem nao usa a IA do Lovable.
-- So acrescenta: duas regras novas (que as linhas de hoje ja cumprem, porque nenhuma e da IA do
-- Lovable), dado inicial com on conflict do nothing e a funcao recriada com a mesma assinatura
-- (sem argumentos, returns text), os mesmos 'pronta' e 'preparada' e os mesmos grants. Pode rodar
-- duas vezes. Sem BEGIN/COMMIT.
-- A preparar_copia parte do texto da base 0047 (nina_retornos_relogio), a mais recente na base, com
-- uma mudanca, marcada "novo (ia do lovable)": o insert dos precos acima, num bloco proprio, logo
-- depois dos precos da ElevenLabs, dentro do "if v_preparada is null" (so a copia que ainda nao foi
-- preparada semeia; no original, os precos entram pelo passo 2). E um ajuste de forma, sem mudar o
-- dado: os nomes das etapas com acento ('Em qualificacao' e 'Em negociacao', com c cedilha e a com
-- til) passam a ser montados com chr(231) e chr(227), para o codigo deste envio ficar so em ASCII
-- (o agente do Lovable redigita o SQL); o teste da copia confere que as etapas semeadas sao iguais
-- as da 0001. Se outra entrega recriou a funcao
-- depois da 0047, a trava recusa (funcao_mudou_antes_da_ia_lovable): conferir em producao, por SELECT
-- puro, o md5(prosrc) dela (select md5(p.prosrc) from pg_catalog.pg_proc p join
-- pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname =
-- 'preparar_copia'). Se o agente do Lovable tiver reformatado o corpo, a trava tambem recusa (recusa
-- segura): conferir o texto e so trocar o hash da lista se a diferenca for so de forma. Se outra
-- entrega mudou a funcao, refazer este envio a partir do texto dela (CLAUDE.md, item 12).
-- Conferencia depois de aplicar, por SELECT puro: select count(*) from public.ia_precos where
-- provedor = 'lovable' (6); select conname from pg_catalog.pg_constraint where conrelid =
-- 'public.ia_chaves'::regclass and conname like 'ia_chaves_lovable%' (as 2 regras); e o md5 da
-- preparar_copia igual ao h_envio da trava.

-- ---------------------------------------------------------------------
-- Trava: sem o nina_ia_lovable_1 (o valor lovable no enum), este envio para aqui. Com a
-- preparar_copia recriada por outra entrega depois do texto de que este envio parte, tambem para.
-- A trava so le o catalogo.
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if not exists (select 1
                   from pg_catalog.pg_enum e
                   join pg_catalog.pg_type t on t.oid = e.enumtypid
                   join pg_catalog.pg_namespace n on n.oid = t.typnamespace
                  where n.nspname = 'public' and t.typname = 'ia_provedor'
                    and e.enumlabel = 'lovable') then
    raise exception using message = 'falta_nina_ia_lovable_1',
      hint = 'Aplique antes o nina_ia_lovable_1 (alter type public.ia_provedor add value if not exists ''lovable''), num envio separado.';
  end if;
  if to_regprocedure('public.preparar_copia()') is null then
    raise exception using message = 'falta_preparar_copia',
      hint = 'Este banco precisa da preparar_copia() da base 0047 (nina_retornos_relogio).';
  end if;
  -- o texto em vigor: o da base de que este envio parte ou o deste envio (aplicado de novo)
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('preparar_copia', '9343fe5c3d1d95e3e96c89b1628c611b', 'e34f0f69590f108ce8ad739ff59bad0b')
    ) e(nome, h_partida, h_envio)
    join pg_catalog.pg_proc p on p.proname = e.nome
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
   where md5(p.prosrc) not in (e.h_partida, e.h_envio);
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_da_ia_lovable',
      hint = 'Recriadas por outra entrega depois do texto de partida deste envio (base 0047): ' || v_mudou
             || '. Refaca este envio a partir do texto mais recente de cada uma na base (CLAUDE.md, item 12) e troque os hashes da lista.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. As regras da linha da IA do Lovable em ia_chaves. Compara como texto, como a 0012 e a 0019.
-- ---------------------------------------------------------------------
alter table public.ia_chaves
  drop constraint if exists ia_chaves_lovable_resposta_ou_escuta,
  add constraint ia_chaves_lovable_resposta_ou_escuta
    check (provedor::text <> 'lovable' or finalidade::text in ('resposta', 'transcricao'));

alter table public.ia_chaves
  drop constraint if exists ia_chaves_lovable_sem_chave,
  add constraint ia_chaves_lovable_sem_chave
    check (provedor::text <> 'lovable'
           or (chave_cifrada is null and ultimos4 is null and workspace_id is null));

-- ---------------------------------------------------------------------
-- 2. Os precos da IA do Lovable (US$ por 1 milhao de tokens; na escuta, por minuto de audio)
-- ---------------------------------------------------------------------
insert into public.ia_precos
  (provedor, modelo, vigente_desde, a_partir_de_tokens,
   entrada, cache_leitura, cache_escrita, saida, audio_por_minuto, fonte)
values
  ('lovable', 'anthropic/claude-haiku-5-5', '2026-11-30', 0,
   0.10, 0.01, 0.125, 0.50, null,
   'https://platform.claude.com/docs/en/models/haiku-5-5/overview'),
  ('lovable', 'anthropic/claude-haiku-5-5', '2026-11-30', 100001,
   0.50, null, null, 2.50, null,
   'https://platform.claude.com/docs/en/models/haiku-5-5/overview'),
  ('lovable', 'anthropic/claude-sonnet-5-5', '2026-11-30', 0,
   2, 0.10, 2.50, 10, null,
   'https://platform.claude.com/docs/en/about-claude/pricing'),
  ('lovable', 'openai/gpt-6-luna', '2026-11-30', 0,
   0.10, 0.01, 0.125, 0.50, null,
   'https://developers.openai.com/api/docs/models/gpt-6-luna'),
  ('lovable', 'openai/gpt-6-luna', '2026-11-30', 272001,
   null, null, null, null, null,
   'https://developers.openai.com/api/docs/pricing'),
  ('lovable', 'openai/gpt-transcribe', '2026-11-30', 0,
   null, null, null, null, 0.0045,
   'https://developers.openai.com/api/docs/pricing')
on conflict (provedor, modelo, vigente_desde, a_partir_de_tokens) do nothing;

-- ---------------------------------------------------------------------
-- 3. A preparar_copia(): o texto da 0047, com a mudanca marcada "novo (ia do lovable)".
-- ---------------------------------------------------------------------
create or replace function public.preparar_copia()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_preparada timestamptz;
  v_relogio   timestamptz;
  v_tabela    text;
  v_versao    smallint;  -- novo (retornos)
  v_retornos_ok boolean := false;  -- novo (retornos)
begin
  -- novo (retornos): 'pronta' só com o relógio da versão 1 (os dois jobs)
  select mo.preparada_em, mo.relogio_em, mo.relogio_versao into v_preparada, v_relogio, v_versao
    from public.motor mo where mo.id;
  if v_preparada is not null and v_relogio > now() - interval '1 day'
     and coalesce(v_versao, 0) >= 1 then
    return 'pronta';
  end if;

  insert into public.motor (id) values (true)
  on conflict (id) do nothing;
  select mo.preparada_em, mo.relogio_em, mo.relogio_versao into v_preparada, v_relogio, v_versao
    from public.motor mo where mo.id
     for update;
  if v_preparada is not null and v_relogio > now() - interval '1 day'
     and coalesce(v_versao, 0) >= 1 then
    return 'pronta';
  end if;

  if v_preparada is null then
    -- 0001_nina_dados_iniciais, 1. Etapas do funil
    insert into public.etapas (chave, nome, ordem, tipo, nina_pode_mover) values
      ('novo',           'Novo',            10, 'aberta', false),
      ('em_qualificacao','Em qualifica' || chr(231) || chr(227) || 'o', 20, 'aberta', true),
      ('qualificado',    'Qualificado',     30, 'aberta', true),
      ('em_negociacao',  'Em negocia' || chr(231) || chr(227) || 'o',   40, 'aberta', false),
      ('ganho',          'Ganho',           50, 'ganho',  false),
      ('perdido',        'Perdido',         60, 'perdido', true)
    on conflict (chave) do nothing;

    -- 0001_nina_dados_iniciais, 2. Configuracao
    insert into public.configuracao (id) values (1)
    on conflict (id) do nothing;

    -- 0001_nina_dados_iniciais, 3. Precos da IA
    insert into public.ia_precos
      (provedor, modelo, vigente_desde, a_partir_de_tokens,
       entrada, cache_leitura, cache_escrita, saida, audio_por_minuto, fonte)
    values
      ('anthropic', 'claude-haiku-5-5', '2026-10-28', 0,
       0.10, 0.01, 0.125, 0.50, null,
       'https://platform.claude.com/docs/en/models/haiku-5-5/overview'),
      ('anthropic', 'claude-haiku-5-5', '2026-10-28', 100001,
       0.50, null, null, 2.50, null,
       'https://platform.claude.com/docs/en/models/haiku-5-5/overview'),
      ('anthropic', 'claude-sonnet-5-5', '2026-10-28', 0,
       2, 0.10, 2.50, 10, null,
       'https://platform.claude.com/docs/en/about-claude/pricing'),
      ('anthropic', 'claude-opus-5-5', '2026-10-28', 0,
       4, 0.20, 5, 20, null,
       'https://platform.claude.com/docs/en/about-claude/pricing'),
      ('anthropic', 'claude-fable-5-1', '2026-10-28', 0,
       10, 0.25, null, 50, null,
       'https://platform.claude.com/docs/en/about-claude/pricing'),
      ('anthropic', 'claude-haiku-4-5-20251001', '2026-10-28', 0,
       1, 0.10, null, 5, null,
       'https://platform.claude.com/docs/en/about-claude/pricing'),
      ('anthropic', 'claude-haiku-4-5', '2026-10-28', 0,
       1, 0.10, null, 5, null,
       'https://platform.claude.com/docs/en/about-claude/pricing'),
      ('openai', 'gpt-6-luna', '2026-10-28', 0,
       0.10, 0.01, 0.125, 0.50, null,
       'https://developers.openai.com/api/docs/models/gpt-6-luna'),
      ('openai', 'gpt-6.1-terra', '2026-10-28', 0,
       1, 0.05, 1.25, 5, null,
       'https://developers.openai.com/api/docs/models/gpt-6.1-terra'),
      ('openai', 'gpt-6.1-sol', '2026-10-28', 0,
       2, 0.10, 2.50, 10, null,
       'https://developers.openai.com/api/docs/models/gpt-6.1-sol'),
      ('openai', 'gpt-6-astra', '2026-10-28', 0,
       10, 1, null, 50, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-5.4-mini', '2026-10-28', 0,
       0.75, 0.075, null, 4.50, null,
       'https://developers.openai.com/api/docs/models/gpt-5.4-mini'),
      ('openai', 'gpt-5.6-luna', '2026-10-28', 0,
       0.20, null, null, 1.20, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-5.6-terra', '2026-10-28', 0,
       2, null, null, 12, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-6-sol', '2026-10-28', 0,
       2, 0.20, null, 10, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-6-luna', '2026-10-28', 272001,
       null, null, null, null, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-6.1-terra', '2026-10-28', 272001,
       null, null, null, null, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-6.1-sol', '2026-10-28', 272001,
       null, null, null, null, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-6-astra', '2026-10-28', 272001,
       null, null, null, null, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-5.6-luna', '2026-10-28', 272001,
       null, null, null, null, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-5.6-terra', '2026-10-28', 272001,
       null, null, null, null, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-6-sol', '2026-10-28', 272001,
       null, null, null, null, null,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-transcribe', '2026-10-28', 0,
       null, null, null, null, 0.0045,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-4o-transcribe', '2026-10-28', 0,
       null, null, null, null, 0.006,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'gpt-4o-mini-transcribe', '2026-10-28', 0,
       null, null, null, null, 0.003,
       'https://developers.openai.com/api/docs/pricing'),
      ('openai', 'whisper-1', '2026-10-28', 0,
       null, null, null, null, 0.006,
       'https://developers.openai.com/api/docs/pricing'),
      ('groq', 'whisper-large-v3-turbo', '2026-10-28', 0,
       null, null, null, null, 0.04::numeric / 60,
       'https://console.groq.com/docs/speech-to-text'),
      ('groq', 'whisper-large-v3', '2026-10-28', 0,
       null, null, null, null, 0.111::numeric / 60,
       'https://console.groq.com/docs/speech-to-text')
    on conflict (provedor, modelo, vigente_desde, a_partir_de_tokens) do nothing;

    -- 0015_nina_voz_uso_precos e nina_fala_eleven_v4, com a mesma proteção do valor de enum (55P04)
    begin
      insert into public.ia_precos
        (provedor, modelo, vigente_desde, a_partir_de_tokens,
         entrada, cache_leitura, cache_escrita, saida, audio_por_minuto, por_mil_caracteres, fonte)
      values
        ('elevenlabs', 'eleven_multilingual_v2', '2026-11-02', 0,
         null, null, null, null, null, 0.08,
         'https://elevenlabs.io/pricing/api'),
        ('elevenlabs', 'scribe_v2', '2026-11-02', 0,
         null, null, null, null, 0.22::numeric / 60, null,
         'https://elevenlabs.io/pricing/api'),
        -- nina_fala_eleven_v4: o modelo da fala desde 13/11/2026
        ('elevenlabs', 'eleven_v4', '2026-11-13', 0,
         null, null, null, null, null, 0.08,
         'https://elevenlabs.io/pricing/api')
      on conflict (provedor, modelo, vigente_desde, a_partir_de_tokens) do nothing;
    exception when sqlstate '55P04' then
      raise warning 'precos_elevenlabs_nao_gravados';
    end;

    -- novo (ia do lovable): os precos da IA do Lovable (nina_ia_lovable_2), o mesmo insert do
    -- envio, com a mesma protecao do valor de enum (55P04)
    begin
      insert into public.ia_precos
        (provedor, modelo, vigente_desde, a_partir_de_tokens,
         entrada, cache_leitura, cache_escrita, saida, audio_por_minuto, fonte)
      values
        ('lovable', 'anthropic/claude-haiku-5-5', '2026-11-30', 0,
         0.10, 0.01, 0.125, 0.50, null,
         'https://platform.claude.com/docs/en/models/haiku-5-5/overview'),
        ('lovable', 'anthropic/claude-haiku-5-5', '2026-11-30', 100001,
         0.50, null, null, 2.50, null,
         'https://platform.claude.com/docs/en/models/haiku-5-5/overview'),
        ('lovable', 'anthropic/claude-sonnet-5-5', '2026-11-30', 0,
         2, 0.10, 2.50, 10, null,
         'https://platform.claude.com/docs/en/about-claude/pricing'),
        ('lovable', 'openai/gpt-6-luna', '2026-11-30', 0,
         0.10, 0.01, 0.125, 0.50, null,
         'https://developers.openai.com/api/docs/models/gpt-6-luna'),
        ('lovable', 'openai/gpt-6-luna', '2026-11-30', 272001,
         null, null, null, null, null,
         'https://developers.openai.com/api/docs/pricing'),
        ('lovable', 'openai/gpt-transcribe', '2026-11-30', 0,
         null, null, null, null, 0.0045,
         'https://developers.openai.com/api/docs/pricing')
      on conflict (provedor, modelo, vigente_desde, a_partir_de_tokens) do nothing;
    exception when sqlstate '55P04' then
      raise warning 'precos_lovable_nao_gravados';
    end;
  end if;

  -- O gatilho da 1ª conta (o mesmo da 0000): a 1ª conta criada vira admin.
  create or replace trigger membros_primeira_conta
    after insert on auth.users
    for each row execute function public.tg_auth_primeira_conta();

  -- As 9 tabelas do tempo real (as mesmas da 0000 e da 0010, mais ligacoes, do envio 4 das
  -- ligações). A tabela retornos fica de fora de propósito (nina_retornos_relogio).
  foreach v_tabela in array array['contato_etapa_historico', 'contatos', 'conversa_eventos', 'conversas',
                                  'etapas', 'ligacoes', 'membros', 'mensagens', 'rodadas'] loop
    if not exists (select 1 from pg_catalog.pg_publication_tables pt
                    where pt.pubname = 'supabase_realtime' and pt.schemaname = 'public'
                      and pt.tablename = v_tabela) then
      execute format('alter publication supabase_realtime add table public.%I', v_tabela);
    end if;
  end loop;

  -- O relógio: com o mesmo nome, o pg_cron troca o job que já existe em vez de criar outro. É a
  -- peça menos essencial: se o cron recusar, o resto fica gravado, relogio_em fica nulo e a
  -- chamada seguinte tenta só o relógio de novo (os dados iniciais não voltam).
  begin
    perform cron.schedule('nina-relogio', '17 * * * *', 'select public.manutencao_nina()');
    v_relogio := now();
  exception when others then
    raise warning 'relogio_nao_instalado: %', sqlerrm;
    v_relogio := null;
  end;

  -- novo (retornos): o 2º job, nina-retornos, a cada minuto, num bloco só dele (se o cron o
  -- recusar, o nina-relogio acima fica); o comando também é um select de uma função do public.
  begin
    perform cron.schedule('nina-retornos', '* * * * *', 'select public.relogio_retornos()');
    v_retornos_ok := true;
  exception when others then
    raise warning 'relogio_retornos_nao_instalado: %', sqlerrm;
    v_retornos_ok := false;
  end;

  update public.motor mo
     set preparada_em = coalesce(mo.preparada_em, now()),
         relogio_em = v_relogio,
         -- novo (retornos): a versão 1 (os dois jobs) só quando os dois entraram; senão fica, e a
         -- chamada seguinte tenta de novo
         relogio_versao = case when v_relogio is not null and v_retornos_ok then 1
                               else mo.relogio_versao end
   where mo.id;
  return 'preparada';
end;
$$;

revoke execute on function public.preparar_copia() from public, anon, authenticated;
grant execute on function public.preparar_copia() to service_role;
