-- Liturgia do Dia — tabelas das notificações diárias.
-- Rodar no SQL Editor do projeto Supabase do Ministério Sagrada Família
-- (ref dserlvoczufaiiapixst), compartilhado por decisão de Eder em 12/12/2026.
-- ATENÇÃO: esse projeto já tem app_config, push_envios e push_subscriptions
-- do Sagrada Família — por isso tudo aqui tem prefixo liturgia_ e este script
-- não altera nenhuma tabela existente dele. É idempotente (if not exists).
-- Sem login: só a Edge Function (service_role) acessa; o cliente nunca lê nem grava direto.

create table if not exists public.liturgia_push_inscricoes (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  token_hash text not null,               -- SHA-256 do token gerado no aparelho
  fuso text not null default 'America/Sao_Paulo',
  santo_ativo boolean not null default true,
  santo_hora text not null default '07:00' check (santo_hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  reflexao_ativo boolean not null default true,
  reflexao_hora text not null default '12:00' check (reflexao_hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  evangelho_ativo boolean not null default true,
  evangelho_hora text not null default '18:00' check (evangelho_hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  nao_avisar_se_abriu boolean not null default true,
  ultimo_acesso_data date,                -- último dia (fuso do aparelho) em que abriu o app
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists liturgia_push_inscricoes_token_idx on public.liturgia_push_inscricoes (token_hash);

-- Trava de deduplicação: no máximo 1 aviso de cada tipo por aparelho por dia local.
create table if not exists public.liturgia_push_envios (
  id uuid primary key default gen_random_uuid(),
  inscricao_id uuid not null references public.liturgia_push_inscricoes (id) on delete cascade,
  tipo text not null check (tipo in ('santo', 'reflexao', 'evangelho')),
  data_local date not null,
  enviado_em timestamptz not null default now(),
  unique (inscricao_id, tipo, data_local)
);

-- Configuração do servidor (par VAPID gerado pela função na primeira chamada).
-- A chave privada vive só aqui; nunca vai para o repo nem para o cliente.
create table if not exists public.liturgia_app_config (
  chave text primary key,
  valor text not null
);

alter table public.liturgia_push_inscricoes enable row level security;
alter table public.liturgia_push_envios enable row level security;
alter table public.liturgia_app_config enable row level security;

-- Sem políticas: anon/authenticated não acessam nada; service_role ignora o RLS.
revoke all on public.liturgia_push_inscricoes, public.liturgia_push_envios, public.liturgia_app_config from anon, authenticated;
