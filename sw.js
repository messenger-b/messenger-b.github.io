'use strict';

const CACHE_NAME = 'messenger-b-v20';
const CACHE_PREFIX = 'messenger-b-';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/icons.js',
  '/config.js',
  '/fcm-bridge.js',
  '/supabase-bridge.js',
  '/app.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
];
const SHELL_PATHS = new Set(SHELL_ASSETS);

function cacheKeyFor(request) {
  const url = new URL(request.url);
  if (SHELL_PATHS.has(url.pathname)) {
    url.search = '';
    url.hash = '';
  }
  return new Request(url.href, { method: 'GET', credentials: 'same-origin' });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Не ломаем установку Service Worker, если необязательный файл временно недоступен.
    await Promise.all(SHELL_ASSETS.map(async (path) => {
      try {
        const response = await fetch(path, { cache: 'reload' });
        if (response.ok) await cache.put(path, response.clone());
      } catch (error) {
        console.warn('[SW] Не удалось закэшировать', path, error);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  const isNavigation = request.mode === 'navigate' || request.destination === 'document';
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cacheKey = cacheKeyFor(request);
    try {
      const response = await fetch(request);
      if (response && response.status === 200) {
        await cache.put(cacheKey, response.clone()).catch(() => {});
        if (isNavigation) {
          await cache.put('/index.html', response.clone()).catch(() => {});
          await cache.put('/', response.clone()).catch(() => {});
        }
      }
      return response;
    } catch (error) {
      const cached = await cache.match(cacheKey) || await cache.match(request);
      if (cached) return cached;
      if (isNavigation) {
        const shell = await cache.match('/index.html') || await cache.match('/');
        if (shell) return shell;
      }
      return new Response('Нет подключения к сети. Этот ресурс ещё не сохранён на устройстве.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
  })());
});

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let payload = {};
    try {
      payload = event.data ? event.data.json() : {};
    } catch {
      try { payload = { body: event.data?.text?.() || 'Новое сообщение' }; } catch { payload = {}; }
    }

    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const isVisible = clients.some((client) => client.visibilityState === 'visible' || client.focused);
    const isTest = payload.test === true || payload.test === 'true' || payload.type === 'test';
    // В открытом приложении Realtime показывает внутренний тост. Тестовые Push
    // всё равно показываем, чтобы пользователь мог проверить канал.
    if (!isTest && isVisible) return;

    const rawChatId = payload.chatId ?? payload.data?.chatId ?? null;
    const chatId = rawChatId === null || rawChatId === undefined ? null : String(rawChatId);
    const messageIdRaw = payload.messageId ?? payload.data?.messageId ?? null;
    const messageId = messageIdRaw === null || messageIdRaw === undefined ? null : String(messageIdRaw);
    const tag = chatId !== null ? `chat-${chatId}` : String(payload.tag || 'messenger-b');
    const titleBase = String(payload.title || payload.notification?.title || 'Мессенджер Б');
    const incomingLine = String(payload.body || payload.notification?.body || 'Новое сообщение');

    const existing = await self.registration.getNotifications({ tag });
    const previous = existing[0] || null;
    const previousData = previous?.data || {};
    const previousIds = Array.isArray(previousData.messageIds) ? previousData.messageIds.map(String) : [];
    if (messageId && previousIds.includes(messageId)) return;

    const previousLines = Array.isArray(previousData.lines)
      ? previousData.lines.map(String)
      : (previous?.body ? [String(previous.body)] : []);
    const previousCount = Number.isFinite(Number(previousData.count))
      ? Number(previousData.count)
      : previousLines.length;
    const count = previousCount + 1;
    const lines = [...previousLines, incomingLine].slice(-4);
    const ids = [...previousIds, ...(messageId ? [messageId] : [])].slice(-20);
    const displayLines = lines.slice();
    if (count > displayLines.length) displayLines.unshift(`… ещё ${count - displayLines.length} сообщ.`);

    await self.registration.showNotification(
      count > 1 ? `${titleBase} (${count} новых)` : titleBase,
      {
        body: displayLines.join('\n'),
        icon: payload.icon || '/icons/icon.svg',
        badge: '/icons/icon.svg',
        tag,
        renotify: count > 1,
        timestamp: Date.now(),
        data: { chatId, count, lines, messageIds: ids },
      },
    );
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const chatId = event.notification.data?.chatId || null;
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if ('focus' in client) {
        await client.focus();
        if (chatId) client.postMessage({ type: 'OPEN_CHAT', chatId });
        return;
      }
    }
    const target = chatId ? `/?openChat=${encodeURIComponent(chatId)}` : '/';
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
