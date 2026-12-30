// Service worker: permite abrir o app sem internet.
// - A versão vem de versao.js; mudar esse arquivo faz o navegador baixar a nova versão.
// - Arquivos do app: rede primeiro (atualizações aparecem logo), cache se offline.
// - Catena Aurea (data/catena): cache primeiro (dados estáticos).
// - Catena em português e Catecismo (GitHub): cache, atualizando em segundo plano.
// - Tailwind e Google Fonts: cache e atualização em segundo plano.
// - Imagens (santos): cache primeiro, até 80 imagens.
// - APIs (liturgia, Evangelizo, Wikipedia): não interceptadas; o app já guarda as respostas no localStorage.
// - GoatCounter (estatísticas): nunca interceptado nem guardado, senão as visitas seriam contadas uma vez só.
// - Notificações diárias: recebe o push do servidor e abre a aba certa ao tocar.

importScripts('versao.js');
const VERSAO = self.APP_VERSAO;
const CACHE_APP = `app-${VERSAO}`;
const CACHE_DADOS = `dados-${VERSAO}`;
const CACHE_IMAGENS = `imagens-${VERSAO}`;
const MAX_IMAGENS = 80;

const ARQUIVOS_APP = [
  './',
  'index.html',
  'css/styles.css',
  'js/app.js',
  'js/apiService.js',
  'js/analyticsService.js',
  'js/audioService.js',
  'js/catenaService.js',
  'js/catecismoService.js',
  'js/oracoesService.js',
  'js/salvosService.js',
  'js/uiService.js',
  'js/adapters/liturgiaApi.js',
  'js/adapters/evangelizo.js',
  'js/adapters/wikipedia.js',
  'js/adapters/catenaPt.js',
  'js/utils/books.js',
  'js/utils/cor.js',
  'js/utils/date.js',
  'js/utils/sanitize.js',
  'js/views/liturgia.js',
  'js/views/santo.js',
  'js/views/reflexao.js',
  'js/views/catena.js',
  'js/views/catecismo.js',
  'js/views/salvos.js',
  'js/views/fontes.js',
  'js/views/oracoes.js',
  'js/views/ouvir.js',
  'js/views/voz.js',
  'data/oracoes.json',
  'data/catecismo-citacoes.json',
  'data/catecismo-tempos.json',
  'js/installService.js',
  'js/updateService.js',
  'js/notificacoesConfig.js',
  'js/notificacoesService.js',
  'js/views/notificacoes.js',
  'versao.js',
  'manifest.webmanifest',
  'assets/default-saint.jpg',
  'assets/icons/icon.svg',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/icon-maskable-512.png',
  'assets/icons/apple-touch-icon.png',
  'assets/icons/favicon-32.png',
];

const CDNS = ['cdn.tailwindcss.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_APP).then((c) => c.addAll(ARQUIVOS_APP)));
});

// A nova versão espera a página pedir (atualização automática ou botão "Atualizar")
self.addEventListener('message', (e) => {
  if (e.data?.tipo === 'ativar') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  const atuais = [CACHE_APP, CACHE_DADOS, CACHE_IMAGENS];
  e.waitUntil(
    caches.keys()
      .then((chaves) => Promise.all(chaves.filter((k) => !atuais.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'gc.zgo.at' || url.hostname.endsWith('.goatcounter.com')) return;

  if (url.origin === location.origin) {
    if (url.pathname.includes('/data/catena/')) e.respondWith(cachePrimeiro(req, CACHE_DADOS));
    else e.respondWith(redePrimeiro(req));
  } else if ((url.hostname === 'raw.githubusercontent.com' && url.pathname.includes('/catena-aurea/'))
    || (url.hostname === 'ederdandan.github.io' && url.pathname.includes('/conversando-com-catecismo/data/'))) {
    // Catena em português (~1–2 MB por Evangelho) e texto do Catecismo (~1,7 MB): cache, atualizando em segundo plano
    e.respondWith(atualizarEmSegundoPlano(req, CACHE_DADOS));
  } else if (CDNS.includes(url.hostname)) {
    e.respondWith(atualizarEmSegundoPlano(req));
  } else if (req.destination === 'image') {
    e.respondWith(cachePrimeiro(req, CACHE_IMAGENS, MAX_IMAGENS));
  }
  // Demais requisições (APIs) seguem direto para a rede.
});

// ===== Notificações diárias (push) =====

self.addEventListener('push', (e) => {
  let dados = {};
  try { dados = e.data?.json() ?? {}; } catch { dados = { body: e.data?.text() }; }
  const titulo = dados.title || 'Liturgia do Dia';
  const ACOES = {
    santo: 'Ver o santo',
    reflexao: 'Ler a reflexão',
    evangelho: 'Ver as leituras',
  };
  e.waitUntil(self.registration.showNotification(titulo, {
    body: dados.body || 'Toque para abrir a liturgia de hoje.',
    // URL absoluta: com caminho relativo o Android às vezes mostra o ícone
    // genérico do domínio em vez do ícone do app.
    icon: new URL('assets/icons/icon-192.png', self.location.href).href,
    badge: new URL('assets/icons/favicon-32.png', self.location.href).href,
    ...(dados.image ? { image: dados.image } : {}),
    tag: dados.tipo && dados.data ? `liturgia-${dados.tipo}-${dados.data}` : 'liturgia-do-dia',
    renotify: false,
    data: { url: dados.url || './' },
    actions: [{ action: 'abrir', title: ACOES[dados.tipo] || 'Abrir' }],
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const destino = new URL(e.notification.data?.url || './', self.location.href).href;
  e.waitUntil((async () => {
    const janelas = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Só reaproveita janela DESTE app: a Reflexão abre o Estudo Bíblico (outro
    // caminho no mesmo domínio) em janela nova, sem tirar a pessoa daqui.
    const base = new URL('./', self.location.href).pathname;
    const aberta = janelas.find((c) => {
      const u = new URL(c.url);
      return u.origin === self.location.origin && u.pathname.startsWith(base);
    });
    if (aberta && new URL(destino).pathname.startsWith(base)) {
      await aberta.focus();
      if (aberta.url !== destino && 'navigate' in aberta) await aberta.navigate(destino).catch(() => {});
    } else {
      await clients.openWindow(destino);
    }
  })());
});

// O navegador trocou a inscrição (rotação de endpoint): reassina com as mesmas
// opções; o app sincroniza o endpoint novo com o servidor na próxima abertura.
self.addEventListener('pushsubscriptionchange', (e) => {
  const opcoes = e.oldSubscription?.options;
  if (opcoes) e.waitUntil(self.registration.pushManager.subscribe(opcoes).catch(() => {}));
});

async function redePrimeiro(req) {
  const cache = await caches.open(CACHE_APP);
  try {
    // no-cache: revalida com o servidor (304 se não mudou), evitando versões antigas do cache HTTP
    const resp = await fetch(req, { cache: 'no-cache' });
    if (resp.ok) cache.put(req, resp.clone());
    return resp;
  } catch {
    const salvo = await cache.match(req, { ignoreSearch: true });
    if (salvo) return salvo;
    if (req.mode === 'navigate') return cache.match('index.html');
    throw new Error('Offline e sem cópia em cache');
  }
}

async function cachePrimeiro(req, nomeCache, limite) {
  const cache = await caches.open(nomeCache);
  const salvo = await cache.match(req);
  if (salvo) return salvo;
  const resp = await fetch(req);
  // Imagens de outros domínios vêm "opacas" (status 0); também podem ser guardadas.
  if (resp.ok || resp.type === 'opaque') {
    await cache.put(req, resp.clone());
    if (limite) aparar(cache, limite);
  }
  return resp;
}

async function atualizarEmSegundoPlano(req, nomeCache = CACHE_APP) {
  const cache = await caches.open(nomeCache);
  const salvo = await cache.match(req);
  const rede = fetch(req)
    .then((resp) => { if (resp.ok || resp.type === 'opaque') cache.put(req, resp.clone()); return resp; })
    .catch(() => salvo);
  return salvo ?? rede;
}

async function aparar(cache, limite) {
  const chaves = await cache.keys();
  for (const k of chaves.slice(0, Math.max(0, chaves.length - limite))) await cache.delete(k);
}
