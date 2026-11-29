'use strict';

const CACHE_NAME = 'messenger-b-v19';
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

const CACHEABLE_PATHS = new Set(SHELL_ASSETS);

function normalizedCacheKey(requestUrl) {
  const url = new URL(requestUrl);
  if (CACHEABLE_PATHS.has(url.pathname)) {
    url.search = '';
    url.hash = '';
    return new Request(url.origin + url.pathname, { method: 'GET', credentials: 'same-origin' });
  }
  return new Request(requestUrl, { method: 'GET', credentials: 'same-origin' });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Не проваливаем установку всего SW из-за одного необязательного ресурса.
    await Promise.all(SHELL_ASSETS.map(async (path) => {
      try {
        const response = await fetch(path, { cache: 'reload' });
        if (response.ok) await cache.put(path, response.clone());
      } catch (error) {
        console.warn('[SW] Не удалось предварительно закэшировать', path, error);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('messenger-b-') && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cacheKey = normalizedCacheKey(request.url);
    const isNavigation = request.mode === 'navigate' || request.destination === 'document';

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

    // Когда приложение видно, Realtime показывает внутренний тост. Системный Push
    // нужен только для фона, иначе пользователь увидит дублирующее уведомление.
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const isVisible = clients.some((client) => client.visibilityState === 'visible' || client.focused);
    if (!payload.test && isVisible) return;

    const chatId = payload.chatId !== null && payload.chatId !== undefined
      ? String(payload.chatId)
      : null;
    const tag = chatId ? `chat-${chatId}` : (payload.tag || 'messenger-b');
    const baseTitle = String(payload.title || 'Мессенджер Б');
    const incomingLine = String(payload.body || 'Новое сообщение');
    const messageId = payload.messageId !== undefined && payload.messageId !== null
      ? String(payload.messageId)
      : null;

    const existing = await self.registration.getNotifications({ tag });
    const previous = existing[0] || null;
    const previousData = previous?.data || {};
    const previousIds = Array.isArray(previousData.messageIds) ? previousData.messageIds.map(String) : [];

    // Защита от повторной доставки одного и того же сообщения.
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

    const bodyLines = lines.slice();
    if (count > bodyLines.length) bodyLines.unshift(`… ещё ${count - bodyLines.length} сообщ.`);
    const title = count > 1 ? `${baseTitle} (${count} новых)` : baseTitle;

    await self.registration.showNotification(title, {
      body: bodyLines.join('\n'),
      icon: payload.icon || '/icons/icon.svg',
      badge: '/icons/icon.svg',
      tag,
      renotify: count > 1,
      timestamp: Date.now(),
      data: {
        chatId,
        count,
        lines,
        messageIds: ids,
      },
    });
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
