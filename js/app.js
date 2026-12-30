// Ponto de entrada: estado da data (no hash da URL), carregamento dos blocos e renderização.

import { getLiturgia, getSanto, getReflexao } from './apiService.js';
import { iniciarControles, iniciarFolha, skeletonBloco, skeletonTexto, carregandoHtml, erroHtml, selecionarAba } from './uiService.js';
import { renderFontes } from './views/fontes.js';
import { listarSalvos, alternarSalvo, removerSalvo } from './salvosService.js';
import { renderSalvos } from './views/salvos.js';
import { iniciarInstalacao } from './installService.js';
import { iniciarAtualizacoes } from './updateService.js';
import { renderLiturgia, textoParaOuvir } from './views/liturgia.js';
import { alternarAudio, pararAudio, audioDisponivel, listarVozes, configVoz, definirVoz, restaurarVoz, testarVoz } from './audioService.js';
import { renderVoz, rotuloVelocidade, rotuloTom } from './views/voz.js';
import { renderSanto, IMAGEM_PADRAO } from './views/santo.js';
import { renderReflexao } from './views/reflexao.js';
import { getCatena } from './catenaService.js';
import { renderCatena } from './views/catena.js';
import { getCatecismoDia } from './catecismoService.js';
import { renderCatecismo } from './views/catecismo.js';
import { getOracoes } from './oracoesService.js';
import { renderListaOracoes, renderTerco, renderMissa, textoOracaoParaOuvir } from './views/oracoes.js';
import { registrar, iniciarEstatisticas } from './analyticsService.js';
import {
  estadoNotificacoes, ativarNotificacoes, desativarNotificacoes,
  atualizarPrefs, testarNotificacao, iniciarNotificacoes, verificarInscricao,
} from './notificacoesService.js';
import { renderNotificacoes } from './views/notificacoes.js';
import { hojeISO, ehDataISO, somarDias, formatarExtenso, formatarCurto } from './utils/date.js';

const el = (id) => document.getElementById(id);
const NOMES_COR = { verde: 'verde', branco: 'branco', vermelho: 'vermelho', roxo: 'roxo', rosa: 'rosa' };

let dataAtual = null;
let geracao = 0; // descarta respostas de datas que já não estão na tela
let fontesDia = {}; // fontes usadas na data aberta (painel ⓘ)
let oracoesJson = null; // data/oracoes.json, quando carregado
let tercoEscolhido = null; // mistérios escolhidos pelo leitor (null = os do dia)
let folhaSalvos; // painel "Salvos" (abrir, fechar, atualizar)

// ---------------------------------------------------------------------------
// Data e roteamento (#AAAA-MM-DD)
// ---------------------------------------------------------------------------

function dataDoHash() {
  const h = decodeURIComponent(location.hash.slice(1));
  return ehDataISO(h) ? h : hojeISO();
}

function irPara(data) {
  if (data === dataAtual) return;
  registrar(data === hojeISO() ? 'data-hoje' : 'data-outro-dia', 'Mudou a data');
  location.hash = data;
}

function aoMudarHash() {
  carregar(dataDoHash());
}

/** Ao abrir o app (ou voltar a ele): aba Liturgia, data de hoje. Tira a data da URL. */
function voltarAoInicio() {
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  selecionarAba('liturgia');
  window.scrollTo({ top: 0 });
  if (dataAtual !== hojeISO()) carregar(hojeISO());
}

// Voltar ao app depois de um tempo em segundo plano conta como reabrir
const REABRIR_APOS = 30 * 60 * 1000;
let escondidoEm = null;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { escondidoEm = Date.now(); return; }
  const longe = escondidoEm && Date.now() - escondidoEm >= REABRIR_APOS;
  escondidoEm = null;
  if (longe && !window.speechSynthesis?.speaking) voltarAoInicio();
});

// ---------------------------------------------------------------------------
// Carregamento
// ---------------------------------------------------------------------------

async function carregar(data) {
  dataAtual = data;
  fontesDia = {};
  const minhaGeracao = ++geracao;
  const atual = () => minhaGeracao === geracao;

  // Cabeçalho imediato
  el('data-extenso').textContent = formatarExtenso(data);
  el('data-curta').textContent = formatarCurto(data);
  el('seletor-data').value = data;
  el('btn-hoje').classList.toggle('hidden', data === hojeISO());
  el('titulo-liturgico').innerHTML = '<span class="skeleton inline-block h-6 w-64 align-middle"></span>';
  el('cor-nome').textContent = '';
  delete document.documentElement.dataset.cor;

  pararAudio(); // a leitura em voz alta é da data anterior
  tercoEscolhido = null;
  renderTercoAtual();
  el('oracoes-missa').innerHTML = `<section class="bloco"><p class="rotulo">Da Missa do dia</p><div class="mt-4">${skeletonTexto(4)}</div></section>`;
  el('painel-liturgia').innerHTML = skeletonBloco(3);
  el('painel-santo').innerHTML = `<div class="skeleton h-72 w-full rounded-lg"></div><div class="mt-6">${skeletonBloco(1)}</div>`;

  el('painel-reflexao').innerHTML = skeletonBloco(1);
  el('painel-catena').innerHTML = skeletonBloco(2);
  el('painel-catecismo').innerHTML = carregandoHtml(
    'Carregando o Catecismo…',
    'Na primeira vez, o texto do Catecismo (cerca de 1,7 MB) é baixado. Depois fica guardado no aparelho.',
  );

  const liturgiaP = getLiturgia(data);
  const santoP = getSanto(data, liturgiaP);
  const reflexaoP = getReflexao(data, liturgiaP);

  // Catena: depende da referência do(s) Evangelho(s) do dia
  liturgiaP
    .then((res) => Promise.all(res.dados.leituras
      .filter((l) => l.tipo === 'evangelho')
      .map((l) => getCatena(l.referencia))))
    .then((resultados) => {
      if (!atual()) return;
      const r = resultados.find((x) => x?.grupos.length);
      if (r) fontesDia.catena = { idioma: r.idioma, link: r.link };
      el('painel-catena').innerHTML = renderCatena(resultados);
    })
    .catch((e) => {
      if (!atual()) return;
      console.warn(e);
      el('painel-catena').innerHTML = erroHtml('Não foi possível carregar a Catena Aurea.');
      registrar('erro-catena', 'Erro: Catena Aurea');
    });

  // Catecismo: parágrafo do tempo/celebração + parágrafos que citam as leituras do dia
  liturgiaP
    .then((res) => getCatecismoDia({ data, titulo: res.dados.titulo, leituras: res.dados.leituras }))
    .then((dia) => {
      if (!atual()) return;
      fontesDia.catecismo = true;
      el('painel-catecismo').innerHTML = renderCatecismo(dia);
    })
    .catch((e) => {
      if (!atual()) return;
      console.warn(e);
      el('painel-catecismo').innerHTML = erroHtml('Não foi possível carregar o Catecismo.');
      registrar('erro-catecismo', 'Erro: Catecismo');
    });

  // Orações da Missa: vêm na mesma resposta da liturgia
  liturgiaP
    .then((res) => { if (atual()) el('oracoes-missa').innerHTML = renderMissa(res.dados); })
    .catch(() => { if (atual()) el('oracoes-missa').innerHTML = renderMissa(null); });

  reflexaoP
    .then((res) => {
      if (!atual()) return;
      fontesDia.reflexao = res.fonte;
      el('painel-reflexao').innerHTML = renderReflexao(res);
    })
    .catch((e) => {
      if (!atual()) return;
      console.warn(e, e.tentativas);
      el('painel-reflexao').innerHTML = erroHtml('Não foi possível carregar a reflexão do dia.');
      registrar('erro-reflexao', 'Erro: Reflexão');
    });

  liturgiaP
    .then((res) => {
      if (!atual()) return;
      renderCabecalho(res.dados);
      fontesDia.liturgia = res.fonte;
      if (res.fonte !== 'liturgia-api' && !res.doCache) registrar('fonte-reserva-liturgia', 'Liturgia veio da fonte reserva');
      el('painel-liturgia').innerHTML = renderLiturgia(res, data);
    })
    .catch((e) => {
      if (!atual()) return;
      console.warn(e, e.tentativas);
      el('titulo-liturgico').textContent = 'Liturgia indisponível';
      registrar('erro-liturgia', 'Erro: Liturgia');
      el('painel-liturgia').innerHTML = erroHtml(
        'Não foi possível carregar a liturgia deste dia.',
        'Verifique sua conexão. As fontes consultadas não responderam.',
      );
    });

  santoP
    .then(async (res) => {
      const liturgia = await liturgiaP.then((r) => r.dados).catch(() => null);
      if (!atual()) return;
      Object.assign(fontesDia, { santo: res.fonte, santoWiki: res.dados.wiki ?? null, santoBio: res.dados.bioFonte || '' });
      el('painel-santo').innerHTML = renderSanto(res, liturgia);
    })
    .catch((e) => {
      if (!atual()) return;
      console.warn(e, e.tentativas);
      registrar('erro-santo', 'Erro: Santo do dia');
      el('painel-santo').innerHTML = `
        <figure class="overflow-hidden rounded-lg bg-superficie">
          <img src="${IMAGEM_PADRAO}" alt="Pintura clássica de santos (Fra Angelico)" class="mx-auto max-h-[28rem] w-auto object-contain">
        </figure>
        <div class="mt-6">${erroHtml('Não foi possível carregar o santo do dia.', 'Pode não haver memória de santo nesta data, ou as fontes não responderam.')}</div>`;
    });
}

function renderCabecalho(liturgia) {
  el('titulo-liturgico').textContent = liturgia.titulo || '—';
  document.title = `${liturgia.titulo} — Liturgia do Dia`;
  if (liturgia.cor) {
    document.documentElement.dataset.cor = liturgia.cor;
    el('cor-nome').textContent = `Cor litúrgica: ${NOMES_COR[liturgia.cor]}${liturgia.corInferida ? ' (estimada)' : ''}`;
  }
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

function iniciarEventos() {
  el('btn-anterior').addEventListener('click', () => irPara(somarDias(dataAtual, -1)));
  el('btn-proximo').addEventListener('click', () => irPara(somarDias(dataAtual, 1)));
  el('btn-hoje').addEventListener('click', () => irPara(hojeISO()));
  el('seletor-data').addEventListener('change', (e) => {
    if (ehDataISO(e.target.value)) irPara(e.target.value);
  });

  document.addEventListener('click', (e) => {
    // "Tentar novamente" nos blocos com erro
    if (e.target.closest('[data-acao="recarregar"]')) carregar(dataAtual);

    // Salvar / remover leitura
    const btnSalvar = e.target.closest('[data-acao="salvar"]');
    if (btnSalvar) {
      const salvo = alternarSalvo(JSON.parse(btnSalvar.dataset.salvar));
      if (salvo) registrar('salvar', 'Salvou uma leitura');
      btnSalvar.setAttribute('aria-pressed', String(salvo));
      const rotulo = salvo ? 'Remover dos salvos' : 'Salvar leitura';
      btnSalvar.setAttribute('aria-label', rotulo);
      btnSalvar.title = rotulo;
    }
    const btnRemover = e.target.closest('[data-acao="remover-salvo"]');
    if (btnRemover) {
      removerSalvo(btnRemover.dataset.id);
      // Desmarca o botão correspondente se a leitura estiver na tela
      for (const b of document.querySelectorAll('[data-acao="salvar"][aria-pressed="true"]')) {
        if (JSON.parse(b.dataset.salvar).id === btnRemover.dataset.id) b.setAttribute('aria-pressed', 'false');
      }
    }

    // Ouvir / pausar uma leitura
    const btnOuvir = e.target.closest('[data-acao="ouvir"]');
    if (btnOuvir) {
      const id = btnOuvir.dataset.alvo;
      if (!['tocando', 'pausado'].includes(btnOuvir.dataset.estado)) {
        const oracao = id.startsWith('oracao-');
        registrar(oracao ? 'ouvir-oracao' : 'ouvir-liturgia', oracao ? 'Ouviu uma oração' : 'Ouviu uma leitura');
      }
      alternarAudio(id, textoParaOuvir(id) || textoOracaoParaOuvir(id), (estado) => {
        btnOuvir.dataset.estado = estado;
        btnOuvir.setAttribute('aria-pressed', String(estado === 'tocando'));
        btnOuvir.querySelector('.btn-ouvir-texto').textContent =
          estado === 'tocando' ? 'Pausar' : estado === 'pausado' ? 'Continuar' : 'Ouvir';
        btnOuvir.title = estado === 'tocando' ? 'Pausar' : 'Ouvir';
      });
    }

    // Atalhos da aba Liturgia: rola até a leitura (sem mexer no #data da URL)
    const atalho = e.target.closest('[data-ir-para]');
    if (atalho) {
      const alvo = el(atalho.dataset.irPara);
      const suave = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      alvo?.scrollIntoView({ behavior: suave ? 'smooth' : 'auto', block: 'start' });
    }

    // Link de um item salvo: abre a data na aba Liturgia
    if (e.target.closest('[data-ir-liturgia]')) { folhaSalvos.fechar(); selecionarAba('liturgia'); }

    // Terço: trocar o conjunto de mistérios
    const btnTerco = e.target.closest('[data-terco]');
    if (btnTerco) {
      tercoEscolhido = btnTerco.dataset.terco;
      registrar(`terco-${tercoEscolhido}`, `Terço: mistérios ${tercoEscolhido}`);
      renderTercoAtual();
    }

    // Abrir uma oração (do roteiro do Terço ou dos Salvos)
    const irOracao = e.target.closest('[data-ir-oracao]');
    if (irOracao) abrirOracao(irOracao.dataset.irOracao);
  });

  document.addEventListener('salvos-alterados', renderPainelSalvos);

  iniciarEventosEstatisticas();

  // Imagens com reservas: tenta a próxima URL quando uma falha
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.reservas) return;
    const [proxima, ...resto] = img.dataset.reservas.split('|').filter(Boolean);
    img.dataset.reservas = resto.join('|');
    if (proxima) img.src = proxima;
  }, true);

  window.addEventListener('hashchange', aoMudarHash);
}

/** Estatísticas: abas, menu ⋮, painéis e orações abertas (só ações do leitor). */
function iniciarEventosEstatisticas() {
  for (const aba of document.querySelectorAll('[role="tab"]')) {
    aba.addEventListener('click', () => registrar(`aba-${aba.dataset.aba}`, `Aba: ${aba.textContent.trim()}`));
  }
  const ao = (id, fn) => el(id).addEventListener('click', fn);
  ao('btn-salvos', () => registrar('abrir-salvos', 'Abriu Salvos'));
  ao('btn-fontes', () => registrar('abrir-fontes', 'Abriu Fontes e créditos'));
  ao('btn-voz', () => registrar('abrir-voz', 'Abriu Voz da leitura'));
  ao('btn-notificacoes', () => registrar('abrir-notificacoes', 'Abriu Notificações'));
  ao('btn-foco', () => registrar('modo-foco', 'Modo foco'));
  ao('btn-fonte-mais', () => registrar('fonte-maior', 'Aumentou o texto'));
  ao('btn-fonte-menos', () => registrar('fonte-menor', 'Diminuiu o texto'));
  // Os listeners de uiService rodam antes: o tema já é o novo
  ao('btn-tema', () => registrar(`tema-${document.documentElement.dataset.theme}`, 'Trocou o tema'));

  // Oração expandida (o evento "toggle" não sobe; por isso a captura)
  document.addEventListener('toggle', (e) => {
    const det = e.target;
    if (det instanceof HTMLDetailsElement && det.open && det.id.startsWith('oracao-')) registrar(det.id, `Oração: ${det.id.slice(7)}`);
  }, true);
}

// ---------------------------------------------------------------------------
// Voz da leitura (menu ⋮)
// ---------------------------------------------------------------------------

function iniciarVoz() {
  if (!audioDisponivel()) { el('btn-voz').hidden = true; return; }
  const folha = iniciarFolha('voz', () => renderVoz({ vozes: listarVozes(), config: configVoz() }));
  window.speechSynthesis.addEventListener?.('voiceschanged', () => folha.atualizar());
  const corpo = el('voz-conteudo');
  corpo.addEventListener('input', (e) => {
    const campo = e.target, form = campo.form;
    if (!form) return;
    if (campo.name === 'voz') definirVoz({ voz: campo.value });
    if (campo.name === 'velocidade') {
      definirVoz({ velocidade: Number(campo.value) });
      form.elements['rotulo-velocidade'].value = rotuloVelocidade(Number(campo.value));
    }
    if (campo.name === 'tom') {
      definirVoz({ tom: Number(campo.value) });
      form.elements['rotulo-tom'].value = rotuloTom(Number(campo.value));
    }
  });
  // Ao soltar o controle (ou trocar a voz), toca o exemplo para a pessoa ouvir a diferença
  corpo.addEventListener('change', (e) => { if (['voz', 'velocidade', 'tom'].includes(e.target.name)) testarVoz(); });
  corpo.addEventListener('click', (e) => {
    const acao = e.target.closest('[data-voz]')?.dataset.voz;
    if (acao === 'testar') testarVoz();
    if (acao === 'restaurar') { restaurarVoz(); folha.atualizar(); testarVoz(); }
  });
}

// ---------------------------------------------------------------------------
// Notificações (menu ⋮)
// ---------------------------------------------------------------------------

function iniciarFolhaNotificacoes() {
  let mensagem = '';
  const folha = iniciarFolha('notificacoes', () => renderNotificacoes(estadoNotificacoes(), mensagem));
  const corpo = el('notificacoes-conteudo');
  const conferirStatus = () => {
    const alvo = corpo.querySelector('#notif-status');
    if (!alvo) return;
    verificarInscricao().then(({ inscrito, motivo }) => {
      const atual = corpo.querySelector('#notif-status');
      if (!atual) return;
      const prefs = estadoNotificacoes().prefs;
      const hoje = new Date().toLocaleDateString('en-CA');
      const suprimidoHoje = prefs.naoAvisarSeAbriu
        && localStorage.getItem('pref:notificacoes-ultimo-acesso') === hoje;
      atual.textContent = inscrito
        ? (suprimidoHoje
          ? '✓ Inscrito neste aparelho. Mas “Não avisar se eu já abri o app hoje” está ligado e você já abriu hoje: os avisos de hoje estão suprimidos. Desligue a chave ou mude um horário para valer hoje.'
          : '✓ Inscrito neste aparelho: os avisos chegam nos horários abaixo.')
        : motivo === 'sem-permissao'
          ? '⚠ Permissão de notificação não concedida neste aparelho.'
          : motivo === 'sem-rede'
            ? 'Não consegui conferir a inscrição agora (sem rede?).'
            : '⚠ Este aparelho não está inscrito no servidor. Desative e ative de novo.';
    }).catch(() => {});
  };
  const mostrar = (texto = '') => { mensagem = texto; folha.atualizar(); conferirStatus(); };
  conferirStatus();

  corpo.addEventListener('change', async (e) => {
    const campo = e.target;
    try {
      if (campo.name === 'ativado') {
        if (campo.checked) {
          await ativarNotificacoes();
          registrar('notificacoes-ativou', 'Ativou as notificações');
          mostrar('Notificações ativadas neste aparelho.');
        } else {
          await desativarNotificacoes();
          registrar('notificacoes-desativou', 'Desativou as notificações');
          mostrar('Notificações desativadas e inscrição apagada.');
        }
      } else if (['santo', 'reflexao', 'evangelho', 'naoAvisarSeAbriu'].includes(campo.name)) {
        await atualizarPrefs({ [campo.name]: campo.checked });
        registrar(`notificacoes-${campo.name}-${campo.checked ? 'ligou' : 'desligou'}`, 'Ajustou as notificações');
        mostrar();
      } else if (['santoHora', 'reflexaoHora', 'evangelhoHora'].includes(campo.name) && campo.value) {
        await atualizarPrefs({ [campo.name]: campo.value });
        registrar('notificacoes-horario', 'Mudou o horário de um aviso');
        mostrar();
      }
    } catch (erro) {
      console.warn(erro);
      mostrar(erro.message || 'Não foi possível concluir. Tente de novo.');
    }
  });

  corpo.addEventListener('click', async (e) => {
    const atalho = e.target.closest('[data-hora-alvo]');
    if (atalho) {
      try {
        await atualizarPrefs({ [atalho.dataset.horaAlvo]: atalho.dataset.hora });
        registrar('notificacoes-horario', 'Mudou o horário de um aviso');
        mostrar();
      } catch (erro) { mostrar(erro.message || 'Não foi possível salvar o horário.'); }
      return;
    }
    if (e.target.closest('[data-notif="teste"]')) {
      try {
        await testarNotificacao();
        registrar('notificacoes-teste', 'Enviou notificação de teste');
        mostrar('Teste enviado. Ele deve chegar em instantes.');
      } catch (erro) {
        mostrar(erro.message || 'Não foi possível enviar o teste.');
      }
    }
  });
}

function renderPainelSalvos() {
  folhaSalvos.atualizar();
}

// ---------------------------------------------------------------------------
// Orações
// ---------------------------------------------------------------------------

function carregarOracoes() {
  el('oracoes-lista').innerHTML = skeletonBloco(1);
  getOracoes()
    .then((json) => {
      oracoesJson = json;
      el('oracoes-lista').innerHTML = renderListaOracoes(json); // antes do Terço: define os nomes
      renderTercoAtual();
    })
    .catch((e) => {
      console.warn(e);
      el('oracoes-lista').innerHTML = erroHtml('Não foi possível carregar as orações.');
    });
}

function renderTercoAtual() {
  if (oracoesJson && dataAtual) el('oracoes-terco').innerHTML = renderTerco(oracoesJson, dataAtual, tercoEscolhido ?? undefined);
}

/** Abre a aba Orações na oração pedida, expandida e em destaque. */
function abrirOracao(id) {
  folhaSalvos.fechar();
  selecionarAba('oracoes');
  const det = el(`oracao-${id}`);
  if (!det) return;
  det.open = true;
  const suave = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  requestAnimationFrame(() => det.scrollIntoView({ behavior: suave ? 'smooth' : 'auto', block: 'start' }));
  det.classList.remove('destaque');
  void det.offsetWidth;
  det.classList.add('destaque');
}

// Atalhos do ícone instalado (manifest "shortcuts"): ?aba=santo, ?aba=salvos...
function abrirAbaDaUrl() {
  const aba = new URLSearchParams(location.search).get('aba');
  if (aba) registrar(`atalho-${aba}`, `Atalho do ícone: ${aba}`);
  if (aba === 'salvos') folhaSalvos.abrir();
  else if (aba) selecionarAba(aba);
}

iniciarEstatisticas();
iniciarControles();
iniciarFolha('fontes', () => renderFontes(fontesDia));
folhaSalvos = iniciarFolha('salvos', () => renderSalvos(listarSalvos()));
iniciarVoz();
iniciarFolhaNotificacoes();
iniciarEventos();
carregarOracoes();
voltarAoInicio();
abrirAbaDaUrl(); // atalhos do ícone (?aba=santo) valem sobre a Liturgia
iniciarAtualizacoes();
iniciarInstalacao();
iniciarNotificacoes(); // sincroniza a inscrição e avisa que abriu hoje (1x/dia)
