// Folha "Notificações" (menu ⋮): ativar, tipos (santo/Reflexão/Evangelho), horários e teste.
// Padrões: santo às 07:00, Reflexão às 12:00, Evangelho às 18:00 — cada tipo com
// chave e horário próprios — sem avisar se já abriu o app no dia.

import { escaparHtml } from '../utils/sanitize.js';

const ATALHOS = {
  santoHora: ['06:00', '07:00', '08:00'],
  reflexaoHora: ['06:00', '12:00', '21:00'],
  evangelhoHora: ['12:00', '18:00', '21:00'],
};

function chave(nome, rotulo, descricao, ligada, desabilitada = false) {
  return `
    <label class="linha-notif${desabilitada ? ' linha-notif-off' : ''}">
      <span class="flex-1">
        <span class="font-bold">${rotulo}</span>
        <span class="block text-xs text-suave">${descricao}</span>
      </span>
      <input type="checkbox" name="${nome}" class="chave" ${ligada ? 'checked' : ''} ${desabilitada ? 'disabled' : ''}>
    </label>`;
}

function linhaTipo({ nome, horaNome, rotulo, descricao, ligada, hora, bloqueado }) {
  const off = bloqueado || !ligada;
  return `
    <div class="bloco-notif">
      ${chave(nome, rotulo, descricao, ligada, bloqueado)}
      <div class="mt-2 flex flex-wrap items-center gap-2${off ? ' linha-notif-off' : ''}">
        <label class="flex items-center gap-2 text-xs text-suave">Horário
          <input type="time" name="${horaNome}" value="${escaparHtml(hora)}" class="campo-hora" ${off ? 'disabled' : ''}>
        </label>
        ${ATALHOS[horaNome].map((h) => `
          <button type="button" class="atalho-hora" data-hora-alvo="${horaNome}" data-hora="${h}"
                  ${off ? 'disabled' : ''} aria-pressed="${hora === h}">${h.replace(':00', 'h')}</button>`).join('')}
      </div>
    </div>`;
}

/**
 * @param {{ suportado, permissao, iosSemInstalar, backend, prefs }} estado
 * @param {string} [mensagem] retorno da última ação (erro ou confirmação)
 */
export function renderNotificacoes(estado, mensagem = '') {
  const { suportado, permissao, iosSemInstalar, backend, prefs } = estado;
  const bloqueado = !suportado || iosSemInstalar || !backend || permissao === 'denied';

  const aviso = !suportado
    ? 'Este navegador não suporta notificações. No celular, use o app instalado ou o Chrome.'
    : iosSemInstalar
      ? 'No iPhone, as notificações só funcionam com o app instalado: toque em Compartilhar e depois em “Adicionar à Tela de Início”, e abra o app por lá.'
      : !backend
        ? 'O serviço de notificações ainda está sendo ligado. Você já pode deixar os horários do seu jeito; eles passam a valer quando o serviço entrar no ar.'
        : permissao === 'denied'
          ? 'As notificações estão bloqueadas para este app. Libere nos ajustes do aparelho (Apps → Liturgia do Dia → Notificações) e volte aqui.'
          : '';

  return `
    <form id="form-notificacoes" class="space-y-5 text-sm">
      ${aviso ? `<p class="aviso-notif">${aviso}</p>` : ''}
      ${mensagem ? `<p class="aviso-notif" role="status">${escaparHtml(mensagem)}</p>` : ''}

      ${prefs.ativado && !bloqueado ? '<p id="notif-status" class="text-xs text-suave" role="status">Conferindo a inscrição deste aparelho…</p>' : ''}

      ${chave('ativado', 'Ativar notificações',
        'Avisos diários do santo, da reflexão e das leituras, nos horários abaixo.',
        prefs.ativado, bloqueado)}

      ${linhaTipo({
        nome: 'santo', horaNome: 'santoHora', rotulo: 'Santo do dia',
        descricao: 'Santo, festa ou solenidade do dia, com a cor litúrgica.',
        ligada: prefs.santo, hora: prefs.santoHora, bloqueado: false,
      })}

      ${linhaTipo({
        nome: 'reflexao', horaNome: 'reflexaoHora', rotulo: 'Reflexão do dia',
        descricao: 'Frase e pergunta da Lectio do dia, do Estudo Bíblico. Ao tocar, abre a reflexão completa lá.',
        ligada: prefs.reflexao, hora: prefs.reflexaoHora, bloqueado: false,
      })}

      ${linhaTipo({
        nome: 'evangelho', horaNome: 'evangelhoHora', rotulo: 'Evangelho e leituras do dia',
        descricao: 'Referências das leituras, do salmo e do Evangelho.',
        ligada: prefs.evangelho, hora: prefs.evangelhoHora, bloqueado: false,
      })}

      ${chave('naoAvisarSeAbriu', 'Não avisar se eu já abri o app hoje',
        'Se você já abriu o app, os avisos restantes do dia não são enviados.',
        prefs.naoAvisarSeAbriu, false)}

      <div class="flex flex-wrap items-center gap-3">
        <button type="button" data-notif="teste" class="btn-ouvir" ${prefs.ativado && !bloqueado ? '' : 'disabled'}>
          🔔 Testar notificação agora
        </button>
        <span class="text-xs text-suave">${prefs.ativado && !bloqueado
          ? 'Chega na hora, sem esperar o horário agendado.'
          : 'Ative as notificações acima para poder testar.'}</span>
      </div>

      <p class="text-xs text-suave">
        Sem conta e sem dados pessoais: o servidor guarda só a inscrição deste aparelho
        e as suas preferências de horário. Ao desativar, a inscrição é apagada.
        A reflexão vem do Estudo Bíblico (mesmo autor), preparada com auxílio
        de IA e ainda sem revisão, como o app de lá avisa.
        Os avisos chegam por volta do horário escolhido, no fuso do aparelho.
      </p>
    </form>`;
}
