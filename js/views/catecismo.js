// Aba "Catecismo": um parágrafo para o tempo/celebração (sempre) e os que citam as leituras do dia.

import { escaparHtml } from '../utils/sanitize.js';
import { URL_LEITOR } from '../catecismoService.js';

const VISIVEIS = 3; // parágrafos das leituras mostrados antes de "Ver os outros"
const RECORTE = 420; // acima disso, o texto vem recortado com "Continuar lendo"

/** @param {{ tempo, leituras }} dia retorno de getCatecismoDia */
export function renderCatecismo({ tempo, leituras }) {
  const primeiros = leituras.slice(0, VISIVEIS);
  const resto = leituras.slice(VISIVEIS);
  return `
    ${tempo.paragrafo ? `
      <section class="bloco">
        <p class="rotulo">${escaparHtml(tempo.rotulo)}</p>
        <h2 class="mt-2 font-bold text-liturgica">${escaparHtml(tempo.nome)}</h2>
        ${paragrafo(tempo.paragrafo)}
      </section>` : ''}
    <section class="bloco">
      <p class="rotulo">Nas leituras de hoje</p>
      ${leituras.length ? `
        <p class="mt-1 text-sm text-suave">
          ${leituras.length === 1 ? '1 parágrafo cita' : `${leituras.length} parágrafos citam`} as leituras.
          ${leituras.length > 1 ? 'Primeiro os que citam o Evangelho.' : ''}
        </p>
        ${primeiros.map(paragrafo).join('')}
        ${resto.length ? `
          <details class="cic-mais mt-6">
            <summary>Ver ${resto.length === 1 ? 'o outro parágrafo' : `os outros ${resto.length} parágrafos`}</summary>
            ${resto.map(paragrafo).join('')}
          </details>` : ''}`
      : '<p class="mt-3 text-sm italic text-suave">O Catecismo não cita diretamente as leituras deste dia.</p>'}
    </section>`;
}

function paragrafo(p) {
  const longo = p.linhas.join(' ').length > RECORTE;
  const id = `cic-${p.n}-${Math.random().toString(36).slice(2, 7)}`;
  return `
    <figure class="mt-6">
      <figcaption>
        <span class="block text-xs text-suave">${escaparHtml(p.onde)}</span>
        <span class="mt-1 flex flex-wrap items-center gap-2 text-sm">
          <span class="font-bold">§ ${p.n}</span>
          ${(p.citacoes ?? []).map((c) => `<span class="selo">${escaparHtml(c)}</span>`).join('')}
        </span>
      </figcaption>
      ${longo ? `<input type="checkbox" id="${id}" class="cic-abrir sr-only">` : ''}
      <blockquote class="mt-2 prosa${longo ? ' cic-recorte' : ''}">
        ${p.linhas.map((l) => `<p>${escaparHtml(l)}</p>`).join('')}
      </blockquote>
      <p class="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        ${longo ? `<label for="${id}" class="cic-link cic-continuar"></label>` : ''}
        <a class="cic-link" href="${URL_LEITOR}${p.n}" target="_blank" rel="noopener">Ler no Catecismo ↗</a>
      </p>
    </figure>`;
}
