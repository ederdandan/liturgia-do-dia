// Lógica pura das notificações diárias (sem banco, sem rede): horários no fuso
// do aparelho, janela de envio, supressão e montagem do conteúdo a partir das
// respostas das fontes. Separada para ser testável em Node
// (tests/notificacoes.test.mjs) e importada pela Edge Function
// liturgia-notificacoes (index.ts, ao lado deste arquivo).

export const TIPOS = ['santo', 'reflexao', 'evangelho'];
export const JANELA_MIN = 180; // tenta enviar por até 3h depois do horário escolhido
export const TTL_SEG = 3 * 60 * 60;

const HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const horaValida = (h) => HORA.test(h ?? '');
export const minutosDoDia = (hhmm) => {
  const m = HORA.exec(hhmm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Data e minutos locais de um instante num fuso IANA. Fuso inválido → null. */
export function partesLocais(agora, fuso) {
  try {
    const partes = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).formatToParts(agora).map((p) => [p.type, p.value]),
    );
    return {
      data: `${partes.year}-${partes.month}-${partes.day}`,
      minutos: Number(partes.hour) * 60 + Number(partes.minute),
    };
  } catch {
    return null;
  }
}

/**
 * Avisos devidos agora para uma inscrição: tipo ligado, dentro da janela
 * [horário, horário+3h) no fuso do aparelho e sem supressão por abertura.
 * A deduplicação (1 por tipo/dia) é do banco (liturgia_push_envios), não daqui.
 * @returns {Array<{ tipo: string, data: string }>}
 */
export function avisosDevidos(inscricao, agora = new Date()) {
  const local = partesLocais(agora, inscricao.fuso);
  if (!local) return [];
  if (inscricao.nao_avisar_se_abriu && inscricao.ultimo_acesso_data === local.data) return [];

  const devidos = [];
  for (const tipo of TIPOS) {
    if (!inscricao[`${tipo}_ativo`]) continue;
    const alvo = minutosDoDia(inscricao[`${tipo}_hora`]);
    if (alvo == null) continue;
    const atraso = local.minutos - alvo;
    if (atraso >= 0 && atraso < JANELA_MIN) devidos.push({ tipo, data: local.data });
  }
  return devidos;
}

const GRAUS = ['Solenidade', 'Festa', 'Memória', 'Comemoração'];

/**
 * Aviso do santo a partir da Liturgia Diária API (título/cor do calendário
 * brasileiro, a fonte que manda) + Evangelizo (descrição curta, quando houver).
 * Sem título litúrgico não há aviso: melhor pular do que mandar errado.
 */
export function montarAvisoSanto(liturgia, santoEvangelizo, data) {
  const tituloLiturgico = (liturgia?.liturgia ?? '').trim();
  if (!tituloLiturgico) return null;
  const nome = tituloLiturgico.split(',')[0].trim();
  const grau = GRAUS.find((g) => tituloLiturgico.includes(g));
  const CORES = { branco: 'branca', verde: 'verde', vermelho: 'vermelha', roxo: 'roxa', rosa: 'rosa' };
  const corBruta = (liturgia.cor ?? '').trim().toLowerCase();
  const cor = CORES[corBruta] ?? corBruta;
  const descricao = (santoEvangelizo?.short_description ?? '').trim();
  const corpo = [grau, cor && `cor ${cor}`, descricao].filter(Boolean).join(' · ')
    || 'Toque para conhecer o santo de hoje.';
  return { title: nome, body: corpo, url: './?aba=santo', tipo: 'santo', data };
}

/** Aviso das leituras: só referências da Liturgia Diária API (calendário CNBB). */
export function montarAvisoEvangelho(liturgia, data) {
  const leituras = liturgia?.leituras ?? {};
  const ref = (lista) => (Array.isArray(lista) ? lista.map((l) => l?.referencia?.trim()).filter(Boolean) : []);
  const partes = [
    ...ref(leituras.primeiraLeitura),
    ...ref(leituras.salmo),
    ...ref(leituras.segundaLeitura),
    ...ref(leituras.evangelho).map((r) => `Evangelho ${r}`),
  ];
  if (!partes.length) return null;
  // Título situa o dia ("3º Domingo do Advento — leituras de hoje") sem
  // estourar a linha da notificação em celebrações de nome longo.
  const nome = (liturgia?.liturgia ?? '').split(',')[0].trim();
  const title = nome && nome.length <= 42 ? `${nome} — leituras de hoje` : 'Leituras de hoje';
  return { title, body: partes.join(' · '), url: './', tipo: 'evangelho', data };
}

// ===== Reflexão do dia (Lectio do Estudo Bíblico, lida direto da fonte) =====

export const URL_ESTUDO_BIBLICO = 'https://ederdandan.github.io/estudo-biblico-catolico/';

// Celebrações fora do domingo cujas leituras mudam com o ano A/B/C (mesma
// regra do Estudo Bíblico, para achar o arquivo da Lectio escrita).
const CICLICAS = /corpo-e-sangue-de-cristo|sagrado-coracao-de-jesus|vigilia-pascal/;

const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Ano litúrgico (A/B/C) da data local: 2025-26 = A, 2026-27 = B. */
export function cicloLiturgico(data) {
  const [ano, mes, dia] = data.split('-').map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia, 12));
  const natal = new Date(Date.UTC(ano, 11, 25, 12));
  const quartoDomingo = new Date(Date.UTC(ano, 11, 25 - (natal.getUTCDay() || 7), 12));
  const advento = new Date(quartoDomingo.getTime() - 21 * 86400e3);
  const n = d >= advento ? ano + 1 : ano;
  return 'ABC'[(((n - 2026) % 3) + 3) % 3];
}

/**
 * Chave do arquivo da Lectio escrita no Estudo Bíblico
 * (data/lectio/{chave}.json): slug do título litúrgico; domingo e
 * celebrações cíclicas ganham o sufixo do ciclo. Sem arquivo com o sufixo,
 * quem busca tenta a chave sem ele (chaveLectioSemCiclo).
 */
export function chaveLectio(tituloLiturgico, data) {
  const slug = semAcento(tituloLiturgico ?? '')
    .replace(/[º°ª]/g, 'o')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (!slug || !/^\d{4}-\d{2}-\d{2}$/.test(data ?? '')) return null;
  const [ano, mes, dia] = data.split('-').map(Number);
  const domingo = new Date(Date.UTC(ano, mes - 1, dia, 12)).getUTCDay() === 0;
  return domingo || CICLICAS.test(slug) ? `${slug}-${cicloLiturgico(data)}` : slug;
}

export const chaveLectioSemCiclo = (chave) => chave?.replace(/-[ABC]$/, '') ?? null;

const EVANGELISTAS = { Mt: 'MAT', Mc: 'MRK', Lc: 'LUK', Jo: 'JHN' };

/** Início do Evangelho do dia (referência da API CNBB) → livro/capítulo/versículo do Estudo Bíblico. */
export function inicioEvangelho(liturgia) {
  const ref = liturgia?.leituras?.evangelho?.[0]?.referencia ?? '';
  const m = String(ref).trim().match(/^(Mt|Mc|Lc|Jo)\s+(\d+)[,.]\s*(\d+)/);
  return m ? { livro: EVANGELISTAS[m[1]], c: Number(m[2]), v: Number(m[3]) } : null;
}

/** Perícope do índice do livro que contém o ponto (capítulo/versículo), ou null. */
export function escolherPericope(indice, c, v) {
  const cmp = (a, b) => a.c - b.c || a.v - b.v;
  const ponto = { c, v };
  return (indice?.pericopes ?? []).find((p) => cmp(p.ini, ponto) <= 0 && cmp(ponto, p.fim) <= 0) ?? null;
}

const MAX_CORPO_REFLEXAO = 190;
const cortar = (texto, max) => (texto.length <= max ? texto : `${texto.slice(0, max - 1).trimEnd()}…`);

/**
 * Aviso da Reflexão a partir da Lectio escrita (focos/perguntas) ou do estudo
 * da perícope do Evangelho (lectio_divina), como vêm do Estudo Bíblico.
 * Corpo: frase-foco entre aspas + referência + primeira pergunta.
 * Toque abre a Lectio completa lá, na data local do aparelho.
 */
export function montarAvisoReflexao(fonte, data) {
  const foco = fonte?.focos?.[0] ?? fonte?.lectio_divina?.contemplatio_foco;
  const pergunta = (fonte?.perguntas ?? fonte?.lectio_divina?.meditatio_perguntas ?? [])[0];
  const texto = (foco?.texto ?? '').trim();
  if (!texto || !data) return null;
  const ref = (foco?.ref ?? '').trim();
  let corpo = `“${texto}”${ref ? ` (${ref})` : ''}`;
  if (pergunta?.trim()) corpo += ` — ${pergunta.trim()}`;
  if (corpo.length > MAX_CORPO_REFLEXAO) {
    // Corta a pergunta primeiro; se ainda não couber, corta o foco mantendo a referência.
    const base = `“${texto}”${ref ? ` (${ref})` : ''}`;
    corpo = pergunta?.trim() && base.length < MAX_CORPO_REFLEXAO - 20
      ? `${base} — ${cortar(pergunta.trim(), MAX_CORPO_REFLEXAO - base.length - 3)}`
      : `“${cortar(texto, MAX_CORPO_REFLEXAO - (ref ? ref.length + 5 : 2))}”${ref ? ` (${ref})` : ''}`;
  }
  return {
    title: 'Reflexão do dia',
    body: corpo,
    url: `${URL_ESTUDO_BIBLICO}#/hoje/${data}/lectio`,
    tipo: 'reflexao',
    data,
  };
}

/** Valida/normaliza as preferências vindas do cliente. Retorna null se inválidas. */
export function normalizarPrefsServidor(prefs) {
  if (!prefs || typeof prefs !== 'object') return null;
  const santoHora = prefs.santoHora ?? '07:00';
  // Preferência antiga, sem o campo novo, ganha o padrão: ligada às 12:00.
  const reflexaoHora = prefs.reflexaoHora ?? '12:00';
  const evangelhoHora = prefs.evangelhoHora ?? '18:00';
  if (!horaValida(santoHora) || !horaValida(reflexaoHora) || !horaValida(evangelhoHora)) return null;
  return {
    santo_ativo: prefs.santo !== false,
    santo_hora: santoHora,
    reflexao_ativo: prefs.reflexao !== false,
    reflexao_hora: reflexaoHora,
    evangelho_ativo: prefs.evangelho !== false,
    evangelho_hora: evangelhoHora,
    nao_avisar_se_abriu: prefs.naoAvisarSeAbriu !== false,
  };
}

export function fusoValido(fuso) {
  return typeof fuso === 'string' && fuso.length <= 64 && partesLocais(new Date(), fuso) !== null;
}
