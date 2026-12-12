var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/logica.js
var TIPOS = ["santo", "reflexao", "evangelho"];
var JANELA_MIN = 180;
var TTL_SEG = 3 * 60 * 60;
var HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;
var horaValida = /* @__PURE__ */ __name((h) => HORA.test(h ?? ""), "horaValida");
var minutosDoDia = /* @__PURE__ */ __name((hhmm) => {
  const m = HORA.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}, "minutosDoDia");
function partesLocais(agora, fuso) {
  try {
    const partes = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: fuso,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
      }).formatToParts(agora).map((p) => [p.type, p.value])
    );
    return {
      data: `${partes.year}-${partes.month}-${partes.day}`,
      minutos: Number(partes.hour) * 60 + Number(partes.minute)
    };
  } catch {
    return null;
  }
}
__name(partesLocais, "partesLocais");
function avisosDevidos(inscricao, agora = /* @__PURE__ */ new Date()) {
  const local = partesLocais(agora, inscricao.fuso);
  if (!local) return [];
  if (inscricao.nao_avisar_se_abriu && inscricao.ultimo_acesso_data === local.data) return [];
  const devidos = [];
  for (const tipo of TIPOS) {
    if (!inscricao[`${tipo}_ativo`]) continue;
    const alvo = minutosDoDia(inscricao[`${tipo}_hora`]);
    if (alvo == null) continue;
    const atraso = local.minutos - alvo;
    if (atraso >= 0 && atraso < JANELA_MIN) devidos.push({ tipo, data: local.data });
  }
  return devidos;
}
__name(avisosDevidos, "avisosDevidos");
var GRAUS = ["Solenidade", "Festa", "Mem\xF3ria", "Comemora\xE7\xE3o"];
function montarAvisoSanto(liturgia, santoEvangelizo, data) {
  const tituloLiturgico = (liturgia?.liturgia ?? "").trim();
  if (!tituloLiturgico) return null;
  const nome = tituloLiturgico.split(",")[0].trim();
  const grau = GRAUS.find((g) => tituloLiturgico.includes(g));
  const CORES = { branco: "branca", verde: "verde", vermelho: "vermelha", roxo: "roxa", rosa: "rosa" };
  const corBruta = (liturgia.cor ?? "").trim().toLowerCase();
  const cor = CORES[corBruta] ?? corBruta;
  const descricao = (santoEvangelizo?.short_description ?? "").trim();
  const corpo = [grau, cor && `cor ${cor}`, descricao].filter(Boolean).join(" \xB7 ") || "Toque para conhecer o santo de hoje.";
  return { title: nome, body: corpo, url: "./?aba=santo", tipo: "santo", data };
}
__name(montarAvisoSanto, "montarAvisoSanto");
function montarAvisoEvangelho(liturgia, data) {
  const leituras = liturgia?.leituras ?? {};
  const ref = /* @__PURE__ */ __name((lista) => Array.isArray(lista) ? lista.map((l) => l?.referencia?.trim()).filter(Boolean) : [], "ref");
  const partes = [
    ...ref(leituras.primeiraLeitura),
    ...ref(leituras.salmo),
    ...ref(leituras.segundaLeitura),
    ...ref(leituras.evangelho).map((r) => `Evangelho ${r}`)
  ];
  if (!partes.length) return null;
  return { title: "Leituras de hoje", body: partes.join(" \xB7 "), url: "./", tipo: "evangelho", data };
}
__name(montarAvisoEvangelho, "montarAvisoEvangelho");
var URL_ESTUDO_BIBLICO = "https://ederdandan.github.io/estudo-biblico-catolico/";
var CICLICAS = /corpo-e-sangue-de-cristo|sagrado-coracao-de-jesus|vigilia-pascal/;
var semAcento = /* @__PURE__ */ __name((s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(), "semAcento");
function cicloLiturgico(data) {
  const [ano, mes, dia] = data.split("-").map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia, 12));
  const natal = new Date(Date.UTC(ano, 11, 25, 12));
  const quartoDomingo = new Date(Date.UTC(ano, 11, 25 - (natal.getUTCDay() || 7), 12));
  const advento = new Date(quartoDomingo.getTime() - 21 * 864e5);
  const n = d >= advento ? ano + 1 : ano;
  return "ABC"[((n - 2026) % 3 + 3) % 3];
}
__name(cicloLiturgico, "cicloLiturgico");
function chaveLectio(tituloLiturgico, data) {
  const slug = semAcento(tituloLiturgico ?? "").replace(/[º°ª]/g, "o").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!slug || !/^\d{4}-\d{2}-\d{2}$/.test(data ?? "")) return null;
  const [ano, mes, dia] = data.split("-").map(Number);
  const domingo = new Date(Date.UTC(ano, mes - 1, dia, 12)).getUTCDay() === 0;
  return domingo || CICLICAS.test(slug) ? `${slug}-${cicloLiturgico(data)}` : slug;
}
__name(chaveLectio, "chaveLectio");
var chaveLectioSemCiclo = /* @__PURE__ */ __name((chave) => chave?.replace(/-[ABC]$/, "") ?? null, "chaveLectioSemCiclo");
var EVANGELISTAS = { Mt: "MAT", Mc: "MRK", Lc: "LUK", Jo: "JHN" };
function inicioEvangelho(liturgia) {
  const ref = liturgia?.leituras?.evangelho?.[0]?.referencia ?? "";
  const m = String(ref).trim().match(/^(Mt|Mc|Lc|Jo)\s+(\d+)[,.]\s*(\d+)/);
  return m ? { livro: EVANGELISTAS[m[1]], c: Number(m[2]), v: Number(m[3]) } : null;
}
__name(inicioEvangelho, "inicioEvangelho");
function escolherPericope(indice, c, v) {
  const cmp = /* @__PURE__ */ __name((a, b) => a.c - b.c || a.v - b.v, "cmp");
  const ponto = { c, v };
  return (indice?.pericopes ?? []).find((p) => cmp(p.ini, ponto) <= 0 && cmp(ponto, p.fim) <= 0) ?? null;
}
__name(escolherPericope, "escolherPericope");
var MAX_CORPO_REFLEXAO = 190;
var cortar = /* @__PURE__ */ __name((texto, max) => texto.length <= max ? texto : `${texto.slice(0, max - 1).trimEnd()}\u2026`, "cortar");
function montarAvisoReflexao(fonte, data) {
  const foco = fonte?.focos?.[0] ?? fonte?.lectio_divina?.contemplatio_foco;
  const pergunta = (fonte?.perguntas ?? fonte?.lectio_divina?.meditatio_perguntas ?? [])[0];
  const texto = (foco?.texto ?? "").trim();
  if (!texto || !data) return null;
  const ref = (foco?.ref ?? "").trim();
  let corpo = `\u201C${texto}\u201D${ref ? ` (${ref})` : ""}`;
  if (pergunta?.trim()) corpo += ` \u2014 ${pergunta.trim()}`;
  if (corpo.length > MAX_CORPO_REFLEXAO) {
    const base = `\u201C${texto}\u201D${ref ? ` (${ref})` : ""}`;
    corpo = pergunta?.trim() && base.length < MAX_CORPO_REFLEXAO - 20 ? `${base} \u2014 ${cortar(pergunta.trim(), MAX_CORPO_REFLEXAO - base.length - 3)}` : `\u201C${cortar(texto, MAX_CORPO_REFLEXAO - (ref ? ref.length + 5 : 2))}\u201D${ref ? ` (${ref})` : ""}`;
  }
  return {
    title: "Reflex\xE3o do dia",
    body: corpo,
    url: `${URL_ESTUDO_BIBLICO}#/hoje/${data}/lectio`,
    tipo: "reflexao",
    data
  };
}
__name(montarAvisoReflexao, "montarAvisoReflexao");
function normalizarPrefsServidor(prefs) {
  if (!prefs || typeof prefs !== "object") return null;
  const santoHora = prefs.santoHora ?? "07:00";
  const reflexaoHora = prefs.reflexaoHora ?? "12:00";
  const evangelhoHora = prefs.evangelhoHora ?? "18:00";
  if (!horaValida(santoHora) || !horaValida(reflexaoHora) || !horaValida(evangelhoHora)) return null;
  return {
    santo_ativo: prefs.santo !== false,
    santo_hora: santoHora,
    reflexao_ativo: prefs.reflexao !== false,
    reflexao_hora: reflexaoHora,
    evangelho_ativo: prefs.evangelho !== false,
    evangelho_hora: evangelhoHora,
    nao_avisar_se_abriu: prefs.naoAvisarSeAbriu !== false
  };
}
__name(normalizarPrefsServidor, "normalizarPrefsServidor");
function fusoValido(fuso) {
  return typeof fuso === "string" && fuso.length <= 64 && partesLocais(/* @__PURE__ */ new Date(), fuso) !== null;
}
__name(fusoValido, "fusoValido");

// src/webpush.js
var codificador = new TextEncoder();
var b64urlCodificar = /* @__PURE__ */ __name((bytes) => {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}, "b64urlCodificar");
var b64urlDecodificar = /* @__PURE__ */ __name((texto) => {
  const base64 = String(texto).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}, "b64urlDecodificar");
var concatenar = /* @__PURE__ */ __name((...partes) => {
  const total = partes.reduce((n, p) => n + p.length, 0);
  const saida = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    saida.set(p, pos);
    pos += p.length;
  }
  return saida;
}, "concatenar");
async function hmac(chaveBytes, dados) {
  const chave = await crypto.subtle.importKey("raw", chaveBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", chave, dados));
}
__name(hmac, "hmac");
async function gerarChavesVapid() {
  const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publica = await crypto.subtle.exportKey("raw", par.publicKey);
  const jwk = await crypto.subtle.exportKey("jwk", par.privateKey);
  return { publicKey: b64urlCodificar(publica), privateKey: jwk.d };
}
__name(gerarChavesVapid, "gerarChavesVapid");
async function importarPrivadaVapid({ publicKey, privateKey }) {
  const publica = b64urlDecodificar(publicKey);
  return crypto.subtle.importKey("jwk", {
    kty: "EC",
    crv: "P-256",
    x: b64urlCodificar(publica.slice(1, 33)),
    y: b64urlCodificar(publica.slice(33, 65)),
    d: privateKey
  }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}
__name(importarPrivadaVapid, "importarPrivadaVapid");
async function cabecalhoVapid(endpoint, assunto, chaves, agoraSeg = Math.floor(Date.now() / 1e3)) {
  const cabecalho = b64urlCodificar(codificador.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const corpo = b64urlCodificar(codificador.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: agoraSeg + 12 * 60 * 60,
    sub: assunto
  })));
  const entrada = `${cabecalho}.${corpo}`;
  const chave = await importarPrivadaVapid(chaves);
  const assinatura = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    chave,
    codificador.encode(entrada)
  );
  return `vapid t=${entrada}.${b64urlCodificar(assinatura)}, k=${chaves.publicKey}`;
}
__name(cabecalhoVapid, "cabecalhoVapid");
async function criptografarPayload(inscricao, payloadBytes) {
  const uaPublica = b64urlDecodificar(inscricao.keys.p256dh);
  const authSecret = b64urlDecodificar(inscricao.keys.auth);
  const efemero = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublica = new Uint8Array(await crypto.subtle.exportKey("raw", efemero.publicKey));
  const uaChave = await crypto.subtle.importKey(
    "raw",
    uaPublica,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const segredoEcdh = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "ECDH", public: uaChave },
    efemero.privateKey,
    256
  ));
  const prkChave = await hmac(authSecret, segredoEcdh);
  const infoChave = concatenar(codificador.encode("WebPush: info\0"), uaPublica, asPublica);
  const ikm = await hmac(prkChave, concatenar(infoChave, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concatenar(
    codificador.encode("Content-Encoding: aes128gcm\0"),
    new Uint8Array([1])
  ))).slice(0, 16);
  const nonce = (await hmac(prk, concatenar(
    codificador.encode("Content-Encoding: nonce\0"),
    new Uint8Array([1])
  ))).slice(0, 12);
  const claro = concatenar(payloadBytes, new Uint8Array([2]));
  const chaveAes = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const cifra = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, tagLength: 128 },
    chaveAes,
    claro
  ));
  const cabecalho = new Uint8Array(16 + 4 + 1);
  cabecalho.set(salt, 0);
  new DataView(cabecalho.buffer).setUint32(16, 4096);
  cabecalho[20] = asPublica.length;
  return concatenar(cabecalho, asPublica, cifra);
}
__name(criptografarPayload, "criptografarPayload");
async function enviarPush(inscricao, aviso, chaves, assunto, ttlSeg, fetchImpl = fetch) {
  const corpo = await criptografarPayload(inscricao, codificador.encode(JSON.stringify(aviso)));
  const resp = await fetchImpl(inscricao.endpoint, {
    method: "POST",
    headers: {
      Authorization: await cabecalhoVapid(inscricao.endpoint, assunto, chaves),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttlSeg),
      Urgency: "normal",
      Topic: String(aviso.tipo ?? "liturgia").slice(0, 32)
    },
    body: corpo
  });
  if (!resp.ok) {
    const erro = new Error(`Servi\xE7o de push respondeu ${resp.status}.`);
    erro.statusCode = resp.status;
    throw erro;
  }
  return resp;
}
__name(enviarPush, "enviarPush");

// src/index.js
var ORIGENS = ["https://ederdandan.github.io", "http://localhost:8000", "http://127.0.0.1:8000"];
var cors = /* @__PURE__ */ __name((req) => ({
  "Access-Control-Allow-Origin": ORIGENS.includes(req.headers.get("origin") ?? "") ? req.headers.get("origin") : ORIGENS[0],
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
}), "cors");
var json = /* @__PURE__ */ __name((req, obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors(req), "Content-Type": "application/json" } }), "json");
async function hashToken(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
__name(hashToken, "hashToken");
var tokenValido = /* @__PURE__ */ __name((t) => typeof t === "string" && t.length >= 32 && t.length <= 200, "tokenValido");
async function buscarJsonReal(url, timeoutMs = 8e3) {
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: controle.signal, headers: { Accept: "application/json" } });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
__name(buscarJsonReal, "buscarJsonReal");
async function conteudoDoDia(data, cache, buscarJson) {
  if (!cache.has(data)) {
    const [ano, mes, dia] = data.split("-").map(Number);
    const [liturgia, santos] = await Promise.all([
      buscarJson(`https://liturgia.up.railway.app/v2/?dia=${dia}&mes=${mes}&ano=${ano}`),
      buscarJson(`https://publication.evangelizo.ws/PT/days/${data}/saints`, 5e3)
    ]);
    cache.set(data, { liturgia, santo: Array.isArray(santos?.data) ? santos.data[0] : null });
  }
  return cache.get(data);
}
__name(conteudoDoDia, "conteudoDoDia");
async function fonteReflexao(data, liturgia, cache, buscarJson) {
  const chaveCache = `reflexao:${data}`;
  if (!cache.has(chaveCache)) {
    let fonte = null;
    const chave = chaveLectio(liturgia?.liturgia, data);
    if (chave) {
      fonte = await buscarJson(`${URL_ESTUDO_BIBLICO}data/lectio/${chave}.json`, 5e3);
      const semCiclo = chaveLectioSemCiclo(chave);
      if (!fonte && semCiclo !== chave) {
        fonte = await buscarJson(`${URL_ESTUDO_BIBLICO}data/lectio/${semCiclo}.json`, 5e3);
      }
    }
    if (!fonte) {
      const inicio = inicioEvangelho(liturgia);
      if (inicio) {
        const indice = await buscarJson(`${URL_ESTUDO_BIBLICO}data/estudo/${inicio.livro}/index.json`, 5e3);
        const pericope = escolherPericope(indice, inicio.c, inicio.v);
        if (pericope) {
          fonte = await buscarJson(
            `${URL_ESTUDO_BIBLICO}data/estudo/${inicio.livro}/${pericope.ini.c}.${pericope.ini.v}.json`,
            5e3
          );
        }
      }
    }
    cache.set(chaveCache, fonte);
  }
  return cache.get(chaveCache);
}
__name(fonteReflexao, "fonteReflexao");
async function chavesVapid(env) {
  const linha = await env.DB.prepare("SELECT valor FROM app_config WHERE chave = ?").bind("vapid").first();
  if (linha?.valor) return JSON.parse(linha.valor);
  const par = await gerarChavesVapid();
  await env.DB.prepare("INSERT OR IGNORE INTO app_config (chave, valor) VALUES (?, ?)").bind("vapid", JSON.stringify(par)).run();
  const gravada = await env.DB.prepare("SELECT valor FROM app_config WHERE chave = ?").bind("vapid").first();
  return JSON.parse(gravada.valor);
}
__name(chavesVapid, "chavesVapid");
async function apagarInscricao(env, id) {
  await env.DB.prepare("DELETE FROM push_envios WHERE inscricao_id = ?").bind(id).run();
  await env.DB.prepare("DELETE FROM push_inscricoes WHERE id = ?").bind(id).run();
}
__name(apagarInscricao, "apagarInscricao");
var assuntoVapid = /* @__PURE__ */ __name((env) => env.VAPID_SUBJECT || "mailto:catequeseemcancao@gmail.com", "assuntoVapid");
async function enviarAviso(env, ins, aviso, enviarPush2) {
  const chaves = await chavesVapid(env);
  await enviarPush2(
    { endpoint: ins.endpoint, keys: { p256dh: ins.p256dh, auth: ins.auth } },
    aviso,
    chaves,
    assuntoVapid(env),
    TTL_SEG
  );
}
__name(enviarAviso, "enviarAviso");
async function executarAgendado(env, agora = /* @__PURE__ */ new Date(), deps = {}) {
  const buscarJson = deps.buscarJson ?? buscarJsonReal;
  const enviarPush2 = deps.enviarPush ?? enviarPush;
  const { results: inscricoes } = await env.DB.prepare("SELECT * FROM push_inscricoes").all();
  const cacheConteudo = /* @__PURE__ */ new Map();
  let devidos = 0, enviados = 0, pulados = 0, removidos = 0;
  for (const ins of inscricoes ?? []) {
    for (const { tipo, data } of avisosDevidos(ins, agora)) {
      devidos++;
      const { liturgia, santo } = await conteudoDoDia(data, cacheConteudo, buscarJson);
      const aviso = tipo === "santo" ? montarAvisoSanto(liturgia, santo, data) : tipo === "reflexao" ? montarAvisoReflexao(await fonteReflexao(data, liturgia, cacheConteudo, buscarJson), data) : montarAvisoEvangelho(liturgia, data);
      if (!aviso) {
        pulados++;
        continue;
      }
      try {
        await env.DB.prepare(
          "INSERT INTO push_envios (inscricao_id, tipo, data_local) VALUES (?, ?, ?)"
        ).bind(ins.id, tipo, data).run();
      } catch {
        pulados++;
        continue;
      }
      try {
        await enviarAviso(env, ins, aviso, enviarPush2);
        enviados++;
      } catch (e) {
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          await apagarInscricao(env, ins.id);
          removidos++;
          break;
        }
        await env.DB.prepare(
          "DELETE FROM push_envios WHERE inscricao_id = ? AND tipo = ? AND data_local = ?"
        ).bind(ins.id, tipo, data).run();
        pulados++;
      }
    }
  }
  return { inscricoes: (inscricoes ?? []).length, devidos, enviados, pulados, removidos };
}
__name(executarAgendado, "executarAgendado");
async function tratarRequisicao(req, env, deps = {}) {
  const buscarJson = deps.buscarJson ?? buscarJsonReal;
  const enviarPush2 = deps.enviarPush ?? enviarPush;
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const url = new URL(req.url);
  if (req.method === "GET" && url.searchParams.get("acao") === "vapid") {
    return json(req, { publicKey: (await chavesVapid(env)).publicKey });
  }
  if (req.method !== "POST") return json(req, { erro: "M\xE9todo n\xE3o suportado." }, 405);
  let corpo = {};
  try {
    corpo = await req.json();
  } catch {
    return json(req, { erro: "Corpo inv\xE1lido." }, 400);
  }
  const acao = typeof corpo.acao === "string" ? corpo.acao : "";
  if (!tokenValido(corpo.token)) return json(req, { erro: "Token do aparelho inv\xE1lido." }, 400);
  const tokenHash = await hashToken(corpo.token);
  if (acao === "inscrever" || acao === "atualizar") {
    const inscricao2 = corpo.inscricao;
    const prefs = normalizarPrefsServidor(corpo.prefs);
    const endpoint = inscricao2?.endpoint;
    const p256dh = inscricao2?.keys?.p256dh;
    const auth = inscricao2?.keys?.auth;
    if (typeof endpoint !== "string" || !endpoint.startsWith("https://") || endpoint.length > 1e3 || typeof p256dh !== "string" || typeof auth !== "string" || !prefs || !fusoValido(corpo.fuso)) {
      return json(req, { erro: "Inscri\xE7\xE3o ou prefer\xEAncias inv\xE1lidas." }, 400);
    }
    const existente = await env.DB.prepare(
      "SELECT id, token_hash FROM push_inscricoes WHERE endpoint = ?"
    ).bind(endpoint).first();
    if (existente && existente.token_hash !== tokenHash) {
      return json(req, { erro: "Esta inscri\xE7\xE3o pertence a outro aparelho." }, 403);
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
        nao_avisar_se_abriu = excluded.nao_avisar_se_abriu, atualizado_em = excluded.atualizado_em`).bind(
      endpoint,
      p256dh,
      auth,
      tokenHash,
      corpo.fuso,
      prefs.santo_ativo ? 1 : 0,
      prefs.santo_hora,
      prefs.reflexao_ativo ? 1 : 0,
      prefs.reflexao_hora,
      prefs.evangelho_ativo ? 1 : 0,
      prefs.evangelho_hora,
      prefs.nao_avisar_se_abriu ? 1 : 0,
      (/* @__PURE__ */ new Date()).toISOString()
    ).run();
    return json(req, { ok: true });
  }
  const inscricao = typeof corpo.endpoint === "string" ? await env.DB.prepare("SELECT * FROM push_inscricoes WHERE token_hash = ? AND endpoint = ?").bind(tokenHash, corpo.endpoint).first() : await env.DB.prepare("SELECT * FROM push_inscricoes WHERE token_hash = ?").bind(tokenHash).first();
  if (acao === "abriu") {
    if (!inscricao) return json(req, { erro: "Inscri\xE7\xE3o n\xE3o encontrada." }, 404);
    const data = typeof corpo.data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(corpo.data) ? corpo.data : null;
    if (!data) return json(req, { erro: "Data inv\xE1lida." }, 400);
    await env.DB.prepare(
      "UPDATE push_inscricoes SET ultimo_acesso_data = ?, atualizado_em = ? WHERE token_hash = ?"
    ).bind(data, (/* @__PURE__ */ new Date()).toISOString(), tokenHash).run();
    return json(req, { ok: true });
  }
  if (acao === "teste") {
    if (!inscricao) return json(req, { erro: "Inscri\xE7\xE3o n\xE3o encontrada." }, 404);
    try {
      let avisoTeste = {
        title: "Liturgia do Dia",
        body: "Notifica\xE7\xE3o de teste: est\xE1 tudo funcionando neste aparelho.",
        url: "./",
        tipo: "teste",
        data: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)
      };
      if (corpo.tipo === "reflexao") {
        const hoje = partesLocais(/* @__PURE__ */ new Date(), inscricao.fuso)?.data;
        const { liturgia } = hoje ? await conteudoDoDia(hoje, /* @__PURE__ */ new Map(), buscarJson) : { liturgia: null };
        const real = hoje ? montarAvisoReflexao(await fonteReflexao(hoje, liturgia, /* @__PURE__ */ new Map(), buscarJson), hoje) : null;
        if (!real) return json(req, { erro: "A reflex\xE3o de hoje n\xE3o est\xE1 dispon\xEDvel na fonte." }, 502);
        avisoTeste = real;
      }
      await enviarAviso(env, inscricao, avisoTeste, enviarPush2);
      return json(req, { ok: true });
    } catch (e) {
      if (e?.statusCode === 404 || e?.statusCode === 410) {
        await apagarInscricao(env, inscricao.id);
        return json(req, { erro: "A inscri\xE7\xE3o expirou. Desative e ative de novo." }, 410);
      }
      return json(req, { erro: "O servi\xE7o de push recusou o teste." }, 502);
    }
  }
  if (acao === "desativar") {
    const { results } = await env.DB.prepare(
      "SELECT id FROM push_inscricoes WHERE token_hash = ?"
    ).bind(tokenHash).all();
    for (const linha of results ?? []) await apagarInscricao(env, linha.id);
    return json(req, { ok: true });
  }
  return json(req, { erro: "A\xE7\xE3o desconhecida." }, 400);
}
__name(tratarRequisicao, "tratarRequisicao");
var index_default = {
  fetch: /* @__PURE__ */ __name((req, env) => tratarRequisicao(req, env), "fetch"),
  scheduled: /* @__PURE__ */ __name((evento, env, ctx) => ctx.waitUntil(executarAgendado(env, new Date(evento.scheduledTime))), "scheduled")
};
export {
  index_default as default,
  executarAgendado,
  tratarRequisicao
};
//# sourceMappingURL=index.js.map
