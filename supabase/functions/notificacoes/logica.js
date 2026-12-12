// Lógica pura das notificações diárias (sem banco, sem rede): horários no fuso
// do aparelho, janela de envio, supressão e montagem do conteúdo a partir das
// respostas das fontes. Separada para ser testável em Node (tests/notificacoes.test.mjs)
// e importada pela Edge Function (index.ts).

export const TIPOS = ['santo', 'evangelho'];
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
 * A deduplicação (1 por tipo/dia) é do banco (push_envios), não daqui.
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
  return { title: 'Leituras de hoje', body: partes.join(' · '), url: './', tipo: 'evangelho', data };
}

/** Valida/normaliza as preferências vindas do cliente. Retorna null se inválidas. */
export function normalizarPrefsServidor(prefs) {
  if (!prefs || typeof prefs !== 'object') return null;
  const santoHora = prefs.santoHora ?? '07:00';
  const evangelhoHora = prefs.evangelhoHora ?? '18:00';
  if (!horaValida(santoHora) || !horaValida(evangelhoHora)) return null;
  return {
    santo_ativo: prefs.santo !== false,
    santo_hora: santoHora,
    evangelho_ativo: prefs.evangelho !== false,
    evangelho_hora: evangelhoHora,
    nao_avisar_se_abriu: prefs.naoAvisarSeAbriu !== false,
  };
}

export function fusoValido(fuso) {
  return typeof fuso === 'string' && fuso.length <= 64 && partesLocais(new Date(), fuso) !== null;
}
