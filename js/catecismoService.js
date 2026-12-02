// Catecismo do dia: um parágrafo para o tempo litúrgico ou a celebração (sempre há) e os
// parágrafos que citam as leituras do dia (quando há).
//  - Texto e localização (Parte › Capítulo): catecismo.json do Conversando com o Catecismo
//    (vatican.va, limpo e validado), lido em tempo de execução.
//  - Citações: data/catecismo-citacoes.json (gerado por tools/build_catecismo.py).
//  - Tempos e celebrações: data/catecismo-tempos.json (escolhidos à mão).

import { lerReferencia } from './catenaService.js';
import { deISO } from './utils/date.js';

const URL_TEXTO = 'https://ederdandan.github.io/conversando-com-catecismo/data/catecismo.json';
export const URL_LEITOR = 'https://ederdandan.github.io/conversando-com-catecismo/#/p/';
const TIMEOUT = 20000;

const ORDEM_LEITURAS = ['evangelho', 'primeira', 'segunda', 'salmo'];
export const NOME_LEITURA = { evangelho: 'Evangelho', primeira: '1ª leitura', segunda: '2ª leitura', salmo: 'Salmo' };

const cacheJson = new Map();

function carregarJson(url, timeout = TIMEOUT) {
  if (!cacheJson.has(url)) {
    const controle = new AbortController();
    const timer = setTimeout(() => controle.abort(), timeout);
    cacheJson.set(url, fetch(url, { signal: controle.signal })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .catch((e) => { cacheJson.delete(url); throw e; })
      .finally(() => clearTimeout(timer)));
  }
  return cacheJson.get(url);
}

let textos = null; // Promise<Map<nº, { linhas, onde }>>

function carregarTextos() {
  textos ??= carregarJson(URL_TEXTO)
    .then((cic) => new Map(cic.paragrafos.map((p) => {
      const parte = cic.partes.find((x) => x.numero === p.parte);
      const onde = parte?.numero === 0 ? 'Prólogo'
        : [parte?.titulo.replace(/^.*—\s*/, ''), parte?.capitulos[p.capitulo]].filter(Boolean).join(' › ');
      return [p.n, { linhas: limparTexto(p.texto), onde }];
    })))
    .catch((e) => { textos = null; throw e; });
  return textos;
}

/** Tira marcadores de nota "(218)" e o subtítulo da seção seguinte grudado no fim. */
export function limparTexto(texto) {
  const linhas = String(texto)
    .replace(/\s*\(\d+\)/g, '')
    .replace(/\(\s+/g, '(')
    .replace(/\s+([,;.])/g, '$1')
    .split('\n').map((l) => l.trim()).filter(Boolean);
  while (linhas.length > 1 && ehSubtitulo(linhas.at(-1))) linhas.pop();
  return linhas;
}

function ehSubtitulo(linha) {
  return linha === linha.toUpperCase() && /[A-ZÀ-Ú]{3}/.test(linha) // "O MISTÉRIO DO NATAL"
    || /^[IVX]+\.\s/.test(linha); // "I. «Ao Senhor teu Deus adorarás»"
}

function semAcento(t) {
  return String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Domingo de Páscoa (calendário gregoriano). */
function pascoa(ano) {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(ano, mes - 1, dia);
}

const somar = (data, dias) => new Date(data.getFullYear(), data.getMonth(), data.getDate() + dias);

/** Tempo litúrgico: pelo título, quando ele diz; senão, pela data (memórias e festas). */
export function tempoLiturgico(titulo, iso) {
  const t = semAcento(titulo);
  if (/tempo comum/.test(t)) return 'comum';
  if (/advento/.test(t)) return 'advento';
  if (/quaresma|semana santa/.test(t)) return 'quaresma';
  if (/pascoa|pascal/.test(t)) return 'pascoa';
  if (/natal/.test(t)) return 'natal';

  const d = deISO(iso), ano = d.getFullYear();
  const p = pascoa(ano);
  if (d >= somar(p, -46) && d < p) return 'quaresma';
  if (d >= p && d <= somar(p, 49)) return 'pascoa';
  const natal = new Date(ano, 11, 25);
  const advento = somar(natal, -(natal.getDay() || 7) - 21); // 4 domingos antes do Natal
  if (d >= advento && d < natal) return 'advento';
  if (d >= natal) return 'natal';
  const batismo = somar(new Date(ano, 0, 7), (7 - new Date(ano, 0, 7).getDay()) % 7); // domingo de 7 a 13/1
  return d <= batismo ? 'natal' : 'comum';
}

function diaDoAno(iso) {
  const d = deISO(iso);
  return Math.round((d - new Date(d.getFullYear(), 0, 1)) / 86400000);
}

function escolherTempo(tempos, titulo, iso) {
  const t = semAcento(titulo);
  const cel = tempos.celebracoes.find((c) => new RegExp(c.padrao).test(t));
  if (cel) return { rotulo: 'Para esta celebração', rodizio: false, ...cel };
  let chave = tempoLiturgico(titulo, iso);
  if (chave === 'comum' && deISO(iso).getDay() === 0) chave = 'domingo';
  return { rotulo: chave === 'domingo' ? 'Para o domingo' : 'Para este tempo', rodizio: true, ...tempos.tempos[chave] };
}

/** "Sl 97(98)" → Sl 98 inteiro; demais referências como na Catena, para qualquer livro. */
function lerLeitura(referencia) {
  const ref = String(referencia ?? '')
    .replace(/^(\d)\s+(?=\D)/, '$1') // "1 Cor" → "1Cor"
    .replace(/^(Sl)\s*\d+\s*\((\d+)\)/, '$1 $2') // numeração grega(hebraica) → hebraica
    .trim();
  const inteiro = ref.match(/^(\S+)\s+(\d+)$/);
  if (inteiro) return { livro: inteiro[1], faixas: [{ cap: Number(inteiro[2]), vIni: 1, vFim: 999 }] };
  return lerReferencia(ref, null);
}

/**
 * @param {{ data: string, titulo: string, leituras: Array<{ tipo, referencia }> }} dia
 * @returns {Promise<{ tempo: { rotulo, nome, paragrafo }, leituras: Array<{ n, linhas, onde, citacoes: string[] }> }>}
 */
export async function getCatecismoDia({ data, titulo, leituras }) {
  const [txt, citacoes, tempos] = await Promise.all([
    carregarTextos(),
    carregarJson('data/catecismo-citacoes.json'),
    carregarJson('data/catecismo-tempos.json'),
  ]);
  const paragrafo = (n) => (txt.has(n) ? { n, ...txt.get(n) } : null);

  const t = escolherTempo(tempos, titulo, data);
  const disponiveis = t.paragrafos.filter((n) => txt.has(n));
  const nTempo = disponiveis[t.rodizio ? diaDoAno(data) % disponiveis.length : 0];
  const tempo = { rotulo: t.rotulo, nome: t.nome, paragrafo: paragrafo(nTempo) };

  // Parágrafos que citam as leituras: Evangelho primeiro; dentro de cada leitura, na ordem dos versículos
  const achados = new Map();
  const ordenadas = [...(leituras ?? [])]
    .filter((l) => ORDEM_LEITURAS.includes(l.tipo))
    .sort((a, b) => ORDEM_LEITURAS.indexOf(a.tipo) - ORDEM_LEITURAS.indexOf(b.tipo));
  ordenadas.forEach((l, iLeitura) => {
    const lida = lerLeitura(l.referencia);
    if (!lida) return;
    for (const f of lida.faixas) {
      for (const [n, versos, ref] of citacoes[`${lida.livro}/${f.cap}`] ?? []) {
        if (n === nTempo || !txt.has(n)) continue;
        if (versos.length && !versos.some((v) => v >= f.vIni && v <= f.vFim)) continue;
        const verso = versos.length ? versos.find((v) => v >= f.vIni && v <= f.vFim) : f.vIni;
        const item = achados.get(n) ?? { ...paragrafo(n), citacoes: [], ordem: [iLeitura, f.cap, verso, n] };
        const cit = `${NOME_LEITURA[l.tipo]} · ${ref}`;
        if (!item.citacoes.includes(cit)) item.citacoes.push(cit);
        achados.set(n, item);
      }
    }
  });
  const antes = (a, b) => a.ordem.findIndex((x, i) => x !== b.ordem[i]);
  const leiturasOrdenadas = [...achados.values()].sort((a, b) => {
    const i = antes(a, b);
    return i < 0 ? 0 : a.ordem[i] - b.ordem[i];
  });
  return { tempo, leituras: leiturasOrdenadas };
}
