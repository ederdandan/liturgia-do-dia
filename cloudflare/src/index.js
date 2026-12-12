// Worker: notificações diárias do Liturgia do Dia (santo 07:00, Reflexão do
// dia 12:00 e Evangelho/leituras 18:00 por padrão, cada tipo com chave e
// horário próprios por aparelho). A Reflexão é lida direto da fonte publicada
// do Estudo Bíblico (mesmo autor) na hora do envio, sem cópia aqui: Lectio
// escrita da celebração ou, sem ela, estudo da perícope do Evangelho.
//
// COMO PUBLICAR: ver cloudflare/README-cloudflare.md (Worker + D1, plano
// gratuito; cron trigger a cada 15 min chama o handler scheduled).
//
// MESMO CONTRATO HTTP do backend Supabase anterior — no app só muda a URL em
// js/notificacoesConfig.js:
//   GET  ?acao=vapid                 → { publicKey } (gera o par na 1ª chamada)
//   POST { acao: 'inscrever'|'atualizar', token, inscricao, fuso, prefs }
//   POST { acao: 'abriu', token, endpoint, data, fuso }   → supressão do dia
//   POST { acao: 'teste', token, endpoint, tipo? }        → push só p/ o aparelho
//   POST { acao: 'desativar', token, endpoint }           → apaga a inscrição
// O envio agendado NÃO é rota HTTP: é o cron trigger (scheduled), sem segredo
// para vazar nem endpoint aberto de envio.
//
// Segurança: endpoint sozinho não autoriza nada — toda rota do aparelho exige
// o token gerado nele, conferido pelo hash SHA-256. Nenhum segredo fica no
// repo: a chave privada VAPID vive na tabela app_config do D1.

import {
  avisosDevidos, montarAvisoSanto, montarAvisoEvangelho, montarAvisoReflexao,
  chaveLectio, chaveLectioSemCiclo, inicioEvangelho, escolherPericope,
  normalizarPrefsServidor, fusoValido, partesLocais, URL_ESTUDO_BIBLICO, TTL_SEG,
} from './logica.js';
import { gerarChavesVapid, enviarPush as enviarPushReal } from './webpush.js';

const ORIGENS = ['https://ederdandan.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const cors = (req) => ({
  'Access-Control-Allow-Origin': ORIGENS.includes(req.headers.get('origin') ?? '')
    ? req.headers.get('origin')
    : ORIGENS[0],
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
});
const json = (req, obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

async function hashToken(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const tokenValido = (t) => typeof t === 'string' && t.length >= 32 && t.length <= 200;

async function buscarJsonReal(url, timeoutMs = 8000) {
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: controle.signal, headers: { Accept: 'application/json' } });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Conteúdo do dia (uma busca por data, reaproveitada entre aparelhos). */
async function conteudoDoDia(data, cache, buscarJson) {
  if (!cache.has(data)) {
    const [ano, mes, dia] = data.split('-').map(Number);
    const [liturgia, santos] = await Promise.all([
      buscarJson(`https://liturgia.up.railway.app/v2/?dia=${dia}&mes=${mes}&ano=${ano}`),
      buscarJson(`https://publication.evangelizo.ws/PT/days/${data}/saints`, 5000),
    ]);
    cache.set(data, { liturgia, santo: Array.isArray(santos?.data) ? santos.data[0] : null });
  }
  return cache.get(data);
}

/**
 * Fonte da Reflexão do dia no Estudo Bíblico (busca uma vez por data):
 * 1) Lectio escrita da celebração (data/lectio/{chave}.json, com fallback
 *    sem o sufixo do ciclo); 2) estudo da perícope do Evangelho do dia.
 * Fonte fora do ar ou sem conteúdo → null (aviso pulado, tenta na janela).
 */
async function fonteReflexao(data, liturgia, cache, buscarJson) {
  const chaveCache = `reflexao:${data}`;
  if (!cache.has(chaveCache)) {
    let fonte = null;
    const chave = chaveLectio(liturgia?.liturgia, data);
    if (chave) {
      fonte = await buscarJson(`${URL_ESTUDO_BIBLICO}data/lectio/${chave}.json`, 5000);
      const semCiclo = chaveLectioSemCiclo(chave);
      if (!fonte && semCiclo !== chave) {
        fonte = await buscarJson(`${URL_ESTUDO_BIBLICO}data/lectio/${semCiclo}.json`, 5000);
      }
    }
    if (!fonte) {
      const inicio = inicioEvangelho(liturgia);
      if (inicio) {
        const indice = await buscarJson(`${URL_ESTUDO_BIBLICO}data/estudo/${inicio.livro}/index.json`, 5000);
        const pericope = escolherPericope(indice, inicio.c, inicio.v);
        if (pericope) {
          fonte = await buscarJson(
            `${URL_ESTUDO_BIBLICO}data/estudo/${inicio.livro}/${pericope.ini.c}.${pericope.ini.v}.json`, 5000);
        }
      }
    }
    cache.set(chaveCache, fonte);
  }
  return cache.get(chaveCache);
}

// ===== Banco (D1) =====

async function chavesVapid(env) {
  const linha = await env.DB.prepare('SELECT valor FROM app_config WHERE chave = ?')
    .bind('vapid').first();
  if (linha?.valor) return JSON.parse(linha.valor);
  const par = await gerarChavesVapid();
  // INSERT OR IGNORE: se duas chamadas gerarem ao mesmo tempo, vale a primeira.
  await env.DB.prepare('INSERT OR IGNORE INTO app_config (chave, valor) VALUES (?, ?)')
    .bind('vapid', JSON.stringify(par)).run();
  const gravada = await env.DB.prepare('SELECT valor FROM app_config WHERE chave = ?')
    .bind('vapid').first();
  return JSON.parse(gravada.valor);
}

async function apagarInscricao(env, id) {
  // Sem depender de ON DELETE CASCADE (pragma do D1): apaga envios e inscrição.
  await env.DB.prepare('DELETE FROM push_envios WHERE inscricao_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM push_inscricoes WHERE id = ?').bind(id).run();
}

const assuntoVapid = (env) => env.VAPID_SUBJECT || 'mailto:catequeseemcancao@gmail.com';

async function enviarAviso(env, ins, aviso, enviarPush) {
  const chaves = await chavesVapid(env);
  await enviarPush(
    { endpoint: ins.endpoint, keys: { p256dh: ins.p256dh, auth: ins.auth } },
    aviso, chaves, assuntoVapid(env), TTL_SEG,
  );
}

/**
 * Envio agendado (cron trigger a cada 15 min): para cada inscrição, os avisos
 * devidos na janela do fuso dela, com deduplicação 1/tipo/dia local.
 * Fonte de conteúdo fora do ar → aviso pulado, tenta na próxima janela (3h).
 * deps injetáveis só para teste (buscarJson/enviarPush falsos, sem rede).
 */
export async function executarAgendado(env, agora = new Date(), deps = {}) {
  const buscarJson = deps.buscarJson ?? buscarJsonReal;
  const enviarPush = deps.enviarPush ?? enviarPushReal;
  const { results: inscricoes } = await env.DB.prepare('SELECT * FROM push_inscricoes').all();

  const cacheConteudo = new Map();
  let devidos = 0, enviados = 0, pulados = 0, removidos = 0;
  for (const ins of inscricoes ?? []) {
    for (const { tipo, data } of avisosDevidos(ins, agora)) {
      devidos++;
      const { liturgia, santo } = await conteudoDoDia(data, cacheConteudo, buscarJson);
      const aviso = tipo === 'santo'
        ? montarAvisoSanto(liturgia, santo, data)
        : tipo === 'reflexao'
          ? montarAvisoReflexao(await fonteReflexao(data, liturgia, cacheConteudo, buscarJson), data)
          : montarAvisoEvangelho(liturgia, data);
      if (!aviso) { pulados++; continue; } // fonte caiu: tenta na próxima janela

      // Deduplicação: a linha única (inscrição, tipo, dia) é a trava.
      try {
        await env.DB.prepare(
          'INSERT INTO push_envios (inscricao_id, tipo, data_local) VALUES (?, ?, ?)')
          .bind(ins.id, tipo, data).run();
      } catch { pulados++; continue; } // já enviado hoje

      try {
        await enviarAviso(env, ins, aviso, enviarPush);
        enviados++;
      } catch (e) {
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          await apagarInscricao(env, ins.id);
          removidos++;
          break; // inscrição morta: não tenta os outros tipos dela
        }
        // Não foi aceito pelo serviço de push: libera para tentar de novo.
        await env.DB.prepare(
          'DELETE FROM push_envios WHERE inscricao_id = ? AND tipo = ? AND data_local = ?')
          .bind(ins.id, tipo, data).run();
        pulados++;
      }
    }
  }
  return { inscricoes: (inscricoes ?? []).length, devidos, enviados, pulados, removidos };
}

/** Rotas HTTP do aparelho (mesmo contrato do backend anterior). */
export async function tratarRequisicao(req, env, deps = {}) {
  const buscarJson = deps.buscarJson ?? buscarJsonReal;
  const enviarPush = deps.enviarPush ?? enviarPushReal;
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) });
  const url = new URL(req.url);

  if (req.method === 'GET' && url.searchParams.get('acao') === 'vapid') {
    return json(req, { publicKey: (await chavesVapid(env)).publicKey });
  }
  if (req.method !== 'POST') return json(req, { erro: 'Método não suportado.' }, 405);

  let corpo = {};
  try { corpo = await req.json(); } catch { return json(req, { erro: 'Corpo inválido.' }, 400); }
  const acao = typeof corpo.acao === 'string' ? corpo.acao : '';

  // ===== Rotas do aparelho (exigem o token dele) =====
  if (!tokenValido(corpo.token)) return json(req, { erro: 'Token do aparelho inválido.' }, 400);
  const tokenHash = await hashToken(corpo.token);

  if (acao === 'inscrever' || acao === 'atualizar') {
    const inscricao = corpo.inscricao;
    const prefs = normalizarPrefsServidor(corpo.prefs);
    const endpoint = inscricao?.endpoint;
    const p256dh = inscricao?.keys?.p256dh;
    const auth = inscricao?.keys?.auth;
    if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 1000
      || typeof p256dh !== 'string' || typeof auth !== 'string' || !prefs || !fusoValido(corpo.fuso)) {
      return json(req, { erro: 'Inscrição ou preferências inválidas.' }, 400);
    }
    const existente = await env.DB.prepare(
      'SELECT id, token_hash FROM push_inscricoes WHERE endpoint = ?').bind(endpoint).first();
    if (existente && existente.token_hash !== tokenHash) {
      return json(req, { erro: 'Esta inscrição pertence a outro aparelho.' }, 403);
    }
    await env.DB.prepare(`
      INSERT INTO push_inscricoes (
        endpoint, p256dh, auth, token_hash, fuso,
        santo_ativo, santo_hora, reflexao_ativo, reflexao_hora,
        evangelho_ativo, evangelho_hora, nao_avisar_se_abriu, atualizado_em)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (endpoint) DO UPDATE SET
        p256dh = excluded.p256dh, auth = excluded.auth, token_hash = excluded.token_hash,
        fuso = excluded.fuso, santo_ativo = excluded.santo_ativo, santo_hora = excluded.santo_hora,
        reflexao_ativo = excluded.reflexao_ativo, reflexao_hora = excluded.reflexao_hora,
        evangelho_ativo = excluded.evangelho_ativo, evangelho_hora = excluded.evangelho_hora,
        nao_avisar_se_abriu = excluded.nao_avisar_se_abriu, atualizado_em = excluded.atualizado_em`)
      .bind(
        endpoint, p256dh, auth, tokenHash, corpo.fuso,
        prefs.santo_ativo ? 1 : 0, prefs.santo_hora,
        prefs.reflexao_ativo ? 1 : 0, prefs.reflexao_hora,
        prefs.evangelho_ativo ? 1 : 0, prefs.evangelho_hora,
        prefs.nao_avisar_se_abriu ? 1 : 0, new Date().toISOString(),
      ).run();
    return json(req, { ok: true });
  }

  // Daqui em diante, a inscrição é localizada pelo token (+ endpoint, se vier).
  const inscricao = typeof corpo.endpoint === 'string'
    ? await env.DB.prepare('SELECT * FROM push_inscricoes WHERE token_hash = ? AND endpoint = ?')
      .bind(tokenHash, corpo.endpoint).first()
    : await env.DB.prepare('SELECT * FROM push_inscricoes WHERE token_hash = ?')
      .bind(tokenHash).first();

  if (acao === 'abriu') {
    if (!inscricao) return json(req, { erro: 'Inscrição não encontrada.' }, 404);
    const data = typeof corpo.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(corpo.data) ? corpo.data : null;
    if (!data) return json(req, { erro: 'Data inválida.' }, 400);
    await env.DB.prepare(
      'UPDATE push_inscricoes SET ultimo_acesso_data = ?, atualizado_em = ? WHERE token_hash = ?')
      .bind(data, new Date().toISOString(), tokenHash).run();
    return json(req, { ok: true });
  }

  if (acao === 'teste') {
    if (!inscricao) return json(req, { erro: 'Inscrição não encontrada.' }, 404);
    try {
      // { tipo: 'reflexao' } testa o aviso real da Reflexão de hoje neste aparelho.
      let avisoTeste = {
        title: 'Liturgia do Dia',
        body: 'Notificação de teste: está tudo funcionando neste aparelho.',
        url: './', tipo: 'teste', data: new Date().toISOString().slice(0, 10),
      };
      if (corpo.tipo === 'reflexao') {
        const hoje = partesLocais(new Date(), inscricao.fuso)?.data;
        const { liturgia } = hoje ? await conteudoDoDia(hoje, new Map(), buscarJson) : { liturgia: null };
        const real = hoje
          ? montarAvisoReflexao(await fonteReflexao(hoje, liturgia, new Map(), buscarJson), hoje)
          : null;
        if (!real) return json(req, { erro: 'A reflexão de hoje não está disponível na fonte.' }, 502);
        avisoTeste = real;
      }
      await enviarAviso(env, inscricao, avisoTeste, enviarPush);
      return json(req, { ok: true });
    } catch (e) {
      if (e?.statusCode === 404 || e?.statusCode === 410) {
        await apagarInscricao(env, inscricao.id);
        return json(req, { erro: 'A inscrição expirou. Desative e ative de novo.' }, 410);
      }
      return json(req, { erro: 'O serviço de push recusou o teste.' }, 502);
    }
  }

  if (acao === 'desativar') {
    const { results } = await env.DB.prepare(
      'SELECT id FROM push_inscricoes WHERE token_hash = ?').bind(tokenHash).all();
    for (const linha of results ?? []) await apagarInscricao(env, linha.id);
    return json(req, { ok: true });
  }

  return json(req, { erro: 'Ação desconhecida.' }, 400);
}

export default {
  fetch: (req, env) => tratarRequisicao(req, env),
  scheduled: (evento, env, ctx) => ctx.waitUntil(executarAgendado(env, new Date(evento.scheduledTime))),
};
