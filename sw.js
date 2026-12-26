'use strict';

// Change this value when any app-shell asset changes.
const CACHE_NAME = 'messenger-b-shell-20261227-3';
const ASSET_VERSION = '20261227.3';
const APP_SHELL = [
  '/',
  '/index.html',
  '/vendor/supabase-js-2.121.0.js',
  '/styles.css?v=' + ASSET_VERSION,
  '/icons.js?v=' + ASSET_VERSION,
  '/config.js?v=' + ASSET_VERSION,
  '/fcm-bridge.js?v=' + ASSET_VERSION,
  '/supabase-bridge.js?v=' + ASSET_VERSION,
  '/homework-date.js?v=' + ASSET_VERSION,
  '/message-grouping.js?v=' + ASSET_VERSION,
  '/app.js?v=' + ASSET_VERSION,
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

// Cache only the precached, versioned shell. OAuth, auth callbacks and other
// routes must never populate the app shell or get its offline fallback.
const SHELL_ASSETS = new Map(APP_SHELL
  .filter((path) => path !== '/' && path !== '/index.html')
  .map((path) => [path.split('?')[0], path]));

function isShellNavigation(url) {
  if (url.pathname !== '/' && url.pathname !== '/index.html') return false;
  return [...url.searchParams.keys()].every((key) => key === 'openChat')
    && url.searchParams.getAll('openChat').length <= 1;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    if (!isShellNavigation(url)) return;
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match('/index.html')) || Response.error();
      }
    })());
    return;
  }

  const cachedPath = SHELL_ASSETS.get(url.pathname);
  if (!cachedPath) return;
  // Never serve an older cached bundle for a different version or query.
  if (url.search && url.pathname + url.search !== cachedPath) return;
  event.respondWith((async () => {
    try {
      return await fetch(request);
    } catch {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match(cachedPath)) || Response.error();
    }
  })());
});

function isMessengerWindow(client) {
  try {
    const url = new URL(client.url);
    return url.origin === self.location.origin && isShellNavigation(url);
  } catch { return false; }
}

// Serialize read/modify/show and clear for a chat. Two Push events may
// otherwise both read the same old notification and overwrite each other.
const notificationQueues = new Map();
function queueNotification(tag, work) {
  const prior=notificationQueues.get(tag)||Promise.resolve();
  const next=prior.catch(()=>{}).then(work);
  notificationQueues.set(tag,next);
  return next.finally(()=>{if(notificationQueues.get(tag)===next)notificationQueues.delete(tag);});
}

self.addEventListener('message', (event) => {
  const chatId = String(event.data?.chatId || '');
  if (event.data?.type !== 'CLEAR_CHAT_NOTIFICATION' || !/^\d+$/.test(chatId) || !isMessengerWindow(event.source)) return;
  const tag='mb-chat-'+chatId;
  event.waitUntil(queueNotification(tag,async()=>{
    const notifications=await self.registration.getNotifications({tag});
    notifications.forEach(notification=>notification.close());
  }));
});

self.addEventListener('push', (event) => {
    let payload = {};
    try {
      payload = event.data ? event.data.json() : {};
    } catch {
      payload = { body: event.data?.text?.() || 'Новое сообщение' };
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) payload = {};

    const messageId = payload.messageId == null ? null : String(payload.messageId);
    const eventId = payload.eventId == null
      ? (messageId ? `message:${messageId}` : null)
      : String(payload.eventId);
    const candidateChat=String(payload.chatId??'');
    const chatId=/^[1-9]\d{0,15}$/.test(candidateChat)&&Number.isSafeInteger(Number(candidateChat))?candidateChat:null;
    const tag=payload.test?'messenger-b-test':chatId?'mb-chat-'+chatId:'messenger-b';
    event.waitUntil(queueNotification(tag,async()=>{
    // When the app is visible, deliver the event to the page and let the app
    // show an in-app toast. This prevents a second OS notification over an open chat.
    if (!payload.test) {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const visibleClient = clients.find(client => isMessengerWindow(client) && (client.visibilityState === 'visible' || client.focused));
      if (visibleClient) {
        visibleClient.postMessage({ type: 'PUSH_FOREGROUND', payload });
        return;
      }
    }

    const existing = await self.registration.getNotifications({ tag });
    const previous = payload.test ? null : (existing[0] || null);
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
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const chatId = event.notification.data?.chatId || null;
  const targetUrl = chatId ? `/?openChat=${encodeURIComponent(chatId)}` : '/';

  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if (isMessengerWindow(client) && typeof client.focus === 'function') {
        await client.focus();
        if (chatId) client.postMessage({ type: 'OPEN_CHAT', chatId });
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
  })());
});
