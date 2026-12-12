-- Liturgia do Dia — tabelas das notificações diárias (Cloudflare D1).
-- Aplicar com: npx wrangler d1 execute liturgia-notificacoes --remote --file schema.sql
-- Sem login: só o Worker acessa (binding D1); o cliente nunca lê nem grava direto.
-- Booleanos como 0/1 (SQLite); datas locais como texto AAAA-MM-DD.

CREATE TABLE IF NOT EXISTS push_inscricoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  token_hash TEXT NOT NULL,               -- SHA-256 do token gerado no aparelho
  fuso TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
  santo_ativo INTEGER NOT NULL DEFAULT 1 CHECK (santo_ativo IN (0, 1)),
  santo_hora TEXT NOT NULL DEFAULT '07:00'
    CHECK (santo_hora GLOB '[0-2][0-9]:[0-5][0-9]'),
  reflexao_ativo INTEGER NOT NULL DEFAULT 1 CHECK (reflexao_ativo IN (0, 1)),
  reflexao_hora TEXT NOT NULL DEFAULT '12:00'
    CHECK (reflexao_hora GLOB '[0-2][0-9]:[0-5][0-9]'),
  evangelho_ativo INTEGER NOT NULL DEFAULT 1 CHECK (evangelho_ativo IN (0, 1)),
  evangelho_hora TEXT NOT NULL DEFAULT '18:00'
    CHECK (evangelho_hora GLOB '[0-2][0-9]:[0-5][0-9]'),
  nao_avisar_se_abriu INTEGER NOT NULL DEFAULT 1 CHECK (nao_avisar_se_abriu IN (0, 1)),
  ultimo_acesso_data TEXT,                -- último dia (fuso do aparelho) em que abriu o app
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS push_inscricoes_token_idx ON push_inscricoes (token_hash);

-- Trava de deduplicação: no máximo 1 aviso de cada tipo por aparelho por dia local.
CREATE TABLE IF NOT EXISTS push_envios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inscricao_id INTEGER NOT NULL REFERENCES push_inscricoes (id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('santo', 'reflexao', 'evangelho')),
  data_local TEXT NOT NULL,
  enviado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (inscricao_id, tipo, data_local)
);

-- Configuração do servidor (par VAPID gerado pelo Worker na primeira chamada).
-- A chave privada vive só aqui; nunca vai para o repo nem para o cliente.
CREATE TABLE IF NOT EXISTS app_config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
