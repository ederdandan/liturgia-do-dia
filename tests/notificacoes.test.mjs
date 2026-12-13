// Testes da lógica das notificações (sem aparelho e sem servidor):
//   node --test tests/notificacoes.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PADROES, normalizarPrefs, horaValida } from '../js/notificacoesService.js';
import {
  avisosDevidos, montarAvisoSanto, montarAvisoEvangelho, montarAvisoReflexao,
  chaveLectio, chaveLectioSemCiclo, cicloLiturgico, inicioEvangelho, escolherPericope,
  normalizarPrefsServidor, partesLocais,
} from '../supabase/functions/liturgia-notificacoes/logica.js';

const inscricao = (extra = {}) => ({
  fuso: 'America/Sao_Paulo',
  santo_ativo: true, santo_hora: '07:00',
  reflexao_ativo: true, reflexao_hora: '12:00',
  evangelho_ativo: true, evangelho_hora: '18:00',
  nao_avisar_se_abriu: true, ultimo_acesso_data: null,
  ...extra,
});
// 12/12/2026 07:05 em São Paulo = 10:05 UTC
const manha = new Date('2026-12-12T10:05:00Z');
const tarde = new Date('2026-12-12T21:10:00Z'); // 18:10 em SP
const meioDia = new Date('2026-12-12T15:05:00Z'); // 12:05 em SP

test('padrões aprovados: santo 07:00, Reflexão 12:00 ligada, Evangelho 18:00, supressão ligada', () => {
  assert.equal(PADROES.santoHora, '07:00');
  assert.equal(PADROES.reflexao, true);
  assert.equal(PADROES.reflexaoHora, '12:00');
  assert.equal(PADROES.evangelhoHora, '18:00');
  // Preferência antiga, sem o campo novo, ganha o padrão ligado às 12:00.
  const antiga = normalizarPrefs({ ativado: true, santo: true, santoHora: '07:00', evangelho: true, evangelhoHora: '18:00' });
  assert.equal(antiga.reflexao, true);
  assert.equal(antiga.reflexaoHora, '12:00');
  assert.equal(normalizarPrefs({ reflexaoHora: 'meio-dia' }).reflexaoHora, '12:00');
  assert.equal(normalizarPrefs(null).naoAvisarSeAbriu, true);
  assert.equal(normalizarPrefs({ santoHora: '25:99' }).santoHora, '07:00');
  assert.equal(normalizarPrefs({ santo: false }).santo, false);
  assert.ok(horaValida('23:59') && !horaValida('24:00') && !horaValida('7h'));
});

test('aviso devido na janela do horário, no fuso do aparelho', () => {
  assert.deepEqual(avisosDevidos(inscricao(), manha), [{ tipo: 'santo', data: '2026-12-12' }]);
  assert.deepEqual(avisosDevidos(inscricao(), tarde), [{ tipo: 'evangelho', data: '2026-12-12' }]);
  // Antes do horário e depois da janela de 3h: nada.
  assert.deepEqual(avisosDevidos(inscricao(), new Date('2026-12-12T09:50:00Z')), []);
  assert.deepEqual(avisosDevidos(inscricao(), new Date('2026-12-12T13:00:00Z')), []);
  // Mesmo instante, outro fuso (Lisboa 07:05 quando SP marca 04:05): santo devido lá.
  const lisboa = avisosDevidos(inscricao({ fuso: 'Europe/Lisbon' }), new Date('2026-12-12T07:05:00Z'));
  assert.deepEqual(lisboa, [{ tipo: 'santo', data: '2026-12-12' }]);
});

test('supressão: já abriu hoje não recebe; desligada a chave, recebe', () => {
  assert.deepEqual(avisosDevidos(inscricao({ ultimo_acesso_data: '2026-12-12' }), tarde), []);
  assert.equal(avisosDevidos(
    inscricao({ ultimo_acesso_data: '2026-12-12', nao_avisar_se_abriu: false }), tarde,
  ).length, 1);
  // Abriu ontem não suprime hoje.
  assert.equal(avisosDevidos(inscricao({ ultimo_acesso_data: '2026-12-11' }), manha).length, 1);
});

test('tipo desligado não é devido; fuso inválido não quebra', () => {
  assert.deepEqual(avisosDevidos(inscricao({ santo_ativo: false }), manha), []);
  assert.deepEqual(avisosDevidos(inscricao({ fuso: 'Marte/Olimpo' }), manha), []);
  assert.equal(partesLocais(manha, 'America/Sao_Paulo').data, '2026-12-12');
});

test('conteúdo do santo: título CNBB manda, Evangelizo só descreve', () => {
  const aviso = montarAvisoSanto(
    { liturgia: 'Bem-aventurada Virgem Maria de Guadalupe, Padroeira principal da América, Festa', cor: 'Branco' },
    { short_description: 'Padroeira das Américas' },
    '2026-12-12',
  );
  assert.equal(aviso.title, 'Bem-aventurada Virgem Maria de Guadalupe');
  assert.equal(aviso.body, 'Festa · cor branca · Padroeira das Américas');
  assert.equal(aviso.url, './?aba=santo');
  assert.equal(montarAvisoSanto(null, null, '2026-12-12'), null);
});

test('conteúdo das leituras: referências na ordem da missa', () => {
  const aviso = montarAvisoEvangelho({
    leituras: {
      primeiraLeitura: [{ referencia: 'Gl 4, 4-7' }],
      salmo: [{ referencia: 'Sl 95' }],
      segundaLeitura: [],
      evangelho: [{ referencia: 'Lc 1, 39-47' }],
    },
  }, '2026-12-12');
  assert.equal(aviso.body, 'Gl 4, 4-7 · Sl 95 · Evangelho Lc 1, 39-47');
  assert.equal(aviso.title, 'Leituras de hoje');
  assert.equal(montarAvisoEvangelho({ leituras: {} }, '2026-12-12'), null);
  // Título situa o dia quando o nome da celebração cabe na linha.
  const domingo = montarAvisoEvangelho({
    liturgia: '3º Domingo do Advento',
    leituras: { evangelho: [{ referencia: 'Jo 1, 6-8.19-28' }] },
  }, '2026-12-13');
  assert.equal(domingo.title, '3º Domingo do Advento — leituras de hoje');
  const guadalupe = montarAvisoEvangelho({
    liturgia: 'Bem-aventurada Virgem Maria de Guadalupe, Padroeira principal da América, Festa',
    leituras: { evangelho: [{ referencia: 'Lc 1, 39-47' }] },
  }, '2026-12-12');
  assert.equal(guadalupe.title, 'Bem-aventurada Virgem Maria de Guadalupe — leituras de hoje');
  const nomeLongo = montarAvisoEvangelho({
    liturgia: 'Dedicação da Basílica de São João de Latrão, catedral do Papa em Roma, Festa',
    leituras: { evangelho: [{ referencia: 'Jo 2, 13-22' }] },
  }, '2026-11-09');
  assert.equal(nomeLongo.title, 'Leituras de hoje');
});

test('cada tipo tem chave e horário próprios: desligar/mudar um não afeta os outros', () => {
  // Reflexão devida ao meio-dia, sem santo nem Evangelho junto.
  assert.deepEqual(avisosDevidos(inscricao(), meioDia), [{ tipo: 'reflexao', data: '2026-12-12' }]);
  // Desligar só a Reflexão: santo e Evangelho continuam devidos nos horários deles.
  const semReflexao = inscricao({ reflexao_ativo: false });
  assert.deepEqual(avisosDevidos(semReflexao, meioDia), []);
  assert.deepEqual(avisosDevidos(semReflexao, manha), [{ tipo: 'santo', data: '2026-12-12' }]);
  assert.deepEqual(avisosDevidos(semReflexao, tarde), [{ tipo: 'evangelho', data: '2026-12-12' }]);
  // Mudar só o horário da Reflexão para 21:00: meio-dia nada, 21:05 ela; os outros iguais.
  const reflexao21 = inscricao({ reflexao_hora: '21:00' });
  assert.deepEqual(avisosDevidos(reflexao21, meioDia), []);
  assert.deepEqual(avisosDevidos(reflexao21, new Date('2026-12-13T00:05:00Z')),
    [{ tipo: 'reflexao', data: '2026-12-12' }]);
  assert.deepEqual(avisosDevidos(reflexao21, manha), [{ tipo: 'santo', data: '2026-12-12' }]);
  // Nas preferências do cliente idem: mexer num tipo preserva os demais.
  const prefs = normalizarPrefs({ reflexao: false, reflexaoHora: '21:00' });
  assert.equal(prefs.santo, true); assert.equal(prefs.santoHora, '07:00');
  assert.equal(prefs.evangelho, true); assert.equal(prefs.evangelhoHora, '18:00');
  // Supressão por abertura vale também para a Reflexão.
  assert.deepEqual(avisosDevidos(inscricao({ ultimo_acesso_data: '2026-12-12' }), meioDia), []);
});

test('chave da Lectio escrita e ciclo litúrgico (mesma regra do Estudo Bíblico)', () => {
  assert.equal(cicloLiturgico('2026-12-13'), 'B');
  assert.equal(chaveLectio('3º Domingo do Advento', '2026-12-13'), '3o-domingo-do-advento-B');
  assert.equal(chaveLectioSemCiclo('3o-domingo-do-advento-B'), '3o-domingo-do-advento');
  // Festa em dia de semana: sem sufixo de ciclo.
  assert.equal(
    chaveLectio('Bem-aventurada Virgem Maria de Guadalupe, Padroeira principal da América, Festa', '2026-12-12'),
    'bem-aventurada-virgem-maria-de-guadalupe-padroeira-principal-da-america-festa');
  assert.equal(chaveLectio('', '2026-12-12'), null);
});

test('Reflexão via Lectio escrita: foco, referência e primeira pergunta', () => {
  const aviso = montarAvisoReflexao({
    focos: [{ texto: 'Estai sempre alegres; orai sem cessar; por tudo dai graças', ref: '1Ts 5,16-18' }],
    perguntas: ['De onde vem a minha alegria: do que eu tenho e faço, ou do Senhor que está no meio de nós?'],
  }, '2026-12-13');
  assert.equal(aviso.title, 'Reflexão do dia');
  assert.equal(aviso.body,
    '“Estai sempre alegres; orai sem cessar; por tudo dai graças” (1Ts 5,16-18) — '
    + 'De onde vem a minha alegria: do que eu tenho e faço, ou do Senhor que está no meio de nós?');
  assert.equal(aviso.url, 'https://ederdandan.github.io/estudo-biblico-catolico/#/hoje/2026-12-13/lectio');
  assert.equal(aviso.tipo, 'reflexao');
});

test('Reflexão via perícope do Evangelho: acha a perícope e monta o aviso', () => {
  const liturgia = { leituras: { evangelho: [{ referencia: 'Lc 1, 39-47' }] } };
  assert.deepEqual(inicioEvangelho(liturgia), { livro: 'LUK', c: 1, v: 39 });
  const indice = { pericopes: [
    { ini: { c: 1, v: 26 }, fim: { c: 1, v: 38 } },
    { ini: { c: 1, v: 39 }, fim: { c: 1, v: 56 } },
  ] };
  assert.deepEqual(escolherPericope(indice, 1, 39).ini, { c: 1, v: 39 });
  assert.equal(escolherPericope(indice, 2, 1), null);
  const aviso = montarAvisoReflexao({
    lectio_divina: {
      contemplatio_foco: {
        texto: 'A minha alma glorifica o Senhor; e o meu espírito exulta em Deus meu Salvador.',
        ref: 'Lc 1,46-47',
      },
      meditatio_perguntas: ['Levo Cristo aos outros com a prontidão e o serviço de Maria?'],
    },
  }, '2026-12-12');
  assert.equal(aviso.body,
    '“A minha alma glorifica o Senhor; e o meu espírito exulta em Deus meu Salvador.” (Lc 1,46-47) — '
    + 'Levo Cristo aos outros com a prontidão e o serviço de Maria?');
  assert.equal(aviso.url, 'https://ederdandan.github.io/estudo-biblico-catolico/#/hoje/2026-12-12/lectio');
  // Sem fonte/sem foco não há aviso (pula, tenta na janela); texto longo é cortado.
  assert.equal(montarAvisoReflexao(null, '2026-12-12'), null);
  const longo = montarAvisoReflexao(
    { focos: [{ texto: 'palavra '.repeat(60), ref: 'Lc 1,1' }], perguntas: ['pergunta '.repeat(30)] },
    '2026-12-12');
  assert.ok(longo.body.length <= 190 && longo.body.includes('(Lc 1,1)'));
});

test('preferências do cliente validadas no servidor', () => {
  assert.deepEqual(normalizarPrefsServidor({}), {
    santo_ativo: true, santo_hora: '07:00',
    reflexao_ativo: true, reflexao_hora: '12:00',
    evangelho_ativo: true, evangelho_hora: '18:00', nao_avisar_se_abriu: true,
  });
  // Antiga sem o campo novo ganha ligada 12:00; desligar/mudar só ela não afeta os outros.
  const p = normalizarPrefsServidor({ reflexao: false, reflexaoHora: '21:00' });
  assert.equal(p.reflexao_ativo, false); assert.equal(p.reflexao_hora, '21:00');
  assert.equal(p.santo_ativo, true); assert.equal(p.evangelho_hora, '18:00');
  assert.equal(normalizarPrefsServidor({ santoHora: '7h' }), null);
  assert.equal(normalizarPrefsServidor({ reflexaoHora: '12h' }), null);
  assert.equal(normalizarPrefsServidor(null), null);
});
