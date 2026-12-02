// Leitura em voz alta com a voz do próprio aparelho (Web Speech API).
// Chrome/Android usam as vozes do Google; iPhone/Mac, as da Apple. Grátis e sem servidor.
//
// O texto é dividido em frases curtas: o Chrome corta falas longas (~15 s) e o
// pause() do Android não é confiável. "Pausar" cancela e guarda a frase atual;
// "continuar" recomeça dela.

const sintese = typeof window !== 'undefined' ? window.speechSynthesis : undefined;

export const audioDisponivel = () => !!sintese && typeof SpeechSynthesisUtterance !== 'undefined';

// Preferências do leitor (menu ⋮ › Voz da leitura), guardadas no aparelho
const PADRAO = { voz: '', velocidade: 0.95, tom: 1 };
const LIMITES = { velocidade: [0.7, 1.5], tom: [0.5, 1.5] };

function lerConfig() {
  try {
    const c = JSON.parse(localStorage.getItem('pref:voz-leitura') ?? '{}');
    const num = (v, [min, max], padrao) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : padrao);
    return {
      voz: typeof c.voz === 'string' ? c.voz : '',
      velocidade: num(c.velocidade, LIMITES.velocidade, PADRAO.velocidade),
      tom: num(c.tom, LIMITES.tom, PADRAO.tom),
    };
  } catch { return { ...PADRAO }; }
}
let config = lerConfig();

/** { voz: nome ('' = automática), velocidade, tom } */
export const configVoz = () => ({ ...config });

/** Muda e guarda; vale a partir da próxima frase. */
export function definirVoz(mudancas) {
  config = { ...config, ...mudancas };
  try { localStorage.setItem('pref:voz-leitura', JSON.stringify(config)); } catch { /* sem persistência */ }
  escolherVoz();
}

export function restaurarVoz() {
  definirVoz({ ...PADRAO });
}

/** Vozes em português do aparelho: pt-BR primeiro, depois as "melhores" (online/neurais). */
export function listarVozes() {
  if (!audioDisponivel()) return [];
  const pontos = (v) =>
    (v.lang.toLowerCase().replace('_', '-') === 'pt-br' ? 4 : 0)
    + (/google|natural|neural|online/i.test(v.name) ? 2 : 0)
    + (v.localService ? 0 : 1);
  return sintese.getVoices()
    .filter((v) => v.lang?.toLowerCase().startsWith('pt'))
    .sort((a, b) => pontos(b) - pontos(a) || a.name.localeCompare(b.name));
}

let voz = null;
function escolherVoz() {
  const vozes = listarVozes();
  voz = vozes.find((v) => v.name === config.voz) ?? vozes[0] ?? null;
}
if (audioDisponivel()) {
  escolherVoz();
  sintese.addEventListener?.('voiceschanged', escolherVoz);
}

function fala(texto) {
  const u = new SpeechSynthesisUtterance(texto);
  u.lang = voz?.lang ?? 'pt-BR';
  if (voz) u.voice = voz;
  u.rate = config.velocidade;
  u.pitch = config.tom;
  return u;
}

/** Lê uma frase de exemplo com a voz escolhida (para a tela de ajustes). */
export function testarVoz() {
  if (!audioDisponivel()) return;
  pararAudio();
  sintese.cancel();
  sintese.speak(fala('O Senhor esteja convosco. Ele está no meio de nós.'));
}

/** Divide em frases de até ~220 caracteres. */
function frases(texto) {
  const partes = String(texto).replace(/\s+/g, ' ').match(/[^.!?;:»]+[.!?;:»]*\s*/g) ?? [];
  const saida = [];
  let atual = '';
  for (const p of partes) {
    if ((atual + p).length > 220 && atual) { saida.push(atual.trim()); atual = ''; }
    atual += p;
  }
  if (atual.trim()) saida.push(atual.trim());
  return saida;
}

// Estado da leitura atual
let atual = null; // { id, frases, i, tocando, aoMudar }

function falar() {
  const a = atual;
  if (!a || !a.tocando) return;
  if (a.i >= a.frases.length) { encerrar(); return; }
  const u = fala(a.frases[a.i]);
  u.onend = () => {
    if (atual !== a || !a.tocando) return; // pausado, parado ou trocado
    a.i += 1;
    falar();
  };
  u.onerror = (e) => {
    if (atual !== a || e.error === 'interrupted' || e.error === 'canceled') return;
    console.warn('Falha na leitura em voz alta', e.error);
    encerrar();
  };
  sintese.speak(u);
}

function notificar() {
  atual?.aoMudar(atual.tocando ? 'tocando' : 'pausado');
}

function encerrar() {
  const a = atual;
  atual = null;
  sintese.cancel();
  a?.aoMudar('parado');
}

/**
 * Alterna a leitura de um item: toca, pausa ou continua.
 * @param {string} id  identifica o item (só um toca por vez)
 * @param {string} texto
 * @param {(estado: 'tocando'|'pausado'|'parado') => void} aoMudar
 */
export function alternarAudio(id, texto, aoMudar) {
  if (!audioDisponivel()) return;
  if (atual?.id === id) {
    atual.tocando = !atual.tocando;
    sintese.cancel();
    notificar();
    if (atual.tocando) falar();
    return;
  }
  pararAudio();
  atual = { id, frases: frases(texto), i: 0, tocando: true, aoMudar };
  notificar();
  falar();
}

export function pararAudio() {
  if (atual) encerrar();
}
