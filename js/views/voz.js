// Folha "Voz da leitura" (menu ⋮): voz, velocidade e tom da leitura em voz alta.

import { escaparHtml } from '../utils/sanitize.js';

const PAIS = { br: 'Brasil', pt: 'Portugal', ao: 'Angola', mz: 'Moçambique' };

function nomeVoz(v) {
  const pais = PAIS[v.lang.toLowerCase().split(/[-_]/)[1]];
  return pais && !v.name.includes(pais) ? `${v.name} (${pais})` : v.name;
}

export const rotuloVelocidade = (v) => `${v.toFixed(2).replace('.', ',')}×`;
export const rotuloTom = (t) => (Math.abs(t - 1) < 0.05 ? 'Normal' : t < 1 ? 'Mais grave' : 'Mais agudo');

/** @param {{ vozes: SpeechSynthesisVoice[], config: { voz, velocidade, tom } }} p */
export function renderVoz({ vozes, config }) {
  const escolhida = vozes.some((v) => v.name === config.voz) ? config.voz : '';
  return `
    <form id="form-voz" class="space-y-6 text-sm">
      ${vozes.length > 1 ? `
        <label class="block">
          <span class="font-bold">Voz</span>
          <select name="voz" class="campo-voz mt-2">
            <option value="">Automática (${escaparHtml(nomeVoz(vozes[0]))})</option>
            ${vozes.map((v) => `<option value="${escaparHtml(v.name)}"${v.name === escolhida ? ' selected' : ''}>${escaparHtml(nomeVoz(v))}</option>`).join('')}
          </select>
        </label>` : `
        <p class="text-suave">${vozes.length ? `Voz: ${escaparHtml(nomeVoz(vozes[0]))}. ` : ''}Este aparelho tem só uma voz em português.
          Outras podem ser instaladas nas configurações de voz do sistema.</p>`}

      <label class="block">
        <span class="flex justify-between"><span class="font-bold">Velocidade</span>
          <output name="rotulo-velocidade" class="text-suave">${rotuloVelocidade(config.velocidade)}</output></span>
        <input type="range" name="velocidade" min="0.7" max="1.5" step="0.05" value="${config.velocidade}" class="faixa-voz mt-2">
        <span class="flex justify-between text-xs text-suave"><span>Mais devagar</span><span>Mais rápido</span></span>
      </label>

      <label class="block">
        <span class="flex justify-between"><span class="font-bold">Tom</span>
          <output name="rotulo-tom" class="text-suave">${rotuloTom(config.tom)}</output></span>
        <input type="range" name="tom" min="0.5" max="1.5" step="0.1" value="${config.tom}" class="faixa-voz mt-2">
        <span class="flex justify-between text-xs text-suave"><span>Grave</span><span>Agudo</span></span>
      </label>

      <div class="flex flex-wrap items-center gap-3">
        <button type="button" data-voz="testar" class="btn-ouvir">▶ Testar</button>
        <button type="button" data-voz="restaurar" class="cic-link">Restaurar o padrão</button>
      </div>
      <p class="text-xs text-suave">As vozes são as do próprio aparelho. Em algumas vozes do Android o tom não muda.</p>
    </form>`;
}
