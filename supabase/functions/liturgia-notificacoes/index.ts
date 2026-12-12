// Edge Function: notificações diárias do Liturgia do Dia (santo 07:00,
// Reflexão do dia 12:00 e Evangelho/leituras 18:00 por padrão, cada tipo com
// chave e horário próprios por aparelho). A Reflexão é lida direto da fonte
// publicada do Estudo Bíblico (mesmo autor) na hora do envio, sem cópia aqui:
// Lectio escrita da celebração ou, sem ela, estudo da perícope do Evangelho.
//
// ONDE RODA (decisão de Eder, 12/12/2026): no projeto Supabase EXISTENTE do
// Ministério Sagrada Família (ref dserlvoczufaiiapixst), compartilhado — o
// plano gratuito já tinha 2 projetos ativos e não cabia um projeto novo.
// Para nunca colidir com o Sagrada Família (que já tem app_config,
// push_envios, push_subscriptions e a função lembrete-missa), TUDO daqui tem
// namespace próprio: tabelas liturgia_*, função liturgia-notificacoes, cron
// liturgia-notificacoes e segredos LITURGIA_*. Nada daqui lê ou altera
// tabelas/funções do Sagrada Família.
//
// COMO PUBLICAR: ver supabase/README-notificacoes.md (função com
// "Verify JWT" DESLIGADO / --no-verify-jwt, pois não há login — a
// autorização é o token do aparelho, guardado só como hash).
//
// ROTAS:
//   GET  ?acao=vapid                 → { publicKey } (gera o par na 1ª chamada)
//   POST { acao: 'inscrever'|'atualizar', token, inscricao, fuso, prefs }
//   POST { acao: 'abriu', token, endpoint, data, fuso }   → supressão do dia
//   POST { acao: 'teste', token, endpoint }               → push só p/ o aparelho
//   POST { acao: 'desativar', token, endpoint }           → apaga a inscrição
//   POST { acao: 'agendado', simular? } + header x-cron-secret
//        → envio dos avisos devidos (pg_cron a cada 15 min); simular não envia
//
// Segurança: endpoint sozinho não autoriza nada — toda rota do aparelho exige
// o token gerado nele, conferido pelo hash. Nenhum segredo fica no repo:
// LITURGIA_CRON_SECRET é segredo da função e a chave privada VAPID vive em
// liturgia_app_config (não confundir com o app_config do Sagrada Família).

import { createClient } from 'jsr:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import {
  avisosDevidos, montarAvisoSanto, montarAvisoEvangelho, montarAvisoReflexao,
  chaveLectio, chaveLectioSemCiclo, inicioEvangelho, escolherPericope,
  normalizarPrefsServidor, fusoValido, partesLocais, URL_ESTUDO_BIBLICO, TTL_SEG,
} from './logica.js';

const ORIGENS = ['https://ederdandan.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const cors = (req: Request) => ({
  'Access-Control-Allow-Origin': ORIGENS.includes(req.headers.get('origin') ?? '')
    ? req.headers.get('origin')!
    : ORIGENS[0],
  'Access-Control-Allow-Headers': 'content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
});
const json = (req: Request, obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

type Inscricao = {
  id: string; endpoint: string; p256dh: string; auth: string; token_hash: string;
  fuso: string; santo_ativo: boolean; santo_hora: string;
  reflexao_ativo: boolean; reflexao_hora: string;
  evangelho_ativo: boolean; evangelho_hora: string;
  nao_avisar_se_abriu: boolean; ultimo_acesso_data: string | null;
};

async function hashToken(token: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const tokenValido = (t: unknown): t is string => typeof t === 'string' && t.length >= 32 && t.length <= 200;

async function buscarJson(url: string, timeoutMs = 8000) {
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
async function conteudoDoDia(data: string, cache: Map<string, unknown>) {
  if (!cache.has(data)) {
    const [ano, mes, dia] = data.split('-').map(Number);
    const [liturgia, santos] = await Promise.all([
      buscarJson(`https://liturgia.up.railway.app/v2/?dia=${dia}&mes=${mes}&ano=${ano}`),
      buscarJson(`https://publication.evangelizo.ws/PT/days/${data}/saints`, 5000),
    ]);
    cache.set(data, { liturgia, santo: Array.isArray(santos?.data) ? santos.data[0] : null });
  }
  return cache.get(data) as { liturgia: any; santo: unknown };
}

/**
 * Fonte da Reflexão do dia no Estudo Bíblico (busca uma vez por data):
 * 1) Lectio escrita da celebração (data/lectio/{chave}.json, com fallback
 *    sem o sufixo do ciclo); 2) estudo da perícope do Evangelho do dia.
 * Fonte fora do ar ou sem conteúdo → null (aviso pulado, tenta na janela).
 */
async function fonteReflexao(data: string, liturgia: any, cache: Map<string, unknown>) {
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) });
  const url = new URL(req.url);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const chavesVapid = async () => {
    const { data } = await sb.from('liturgia_app_config').select('valor').eq('chave', 'vapid').maybeSingle();
    if (data?.valor) return JSON.parse(data.valor);
    const par = webpush.generateVAPIDKeys();
    // Insert (não upsert): se duas primeiras chamadas correrem juntas, a
    // perdedora relê o par gravado em vez de trocar a chave já entregue.
    const { error } = await sb.from('liturgia_app_config')
      .insert({ chave: 'vapid', valor: JSON.stringify(par) });
    if (error) {
      const { data: gravado } = await sb.from('liturgia_app_config')
        .select('valor').eq('chave', 'vapid').maybeSingle();
      if (gravado?.valor) return JSON.parse(gravado.valor);
    }
    return par;
  };

  if (req.method === 'GET' && url.searchParams.get('acao') === 'vapid') {
    return json(req, { publicKey: (await chavesVapid()).publicKey });
  }
  if (req.method !== 'POST') return json(req, { erro: 'Método não suportado.' }, 405);

  let corpo: Record<string, unknown> = {};
  try { corpo = await req.json(); } catch { return json(req, { erro: 'Corpo inválido.' }, 400); }
  const acao = typeof corpo.acao === 'string' ? corpo.acao : '';

  const enviarPush = async (ins: Inscricao, aviso: Record<string, unknown>) => {
    const chaves = await chavesVapid();
    webpush.setVapidDetails(
      Deno.env.get('LITURGIA_VAPID_SUBJECT') || 'mailto:catequeseemcancao@gmail.com',
      chaves.publicKey, chaves.privateKey,
    );
    await webpush.sendNotification(
      { endpoint: ins.endpoint, keys: { p256dh: ins.p256dh, auth: ins.auth } },
      JSON.stringify(aviso),
      { TTL: TTL_SEG, urgency: 'normal', topic: String(aviso.tipo ?? 'liturgia').slice(0, 32) },
    );
  };

  // ===== Envio agendado (pg_cron) =====
  if (acao === 'agendado') {
    const segredo = Deno.env.get('LITURGIA_CRON_SECRET');
    if (!segredo || req.headers.get('x-cron-secret') !== segredo) {
      return json(req, { erro: 'Não autorizado.' }, 401);
    }
    const simular = corpo.simular === true;
    const agora = new Date();

    const inscricoes: Inscricao[] = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await sb.from('liturgia_push_inscricoes').select('*').range(de, de + 999);
      if (error) return json(req, { erro: 'Falha ao ler inscrições.' }, 500);
      inscricoes.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }

    const cacheConteudo = new Map<string, unknown>();
    let devidos = 0, enviados = 0, pulados = 0, removidos = 0;
    for (const ins of inscricoes) {
      for (const { tipo, data } of avisosDevidos(ins, agora)) {
        devidos++;
        if (simular) continue;
        const { liturgia, santo } = await conteudoDoDia(data, cacheConteudo);
        const aviso = tipo === 'santo'
          ? montarAvisoSanto(liturgia, santo, data)
          : tipo === 'reflexao'
            ? montarAvisoReflexao(await fonteReflexao(data, liturgia, cacheConteudo), data)
            : montarAvisoEvangelho(liturgia, data);
        if (!aviso) { pulados++; continue; } // fonte caiu: tenta na próxima janela

        // Deduplicação: a linha única (inscrição, tipo, dia) é a trava.
        const { error: dup } = await sb.from('liturgia_push_envios')
          .insert({ inscricao_id: ins.id, tipo, data_local: data });
        if (dup) { pulados++; continue; }

        try {
          await enviarPush(ins, aviso);
          enviados++;
        } catch (e) {
          if (e?.statusCode === 404 || e?.statusCode === 410) {
            await sb.from('liturgia_push_inscricoes').delete().eq('id', ins.id); // envios caem em cascata
            removidos++;
          } else {
            // Não foi aceito pelo serviço de push: libera para tentar de novo.
            await sb.from('liturgia_push_envios').delete()
              .eq('inscricao_id', ins.id).eq('tipo', tipo).eq('data_local', data);
            pulados++;
          }
        }
      }
    }
    return json(req, { inscricoes: inscricoes.length, devidos, enviados, pulados, removidos, simulacao: simular });
  }

  // ===== Rotas do aparelho (exigem o token dele) =====
  if (!tokenValido(corpo.token)) return json(req, { erro: 'Token do aparelho inválido.' }, 400);
  const tokenHash = await hashToken(corpo.token);

  if (acao === 'inscrever' || acao === 'atualizar') {
    const inscricao = corpo.inscricao as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined;
    const prefs = normalizarPrefsServidor(corpo.prefs);
    const endpoint = inscricao?.endpoint;
    const p256dh = inscricao?.keys?.p256dh;
    const auth = inscricao?.keys?.auth;
    if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 1000
      || typeof p256dh !== 'string' || typeof auth !== 'string' || !prefs || !fusoValido(corpo.fuso)) {
      return json(req, { erro: 'Inscrição ou preferências inválidas.' }, 400);
    }
    const { data: existente } = await sb.from('liturgia_push_inscricoes')
      .select('id, token_hash').eq('endpoint', endpoint).maybeSingle();
    if (existente && existente.token_hash !== tokenHash) {
      return json(req, { erro: 'Esta inscrição pertence a outro aparelho.' }, 403);
    }
    const { error } = await sb.from('liturgia_push_inscricoes').upsert({
      endpoint, p256dh, auth, token_hash: tokenHash, fuso: corpo.fuso,
      ...prefs, atualizado_em: new Date().toISOString(),
    }, { onConflict: 'endpoint' });
    if (error) return json(req, { erro: 'Não foi possível gravar a inscrição.' }, 500);
    return json(req, { ok: true });
  }

  // Daqui em diante, a inscrição é localizada pelo token (+ endpoint, se vier).
  let consulta = sb.from('liturgia_push_inscricoes').select('*').eq('token_hash', tokenHash);
  if (typeof corpo.endpoint === 'string') consulta = consulta.eq('endpoint', corpo.endpoint);
  const { data: minhas } = await consulta;
  const inscricao = (minhas ?? [])[0] as Inscricao | undefined;

  if (acao === 'abriu') {
    if (!inscricao) return json(req, { erro: 'Inscrição não encontrada.' }, 404);
    const data = typeof corpo.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(corpo.data) ? corpo.data : null;
    if (!data) return json(req, { erro: 'Data inválida.' }, 400);
    await sb.from('liturgia_push_inscricoes')
      .update({ ultimo_acesso_data: data, atualizado_em: new Date().toISOString() })
      .eq('token_hash', tokenHash);
    return json(req, { ok: true });
  }

  if (acao === 'teste') {
    if (!inscricao) return json(req, { erro: 'Inscrição não encontrada.' }, 404);
    try {
      // { tipo: 'reflexao' } testa o aviso real da Reflexão de hoje neste aparelho.
      let avisoTeste: Record<string, unknown> = {
        title: 'Liturgia do Dia',
        body: 'Notificação de teste: está tudo funcionando neste aparelho.',
        url: './', tipo: 'teste', data: new Date().toISOString().slice(0, 10),
      };
      if (corpo.tipo === 'reflexao') {
        const hoje = partesLocais(new Date(), inscricao.fuso)?.data;
        const { liturgia } = hoje ? await conteudoDoDia(hoje, new Map()) : { liturgia: null };
        const real = hoje
          ? montarAvisoReflexao(await fonteReflexao(hoje, liturgia, new Map()), hoje)
          : null;
        if (!real) return json(req, { erro: 'A reflexão de hoje não está disponível na fonte.' }, 502);
        avisoTeste = real;
      }
      await enviarPush(inscricao, avisoTeste);
      return json(req, { ok: true });
    } catch (e) {
      if (e?.statusCode === 404 || e?.statusCode === 410) {
        await sb.from('liturgia_push_inscricoes').delete().eq('id', inscricao.id);
        return json(req, { erro: 'A inscrição expirou. Desative e ative de novo.' }, 410);
      }
      return json(req, { erro: 'O serviço de push recusou o teste.' }, 502);
    }
  }

  if (acao === 'desativar') {
    await sb.from('liturgia_push_inscricoes').delete().eq('token_hash', tokenHash);
    return json(req, { ok: true });
  }

  return json(req, { erro: 'Ação desconhecida.' }, 400);
});
