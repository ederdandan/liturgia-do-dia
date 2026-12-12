// Web Push com WebCrypto puro (sem dependências, sem nodejs_compat):
// - VAPID (RFC 8292): JWT ES256 assinado com a chave privada do servidor.
// - Payload criptografado aes128gcm (RFC 8291 + RFC 8188): ECDH P-256 com a
//   chave pública da inscrição (p256dh) + segredo auth do aparelho.
//
// Formato das chaves igual ao da biblioteca web-push (base64url): pública =
// ponto EC não comprimido (65 bytes), privada = escalar d (32 bytes). O par é
// gerado pelo próprio Worker e guardado na tabela app_config do D1; a privada
// nunca vai para o repo nem para o cliente.

const codificador = new TextEncoder();

export const b64urlCodificar = (bytes) => {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const b64urlDecodificar = (texto) => {
  const base64 = String(texto).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

const concatenar = (...partes) => {
  const total = partes.reduce((n, p) => n + p.length, 0);
  const saida = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) { saida.set(p, pos); pos += p.length; }
  return saida;
};

async function hmac(chaveBytes, dados) {
  const chave = await crypto.subtle.importKey('raw', chaveBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', chave, dados));
}

/** Gera o par VAPID (P-256). Retorna { publicKey, privateKey } em base64url. */
export async function gerarChavesVapid() {
  const par = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publica = await crypto.subtle.exportKey('raw', par.publicKey);
  const jwk = await crypto.subtle.exportKey('jwk', par.privateKey);
  return { publicKey: b64urlCodificar(publica), privateKey: jwk.d };
}

async function importarPrivadaVapid({ publicKey, privateKey }) {
  const publica = b64urlDecodificar(publicKey);
  return crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256',
    x: b64urlCodificar(publica.slice(1, 33)),
    y: b64urlCodificar(publica.slice(33, 65)),
    d: privateKey,
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

/** Cabeçalho Authorization VAPID para um endpoint de push. */
export async function cabecalhoVapid(endpoint, assunto, chaves, agoraSeg = Math.floor(Date.now() / 1000)) {
  const cabecalho = b64urlCodificar(codificador.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const corpo = b64urlCodificar(codificador.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: agoraSeg + 12 * 60 * 60,
    sub: assunto,
  })));
  const entrada = `${cabecalho}.${corpo}`;
  const chave = await importarPrivadaVapid(chaves);
  // WebCrypto devolve a assinatura ECDSA já no formato cru r||s que o JWT pede.
  const assinatura = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, chave, codificador.encode(entrada));
  return `vapid t=${entrada}.${b64urlCodificar(assinatura)}, k=${chaves.publicKey}`;
}

/**
 * Criptografa o payload para uma inscrição (RFC 8291, aes128gcm).
 * Retorna o corpo binário pronto: salt | rs | idlen | chave efêmera | cifra.
 */
export async function criptografarPayload(inscricao, payloadBytes) {
  const uaPublica = b64urlDecodificar(inscricao.keys.p256dh);
  const authSecret = b64urlDecodificar(inscricao.keys.auth);

  const efemero = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublica = new Uint8Array(await crypto.subtle.exportKey('raw', efemero.publicKey));
  const uaChave = await crypto.subtle.importKey(
    'raw', uaPublica, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const segredoEcdh = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaChave }, efemero.privateKey, 256));

  // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" || ua_public || as_public)
  const prkChave = await hmac(authSecret, segredoEcdh);
  const infoChave = concatenar(codificador.encode('WebPush: info\0'), uaPublica, asPublica);
  const ikm = await hmac(prkChave, concatenar(infoChave, new Uint8Array([1])));

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concatenar(
    codificador.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concatenar(
    codificador.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);

  // Registro único: payload + delimitador 0x02 (último registro, sem padding extra).
  const claro = concatenar(payloadBytes, new Uint8Array([2]));
  const chaveAes = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const cifra = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, tagLength: 128 }, chaveAes, claro));

  const cabecalho = new Uint8Array(16 + 4 + 1);
  cabecalho.set(salt, 0);
  new DataView(cabecalho.buffer).setUint32(16, 4096); // rs
  cabecalho[20] = asPublica.length; // idlen
  return concatenar(cabecalho, asPublica, cifra);
}

/**
 * Envia um push. Lança Error com .statusCode quando o serviço de push recusa
 * (404/410 = inscrição morta, quem chama apaga).
 */
export async function enviarPush(inscricao, aviso, chaves, assunto, ttlSeg, fetchImpl = fetch) {
  const corpo = await criptografarPayload(inscricao, codificador.encode(JSON.stringify(aviso)));
  const resp = await fetchImpl(inscricao.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await cabecalhoVapid(inscricao.endpoint, assunto, chaves),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttlSeg),
      Urgency: 'normal',
      Topic: String(aviso.tipo ?? 'liturgia').slice(0, 32),
    },
    body: corpo,
  });
  if (!resp.ok) {
    const erro = new Error(`Serviço de push respondeu ${resp.status}.`);
    erro.statusCode = resp.status;
    throw erro;
  }
  return resp;
}
