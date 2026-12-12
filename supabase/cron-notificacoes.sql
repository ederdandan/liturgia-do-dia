-- Liturgia do Dia — agendamento do envio das notificações (a cada 15 minutos).
-- Rodar no SQL Editor do projeto do Sagrada Família (ref dserlvoczufaiiapixst)
-- DEPOIS de publicar a Edge Function `liturgia-notificacoes` e criar o
-- segredo LITURGIA_CRON_SECRET nela. O job tem nome próprio
-- (liturgia-notificacoes) e não mexe nos jobs do Sagrada Família.
--
-- ANTES DE RODAR, troque o placeholder abaixo:
--   <LITURGIA_CRON_SECRET> → o mesmo valor criado em Edge Functions → Secrets
-- Nunca cole o segredo real em arquivo versionado; ele só entra nesta execução.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'liturgia-notificacoes') then
    perform cron.unschedule('liturgia-notificacoes');
  end if;
end $$;

select cron.schedule(
  'liturgia-notificacoes',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://dserlvoczufaiiapixst.supabase.co/functions/v1/liturgia-notificacoes',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', '<LITURGIA_CRON_SECRET>'
    ),
    body := jsonb_build_object('acao', 'agendado')
  );
  $$
);
