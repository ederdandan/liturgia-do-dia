// Testes do backend Cloudflare (Worker + D1 falso em memória, sem rede):
//   node --test tests/cloudflare.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { tratarRequisicao, executarAgendado } from '../cloudflare/src/index.js';
import {
  gerarChavesVapid, cabecalhoVapid, criptografarPayload, enviarPush,
  b64urlCodificar, b64urlDecodificar,
} from '../cloudflare/src/webpush.js';

const enc = new TextEncoder();
const TOKEN = 'token-do-aparelho-com-mais-de-32-caracteres';
const ENDPOINT = 'https://push.example.com/inscricao-1';

/** D1 falso: entende só os SQL que o Worker emite, com as mesmas travas. */
function d1Falso() {
  const tabelas = { push_inscricoes: [], push_envios: [], app_config: [] };
  let proximoId = 1;
  const executar = (sqlBruto, args) => {
    const sql = sqlBruto.replace(/\s+/g, ' ').trim();
    if (sql.startsWith('SELECT valor FROM app_config')) {
      return tabelas.app_config.find((l) => l.chave === args[0]) ?? null;
    }
    if (sql.startsWith('INSERT OR IGNORE INTO app_config')) {
      if (!tabelas.app_config.some((l) => l.chave === args[0])) {
        tabelas.app_config.push({ chave: args[0], valor: args[1] });
      }
      return null;
    }
    if (sql.startsWith('SELECT id, token_hash FROM push_inscricoes WHERE endpoint')) {
      return tabelas.push_inscricoes.find((l) => l.endpoint === args[0]) ?? null;
    }
    if (sql.startsWith('SELECT * FROM push_inscricoes WHERE token_hash = ? AND endpoint')) {
      return tabelas.push_inscricoes.find((l) => l.token_hash === args[0] && l.endpoint === args[1]) ?? null;
    }
    if (sql.startsWith('SELECT * FROM push_inscricoes WHERE token_hash')) {
      return tabelas.push_inscricoes.find((l) => l.token_hash === args[0]) ?? null;
    }
    if (sql.startsWith('SELECT id FROM push_inscricoes WHERE token_hash')) {
      return tabelas.push_inscricoes.filter((l) => l.token_hash === args[0]).map((l) => ({ id: l.id }));
    }
    if (sql === 'SELECT * FROM push_inscricoes') return [...tabelas.push_inscricoes];
    if (sql.startsWith('INSERT INTO push_inscricoes')) {
      const [endpoint, p256dh, auth, token_hash, fuso, santo_ativo, santo_hora,
        reflexao_ativo, reflexao_hora, evangelho_ativo, evangelho_hora,
        nao_avisar_se_abriu, atualizado_em] = args;
      const existente = tabelas.push_inscricoes.find((l) => l.endpoint === endpoint);
      const dados = {
        endpoint, p256dh, auth, token_hash, fuso, santo_ativo, santo_hora,
        reflexao_ativo, reflexao_hora, evangelho_ativo, evangelho_hora,
        nao_avisar_se_abriu, atualizado_em,
      };
      if (existente) Object.assign(existente, dados);
      else tabelas.push_inscricoes.push({ id: proximoId++, ultimo_acesso_data: null, ...dados });
      return null;
    }
    if (sql.startsWith('UPDATE push_inscricoes SET ultimo_acesso_data')) {
      for (const l of tabelas.push_inscricoes) {
        if (l.token_hash === args[2]) { l.ultimo_acesso_data = args[0]; l.atualizado_em = args[1]; }
      }
      return null;
    }
    if (sql.startsWith('INSERT INTO push_envios')) {
      const [inscricao_id, tipo, data_local] = args;
      if (tabelas.push_envios.some((l) => l.inscricao_id === inscricao_id
        && l.tipo === tipo && l.data_local === data_local)) {
        throw new Error('UNIQUE constraint failed');
      }
      tabelas.push_envios.push({ id: proximoId++, inscricao_id, tipo, data_local });
      return null;
    }
    if (sql.startsWith('DELETE FROM push_envios WHERE inscricao_id = ? AND tipo')) {
      tabelas.push_envios = tabelas.push_envios.filter(
        (l) => !(l.inscricao_id === args[0] && l.tipo === args[1] && l.data_local === args[2]));
      return null;
    }
    if (sql.startsWith('DELETE FROM push_envios WHERE inscricao_id')) {
      tabelas.push_envios = tabelas.push_envios.filter((l) => l.inscricao_id !== args[0]);
      return null;
    }
    if (sql.startsWith('DELETE FROM push_inscricoes WHERE id')) {
      tabelas.push_inscricoes = tabelas.push_inscricoes.filter((l) => l.id !== args[0]);
      return null;
    }
    throw new Error(`SQL não reconhecido pelo D1 falso: ${sql}`);
  };
  return {
    tabelas,
    prepare(sql) {
      const stmt = (args) => ({
        first: async () => executar(sql, args),
        all: async () => ({ results: executar(sql, args) }),
        run: async () => { executar(sql, args); return { success: true }; },
      });
      return { ...stmt([]), bind: (...args) => stmt(args) };
    },
  };
}

const requisicao = (corpo, metodo = 'POST', caminho = '/') => new Request(`https://worker.example${caminho}`, {
  method: metodo,
  headers: { 'Content-Type': 'application/json', Origin: 'https://ederdandan.github.io' },
  body: metodo === 'POST' ? JSON.stringify(corpo) : undefined,
});

const prefsPadrao = {
  santo: true, santoHora: '07:00', reflexao: true, reflexaoHora: '12:00',
  evangelho: true, evangelhoHora: '18:00', naoAvisarSeAbriu: true,
};
const inscricaoCliente = { endpoint: ENDPOINT, keys: { p256dh: 'chave-publica', auth: 'segredo' } };

async function inscrever(env, extra = {}) {
  const resp = await tratarRequisicao(requisicao({
    acao: 'inscrever', token: TOKEN, inscricao: inscricaoCliente,
    fuso: 'America/Sao_Paulo', prefs: prefsPadrao, ...extra,
  }), env);
  assert.equal(resp.status, 200);
  return resp;
}

test('VAPID: par gerado no formato web-push e JWT ES256 verificável', async () => {
  const chaves = await gerarChavesVapid();
  assert.equal(chaves.publicKey.length, 87); // 65 bytes em base64url
  assert.equal(chaves.privateKey.length, 43); // 32 bytes
  const cabecalho = await cabecalhoVapid(
    'https://fcm.googleapis.com/fcm/send/abc', 'mailto:catequeseemcancao@gmail.com', chaves);
  const jwt = cabecalho.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(jwt[2], chaves.publicKey);
  const [h, c, s] = jwt[1].split('.');
  const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.sub, 'mailto:catequeseemcancao@gmail.com');
  const publica = await crypto.subtle.importKey(
    'raw', b64urlDecodificar(chaves.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' }, publica, b64urlDecodificar(s), enc.encode(`${h}.${c}`)));
});

test('payload aes128gcm: o aparelho decifra o que o Worker criptografou (RFC 8291)', async () => {
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPublica = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const authSecret = crypto.getRandomValues(new Uint8Array(16));
  const inscricao = {
    endpoint: ENDPOINT,
    keys: { p256dh: b64urlCodificar(uaPublica), auth: b64urlCodificar(authSecret) },
  };
  const aviso = { title: 'Reflexão do dia', body: '“A minha alma glorifica o Senhor” (Lc 1,46-47)' };
  const corpo = await criptografarPayload(inscricao, enc.encode(JSON.stringify(aviso)));

  // Lado do navegador: deriva as mesmas chaves e decifra.
  const salt = corpo.slice(0, 16);
  const idlen = corpo[20];
  const asPublica = corpo.slice(21, 21 + idlen);
  const cifra = corpo.slice(21 + idlen);
  assert.equal(idlen, 65);
  const asChave = await crypto.subtle.importKey(
    'raw', asPublica, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const segredo = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: asChave }, ua.privateKey, 256));
  const hmac = async (k, d) => {
    const chave = await crypto.subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', chave, d));
  };
  const cat = (...ps) => {
    const o = new Uint8Array(ps.reduce((n, p) => n + p.length, 0));
    let i = 0; for (const p of ps) { o.set(p, i); i += p.length; } return o;
  };
  const ikm = await hmac(await hmac(authSecret, segredo),
    cat(enc.encode('WebPush: info\0'), uaPublica, asPublica, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const chaveAes = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const claro = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: nonce, tagLength: 128 }, chaveAes, cifra));
  assert.equal(claro[claro.length - 1], 2); // delimitador do último registro
  assert.deepEqual(JSON.parse(new TextDecoder().decode(claro.slice(0, -1))), aviso);
});

test('enviarPush monta a requisição do serviço de push (TTL, tópico, VAPID)', async () => {
  const chaves = await gerarChavesVapid();
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPublica = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const inscricao = {
    endpoint: ENDPOINT,
    keys: {
      p256dh: b64urlCodificar(uaPublica),
      auth: b64urlCodificar(crypto.getRandomValues(new Uint8Array(16))),
    },
  };
  let capturada = null;
  const fetchFalso = async (url, opcoes) => { capturada = { url, opcoes }; return new Response(null, { status: 201 }); };
  await enviarPush(inscricao, { title: 'Santo', tipo: 'santo' }, chaves,
    'mailto:catequeseemcancao@gmail.com', 10800, fetchFalso);
  assert.equal(capturada.url, ENDPOINT);
  assert.equal(capturada.opcoes.headers.TTL, '10800');
  assert.equal(capturada.opcoes.headers.Topic, 'santo');
  assert.equal(capturada.opcoes.headers['Content-Encoding'], 'aes128gcm');
  assert.match(capturada.opcoes.headers.Authorization, /^vapid t=/);
  // Recusa do serviço vira erro com statusCode (404/410 apaga a inscrição).
  await assert.rejects(
    enviarPush(inscricao, { tipo: 'santo' }, chaves, 'mailto:x@y.z', 60,
      async () => new Response(null, { status: 410 })),
    (e) => e.statusCode === 410);
});

test('rotas do aparelho: vapid, inscrever, dono do endpoint, abriu, teste, desativar', async () => {
  const env = { DB: d1Falso() };
  const enviados = [];
  const deps = { enviarPush: async (ins, aviso) => { enviados.push({ ins, aviso }); } };

  const vapid = await tratarRequisicao(requisicao(null, 'GET', '/?acao=vapid'), env, deps);
  const { publicKey } = await vapid.json();
  assert.equal(publicKey.length, 87);
  // Segunda chamada devolve a mesma chave (par guardado no D1).
  const vapid2 = await tratarRequisicao(requisicao(null, 'GET', '/?acao=vapid'), env, deps);
  assert.equal((await vapid2.json()).publicKey, publicKey);
  assert.equal(vapid.headers.get('Access-Control-Allow-Origin'), 'https://ederdandan.github.io');

  await inscrever(env);
  assert.equal(env.DB.tabelas.push_inscricoes.length, 1);
  const gravada = env.DB.tabelas.push_inscricoes[0];
  assert.equal(gravada.reflexao_ativo, 1);
  assert.equal(gravada.reflexao_hora, '12:00');
  assert.ok(!gravada.token_hash.includes(TOKEN)); // só o hash

  // Outro token não toma o endpoint nem apaga a inscrição alheia.
  const outro = 'outro-token-com-mais-de-32-caracteres-aqui';
  const roubo = await tratarRequisicao(requisicao({
    acao: 'inscrever', token: outro, inscricao: inscricaoCliente,
    fuso: 'America/Sao_Paulo', prefs: prefsPadrao,
  }), env, deps);
  assert.equal(roubo.status, 403);
  await tratarRequisicao(requisicao({ acao: 'desativar', token: outro, endpoint: ENDPOINT }), env, deps);
  assert.equal(env.DB.tabelas.push_inscricoes.length, 1);

  // Atualizar preferências (desligar só a Reflexão) e ping de abertura.
  await tratarRequisicao(requisicao({
    acao: 'atualizar', token: TOKEN, inscricao: inscricaoCliente,
    fuso: 'America/Sao_Paulo', prefs: { ...prefsPadrao, reflexao: false },
  }), env, deps);
  assert.equal(env.DB.tabelas.push_inscricoes[0].reflexao_ativo, 0);
  assert.equal(env.DB.tabelas.push_inscricoes[0].santo_ativo, 1);
  await tratarRequisicao(requisicao(
    { acao: 'abriu', token: TOKEN, endpoint: ENDPOINT, data: '2026-12-12' }), env, deps);
  assert.equal(env.DB.tabelas.push_inscricoes[0].ultimo_acesso_data, '2026-12-12');

  // Teste vai só para este aparelho; ação agendado não existe como rota HTTP.
  const teste = await tratarRequisicao(
    requisicao({ acao: 'teste', token: TOKEN, endpoint: ENDPOINT }), env, deps);
  assert.equal(teste.status, 200);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].aviso.tipo, 'teste');
  const agendado = await tratarRequisicao(requisicao({ acao: 'agendado' }), env, deps);
  assert.equal(agendado.status, 400);

  await tratarRequisicao(requisicao({ acao: 'desativar', token: TOKEN, endpoint: ENDPOINT }), env, deps);
  assert.equal(env.DB.tabelas.push_inscricoes.length, 0);
});

const fontesFalsas = async (url) => {
  if (url.includes('liturgia.up.railway.app')) {
    return {
      liturgia: 'Bem-aventurada Virgem Maria de Guadalupe, Padroeira principal da América, Festa',
      cor: 'Branco',
      leituras: {
        primeiraLeitura: [{ referencia: 'Gl 4, 4-7' }],
        salmo: [{ referencia: 'Sl 95' }],
        segundaLeitura: [],
        evangelho: [{ referencia: 'Lc 1, 39-47' }],
      },
    };
  }
  if (url.includes('evangelizo')) return { data: [{ short_description: 'Padroeira das Américas' }] };
  if (url.includes('data/lectio/')) return null; // sem Lectio escrita: cai na perícope
  if (url.includes('data/estudo/LUK/index.json')) {
    return { pericopes: [{ ini: { c: 1, v: 39 }, fim: { c: 1, v: 56 } }] };
  }
  if (url.includes('data/estudo/LUK/1.39.json')) {
    return {
      lectio_divina: {
        contemplatio_foco: {
          texto: 'A minha alma glorifica o Senhor; e o meu espírito exulta em Deus meu Salvador.',
          ref: 'Lc 1,46-47',
        },
        meditatio_perguntas: ['Levo Cristo aos outros com a prontidão e o serviço de Maria?'],
      },
    };
  }
  return null;
};

test('agendado: envia o devido, deduplica, suprime quem abriu e apaga inscrição morta', async () => {
  const env = { DB: d1Falso() };
  await inscrever(env);
  const enviados = [];
  const deps = {
    buscarJson: fontesFalsas,
    enviarPush: async (ins, aviso) => { enviados.push(aviso); },
  };
  const meioDia = new Date('2026-12-12T15:05:00Z'); // 12:05 em SP: Reflexão devida

  const r1 = await executarAgendado(env, meioDia, deps);
  assert.deepEqual(r1, { inscricoes: 1, devidos: 1, enviados: 1, pulados: 0, removidos: 0 });
  assert.equal(enviados[0].tipo, 'reflexao');
  assert.match(enviados[0].body, /Magnificat|glorifica o Senhor/);
  assert.equal(enviados[0].url,
    'https://ederdandan.github.io/estudo-biblico-catolico/#/hoje/2026-12-12/lectio');

  // Rodar de novo na janela não reenvia (trava push_envios).
  const r2 = await executarAgendado(env, meioDia, deps);
  assert.equal(r2.enviados, 0);
  assert.equal(r2.pulados, 1);

  // Quem já abriu o app hoje não recebe (supressão), mesmo em outro horário.
  await tratarRequisicao(requisicao(
    { acao: 'abriu', token: TOKEN, endpoint: ENDPOINT, data: '2026-12-12' }), env, deps);
  const r3 = await executarAgendado(env, new Date('2026-12-12T21:10:00Z'), deps);
  assert.equal(r3.devidos, 0);

  // Inscrição morta (410) é apagada com os envios dela.
  env.DB.tabelas.push_inscricoes[0].ultimo_acesso_data = null;
  const deps410 = {
    buscarJson: fontesFalsas,
    enviarPush: async () => { const e = new Error('gone'); e.statusCode = 410; throw e; },
  };
  const r4 = await executarAgendado(env, new Date('2026-12-12T21:10:00Z'), deps410);
  assert.equal(r4.removidos, 1);
  assert.equal(env.DB.tabelas.push_inscricoes.length, 0);
  assert.equal(env.DB.tabelas.push_envios.length, 0);
});

test('agendado: fonte fora do ar pula o aviso sem gravar envio (tenta na janela)', async () => {
  const env = { DB: d1Falso() };
  await inscrever(env);
  const deps = { buscarJson: async () => null, enviarPush: async () => { throw new Error('não devia enviar'); } };
  const r = await executarAgendado(env, new Date('2026-12-12T10:05:00Z'), deps); // 07:05 SP
  assert.equal(r.devidos, 1);
  assert.equal(r.enviados, 0);
  assert.equal(r.pulados, 1);
  assert.equal(env.DB.tabelas.push_envios.length, 0);
});
