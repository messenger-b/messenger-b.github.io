'use strict';

// Change this value when any app-shell asset changes.
const CACHE_NAME = 'messenger-b-shell-20261201-15';
const APP_SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/icons.js',
  '/config.js',
  '/fcm-bridge.js',
  '/supabase-bridge.js',
  '/homework-date.js',
  '/message-grouping.js',
  '/app.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Do not install a worker with a broken core shell: keep the previous worker active.
    await cache.addAll(APP_SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('messenger-b-shell-') && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put('/index.html', response.clone());
        }
        return response;
      } catch {
        return (await caches.match('/index.html')) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response && response.ok && response.type === 'basic') {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      return (await caches.match(request, { ignoreSearch: true })) || Response.error();
    }
  })());
});

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let payload = {};
    try {
      payload = event.data ? event.data.json() : {};
    } catch {
      payload = { body: event.data?.text?.() || 'Новое сообщение' };
    }

    const messageId = payload.messageId == null ? null : String(payload.messageId);
    const eventId = payload.eventId == null
      ? (messageId ? `message:${messageId}` : null)
      : String(payload.eventId);
    const chatId = payload.chatId == null ? null : String(payload.chatId);

    // When the app is visible, deliver the event to the page and let the app
    // show an in-app toast. This prevents a second OS notification over an open chat.
    if (!payload.test) {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const visibleClient = clients.find((client) => client.visibilityState === 'visible' || client.focused);
      if (visibleClient) {
        visibleClient.postMessage({ type: 'PUSH_FOREGROUND', payload });
        return;
      }
    }

    const tag = payload.test
      ? 'messenger-b-test'
      : (chatId ? `mb-chat-${chatId}` : 'messenger-b');

    const existing = await self.registration.getNotifications({ tag });
    const previous = existing[0] || null;
    const previousIds = Array.isArray(previous?.data?.messageIds)
      ? previous.data.messageIds.map(String)
      : [];
    const previousEventIds = Array.isArray(previous?.data?.eventIds)
      ? previous.data.eventIds.map(String)
      : previousIds.map((id) => `message:${id}`);

    // De-duplicate each event, not only its parent message: several reactions
    // to the same message are distinct notifications.
    if (eventId && previousEventIds.includes(eventId)) return;

    const previousLines = Array.isArray(previous?.data?.lines)
      ? previous.data.lines.slice(-4)
      : (previous?.body ? [previous.body] : []);
    const previousCount = Number(previous?.data?.count) || previousLines.length;
    const incomingLine = String(payload.body || 'Новое сообщение').slice(0, 180);
    const lines = [...previousLines, incomingLine].slice(-4);
    const count = payload.test ? 1 : previousCount + 1;
    const displayLines = count > 4 ? [`… ещё ${count - 4} сообщ.`, ...lines] : lines;
    const titleBase = String(payload.title || 'Мессенджер Б').slice(0, 80);
    const title = count > 1 && !payload.test ? `${titleBase} (${count} новых)` : titleBase;

    await self.registration.showNotification(title, {
      body: payload.test ? incomingLine : displayLines.join('\n'),
      icon: '/icons/icon.svg',
      badge: '/icons/icon.svg',
      tag,
      renotify: true,
      timestamp: Date.now(),
      data: {
        chatId,
        messageId,
        messageIds: [...previousIds, ...(messageId ? [messageId] : [])].slice(-30),
        eventIds: [...previousEventIds, ...(eventId ? [eventId] : [])].slice(-50),
        count,
        lines,
      },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const chatId = event.notification.data?.chatId || null;
  const targetUrl = chatId ? `/?openChat=${encodeURIComponent(chatId)}` : '/';

  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if (typeof client.focus === 'function') {
        await client.focus();
        if (chatId) client.postMessage({ type: 'OPEN_CHAT', chatId });
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
  })());
});
