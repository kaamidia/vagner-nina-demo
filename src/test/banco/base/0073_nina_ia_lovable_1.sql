-- nina_ia_lovable_1 (30/11/2026, envio 1 de 2: o valor novo do provedor).
-- A IA do Lovable (o gateway de IA do Lovable, com a LOVABLE_API_KEY que cada projeto ja tem)
-- entra como mais um provedor de IA, para quem nao quer criar uma chave propria: vale para o
-- cerebro (as respostas) e para a escuta (a transcricao dos audios).
-- Valor novo de enum vai sozinho, no primeiro envio: ele so pode ser usado depois que a transacao
-- que o criou termina. O envio 2 (nina_ia_lovable_2) traz as regras de uso das chaves, os precos e
-- a preparar_copia. Doc: docs/spec-ia-do-lovable.md.
alter type public.ia_provedor add value if not exists 'lovable';