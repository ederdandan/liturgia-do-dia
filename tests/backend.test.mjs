// Testes do backend Supabase das notificações (sem rede): a função roda no
// projeto compartilhado do Sagrada Família, então o que estes testes travam é
// o namespace liturgia_* (nunca tocar nas tabelas dele), o contrato HTTP e o
// endereço ligado no app. A lógica pura é coberta em notificacoes.test.mjs.
//   node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ler = (caminho) => readFileSync(new URL(`../${caminho}`, import.meta.url), 'utf8');
const funcao = ler('supabase/functions/liturgia-notificacoes/index.ts');
const schema = ler('supabase/schema-notificacoes.sql');
const cron = ler('supabase/cron-notificacoes.sql');
const config = ler('js/notificacoesConfig.js');

test('função só acessa tabelas com namespace liturgia_ (projeto compartilhado)', () => {
  const tabelas = [...funcao.matchAll(/\.from\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(tabelas.length > 0);
  for (const tabela of tabelas) assert.match(tabela, /^liturgia_/);
  assert.deepEqual([...new Set(tabelas)].sort(),
    ['liturgia_app_config', 'liturgia_push_envios', 'liturgia_push_inscricoes']);
});

test('schema cria só objetos liturgia_, com RLS e sem acesso do cliente', () => {
  const criadas = [...schema.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]);
  assert.deepEqual(criadas.sort(),
    ['liturgia_app_config', 'liturgia_push_envios', 'liturgia_push_inscricoes']);
  assert.doesNotMatch(schema, /public\.(push_|app_config)/);
  assert.match(schema, /references public\.liturgia_push_inscricoes \(id\) on delete cascade/);
  assert.match(schema, /unique \(inscricao_id, tipo, data_local\)/);
  for (const tabela of criadas) {
    assert.match(schema, new RegExp(`alter table public\\.${tabela} enable row level security`));
  }
  assert.match(schema, /revoke all on public\.liturgia_push_inscricoes, public\.liturgia_push_envios, public\.liturgia_app_config from anon, authenticated/);
});

test('segredos com nome próprio, sem colidir com os do Sagrada Família', () => {
  assert.match(funcao, /Deno\.env\.get\('LITURGIA_CRON_SECRET'\)/);
  assert.match(funcao, /Deno\.env\.get\('LITURGIA_VAPID_SUBJECT'\)/);
  assert.doesNotMatch(funcao, /env\.get\('(CRON_SECRET|VAPID_SUBJECT)'\)/);
});

test('contrato HTTP da função: rotas, CORS, token hash e simulação', () => {
  for (const acao of ['vapid', 'inscrever', 'atualizar', 'abriu', 'teste', 'desativar', 'agendado']) {
    assert.match(funcao, new RegExp(`'${acao}'`), `rota ${acao}`);
  }
  assert.match(funcao, /x-cron-secret/);
  assert.match(funcao, /corpo\.simular === true/);
  assert.match(funcao, /crypto\.subtle\.digest\('SHA-256'/);
  assert.match(funcao, /https:\/\/ederdandan\.github\.io/);
  assert.match(funcao, /from '\.\/logica\.js'/);
});

test('cron próprio a cada 15 min apontando para a função, segredo só placeholder', () => {
  assert.match(cron, /cron\.schedule\(\s*'liturgia-notificacoes',\s*'\*\/15 \* \* \* \*'/);
  assert.match(cron, /https:\/\/dserlvoczufaiiapixst\.supabase\.co\/functions\/v1\/liturgia-notificacoes/);
  assert.match(cron, /'<LITURGIA_CRON_SECRET>'/);
});

test('app ligado no endereço da função', () => {
  assert.match(config,
    /URL_NOTIFICACOES = 'https:\/\/dserlvoczufaiiapixst\.supabase\.co\/functions\/v1\/liturgia-notificacoes'/);
});
