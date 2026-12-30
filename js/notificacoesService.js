// Notificações diárias (push): permissão, assinatura, preferências e ping de abertura.
//
// - Padrões aprovados: santo do dia às 07:00, Reflexão do dia às 12:00
//   (Lectio do Estudo Bíblico) e Evangelho/leituras às 18:00,
//   sem avisar se a pessoa já abriu o app no dia. Tudo ajustável na folha.
// - Sem conta: o aparelho gera um token aleatório guardado só nele; o servidor
//   guarda apenas o hash e a inscrição push. Endpoint sozinho não autoriza nada.
// - Sem backend configurado (js/notificacoesConfig.js vazio), tudo vira no-op
//   gracioso: as preferências ficam salvas no aparelho e valem quando ligar.

import { URL_NOTIFICACOES } from './notificacoesConfig.js';
import { hojeISO } from './utils/date.js';

export const PADROES = {
  ativado: false,
  santo: true,
  santoHora: '07:00',
  reflexao: true,
  reflexaoHora: '12:00',
  evangelho: true,
  evangelhoHora: '18:00',
  naoAvisarSeAbriu: true,
};

const CHAVE_PREFS = 'pref:notificacoes';
const CHAVE_TOKEN = 'pref:notificacoes-token';
const CHAVE_ULTIMO_PING = 'pref:notificacoes-ultimo-acesso';
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export const horaValida = (h) => HORA.test(h ?? '');

/** Preferências sempre completas e válidas, venham do localStorage ou da tela. */
export function normalizarPrefs(brutas) {
  const p = { ...PADROES, ...(brutas && typeof brutas === 'object' ? brutas : {}) };
  return {
    ativado: p.ativado === true,
    santo: p.santo !== false,
    santoHora: horaValida(p.santoHora) ? p.santoHora : PADROES.santoHora,
    // Preferência antiga, sem o campo novo, ganha o padrão: ligada às 12:00.
    reflexao: p.reflexao !== false,
    reflexaoHora: horaValida(p.reflexaoHora) ? p.reflexaoHora : PADROES.reflexaoHora,
    evangelho: p.evangelho !== false,
    evangelhoHora: horaValida(p.evangelhoHora) ? p.evangelhoHora : PADROES.evangelhoHora,
    naoAvisarSeAbriu: p.naoAvisarSeAbriu !== false,
  };
}

function storage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function lerPrefs() {
  try { return normalizarPrefs(JSON.parse(storage()?.getItem(CHAVE_PREFS))); }
  catch { return { ...PADROES }; }
}

function gravarPrefs(prefs) {
  try { storage()?.setItem(CHAVE_PREFS, JSON.stringify(prefs)); } catch { /* sem storage: vale só na sessão */ }
  return prefs;
}

/** Token do aparelho: criado uma vez, nunca sai daqui senão para o servidor de notificações. */
function tokenAparelho() {
  const ls = storage();
  let token = ls?.getItem(CHAVE_TOKEN);
  if (!token || token.length < 32) {
    token = globalThis.crypto?.randomUUID?.()
      ?? Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
    try { ls?.setItem(CHAVE_TOKEN, token); } catch { /* segue sem persistir */ }
  }
  return token;
}

export const backendConfigurado = () => Boolean(URL_NOTIFICACOES);

export function pushSuportado() {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function ehIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function instalado() {
  return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

/** Estado para a folha de ajustes desenhar a tela certa. */
export function estadoNotificacoes() {
  const suportado = pushSuportado();
  return {
    suportado,
    permissao: suportado ? Notification.permission : 'unsupported',
    iosSemInstalar: ehIOS() && !instalado(),
    backend: backendConfigurado(),
    prefs: lerPrefs(),
  };
}

async function chamarServidor(acao, dados = {}) {
  const resp = await fetch(URL_NOTIFICACOES, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acao, token: tokenAparelho(), ...dados }),
  });
  const corpo = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const erro = new Error(corpo.erro || `Servidor respondeu ${resp.status}.`);
    erro.status = resp.status;
    throw erro;
  }
  return corpo;
}

function chaveVapidParaBytes(base64url) {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const bruto = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(bruto, (c) => c.charCodeAt(0));
}

async function registroSW() {
  const registro = await navigator.serviceWorker.ready;
  if (!registro?.pushManager) throw new Error('O serviço do app ainda não está pronto. Feche e abra de novo.');
  return registro;
}

async function assinar(registro) {
  const resp = await fetch(`${URL_NOTIFICACOES}?acao=vapid`);
  const { publicKey } = await resp.json().catch(() => ({}));
  if (!resp.ok || !publicKey) throw new Error('Não foi possível falar com o servidor de notificações.');
  return registro.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: chaveVapidParaBytes(publicKey),
  });
}

const fusoAparelho = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';

async function enviarInscricao(acao, inscricao, prefs) {
  return chamarServidor(acao, { inscricao: inscricao.toJSON(), fuso: fusoAparelho(), prefs });
}

/**
 * Liga as notificações: pede permissão, assina o push e grava no servidor.
 * Lança Error com mensagem pronta para a tela quando algo impede.
 */
export async function ativarNotificacoes() {
  const prefs = lerPrefs();
  if (!pushSuportado()) throw new Error('Este navegador não suporta notificações.');
  if (ehIOS() && !instalado()) throw new Error('No iPhone, instale o app na tela de início para receber notificações.');
  if (!backendConfigurado()) throw new Error('O serviço de notificações ainda está sendo ligado. Tente de novo em breve.');

  const permissao = await Notification.requestPermission();
  if (permissao !== 'granted') throw new Error('Permissão negada. Libere as notificações nos ajustes do aparelho.');

  const registro = await registroSW();
  let inscricao = await registro.pushManager.getSubscription() ?? await assinar(registro);
  try {
    await enviarInscricao('inscrever', inscricao, prefs);
  } catch (e) {
    // Inscrição antiga presa a outro token (ex.: dados do navegador apagados):
    // cancela e assina de novo, gerando um endpoint novo para este aparelho.
    if (e.status !== 403) throw e;
    await inscricao.unsubscribe().catch(() => {});
    inscricao = await assinar(registro);
    await enviarInscricao('inscrever', inscricao, prefs);
  }
  return gravarPrefs({ ...prefs, ativado: true });
}

/** Salva as preferências no aparelho e, se estiver ativo, sincroniza com o servidor. */
export async function atualizarPrefs(mudancas) {
  const prefs = gravarPrefs(normalizarPrefs({ ...lerPrefs(), ...mudancas }));
  if (prefs.ativado && backendConfigurado() && pushSuportado()) {
    try {
      const registro = await registroSW();
      const inscricao = await registro.pushManager.getSubscription();
      if (inscricao) await enviarInscricao('atualizar', inscricao, prefs);
    } catch (e) {
      // Preferência já salva no aparelho; a abertura do app sincroniza de novo.
      console.warn('Notificações: sincronização das preferências falhou', e);
    }
  }
  return prefs;
}

/** Desliga tudo: apaga a inscrição no servidor e cancela a assinatura do aparelho. */
export async function desativarNotificacoes() {
  const prefs = lerPrefs();
  if (backendConfigurado()) {
    const registro = pushSuportado() ? await registroSW().catch(() => null) : null;
    const inscricao = await registro?.pushManager.getSubscription().catch(() => null);
    await chamarServidor('desativar', { endpoint: inscricao?.endpoint }).catch(() => {});
    await inscricao?.unsubscribe().catch(() => {});
  }
  return gravarPrefs({ ...prefs, ativado: false });
}

/** Push de teste só para este aparelho. */
export async function testarNotificacao(tipo) {
  if (!backendConfigurado()) throw new Error('O serviço de notificações ainda está sendo ligado.');
  if (!lerPrefs().ativado) throw new Error('Ative as notificações primeiro.');
  const registro = await registroSW();
  const inscricao = await registro.pushManager.getSubscription();
  if (!inscricao) throw new Error('Este aparelho ainda não está inscrito. Desative e ative de novo.');
  return chamarServidor('teste', { endpoint: inscricao.endpoint, ...(tipo ? { tipo } : {}) });
}

/**
 * Ao abrir o app: sincroniza inscrição/preferências (endpoint pode ter mudado)
 * e avisa o servidor que abriu hoje, no máximo 1x/dia. Silencioso em erro:
 * notificação nunca pode quebrar a leitura.
 */
export async function iniciarNotificacoes() {
  const prefs = lerPrefs();
  if (!prefs.ativado || !backendConfigurado() || !pushSuportado()) return;
  try {
    const registro = await registroSW();
    let inscricao = await registro.pushManager.getSubscription();
    if (!inscricao) {
      // Auto-cura: ligado e com permissão, mas a inscrição sumiu (reinstalar,
      // limpar dados, rotação): assina de novo e reinscreve no servidor.
      if (Notification.permission !== 'granted') return;
      inscricao = await assinar(registro);
      await enviarInscricao('inscrever', inscricao, prefs);
    } else {
      await enviarInscricao('atualizar', inscricao, prefs);
    }
    const hoje = hojeISO();
    if (storage()?.getItem(CHAVE_ULTIMO_PING) !== hoje) {
      await chamarServidor('abriu', { endpoint: inscricao.endpoint, data: hoje, fuso: fusoAparelho() });
      try { storage()?.setItem(CHAVE_ULTIMO_PING, hoje); } catch { /* repete amanhã */ }
    }
  } catch (e) {
    console.warn('Notificações: sincronização falhou', e);
  }
}

/** Estado real neste aparelho, para a folha mostrar sem falhar em silêncio. */
export async function verificarInscricao() {
  const prefs = lerPrefs();
  if (!pushSuportado()) return { inscrito: false, motivo: 'sem-suporte' };
  if (Notification.permission !== 'granted') return { inscrito: false, motivo: 'sem-permissao' };
  try {
    const registro = await registroSW();
    const inscricao = await registro.pushManager.getSubscription();
    if (!inscricao) return { inscrito: false, motivo: 'sem-inscricao' };
    const resp = await chamarServidor('status', { endpoint: inscricao.endpoint });
    return { inscrito: resp.inscrito === true, motivo: resp.inscrito ? 'ok' : 'servidor-sem-registro' };
  } catch {
    return { inscrito: false, motivo: 'sem-rede' };
  }
}
