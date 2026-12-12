// Testes da lógica das notificações (sem aparelho e sem servidor):
//   node --test tests/notificacoes.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PADROES, normalizarPrefs, horaValida } from '../js/notificacoesService.js';
import {
  avisosDevidos, montarAvisoSanto, montarAvisoEvangelho,
  normalizarPrefsServidor, partesLocais,
} from '../supabase/functions/notificacoes/logica.js';

const inscricao = (extra = {}) => ({
  fuso: 'America/Sao_Paulo',
  santo_ativo: true, santo_hora: '07:00',
  evangelho_ativo: true, evangelho_hora: '18:00',
  nao_avisar_se_abriu: true, ultimo_acesso_data: null,
  ...extra,
});
// 12/12/2026 07:05 em São Paulo = 10:05 UTC
const manha = new Date('2026-12-12T10:05:00Z');
const tarde = new Date('2026-12-12T21:10:00Z'); // 18:10 em SP

test('padrões aprovados: santo 07:00, Evangelho 18:00, supressão ligada', () => {
  assert.equal(PADROES.santoHora, '07:00');
  assert.equal(PADROES.evangelhoHora, '18:00');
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
  assert.equal(montarAvisoEvangelho({ leituras: {} }, '2026-12-12'), null);
});

test('preferências do cliente validadas no servidor', () => {
  assert.deepEqual(normalizarPrefsServidor({}), {
    santo_ativo: true, santo_hora: '07:00',
    evangelho_ativo: true, evangelho_hora: '18:00', nao_avisar_se_abriu: true,
  });
  assert.equal(normalizarPrefsServidor({ santoHora: '7h' }), null);
  assert.equal(normalizarPrefsServidor(null), null);
});
