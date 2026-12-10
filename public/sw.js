const CACHE_NAME = 'aura-assistente-v10';
const META_CACHE = 'aura-meta-v1';
const ASSETS = ['/', '/index.html', '/styles.css', '/app.js', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME && k !== META_CACHE).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SET_TOKEN') {
    const token = String(event.data.token || '');
    event.waitUntil(
      caches.open(META_CACHE).then((c) => c.put('/__aura_token', new Response(token)))
    );
  }
});

async function lerTokenSalvo() {
  try {
    const cache = await caches.open(META_CACHE);
    const resp = await cache.match('/__aura_token');
    return resp ? (await resp.text()).trim() : '';
  } catch {
    return '';
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

self.addEventListener('push', (event) => {
  let dados = { titulo: '⏰ Aura', corpo: 'Você tem um lembrete.', tag: 'aura-lembrete', lembreteId: '', url: '/' };
  try {
    if (event.data) {
      const json = event.data.json();
      dados = { ...dados, ...json };
    }
  } catch {
    if (event.data) dados.corpo = event.data.text();
  }

  const actions = dados.lembreteId
    ? [
        { action: 'done', title: '✓ Já fiz' },
        { action: 'snooze', title: '⏰ +5 min' },
      ]
    : [];

  event.waitUntil(
    self.registration.showNotification(dados.titulo, {
      body: dados.corpo,
      icon: '/icon.svg',
      badge: '/icon.svg',
      vibrate: [300, 120, 300, 120, 300],
      tag: dados.tag || 'aura-lembrete',
      renotify: true,
      requireInteraction: true,
      actions,
      data: { url: dados.url || '/', lembreteId: dados.lembreteId || '' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const lembreteId = event.notification?.data?.lembreteId || '';
  const action = event.action || '';
  const alvo = event.notification?.data?.url || '/';

  if (lembreteId && (action === 'done' || action === 'snooze')) {
    event.waitUntil(
      (async () => {
        const token = await lerTokenSalvo();
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers['X-Assistente-Token'] = token;
        const body = action === 'done' ? { concluido: true, dispensar: true } : { adiarMinutos: 5 };
        await fetch(`/api/lembretes/${encodeURIComponent(lembreteId)}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify(body),
        }).catch(() => {});
      })()
    );
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(alvo);
    })
  );
});
