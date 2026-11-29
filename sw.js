const CACHE_NAME = 'messenger-b-v18';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/icons.js',
  '/app.js',
  '/supabase-bridge.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch {}

  const chatId = payload.chatId ?? payload.data?.chatId ?? null;
  const baseTitle = payload.title || 'Мессенджер Б';
  const incomingLine = payload.body || 'Новое сообщение';
  const tag = chatId !== null && chatId !== undefined ? ('chat-' + String(chatId)) : 'messenger-b';

  event.waitUntil((async () => {
    const existingList = await self.registration.getNotifications({ tag });
    const prev = existingList[0];
    const prevLines = Array.isArray(prev?.data?.lines) ? prev.data.lines.slice() : (prev?.body ? [prev.body] : []);
    const prevCount = Number(prev?.data?.count) || prevLines.length;

    const lines = [...prevLines, incomingLine];
    const count = prevCount + 1;
    const recent = lines.slice(-4);
    if (count > 4) recent.unshift(`… ещё ${count - 4} сообщ.`);

    const title = count > 1 ? `${baseTitle} (${count} новых)` : baseTitle;
    const body = count > 1 ? recent.join('\n') : incomingLine;

    await self.registration.showNotification(title, {
      body,
      icon: payload.icon || '/icons/icon.svg',
      badge: '/icons/icon.svg',
      tag,
      renotify: true,
      data: { chatId, count, lines: lines.slice(-4) },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const chatId = event.notification.data?.chatId || null;

  event.waitUntil((async () => {
    const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of allClients) {
      if ('focus' in client) {
        await client.focus();
        if (chatId) client.postMessage({ type: 'OPEN_CHAT', chatId });
        return;
      }
    }
    const targetUrl = chatId ? `/?openChat=${encodeURIComponent(chatId)}` : '/';
    if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
  })());
});
