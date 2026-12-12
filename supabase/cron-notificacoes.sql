-- Liturgia do Dia — agendamento do envio das notificações (a cada 15 minutos).
-- Rodar no SQL Editor DEPOIS de publicar a Edge Function `notificacoes`.
--
-- ANTES DE RODAR, troque os dois placeholders abaixo:
--   <ref-do-projeto>  → referência do projeto Supabase novo (ex.: abcdefghijklmnopqrst)
--   <CRON_SECRET>     → o mesmo valor criado em Edge Functions → Secrets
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
    url := 'https://<ref-do-projeto>.supabase.co/functions/v1/notificacoes',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', '<CRON_SECRET>'
    ),
    body := jsonb_build_object('acao', 'agendado')
  );
  $$
);
