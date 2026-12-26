(() => {
  'use strict';

  const QUICK_REACTIONS = ['👍', '❤️', '🔥', '😂', '😮', '👏'];
  const EMOJI_CATS = {
    popular: ['😂', '❤️', '🔥', '👍', '😭', '😍', '🙏', '✨', '😎', '🤝', '🎉', '💀', '👀', '💯', '👌', '😅'],
    faces: ['😀', '😃', '😄', '😁', '😆', '🥹', '😊', '🙂', '😉', '😌', '🥰', '😘', '😋', '😜', '🤪', '🤨', '🧐', '🤓', '🥳', '😏', '😒', '😔', '😢', '😡'],
    gestures: ['👍', '👎', '👏', '🙌', '👐', '🤝', '🙏', '✌️', '🤞', '🤟', '🤘', '🤙', '👌', '🤌', '👋', '💪'],
    study: ['📚', '📖', '✏️', '🖊️', '📝', '📐', '📏', '🧮', '🔬', '🧪', '🌍', '💻', '🎓', '🏫', '⏰', '✅'],
    symbols: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '⭐', '🌟', '⚡', '🔥', '💥', '❗', '❓', '🏆'],
  };
  const DAYS_RU = [
    { id: 1, short: 'Пн', full: 'Понедельник' },
    { id: 2, short: 'Вт', full: 'Вторник' },
    { id: 3, short: 'Ср', full: 'Среда' },
    { id: 4, short: 'Чт', full: 'Четверг' },
    { id: 5, short: 'Пт', full: 'Пятница' },
    { id: 6, short: 'Сб', full: 'Суббота' },
  ];

  const ico = (name, size = 16, cls = '') => (window.mbIcon ? window.mbIcon(name, size, cls) : '');
  const ROLE_LABELS = { admin: 'Администратор', teacher: 'Классный руководитель', leader: 'Староста', student: 'Ученик' };
  const ROLE_SHORT = { admin: 'Админ', teacher: 'Классрук', leader: 'Староста', student: 'Ученик' };

  const state = {
    user: null,
    settings: null,
    className: '7Б',
    classes: [],
    selectedAcademicClassId: null,
    blockedIds: new Set(),
    users: [],
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
    lastFriendSearchUser: null,
    friendActionPending: new Set(),
    chats: [],
    activeChatMembers: [],
    activeSection: 'chats',
    activeFolder: 'all',
    activeChatId: null,
    chatOpenToken: 0,
    chatMessagesReady: false,
    syncCursor: null,
    newBelowCount: 0,
    reactionPending: new Set(),
    messageCache: new Map(),
    textOperations: new Map(),
    chatMembersCache: new Map(),
    chatInfoToken: 0,
    pendingChatFlags: new Set(),
    homeworkPending: new Set(),
    messages: [],
    hasMoreMessages: false,
    loadingOlder: false,
    replyTo: null,
    editingMsg: null,
    activityMap: new Map(), // chatId -> Map<userId, {name, action, timer}>
    drafts: Object.create(null),
    schedule: [],
    selectedDay: (() => { const d = new Date().getDay(); return d >= 1 && d <= 6 ? d : 1; })(),
    homework: [],
    hwFilter: 'active',
    deferredInstallPrompt: null,
    attachmentJobs: new Map(),
    readReceipts: new Map(),
    activeAudio: null,
    pomoSeconds: 25 * 60,
    pomoIsBreak: false,
    pomoTimer: null,
    pomoDeadline: 0,
    grades: [],
    searchMode: false,
    emojiCat: 'popular',
    mentionQuery: null,
    mentionStart: -1,
    mentionIdx: 0,
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  let webPushSubscribePromise = null;
  let notifStatusCheckId = 0;
  let lastWebPushError = '';
  let webPushServerSaved = null;
  let passwordRecoveryPending = Boolean(window.__MB_PASSWORD_RECOVERY_PENDING__);
  let appLocked = false;
  let initializedAppUserId = null;
  let appInitPromise = null;
  let liveSyncTimer = null;
  let liveSyncInFlight = false;
  let liveMessageSyncTimer = null;
  let liveMessageSyncInFlight = false;
  let realtimeReady = false;
  let realtimeConnectGeneration = 0;
  let nextIncrementalPollAt = 0;
  let mobileChatHistoryActive = false;
  let privateStateEpoch = 0;
  let messageLoadGeneration = 0;
  let chatSummariesGeneration = 0;
  let pendingNotificationChatId = null;
  let voiceGeneration = 0;
  let voiceStarting = false;
  let logoutPending = false;
  let voiceCapture = null;
  const pickerContexts = new Map();

  // ==================== HELPERS ====================
  function widgetStorageKey(kind, userId) {
    return userId && ['grades', 'quick_notes'].includes(kind) ? 'mb_' + kind + ':' + userId : null;
  }
  function readStoredGrades(userId) {
    const key = widgetStorageKey('grades', userId);
    if (!key) return [];
    try {
      const value = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(value) ? value.filter(grade => Number.isInteger(grade) && grade >= 1 && grade <= 5) : [];
    } catch { return []; }
  }
  function readStoredNotes(userId) {
    const key = widgetStorageKey('quick_notes', userId);
    if (!key) return '';
    try { return localStorage.getItem(key) || ''; } catch { return ''; }
  }
  function saveWidgetValue(kind, value) {
    const key = widgetStorageKey(kind, state.user?.id);
    if (!key || appLocked || logoutPending) return false;
    try {
      localStorage.setItem(key, kind === 'grades' ? JSON.stringify(value) : String(value));
      return true;
    } catch { return false; }
  }
  function draftKey(userId) { return userId ? 'mb_drafts:' + userId : null; }
  function loadDrafts(userId) {
    const drafts = Object.create(null);
    const key = draftKey(userId);
    if (!key) return drafts;
    try {
      const value = JSON.parse(localStorage.getItem(key) || '{}');
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [chatId, text] of Object.entries(value)) {
          if (/^\d+$/.test(chatId) && typeof text === 'string') drafts[chatId] = text;
        }
      }
    } catch {}
    return drafts;
  }
  function saveDrafts() {
    const key = draftKey(state.user?.id);
    if (!key) return;
    try { localStorage.setItem(key, JSON.stringify(state.drafts)); } catch {}
  }
  function capturePrivateState() {
    const epoch = privateStateEpoch;
    const userId = state.user?.id;
    return () => Boolean(userId && !appLocked && state.user?.id === userId && privateStateEpoch === epoch);
  }

  function closeMobileChatView() {
    saveCurrentDraft();
    stopVoiceRecording(false);
    stopTypingActivity();
    $('#section-chats').classList.remove('mobile-chat-open');
    $('#app-shell').classList.remove('in-mobile-chat');
    closeContextMenu();
    renderChatList();
  }

  function backToChatList() {
    if (mobileChatHistoryActive) {
      history.back();
      return;
    }
    closeMobileChatView();
  }

  window.addEventListener('popstate', () => {
    if (!mobileChatHistoryActive) return;
    mobileChatHistoryActive = false;
    closeMobileChatView();
  });

  function ensureMobileChatHistory(chatId) {
    if (!window.matchMedia('(max-width: 820px)').matches || mobileChatHistoryActive) return;
    try {
      history.pushState({ ...(history.state || {}), mbMobileChat: true, mbChatId: Number(chatId) }, '', location.href);
      mobileChatHistoryActive = true;
    } catch (error) {
      console.warn('[Navigation] Could not add mobile chat history entry:', error);
    }
  }

  // Keep the app shell inside the visible mobile viewport when the OS keyboard
  // opens or the browser chrome changes size (notably installed iOS web apps).
  function syncMobileViewportHeight() {
    const viewport = window.visualViewport;
    if (!viewport || !window.matchMedia('(max-width: 820px)').matches) {
      document.documentElement.style.removeProperty('--mb-app-height');
      return;
    }
    const height = Math.round(viewport.height);
    if (height > 0) document.documentElement.style.setProperty('--mb-app-height', height + 'px');
  }
  window.addEventListener('resize', syncMobileViewportHeight, { passive: true });
  window.visualViewport?.addEventListener('resize', syncMobileViewportHeight, { passive: true });
  window.visualViewport?.addEventListener('scroll', syncMobileViewportHeight, { passive: true });
  syncMobileViewportHeight();

  function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function withDownloadParam(value) {
    if (!value) return '';
    try {
      const url = new URL(value, location.origin);
      url.searchParams.set('download', '1');
      return url.href;
    } catch {
      return value;
    }
  }

  function isBigEmojiOnly(text) {
    if (!state.settings?.largeEmojis || !text) return false;
    const trimmed = text.trim();
    if (trimmed.length > 14) return false;
    const stripped = trimmed.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D\s]/gu, '');
    return stripped.length === 0 && trimmed.length > 0;
  }

  // Tokenize raw text once; never perform markup replacement on generated HTML.
  function formatMessageHtml(text) {
    const source = String(text ?? '');
    const pattern = /\x60([^\x60]+)\x60|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|https?:\/\/[^\s<>"'\x60]+|(^|[\s(])@([a-zA-Z0-9_]{3,32})\b/g;
    let result = '', offset = 0;
    for (const token of source.matchAll(pattern)) {
      result += escapeHtml(source.slice(offset, token.index));
      const raw = token[0];
      if (token[1] !== undefined) result += '<code>' + escapeHtml(token[1]) + '</code>';
      else if (token[2] !== undefined) result += '<strong>' + formatMessageHtml(token[2]) + '</strong>';
      else if (token[3] !== undefined) result += '<em>' + formatMessageHtml(token[3]) + '</em>';
      else if (token[5] !== undefined) result += escapeHtml(token[4]) + '<span class="mention" data-mention="' + token[5] + '">@' + token[5] + '</span>';
      else {
        const link = raw.replace(/[.,!?;:]+$/, '');
        const suffix = raw.slice(link.length);
        try {
          const url = new URL(link);
          if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported URL');
          result += '<a href="' + escapeHtml(url.href) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(link) + '</a>' + escapeHtml(suffix);
        } catch { result += escapeHtml(raw); }
      }
      offset = token.index + raw.length;
    }
    return result + escapeHtml(source.slice(offset));
  }
  function safeAvatarColor(value) {
    return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : '#2AABEE';
  }

  function getInitials(name) {
    const parts = String(name || '?').trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return String(name || '?').slice(0, 2).toUpperCase();
  }

  function formatTime(ts) { return ts ? new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : ''; }
  function formatChatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts), now = new Date();
    return d.toDateString() === now.toDateString() ? formatTime(ts) : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  }
  function formatShortDateTime(ts) {
    if (!ts) return '';
    const d = new Date(ts), now = new Date(), y = new Date(now);
    y.setDate(now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return `сегодня в ${formatTime(ts)}`;
    if (d.toDateString() === y.toDateString()) return `вчера в ${formatTime(ts)}`;
    return `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} в ${formatTime(ts)}`;
  }
  function formatDateDivider(ts) {
    const d = new Date(ts), now = new Date(), y = new Date(now);
    y.setDate(now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return 'Сегодня';
    if (d.toDateString() === y.toDateString()) return 'Вчера';
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  }
  function formatLastSeen(ts, online) {
    if (online) return 'в сети';
    if (!ts) return 'статус скрыт';
    const diffMin = Math.floor((Date.now() - ts) / 60000);
    if (diffMin < 1) return 'был(а) только что';
    if (diffMin < 60) return `был(а) ${diffMin} мин. назад`;
    const d = new Date(ts), now = new Date();
    if (d.toDateString() === now.toDateString()) return `был(а) сегодня в ${formatTime(ts)}`;
    return `был(а) ${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} в ${formatTime(ts)}`;
  }
  function formatBytes(bytes) {
    if (!bytes) return '0 Б';
    const u = ['Б', 'КБ', 'МБ', 'ГБ'];
    let i = 0, n = bytes;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
  }
  function formatSeconds(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function toast(msg, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    $('#toast-container').appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  function getFriendRelation(userOrId) {
    const uid = typeof userOrId === 'string' ? userOrId : userOrId?.id;
    const obj = typeof userOrId === 'object' ? userOrId : null;
    if (!uid) return { status: 'none', friendshipId: null };
    const fr = state.friends.find((f) => f.user?.id === uid);
    if (fr) return { status: 'friends', friendshipId: fr.friendshipId };
    const inc = state.incomingRequests.find((r) => r.user?.id === uid);
    if (inc) return { status: 'incoming', friendshipId: inc.friendshipId };
    const out = state.outgoingRequests.find((r) => r.user?.id === uid);
    if (out) return { status: 'outgoing', friendshipId: out.friendshipId };
    if (obj?.friendshipStatus && obj.friendshipStatus !== 'none') {
      return { status: obj.friendshipStatus, friendshipId: obj.friendshipId || null };
    }
    if (obj?.isFriend) return { status: 'friends', friendshipId: obj.friendshipId || null };
    return { status: 'none', friendshipId: null };
  }

  function renderFriendActionHtml(user, { compact = false } = {}) {
    if (!user || user.id === state.user?.id) return '';
    const rel = getFriendRelation(user);
    if (rel.status === 'friends') {
      return '<span class="tag" style="background:rgba(16,185,129,0.16);color:var(--success)">В друзьях</span>';
    }
    if (rel.status === 'incoming' && rel.friendshipId) {
      return `<button type="button" class="btn btn-sm btn-primary" data-accept-friend="${rel.friendshipId}">${compact ? 'Принять' : 'Принять заявку'}</button>`;
    }
    if (rel.status === 'outgoing' && rel.friendshipId) {
      return `<button type="button" class="btn btn-sm btn-ghost" data-remove-friend="${rel.friendshipId}" data-remove-kind="cancel" title="Нажмите, чтобы отменить заявку">${ico('clock', 14)} ${compact ? 'Отправлено' : 'Заявка отправлена ×'}</button>`;
    }
    return `<button type="button" class="btn btn-sm ${compact ? 'btn-ghost' : 'btn-primary'}" data-add-friend="${escapeHtml(user.id)}" title="Добавить в друзья">${ico('userPlus', 14)}${compact ? '' : ' Добавить в друзья'}</button>`;
  }

  // ==================== AUDIO & NOTIFICATIONS ====================
  let sharedAudioCtx = null;
  function unlockAudio() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
      if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume().catch(() => {});
    } catch {}
  }
  ['click', 'touchstart', 'keydown'].forEach((ev) => window.addEventListener(ev, unlockAudio, { passive: true }));

  function playNotificationSound() {
    try {
      unlockAudio();
      if (!sharedAudioCtx) return;
      const ctx = sharedAudioCtx;
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(680, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(940, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.23);
    } catch {}
  }

  const notifiedMessageIds = new Set();
  const handledLiveMessageIds = new Set();
  function serverMessageId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : 0;
  }
  function newestServerId(rows) {
    return rows.reduce((max, row) => Math.max(max, serverMessageId(row.id)), 0);
  }
  function mergeMessageRows(existing, incoming) {
    const rows = new Map(existing.map(row => [String(row.id), row]));
    for (const row of incoming) rows.set(String(row.id), row);
    return [...rows.values()].sort((a, b) => {
      const ai = serverMessageId(a.id), bi = serverMessageId(b.id);
      if (ai && bi) return ai - bi;
      if (ai !== bi) return ai ? -1 : 1;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
  }
  function acknowledgeMessage(rows, tempId, confirmed) {
    const current=rows.find(row=>String(row.id)===String(confirmed.id));
    const merged=current ? reconcileSnapshotMessage(current,{
      ...confirmed,isRead:Boolean(current.isRead||confirmed.isRead),
      reactions:current.reactions??confirmed.reactions,
      poll:current.poll??confirmed.poll,
      attachment:current.attachment??confirmed.attachment,
    },true) : confirmed;
    return mergeMessageRows(rows.filter(row=>String(row.id)!==String(tempId)&&String(row.id)!==String(confirmed.id)),[merged]);
  }
  function reconcileSnapshotMessage(current, fresh, reactionPending = false) {
    // A latest-page response can have been captured before an edit/delete event.
    if (current.deleted && !fresh.deleted) return current;
    const next = { ...fresh };
    if (!fresh.deleted && Number(current.editedAt || 0) > Number(fresh.editedAt || 0)) {
      next.content = current.content;
      next.editedAt = current.editedAt;
    }
    if (reactionPending && !fresh.deleted) next.reactions = current.reactions;
    const fields = ['content','editedAt','deleted','isRead','reactions','poll','attachment'];
    return fields.some(field => JSON.stringify(current[field] ?? null) !== JSON.stringify(next[field] ?? null)) ? next : current;
  }
  function mergeHistorySnapshot(retained, incoming, reactionPending) {
    const byId = new Map(retained.map(row => [String(row.id), row]));
    const repaired = incoming.map(fresh => {
      const current = byId.get(String(fresh.id));
      return current ? reconcileSnapshotMessage(current, fresh, reactionPending.has(String(fresh.id))) : fresh;
    });
    return mergeMessageRows(retained, repaired);
  }
  function isNewerPreview(current, incoming) {
    if (!current) return true;
    const a = serverMessageId(current.id), b = serverMessageId(incoming.id);
    return a && b ? b >= a : (incoming.createdAt || 0) >= (current.createdAt || 0);
  }

  function markLiveMessageHandled(messageId) {
    if (!messageId) return true;
    const id = String(messageId);
    if (handledLiveMessageIds.has(id)) return false;
    handledLiveMessageIds.add(id);
    if (handledLiveMessageIds.size > 500) handledLiveMessageIds.delete(handledLiveMessageIds.values().next().value);
    return true;
  }
  function notificationEventKey(value) {
    const id = String(value ?? '');
    return /^\d+$/.test(id) ? 'message:' + id : id;
  }
  function markMessageNotified(messageId) {
    if (!messageId) return true;
    const id = notificationEventKey(messageId);
    if (notifiedMessageIds.has(id)) return false;
    notifiedMessageIds.add(id);
    if (notifiedMessageIds.size > 300) notifiedMessageIds.delete(notifiedMessageIds.values().next().value);
    return true;
  }

  function showInAppPush(chat, message, isMention = false, overrides = {}) {
    const el = document.createElement('div');
    el.className = 'toast push-card';
    const title = overrides.title || (isMention
      ? `Вас упомянул(а) ${message.sender?.displayName || 'участник'}`
      : (chat?.title || message.sender?.displayName || 'Новое сообщение'));
    const bodyText = state.settings?.hideNotifPreview
      ? 'Новое сообщение'
      : (overrides.body || ((message.sender?.displayName && chat?.type !== 'dm' ? message.sender.displayName + ': ' : '') + (message.content || 'Вложение')));
    el.innerHTML = renderAvatarHtml(message.sender || chat, 'avatar-sm') +
      `<div style="min-width:0;flex:1"><div class="push-title">${escapeHtml(title)}</div><div class="push-body">${escapeHtml(bodyText)}</div></div>`;
    el.onclick = () => {
      el.remove();
      if (chat?.id) { switchSection('chats'); openChat(chat.id); }
    };
    $('#toast-container').appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }

  async function sendRealtimeFallbackNotification(title, body, chatId = null) {
    if (appLocked || !state.user || state.settings?.desktopNotifications === false) return;
    const isCurrent = capturePrivateState();
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (window.__MB_NATIVE_PUSH__ && localStorage.getItem('mb_fcm_token')) return;
    try {
      const registration = await navigator.serviceWorker?.ready;
      const subscription = await registration?.pushManager?.getSubscription();
      if (subscription) return; // Server Web Push is the only OS notification source in this case.
    } catch (error) {
      console.warn('[Notifications] Не удалось проверить Web Push перед резервным уведомлением:', error);
    }
    if (isCurrent()) await sendSystemNotification(title, body, chatId);
  }

  async function sendSystemNotification(title, body, chatId = null) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opts = {
      body: state.settings?.hideNotifPreview ? 'Новое сообщение' : body,
      icon: '/icons/icon.svg',
      badge: '/icons/icon.svg',
      tag: chatId ? ('mb-chat-' + chatId) : 'messenger-b',
      renotify: true,
      data: { chatId },
    };
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, opts);
          return;
        }
      }
    } catch {}
    try {
      const n = new Notification(title, opts);
      n.onclick = () => { window.focus(); if (chatId) { switchSection('chats'); openChat(chatId); } n.close(); };
    } catch {}
  }

  function updateNotifPromptUI() {
    const supported = 'Notification' in window;
    const perm = supported ? Notification.permission : 'unsupported';
    const dismissed = localStorage.getItem('mb_notif_dismissed') === '1';
    const enablePushBtn = $('#btn-enable-push');
    const statusEl = $('#notif-perm-status');
    const checkId = ++notifStatusCheckId;

    $('#notif-prompt-banner')?.classList.toggle('hidden', !(supported && perm === 'default' && !dismissed));
    $('#mobile-notif-btn')?.classList.toggle('hidden', !(supported && perm === 'default'));
    if (enablePushBtn) enablePushBtn.classList.add('hidden');

    if (!statusEl) return;
    if (!supported) {
      statusEl.textContent = 'Этот браузер не поддерживает системные уведомления.';
      return;
    }
    if (window.__MB_NATIVE_PUSH__) {
      statusEl.textContent = 'Нативные уведомления Android управляются через Firebase FCM.';
      return;
    }
    if (perm === 'denied') {
      statusEl.textContent = 'Уведомления заблокированы в браузере. Разрешите их в настройках сайта.';
      return;
    }
    if (perm !== 'granted') {
      statusEl.textContent = 'Нажмите переключатель, чтобы разрешить системные уведомления.';
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      statusEl.textContent = 'Браузер разрешает уведомления только пока приложение открыто: Web Push не поддерживается.';
      return;
    }

    statusEl.textContent = 'Разрешение браузера получено. Проверяем фоновую Push-подписку…';
    const publicKey = window.MESSENGER_B_CONFIG?.VAPID_PUBLIC_KEY || '';
    if (!publicKey) {
      statusEl.textContent = 'Разрешение браузера получено, но публичный VAPID-ключ не задан. Фоновый Push не настроен.';
      return;
    }

    navigator.serviceWorker.ready
      .then(async (registration) => {
        const subscription = await registration.pushManager.getSubscription();
        if (checkId !== notifStatusCheckId || !statusEl.isConnected) return;
        if (subscription) {
          if (webPushServerSaved === true) {
            lastWebPushError = '';
            statusEl.textContent = 'Фоновая Push-подписка создана и привязана к Supabase.';
            if (enablePushBtn) enablePushBtn.classList.add('hidden');
          } else {
            statusEl.textContent = lastWebPushError
              ? `Подписка браузера есть, но Supabase её не сохранил: ${lastWebPushError}`
              : 'Подписка найдена в браузере. Нажмите кнопку ниже, чтобы проверить привязку к серверу.';
            if (enablePushBtn) {
              enablePushBtn.textContent = 'Повторно привязать Push';
              enablePushBtn.classList.remove('hidden');
            }
          }
        } else {
          if (enablePushBtn) enablePushBtn.textContent = 'Подключить фоновый Push';
          statusEl.textContent = lastWebPushError
            ? `Подписка не создана: ${lastWebPushError}`
            : 'Разрешение браузера есть, но фоновая Push-подписка не создана. Нажмите «Подключить фоновый Push».'.replace(/\.$/, '');
          if (enablePushBtn) enablePushBtn.classList.remove('hidden');
        }
      })
      .catch((error) => {
        if (checkId !== notifStatusCheckId || !statusEl.isConnected) return;
        lastWebPushError = describeWebPushError(error);
        statusEl.textContent = `Не удалось проверить Service Worker: ${lastWebPushError}`;
        if (enablePushBtn) enablePushBtn.classList.remove('hidden');
      });
  }

  function describeWebPushError(error) {
    const name = String(error?.name || 'Error');
    const message = String(error?.message || error || 'Неизвестная ошибка');
    if (name === 'AbortError' || /push service/i.test(message)) {
      return 'Chrome отклонил регистрацию на стороне Push Service (AbortError). Запрос ещё не дошёл до Supabase. Проверьте Сервисы Google Play и попробуйте повторить подключение в Chrome без VPN или прокси.';
    }
    if (name === 'NotAllowedError') {
      return 'Браузер не разрешил создать Push-подписку. Проверьте разрешение уведомлений для этого сайта.';
    }
    if (name === 'InvalidAccessError' || /applicationServerKey|vapid/i.test(message)) {
      return 'Браузер отклонил VAPID-ключ. Проверьте, что в config.js указан именно публичный VAPID-ключ.';
    }
    if (/claim_push_subscription|function .* not found|schema cache/i.test(message)) {
      return `Push-подписка создана браузером, но Supabase не сохранил её: ${message}`;
    }
    return `${name}: ${message}`;
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const raw = atob((base64String + padding).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from([...raw].map((ch) => ch.charCodeAt(0)));
  }

  async function ensureWebPushSubscription({ create = false } = {}) {
    // Capacitor Android uses native FCM. Never call browser PushManager in the APK.
    if (window.__MB_NATIVE_PUSH__) return false;
    if (webPushSubscribePromise) return webPushSubscribePromise;

    webPushSubscribePromise = (async () => {
      const publicKey = window.MESSENGER_B_CONFIG?.VAPID_PUBLIC_KEY || '';
      if (!publicKey || !('serviceWorker' in navigator) || !('PushManager' in window)) return false;
      const registration = await navigator.serviceWorker.ready;
      if (!registration?.pushManager) return false;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription && create) {
        // This is reached only from the user's explicit enable action.
        const applicationServerKey = urlBase64ToUint8Array(publicKey);
        if (applicationServerKey.length !== 65 || applicationServerKey[0] !== 4) {
          throw new Error('Публичный VAPID-ключ должен быть uncompressed P-256 (65 байт).');
        }
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        });
      }
      if (!subscription) return false;
      const result = await api('/api/push/subscription', { method: 'POST', body: subscription.toJSON() });
      webPushServerSaved = Boolean(result.ok);
      if (!webPushServerSaved) throw new Error('Supabase не подтвердил сохранение Push-подписки.');
      return true;
    })();

    try { return await webPushSubscribePromise; }
    catch (error) {
      webPushServerSaved = false;
      throw error;
    }
    finally { webPushSubscribePromise = null; }
  }

  async function requestAndEnableNotifications() {
    if (window.__MB_NATIVE_PUSH__ && typeof window.__enableNativePush === 'function') {
      return window.__enableNativePush();
    }
    if (!('Notification' in window)) { toast('Браузер не поддерживает системные уведомления', 'error'); return false; }
    const perm = await Notification.requestPermission();
    updateNotifPromptUI();
    if (perm !== 'granted') {
      toast('Разрешение на уведомления не выдано', 'error');
      return false;
    }

    // Create Push subscription before network settings save to preserve the
    // browser's user-gesture context on mobile Chromium.
    let pushReady = false;
    let subscriptionError = null;
    try { pushReady = await ensureWebPushSubscription({ create: true }); }
    catch (err) {
      subscriptionError = err;
      console.warn('[Web Push] Subscription failed:', err);
    }
    const saved = await saveSettingPatch({ desktopNotifications: true });
    if (!saved) { updateNotifPromptUI(); return false; }

    if (pushReady) {
      lastWebPushError = '';
      toast('Системные уведомления и фоновая Push-подписка включены', 'success');
    } else if (subscriptionError) {
      const message = describeWebPushError(subscriptionError);
      lastWebPushError = message;
      const statusEl = $('#notif-perm-status');
      if (statusEl) statusEl.textContent = message;
      updateNotifPromptUI();
      toast(`Открытые уведомления доступны, но фоновый Push не подключён. ${message}`, 'error');
    } else {
      toast('Разрешение на уведомления включено. Фоновая Push-подписка пока не создана — подключите её отдельной кнопкой.', 'info');
    }
    updateNotifPromptUI();
    sendSystemNotification('Мессенджер Б', 'Уведомления подключены');
    return true;
  }

  async function enableWebPushFromSettings() {
    if (window.__MB_NATIVE_PUSH__) {
      if (typeof window.__enableNativePush === 'function') return window.__enableNativePush();
      toast('Нативный модуль Firebase не найден в этой сборке Android.', 'error');
      return false;
    }
    if (!('Notification' in window)) {
      toast('Этот браузер не поддерживает системные уведомления.', 'error');
      return false;
    }
    if (Notification.permission !== 'granted') return requestAndEnableNotifications();

    try {
      const ready = await ensureWebPushSubscription({ create: true });
      if (!ready) {
        updateNotifPromptUI();
        toast('Push-подписка не создана. Проверьте публичный VAPID-ключ и поддержку Web Push в браузере.', 'error');
        return false;
      }
      lastWebPushError = '';
      if (!await saveSettingPatch({ desktopNotifications: true })) { updateNotifPromptUI(); return false; }
      updateNotifPromptUI();
      toast('Фоновая Push-подписка создана и сохранена в Supabase.', 'success');
      return true;
    } catch (error) {
      const message = describeWebPushError(error);
      lastWebPushError = message;
      updateNotifPromptUI();
      toast(message, 'error');
      return false;
    }
  }

  async function api(url, options = {}) {
    const opts = { credentials: 'same-origin', headers: { ...(options.headers || {}) }, ...options };
    if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const err = new Error(data.error || `Ошибка сервера (${res.status})`); err.status = res.status; throw err; }
    return data;
  }

  function renderAvatarHtml(entity, sizeClass = '') {
    const color = safeAvatarColor(entity?.avatarColor);
    const url = entity?.avatarUrl;
    const online = entity?.isOnline;
    const sysIcon = entity?.type === 'saved' ? ico('bookmark', 19)
      : entity?.type === 'school_announcements' ? ico('school', 20)
      : entity?.type === 'announcements' ? ico('megaphone', 19)
      : entity?.type === 'class' ? ico('chats', 19)
      : null;
    return `<div class="avatar ${sizeClass}" style="background:${escapeHtml(color)}">
      ${url ? `<img src="${escapeHtml(url)}" alt="" />` : (sysIcon || escapeHtml(getInitials(entity?.displayName || entity?.title || '?')))}
      ${online ? '<span class="online-dot"></span>' : ''}
    </div>`;
  }

  // ==================== PERSONALIZATION APPLY ====================
  function applySettings(settings) {
    if (!settings) return;
    state.settings = settings;
    const html = document.documentElement;
    let eff = settings.theme || 'dark';
    if (eff === 'system') eff = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    html.setAttribute('data-theme', eff);
    html.setAttribute('data-accent', settings.accent || 'blue');
    html.setAttribute('data-wallpaper', settings.wallpaper || 'tg-dots');
    html.setAttribute('data-bubble-style', settings.bubbleStyle || 'classic');
    html.style.setProperty('--msg-font-size', `${settings.fontSize || 15}px`);
    html.style.setProperty('--bubble-radius', `${settings.bubbleRadius || 18}px`);
    document.body.classList.toggle('compact', Boolean(settings.compactMode));
    document.body.classList.toggle('no-anim', settings.animationsEnabled === false);

    const ti = $('#quick-theme-icon');
    if (ti) ti.innerHTML = eff === 'dark' ? ico('sun', 19) : ico('moon', 19);
    const mti = $('#mobile-theme-ico');
    if (mti) mti.innerHTML = eff === 'dark' ? ico('sun', 18) : ico('moon', 18);
    $('#quick-lock-btn')?.classList.toggle('hidden', !settings.hasAppLockPin);
  }

  // ==================== REALTIME & PRESENCE ====================
  function setConnectionBanner(offline, text) {
    const b = $('#connection-banner');
    if (offline) { $('#connection-text').textContent = text || 'Нет подключения...'; b.classList.remove('hidden'); }
    else b.classList.add('hidden');
  }

  function connectRealtime() {
    if (appLocked || !state.user) return;
    realtimeReady = false;
    nextIncrementalPollAt = 0;
    const generation = ++realtimeConnectGeneration;
    const isCurrent = capturePrivateState();
    const current = () => isCurrent() && generation === realtimeConnectGeneration;
    if (typeof window.__cloudConnectRealtime === 'function') {
      const onStatus = (offline, text) => {
        if (!current()) return;
        realtimeReady = !offline && navigator.onLine;
        nextIncrementalPollAt = 0;
        setConnectionBanner(offline, text);
        // A failed subscription must not wait for the slower healthy cadence.
        if (offline) void pollNewChatMessages();
      };
      window.__cloudConnectRealtime((...args) => {
        if (current()) handleRealtimeEvent(...args);
      }, onStatus).catch(error => {
        if (current()) {
          onStatus(true, 'Не удалось подключиться к облаку...');
          console.warn('[Realtime] Ошибка подключения:', error?.message || error);
        }
      });
    }
  }

  window.addEventListener('offline', () => {
    realtimeReady = false;
    nextIncrementalPollAt = 0;
    setConnectionBanner(true, 'Нет интернет-соединения. Черновики сохранены локально.');
  });
  window.addEventListener('online', () => { setConnectionBanner(true, 'Сеть восстановлена...'); connectRealtime(); void pollLiveState(); void pollNewChatMessages(); });

  function getActivityText(chatId) {
    const map = state.activityMap.get(chatId);
    if (!map || map.size === 0) return null;
    const entries = Array.from(map.values());
    const voices = entries.filter((e) => e.action === 'voice');
    if (voices.length > 0) {
      return `${voices.map((e) => e.name.split(' ')[0]).join(', ')} записывает голосовое`;
    }
    return `${entries.map((e) => e.name.split(' ')[0]).join(', ')} печатает`;
  }

  function isViewingChat(chatId) {
    return Boolean(state.user && !appLocked && !state.searchMode && !$('#app-shell').inert && !document.hidden &&
      document.hasFocus() && state.activeSection === 'chats' &&
      Number(chatId) === Number(state.activeChatId) &&
      (!window.matchMedia('(max-width: 820px)').matches || $('#app-shell').classList.contains('in-mobile-chat')));
  }
  function isNearChatBottom() {
    const scroll = $('#messages-scroll');
    return Boolean(scroll && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 140);
  }

  function updateScrollBottomControl() {
    const sc = $('#messages-scroll'), button = $('#btn-scroll-bottom'), badge = $('#new-below-badge');
    if (!sc || !button || !badge) return;
    if (isNearChatBottom()) state.newBelowCount = 0;
    const count = state.searchMode ? 0 : state.newBelowCount;
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.classList.toggle('hidden', count === 0);
    button.classList.toggle('hidden', state.searchMode || (!count && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 260));
    button.setAttribute('aria-label', count ? 'К последним сообщениям, новых: ' + count : 'К последним сообщениям');
  }
  function applyIncomingBatch(chatId, messages) {
    // All incoming rows are merged once; event processing still updates
    // notifications and summaries individually.
    if (!messages.length) return;
    for (const message of messages) {
      message._isNew = true;
      handleRealtimeEvent('message:new', { chatId, message, deferRender: true, deferMerge: true });
    }
    state.messages = mergeMessageRows(state.messages, messages);
  }

  function applyMessageMutation(chatId, messageId, mutate) {
    let activeChanged = false;
    const apply = rows => {
      let changed = false;
      const next = rows.map(row => {
        if (String(row.id) !== String(messageId)) return row;
        const updated = mutate(row);
        if (updated !== row) changed = true;
        return updated;
      });
      return changed ? next : rows;
    };
    const cache = state.messageCache.get(Number(chatId));
    if (cache) cache.messages = apply(cache.messages);
    if (Number(chatId) === Number(state.activeChatId)) {
      const next = apply(state.messages);
      activeChanged = next !== state.messages;
      state.messages = next;
    }
    if (activeChanged) renderMessages(false);
  }

  function handleRealtimeEvent(event, payload) {
    if (!state.user || appLocked) return;
    switch (event) {
      case 'message:new': {
        const { chatId, message } = payload;
        const isFirstLiveDelivery = markLiveMessageHandled(message.id);
        const follow = isViewingChat(chatId) && isNearChatBottom();
        const chat = state.chats.find((c) => c.id === chatId);
        if (chat) {
          if (isNewerPreview(chat.lastMessage, message)) {
          chat.lastMessage = {
            id: message.id, senderId: message.senderId, senderName: message.sender?.displayName || '',
            content: message.content || (message.msgType === 'voice' ? 'Голосовое сообщение' : message.msgType === 'image' ? 'Фото' : message.msgType === 'poll' ? 'Опрос' : 'Файл'),
            msgType: message.msgType, createdAt: message.createdAt,
          };
          chat.updatedAt = message.createdAt;
          }
          if (isFirstLiveDelivery && !follow && message.senderId !== state.user.id) {
            chat.unreadCount = (chat.unreadCount || 0) + 1;
          }
          sortChats(); if (!payload.deferRender) { renderChatList(); updateNavBadges(); }
        } else {
          loadChats().catch(error => console.warn('[Live Sync]', error.message));
        }

        if (chatId === state.activeChatId && !state.searchMode) {
          const exists = state.messages.some(m => String(m.id) === String(message.id));
          // Realtime cannot identify which local send produced an identical text.
          // Only the POST response may acknowledge that send's exact temporary ID.
          if (!exists) {
            if (!follow && String(message.senderId) !== String(state.user.id)) state.newBelowCount++;
            message._isNew = true;
            if (!payload.deferMerge) state.messages = mergeMessageRows(state.messages, [message]);
            if (!payload.deferRender) renderMessages(follow);
          }
          if (!payload.deferRender && message.senderId !== state.user.id && follow) {
            markChatRead(chatId, message.id);
          }
        }

        const actMap = state.activityMap.get(chatId);
        if (actMap && actMap.has(message.senderId)) {
          clearTimeout(actMap.get(message.senderId).timer);
          actMap.delete(message.senderId);
          scheduleChatListRender();
          if (chatId === state.activeChatId) scheduleActiveHeaderRender();
        }

        if (isFirstLiveDelivery && message.senderId !== state.user.id && markMessageNotified(message.id)) {
          const isMention = state.user?.username && new RegExp(`@${state.user.username}\\b`, 'i').test(message.content || '');
          const shouldNotify = isMention || !chat || !chat.muted;
          if (shouldNotify) {
            if (state.settings?.soundEnabled !== false) playNotificationSound();
            const isWindowInactive = document.hidden || !document.hasFocus();
            const notViewingChat = !follow;
            if (!isWindowInactive && (notViewingChat || isMention)) {
              showInAppPush(chat, message, isMention);
            }
            if (isWindowInactive && 'Notification' in window && Notification.permission === 'granted' && state.settings?.desktopNotifications !== false) {
              const title = isMention
                ? `Вас упомянул(а) ${message.sender?.displayName || 'участник'}`
                : (chat?.title || message.sender?.displayName || 'Мессенджер Б');
              const body = (message.sender?.displayName && chat?.type !== 'dm' ? message.sender.displayName + ': ' : '') + (message.content || 'Новое вложение');
              sendRealtimeFallbackNotification(title, body, chatId);
            }
          }
        }
        break;
      }

      case 'message:updated': {
        applyMessageMutation(payload.chatId, payload.message.id, row =>
          reconcileSnapshotMessage(row, payload.message, state.reactionPending.has(String(row.id))));
        loadChats().catch(error => console.warn('[Live Sync]', error.message));
        break;
      }

      case 'message:deleted': {
        applyMessageMutation(payload.chatId, payload.messageId, row => row.deleted ? row : {
          ...row, deleted: true, content: '', attachment: null, poll: null, replyTo: null, forwardedFrom: null, reactions: [],
        });
        loadChats().catch(error => console.warn('[Live Sync]', error.message));
        break;
      }

      case 'message:reaction': {
        applyMessageMutation(payload.chatId, payload.messageId, row =>
          row.deleted || JSON.stringify(row.reactions || []) === JSON.stringify(payload.reactions || [])
            ? row : { ...row, reactions: payload.reactions || [] });
        break;
      }

      case 'chat:read': {
        const { chatId, userId, lastReadMessageId } = payload || {};
        if (!chatId || !lastReadMessageId || !state.user || userId === state.user.id) break;
        if (chatId === state.activeChatId) {
          let changed = false;
          for (const m of state.messages) {
            if (m.senderId === state.user.id && typeof m.id === 'number' && m.id <= lastReadMessageId && !m.isRead) {
              m.isRead = true;
              changed = true;
            }
          }
          if (changed) renderMessages(false);
        }
        const cached = state.messageCache.get(Number(chatId));
        if (cached) {
          for (const m of cached.messages) {
            if (m.senderId === state.user.id && typeof m.id === 'number' && m.id <= lastReadMessageId) {
              m.isRead = true;
            }
          }
        }
        break;
      }

      case 'chat:pinned_message': {
        const c = state.chats.find((x) => x.id === payload.chatId);
        if (c) c.pinnedMessage = payload.pinnedMessage;
        if (payload.chatId === state.activeChatId) renderPinnedBar();
        break;
      }

      case 'activity:update': {
        const chatId=Number(payload.chatId), userId=payload.userId, action=payload.action;
        if (!state.chats.some(chat=>Number(chat.id)===chatId) || !['typing','voice','stop'].includes(action) || !userId || userId===state.user.id) break;
        const known=state.activeChatMembers.find(user=>user.id===userId) || state.users.find(user=>user.id===userId);
        if (!known) break;
        const displayName=known.displayName||known.username||'Участник';
        let map = state.activityMap.get(chatId);
        if (!map) { map = new Map(); state.activityMap.set(chatId, map); }
        const existing = map.get(userId);
        if (existing) clearTimeout(existing.timer);
        const wasVisible = Boolean(existing);
        let changed = false;
        if (action === 'stop') {
          if (wasVisible) { map.delete(userId); changed = true; }
        } else {
          const sameVisibleState = existing && existing.name === displayName && existing.action === action;
          const timer = setTimeout(() => {
            const current = map.get(userId);
            if (!current || current.timer !== timer) return;
            map.delete(userId);
            scheduleChatListRender();
            if (chatId === state.activeChatId) scheduleActiveHeaderRender();
          }, Math.min(4200,Math.max(1,Number(payload.ttl)||4200)));
          map.set(userId, { name: displayName, action, timer });
          changed = !sameVisibleState;
        }
        if (changed) {
          scheduleChatListRender();
          if (chatId === state.activeChatId) scheduleActiveHeaderRender();
        }
        break;
      }

      case 'presence:sync': {
        const set = new Set(payload.onlineIds || []);
        const now = Date.now();
        let changed = false;
        const syncUser = (u) => {
          if (!u) return;
          const nextOnline = u.canSeeLastSeen !== false && set.has(u.id);
          if (u.isOnline !== nextOnline) {
            u.isOnline = nextOnline;
            if (!nextOnline && u.canSeeLastSeen !== false) u.lastSeen = now;
            changed = true;
          }
        };
        for (const u of state.users) syncUser(u);
        for (const f of state.friends) syncUser(f.user);
        for (const r of state.incomingRequests) syncUser(r.user);
        for (const r of state.outgoingRequests) syncUser(r.user);
        for (const m of state.activeChatMembers) syncUser(m);
        for (const c of state.chats) syncUser(c.otherUser);
        if (changed) {
          scheduleChatListRender();
          if (state.activeChatId) scheduleActiveHeaderRender();
          if (state.activeSection === 'widgets') { renderFriends(); renderClassmates(); }
          if ((state.user?.role === 'admin' || state.user?.role === 'teacher') && state.activeSection === 'admin') renderDedicatedAdminPanel();
        }
        break;
      }

      case 'presence:update': {
        const { userId, online, lastSeen } = payload;
        const seenAt = lastSeen || Date.now();
        let changed = false;
        const apply = (u) => {
          if (!u || u.id !== userId) return;
          const nextOnline = u.canSeeLastSeen !== false && Boolean(online);
          if (u.isOnline !== nextOnline) {
            u.isOnline = nextOnline;
            if (!nextOnline && u.canSeeLastSeen !== false) u.lastSeen = seenAt;
            changed = true;
          } else if (!nextOnline && u.canSeeLastSeen !== false && lastSeen && u.lastSeen !== lastSeen) {
            u.lastSeen = lastSeen;
          }
        };
        state.users.forEach(apply);
        state.friends.forEach((f) => apply(f.user));
        state.incomingRequests.forEach((r) => apply(r.user));
        state.outgoingRequests.forEach((r) => apply(r.user));
        state.activeChatMembers.forEach(apply);
        state.chats.forEach((c) => apply(c.otherUser));
        if (changed) {
          scheduleChatListRender();
          if (state.activeChatId) scheduleActiveHeaderRender();
          if (state.activeSection === 'widgets') { renderFriends(); renderClassmates(); }
        }
        break;
      }

      case 'friends:updated': {
        loadFriends().then(() => loadUsers()).catch(() => {});
        break;
      }

      case 'user:updated': { loadUsers(); loadChats(); break; }
      case 'schedule:updated': { loadSchedule().catch(()=>{}); break; }
      case 'homework:updated': { loadHomework().catch(()=>{}); break; }
    }
  }

  // ==================== DATA LOADING ====================
  function sortChats() {
    state.chats.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : (b.updatedAt || 0) - (a.updatedAt || 0)));
  }
  function replaceChatSummaries(chats) {
    state.chats = chats;
    const allowed = new Set(chats.map(chat => Number(chat.id)));
    for (const id of state.messageCache.keys()) if (!allowed.has(Number(id))) state.messageCache.delete(id);
    for (const id of state.chatMembersCache.keys()) if (!allowed.has(Number(id))) state.chatMembersCache.delete(id);
    for (const id of state.readReceipts.keys()) if (!allowed.has(Number(id))) state.readReceipts.delete(id);
    for (const [id,operation] of (state.textOperations || [])) if (!allowed.has(operation.chatId)) state.textOperations.delete(id);
    if (!state.activeChatId || allowed.has(Number(state.activeChatId))) return;
    // Membership may have been revoked while the chat was open.
    stopVoiceRecording(false);
    stopTypingActivity();
    ++state.chatOpenToken;
    ++messageLoadGeneration;
    state.activeChatId = null;
    state.activeChatMembers = [];
    state.messages = [];
    state.chatMessagesReady = false;
    state.syncCursor = null;
    state.newBelowCount = 0;
    state.hasMoreMessages = false;
    state.replyTo = null;
    state.editingMsg = null;
    state.searchMode = false;
    $('#message-input').value = '';
    $('#in-chat-search-input').value = '';
    $('#in-chat-search-bar').classList.add('hidden');
    $('#chat-active-container').classList.add('hidden');
    $('#chat-empty-state').classList.remove('hidden');
    $('#section-chats').classList.remove('mobile-chat-open');
    $('#app-shell').classList.remove('in-mobile-chat');
    closeModal();
    $('#lightbox').classList.add('hidden');
    $('#lightbox-img').removeAttribute('src');
    updateComposerContext();
    closeMentionPopover();
    renderMessages(false);
  }

  async function loadChats() {
    const generation = ++chatSummariesGeneration;
    const isCurrent = capturePrivateState();
    const data = await api('/api/chats');
    if (!isCurrent() || generation !== chatSummariesGeneration) return;
    replaceChatSummaries(data.chats || []);
    sortChats(); renderChatList(); updateNavBadges();
  }
  async function loadUsers() {
    const isCurrent = capturePrivateState();
    const data = await api('/api/users');
    if (!isCurrent()) return;
    state.users = data.users || [];
    renderClassmates();
    if (state.user?.role === 'admin' || state.user?.role === 'teacher') { renderAdminUsers(); renderDedicatedAdminPanel(); }
  }
  async function loadFriends() {
    const isCurrent = capturePrivateState();
    const data = await api('/api/friends');
    if (!isCurrent()) return;
    state.friends = data.friends || [];
    state.incomingRequests = data.incoming || [];
    state.outgoingRequests = data.outgoing || [];
    renderFriends();
    renderClassmates();
    if (state.lastFriendSearchUser) renderFriendSearchResult(state.lastFriendSearchUser);
    updateNavBadges();
  }
  let scheduleLoadGeneration=0, homeworkLoadGeneration=0;
  async function loadSchedule() {
    const generation=++scheduleLoadGeneration;
    const selectedClass=state.selectedAcademicClassId;
    const qs = state.user?.role === 'admin' && state.selectedAcademicClassId ? `?classId=${state.selectedAcademicClassId}` : '';
    const isCurrent = capturePrivateState();
    const data = await api(`/api/schedule${qs}`);
    if (!isCurrent() || generation!==scheduleLoadGeneration || selectedClass!==state.selectedAcademicClassId) return;
    state.schedule = data.items || [];
    renderSchedule();
  }
  function localDateIso(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function compareHomework(a, b) {
    const dueA = window.MBHomeworkDate?.getSortKey(a) || '9999-12-31';
    const dueB = window.MBHomeworkDate?.getSortKey(b) || '9999-12-31';
    return Number(Boolean(a.completed)) - Number(Boolean(b.completed))
      || dueA.localeCompare(dueB)
      || Number(b.priority === 'high') - Number(a.priority === 'high')
      || Number(a.id || 0) - Number(b.id || 0);
  }

  async function loadHomework() {
    const generation=++homeworkLoadGeneration;
    const selectedClass=state.selectedAcademicClassId;
    const qs = state.user?.role === 'admin' && state.selectedAcademicClassId ? `?classId=${state.selectedAcademicClassId}` : '';
    const isCurrent = capturePrivateState();
    const data = await api(`/api/homework${qs}`);
    if (!isCurrent() || generation!==homeworkLoadGeneration || selectedClass!==state.selectedAcademicClassId) return;
    state.homework = (data.items || []).slice().sort(compareHomework);
    renderHomework(); updateNavBadges();
  }
  async function refreshAllData() {
    const isCurrent=capturePrivateState();
    const results=await Promise.allSettled([loadChats(),loadUsers(),loadFriends(),loadSchedule(),loadHomework()]);
    if (!isCurrent()) return;
    if (results.some(result=>result.status==='rejected')) toast('Часть данных временно недоступна. Синхронизация продолжится автоматически.','info');
    if (state.activeChatId && !state.searchMode) await loadMessages(state.activeChatId).catch(()=>{});
  }

  // Supabase Realtime remains the primary path. This 4-second fallback repairs
  // missed Postgres Changes/Presence events without requiring a page reload.
  async function pollUsersSnapshot() {
    const isCurrent = capturePrivateState();
    const data = await api('/api/users');
    if (!isCurrent()) return;
    const nextUsers = data.users || [];
    const previousById = new Map(state.users.map((user) => [user.id, user]));
    const usersChanged = nextUsers.length !== state.users.length || nextUsers.some((user) => {
      const previous = previousById.get(user.id);
      return !previous
        || previous.displayName !== user.displayName
        || previous.role !== user.role
        || previous.classId !== user.classId
        || previous.isOnline !== user.isOnline
        || previous.lastSeen !== user.lastSeen;
    });

    state.users = nextUsers;
    const byId = new Map(nextUsers.map((user) => [user.id, user]));
    let presenceChanged = false;
    const copyPresence = (target) => {
      if (!target || !target.id) return;
      const fresh = byId.get(target.id);
      if (!fresh) return;
      const online = fresh.canSeeLastSeen !== false && Boolean(fresh.isOnline);
      const lastSeen = fresh.canSeeLastSeen !== false ? (fresh.lastSeen || null) : null;
      if (target.isOnline !== online || target.lastSeen !== lastSeen || target.canSeeLastSeen !== fresh.canSeeLastSeen) {
        target.isOnline = online;
        target.lastSeen = lastSeen;
        target.canSeeLastSeen = fresh.canSeeLastSeen;
        presenceChanged = true;
      }
    };
    state.friends.forEach((entry) => copyPresence(entry.user));
    state.incomingRequests.forEach((entry) => copyPresence(entry.user));
    state.outgoingRequests.forEach((entry) => copyPresence(entry.user));
    state.activeChatMembers.forEach(copyPresence);
    state.chats.forEach((chat) => copyPresence(chat.otherUser));

    if (usersChanged || presenceChanged) {
      renderClassmates();
      if (state.user.role === 'admin' || state.user.role === 'teacher') {
        renderAdminUsers();
        renderDedicatedAdminPanel();
      }
      if (state.activeSection === 'widgets') renderFriends();
      if (state.activeChatId) scheduleActiveHeaderRender();
    }
  }

  async function pollChatSummaries() {
    const previousIds = new Map(state.chats.map((chat) => [Number(chat.id), chat.lastMessage ? chat.lastMessage.id : null]));
    const generation = ++chatSummariesGeneration;
    const isCurrent = capturePrivateState();
    const data = await api('/api/chats');
    if (!isCurrent() || generation !== chatSummariesGeneration) return;
    replaceChatSummaries(data.chats || []);
    sortChats();

    for (const chat of state.chats) {
      const previousId = previousIds.get(Number(chat.id));
      const message = chat.lastMessage;
      if (!previousIds.has(Number(chat.id)) || !message || !message.id || String(previousId) === String(message.id)) continue;
      if (String(message.senderId) === String(state.user.id)) continue;
      if (isViewingChat(chat.id) && isNearChatBottom()) continue;
      const isMention = Boolean(state.user.username && new RegExp('@' + state.user.username + '\\b', 'i').test(message.content || ''));
      markLiveMessageHandled(message.id);
      if ((chat.muted && !isMention) || !markMessageNotified(message.id)) continue;

      if (state.settings.soundEnabled !== false) playNotificationSound();
      const senderName = message.senderName || (chat.type === 'dm' ? chat.title : 'Участник');
      const syntheticMessage = {
        id: message.id,
        senderId: message.senderId,
        sender: { displayName: senderName },
        content: message.content || (message.msgType === 'image' ? 'Фото' : message.msgType === 'voice' ? 'Голосовое сообщение' : 'Новое сообщение'),
      };
      if (!document.hidden && document.hasFocus()) {
        showInAppPush(chat, syntheticMessage, isMention);
      } else {
        const body = state.settings.hideNotifPreview ? 'Новое сообщение' : senderName + ': ' + syntheticMessage.content;
        sendRealtimeFallbackNotification(chat.title || senderName, body, chat.id);
      }
    }

    renderChatList();
    updateNavBadges();
  }

  function canPollActiveChat() {
    return Boolean(state.user && !appLocked && state.activeChatId && state.activeSection === 'chats' &&
      !state.searchMode && (!window.matchMedia('(max-width: 820px)').matches || $('#app-shell').classList.contains('in-mobile-chat')));
  }

  async function pollActiveChatChanges() {
    const chatId = Number(state.activeChatId);
    if (!canPollActiveChat()) return;
    const requestToken = state.chatOpenToken;
    const isCurrent = capturePrivateState();
    const generation = messageLoadGeneration;
    const scroll = $('#messages-scroll');
    const oldScrollTop = scroll ? scroll.scrollTop : 0;
    const nearBottom = scroll
      ? (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight) < 140
      : true;

    const data = await api('/api/chats/' + chatId + '/messages?limit=40');
    if (!isCurrent() || !canPollActiveChat() || generation !== messageLoadGeneration || Number(state.activeChatId) !== chatId || requestToken !== state.chatOpenToken) return;

    const incoming = data.messages || [];
    const knownIds = new Set(state.messages.map((message) => String(message.id)));
    const newMessages = incoming.filter((message) => !knownIds.has(String(message.id)));
    applyIncomingBatch(chatId, newMessages);

    let updated = false;
    const currentById = new Map(state.messages.map((message) => [String(message.id), message]));
    for (const fresh of incoming) {
      const current = currentById.get(String(fresh.id));
      if (!current || current.pending) continue;
      const repaired = reconcileSnapshotMessage(current, fresh, state.reactionPending.has(String(fresh.id)));
      if (repaired !== current) {
        Object.assign(current, repaired);
        updated = true;
      }
    }
    if (newMessages.length) { renderChatList(); updateNavBadges(); }
    if (updated || newMessages.length) {
      const follow = nearBottom && isViewingChat(chatId);
      renderMessages(follow);
      if (follow && newMessages.length) void markChatRead(chatId, newestServerId(state.messages));
    }

    if (scroll && !nearBottom && newMessages.length) scroll.scrollTop = oldScrollTop;
  }

  // Incremental fetch requests only new IDs, never the full message history.
  // Explicit recovery calls bypass the periodic cadence.
  async function pollNewChatMessages() {
    if (!canPollActiveChat() || !state.chatMessagesReady
      || liveMessageSyncInFlight || !navigator.onLine || document.visibilityState !== 'visible') return;

    const chatId = Number(state.activeChatId);
    const requestToken = state.chatOpenToken;
    const isCurrent = capturePrivateState();
    const generation = messageLoadGeneration;
    if (state.syncCursor === null) return;
    const highWaterId = state.syncCursor;

    liveMessageSyncInFlight = true;
    try {
      const data = await api('/api/chats/' + chatId + '/messages?after=' + highWaterId + '&limit=30');
      if (!isCurrent() || !canPollActiveChat() || generation !== messageLoadGeneration || Number(state.activeChatId) !== chatId || requestToken !== state.chatOpenToken) return;
      const incoming = data.messages || [];
      const follow = isViewingChat(chatId) && isNearChatBottom();
      const known = new Set(state.messages.map(item => String(item.id)));
      const unseen = incoming.filter(message => !known.has(String(message.id)));
      applyIncomingBatch(chatId, unseen);
      // Cursor advances only from this ordered, bounded incremental response.
      state.syncCursor = Math.max(highWaterId, newestServerId(incoming));
      if (unseen.length) {
        renderChatList(); updateNavBadges(); renderMessages(follow);
        if (follow) void markChatRead(chatId, newestServerId(state.messages));
      } else if (state.messageCache.has(chatId)) {
        state.messageCache.get(chatId).syncCursor = state.syncCursor;
      }
      if (!unseen.length && follow && state.syncCursor > highWaterId) void markChatRead(chatId,state.syncCursor);
      return incoming.length >= 30;
    } catch (error) {
      console.warn('[Live Sync] Не удалось получить новые сообщения:', error?.message || error);
    } finally {
      if (isCurrent()) liveMessageSyncInFlight = false;
    }
  }

  function incrementalPollDelay(ready) {
    return ready ? 4000 : 1000;
  }

  function pollIncrementalTick(now = performance.now()) {
    if (now < nextIncrementalPollAt || !canPollActiveChat() || !state.chatMessagesReady ||
        state.syncCursor === null || liveMessageSyncInFlight || !navigator.onLine ||
        document.visibilityState !== 'visible') return;
    const isCurrent = capturePrivateState();
    const token = state.chatOpenToken;
    const generation = realtimeConnectGeneration;
    nextIncrementalPollAt = now + incrementalPollDelay(realtimeReady);
    return pollNewChatMessages().then(fullPage => {
      // Drain a backlog at the fast cadence, even while the socket is healthy.
      if (fullPage && isCurrent() && token === state.chatOpenToken && generation === realtimeConnectGeneration) {
        nextIncrementalPollAt = Math.min(nextIncrementalPollAt, performance.now() + 1000);
      }
    });
  }

  async function pollLiveState() {
    if (!state.user || appLocked || liveSyncInFlight || !navigator.onLine || document.visibilityState !== 'visible') return;
    liveSyncInFlight = true;
    const isCurrent = capturePrivateState();
    try {
      const tasks = [pollUsersSnapshot(), pollChatSummaries()];
      if (canPollActiveChat()) tasks.push(pollActiveChatChanges());
      if (state.activeSection === 'widgets') tasks.push(loadFriends());
      if (state.activeSection === 'schedule') tasks.push(loadSchedule());
      if (state.activeSection === 'homework') tasks.push(loadHomework());
      await Promise.allSettled(tasks);
      if (isCurrent() && isViewingChat(state.activeChatId) && isNearChatBottom()) {
        void markChatRead(state.activeChatId,newestServerId(state.messages));
      }
    } finally {
      if (isCurrent()) liveSyncInFlight = false;
    }
  }

  function startLiveSync() {
    if (liveSyncTimer) clearInterval(liveSyncTimer);
    if (liveMessageSyncTimer) clearInterval(liveMessageSyncTimer);
    nextIncrementalPollAt = 0;
    liveSyncTimer = setInterval(pollLiveState, 4000);
    liveMessageSyncTimer = setInterval(pollIncrementalTick, 1000);
    pollLiveState();
    pollNewChatMessages();
  }

  function stopLiveSync() {
    if (liveSyncTimer) clearInterval(liveSyncTimer);
    if (liveMessageSyncTimer) clearInterval(liveMessageSyncTimer);
    liveSyncTimer = null;
    liveMessageSyncTimer = null;
    liveSyncInFlight = false;
    liveMessageSyncInFlight = false;
    realtimeReady = false;
    nextIncrementalPollAt = 0;
    ++realtimeConnectGeneration;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      pollLiveState();
      pollNewChatMessages();
    }
  });


  function updateNavBadges() {
    let chatUnread = 0, annUnread = 0;
    for (const c of state.chats) {
      if (c.type === 'announcements' || c.type === 'school_announcements') annUnread += c.unreadCount || 0;
      else chatUnread += c.unreadCount || 0;
    }
    const total = chatUnread + annUnread;
    document.title = total > 0 ? `(${total}) Мессенджер Б` : 'Мессенджер Б — Учебный мессенджер';
    const setB = (sel, val) => {
      const el = $(sel);
      if (!el) return;
      el.textContent = val > 99 ? '99+' : String(val);
      el.classList.toggle('hidden', val === 0);
    };
    setB('#badge-chats', chatUnread); setB('#mbadge-chats', chatUnread);
    setB('#badge-announcements', annUnread); setB('#mbadge-ann', annUnread);
    const activeHw = state.homework.filter((h) => !h.completed).length;
    setB('#badge-homework', activeHw); setB('#mbadge-hw', activeHw);
    setB('#badge-friends', state.incomingRequests.length); setB('#mbadge-friends', state.incomingRequests.length);
  }

  // ==================== CHATS & ACTIVE CHAT ====================
  function renderChatList() {
    const searchInput = $('#chat-search-input');
    const q = (searchInput.value || '').trim().toLowerCase();
    $('#chat-search-clear')?.classList.toggle('hidden', !searchInput.value);
    const list = $('#chat-list');
    const filtered = state.chats.filter((c) => {
      if (state.activeFolder === 'dm' && c.type !== 'dm' && c.type !== 'saved') return false;
      if (state.activeFolder === 'group' && !['group', 'class', 'announcements', 'school_announcements'].includes(c.type)) return false;
      if (state.activeFolder === 'unread' && !(c.unreadCount > 0)) return false;
      if (q && !c.title.toLowerCase().includes(q)) return false;
      return true;
    });

    if (filtered.length === 0) {
      const empty = q ? 'Ничего не найдено' : 'Здесь пока нет чатов';
      updateChatListHtml(list, `<div class="chat-list-empty"><span>${ico('chats',24)}</span><strong>${empty}</strong><small>${q ? 'Попробуйте другой запрос.' : 'Выберите другую папку или создайте чат.'}</small></div>`);
      return;
    }

    const markup = filtered.map((c) => {
      const act = getActivityText(c.id);
      const draft = state.drafts[c.id];
      let previewHtml = '<span class="muted">Нет сообщений</span>';
      let previewCls = '';
      if (act) {
        previewHtml = `${escapeHtml(act)}...`;
        previewCls = 'activity';
      } else if (draft && c.id !== state.activeChatId) {
        previewHtml = `<span class="draft-prefix">Черновик:</span> ${escapeHtml(draft)}`;
      } else if (c.lastMessage) {
        previewHtml = escapeHtml(c.lastMessage.content);
      }
      const avatarEntity = c.type === 'dm' && c.otherUser ? c.otherUser : { type: c.type, title: c.title, avatarColor: c.avatarColor, avatarUrl: c.avatarUrl };
      return `<button type="button" class="chat-item ${c.id === state.activeChatId ? 'active' : ''}${c.unreadCount > 0 ? ' has-unread' : ''}" data-chat-id="${Number(c.id)}" aria-current="${c.id === state.activeChatId ? 'true' : 'false'}">
        ${renderAvatarHtml(avatarEntity).replace(/^<div /, '<span ').replace(/<\/div>$/, '</span>')}
        <span class="chat-item-body">
          <span class="chat-item-top">
            <span class="chat-item-title">${c.pinned ? ico('pin', 13) : ''}${escapeHtml(c.title)}${c.muted ? ico('bellOff', 13) : ''}</span>
            <span class="chat-item-time">${formatChatTime(c.lastMessage?.createdAt || c.updatedAt)}</span>
          </span>
          <span class="chat-item-bottom">
            <span class="chat-item-preview ${previewCls}">${previewHtml}</span>
            ${c.unreadCount > 0 ? `<span class="unread-pill ${c.muted ? 'muted-pill' : ''}">${c.unreadCount}</span>` : ''}
          </span>
        </span>
      </button>`;
    }).join('');
    updateChatListHtml(list, markup);
  }

  // Compare generated markup; browsers normalize SVG in innerHTML.
  const chatListMarkup = new WeakMap();
  function updateChatListHtml(list, markup) {
    if (chatListMarkup.get(list) === markup) return;
    const focusedId = document.activeElement?.closest?.('[data-chat-id]')?.dataset.chatId;
    const restoreFocus = list.contains(document.activeElement) && /^\d+$/.test(focusedId || '');
    list.innerHTML = markup;
    chatListMarkup.set(list, markup);
    if (restoreFocus) list.querySelector('[data-chat-id="' + focusedId + '"]')?.focus({ preventScroll: true });
  }

  let chatListRenderQueued = false;
  let activeHeaderRenderQueued = false;
  function scheduleChatListRender() {
    if (chatListRenderQueued) return;
    chatListRenderQueued = true;
    requestAnimationFrame(() => {
      chatListRenderQueued = false;
      renderChatList();
    });
  }
  function scheduleActiveHeaderRender() {
    if (activeHeaderRenderQueued) return;
    activeHeaderRenderQueued = true;
    requestAnimationFrame(() => {
      activeHeaderRenderQueued = false;
      if (state.activeChatId) renderActiveChatHeader();
    });
  }

  function saveCurrentDraft() {
    if (!state.activeChatId || !state.user || appLocked || state.editingMsg) return;
    const t = $('#message-input').value.trim();
    if (t) state.drafts[state.activeChatId] = t;
    else delete state.drafts[state.activeChatId];
    saveDrafts();
  }

  function renderMessagesLoading() {
    const list = $('#messages-list');
    list.innerHTML = `
      <div class="message-skeleton message-skeleton-in"><i></i><i></i></div>
      <div class="message-skeleton message-skeleton-out"><i></i><i></i></div>
      <div class="message-skeleton message-skeleton-in short"><i></i><i></i></div>`;
    $('#load-older-wrap').classList.add('hidden');
  }

  async function openChat(chatId) {
    if (appLocked || !state.user || !Number.isSafeInteger(Number(chatId)) || Number(chatId) <= 0 || !state.chats.some(c => Number(c.id) === Number(chatId))) return;
    saveCurrentDraft();
    stopVoiceRecording(false);
    stopTypingActivity();
    const token = ++state.chatOpenToken;
    try { navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_CHAT_NOTIFICATION', chatId: String(chatId) }); } catch {}
    state.activeChatId = Number(chatId);
    state.chatMessagesReady = false;
    state.loadingOlder = false;
    state.newBelowCount = 0;
    state.replyTo = null; state.editingMsg = null; state.searchMode = false;
    $('#in-chat-search-bar').classList.add('hidden');
    $('#emoji-picker').classList.add('hidden');
    closeMentionPopover();
    updateComposerContext();

    const input = $('#message-input');
    input.value = state.drafts[chatId] || '';
    autoResizeTextarea(input); toggleSendVoiceButton();
    renderAttachmentStatus();

    $('#chat-empty-state').classList.add('hidden');
    $('#chat-active-container').classList.remove('hidden');
    $('#section-chats').classList.add('mobile-chat-open');
    $('#app-shell').classList.add('in-mobile-chat');
    ensureMobileChatHistory(chatId);

    const cachedMessages = state.messageCache.get(Number(chatId));
    state.messages = cachedMessages ? cachedMessages.messages.slice() : [];
    state.syncCursor = cachedMessages?.syncCursor ?? null;
    state.hasMoreMessages = cachedMessages ? cachedMessages.hasMore : false;
    const cachedMembers = state.chatMembersCache.get(Number(chatId));
    state.activeChatMembers = cachedMembers ? cachedMembers.slice() : [];

    renderChatList(); renderActiveChatHeader(); renderPinnedBar(); updateComposerPermissions();
    if (cachedMessages) {
      state.chatMessagesReady = state.syncCursor !== null;
      renderMessages(true);
    } else renderMessagesLoading();
    // Avoid opening the mobile keyboard just because a chat was selected.
    if (window.matchMedia('(min-width: 821px)').matches) input.focus();

    const [_, chatInfo] = await Promise.all([
      loadMessages(Number(chatId), { requestToken: token }).catch((err) => {
        if (token === state.chatOpenToken) {
          if (!cachedMessages) $('#messages-list').innerHTML = `<div class="empty-state"><h3>Не удалось загрузить чат</h3><p class="muted small">Проверьте соединение и откройте чат ещё раз.</p></div>`;
          toast(err.message || 'Не удалось загрузить сообщения', 'error');
        }
      }),
      api(`/api/chats/${chatId}/members`).catch(() => ({ members: [] })),
    ]);
    if (token !== state.chatOpenToken || state.activeChatId !== Number(chatId)) return;
    state.activeChatMembers = chatInfo.members || [];
    state.chatMembersCache.set(Number(chatId), state.activeChatMembers.slice());
    while (state.chatMembersCache.size > 12) state.chatMembersCache.delete(state.chatMembersCache.keys().next().value);
    renderActiveChatHeader();

    const last = state.messages[state.messages.length - 1];
    if (last && typeof last.id === 'number') markChatRead(Number(chatId), last.id);
  }

  function getActiveChat() { return state.chats.find((c) => c.id === state.activeChatId) || null; }

  function renderActiveChatHeader() {
    const chat = getActiveChat();
    if (!chat) return;
    const avatarEntity = chat.type === 'dm' && chat.otherUser ? chat.otherUser : { type: chat.type, title: chat.title, avatarColor: chat.avatarColor, avatarUrl: chat.avatarUrl };
    $('#active-chat-avatar').outerHTML = renderAvatarHtml(avatarEntity).replace('<div class="avatar', '<div id="active-chat-avatar" class="avatar');
    $('#active-chat-title').textContent = chat.title;

    const badge = $('#active-chat-badge');
    if (chat.type === 'school_announcements') { badge.textContent = 'Общие объявления'; badge.classList.remove('hidden'); }
    else if (chat.type === 'announcements') { badge.textContent = 'Объявления класса'; badge.classList.remove('hidden'); }
    else if (chat.type === 'dm' && chat.otherUser && chat.otherUser.role !== 'student') { badge.textContent = ROLE_SHORT[chat.otherUser.role] || ''; badge.classList.remove('hidden'); }
    else badge.classList.add('hidden');

    const sub = $('#active-chat-subtitle');
    const actText = getActivityText(chat.id);
    sub.classList.remove('typing', 'online');
    if (actText) {
      sub.innerHTML = `${escapeHtml(actText)} <span class="typing-dots"><i></i><i></i><i></i></span>`;
      sub.classList.add('typing');
    } else if (chat.type === 'dm' && chat.otherUser) {
      sub.textContent = formatLastSeen(chat.otherUser.lastSeen, chat.otherUser.isOnline);
      if (chat.otherUser.isOnline) sub.classList.add('online');
    } else if (chat.type === 'saved') {
      sub.textContent = 'Личное облако заметок и файлов';
    } else {
      const onlineMembers = state.activeChatMembers.filter((m) => m.isOnline).length;
      sub.textContent = onlineMembers > 0 ? `${chat.memberCount} участн. • ${onlineMembers} в сети` : `${chat.memberCount} участн.`;
    }
    $('#btn-chat-mute').innerHTML = chat.muted ? ico('bellOff', 19) : ico('bell', 19);
  }

  function renderPinnedBar() {
    const chat = getActiveChat();
    const bar = $('#pinned-bar');
    if (!chat || !chat.pinnedMessage) { bar.classList.add('hidden'); return; }
    $('#pinned-bar-text').textContent = `${chat.pinnedMessage.senderName}: ${chat.pinnedMessage.content}`;
    bar.classList.remove('hidden');
  }

  function updateComposerPermissions() {
    const chat = getActiveChat();
    if (!chat) return;
    const readOnly = chat.canPost === false;
    const bar = $('#composer-readonly-bar');
    if (readOnly) {
      bar.textContent = chat.type === 'school_announcements'
        ? 'Писать в «Общие объявления» может только администратор. Вы можете ставить реакции.'
        : 'Писать в «Объявления класса» могут классный руководитель, староста или администратор.';
    }
    bar.classList.toggle('hidden', !readOnly);
    $('#composer-wrap').classList.toggle('hidden', readOnly);
  }

  async function markChatRead(chatId, messageId) {
    chatId = Number(chatId); messageId = serverMessageId(messageId);
    if (Number(state.activeChatId) === chatId && Number.isSafeInteger(state.syncCursor)) messageId = Math.min(messageId,state.syncCursor);
    if (!messageId || !isViewingChat(chatId) || !isNearChatBottom() || !navigator.onLine) return;
    const chat = state.chats.find(row => Number(row.id) === chatId);
    if (!chat) return;
    let receipt = state.readReceipts.get(chatId);
    if (!receipt) { receipt = { acked:0,desired:0,running:false }; state.readReceipts.set(chatId,receipt); }
    receipt.desired = Math.max(receipt.desired,messageId);
    if (receipt.desired <= receipt.acked) {
      const latestId = serverMessageId(chat.lastMessage?.id);
      if (latestId && latestId <= receipt.acked && chat.unreadCount) { chat.unreadCount=0; renderChatList(); updateNavBadges(); }
      return;
    }
    if (receipt.running) return;
    const isCurrent = capturePrivateState();
    const valid = () => isCurrent() && state.readReceipts.get(chatId) === receipt;
    receipt.running = true;
    try {
      while (valid() && receipt.desired > receipt.acked && isViewingChat(chatId) && isNearChatBottom() && navigator.onLine) {
        const target = receipt.desired;
        await api('/api/chats/' + chatId + '/read',{method:'POST',body:{messageId:target}});
        if (!valid()) return;
        receipt.acked = target;
        const latest = state.chats.find(row => Number(row.id) === chatId);
        if (latest && serverMessageId(latest.lastMessage?.id) > 0 && serverMessageId(latest.lastMessage?.id) <= target && latest.unreadCount) {
          latest.unreadCount = 0; renderChatList(); updateNavBadges();
        }
      }
    } catch {
      // Retain desired watermark for the next visible poll; no busy retry loop.
    } finally { if (valid()) receipt.running = false; }
  }

  window.addEventListener('focus', () => {
    if (isViewingChat(state.activeChatId) && state.messages.length > 0) {
      void markChatRead(state.activeChatId,newestServerId(state.messages));
    }
  });

  async function loadMessages(chatId, { before = null, q = '', requestToken = state.chatOpenToken } = {}) {
    const generation = before ? messageLoadGeneration : ++messageLoadGeneration;
    const isCurrent = capturePrivateState();
    const params = new URLSearchParams({ limit: '40' });
    if (before) params.set('before', String(before));
    if (q) params.set('q', q);
    const data = await api(`/api/chats/${chatId}/messages?${params.toString()}`);
    if (!isCurrent() || Number(chatId) !== Number(state.activeChatId) || requestToken !== state.chatOpenToken || generation !== messageLoadGeneration || Boolean(q) !== state.searchMode) return;
    if (before) {
      const sc = $('#messages-scroll'), prevH = sc.scrollHeight, prevTop = sc.scrollTop;
      state.messages = mergeMessageRows(data.messages || [], state.messages);
      state.hasMoreMessages = data.hasMore;
      renderMessages(false);
      sc.scrollTop = prevTop + sc.scrollHeight - prevH;
    } else {
      const rows = data.messages || [];
      if (q) {
        state.messages = rows;
        state.hasMoreMessages = false;
      } else {
        const cache = state.messageCache?.get(Number(chatId));
        const retained = cache?.messages || [];
        state.messages = mergeHistorySnapshot(retained, rows, state.reactionPending);
        // Only a first successful history snapshot initializes the cursor.
        // Realtime and latest-page repair may be ahead of it, but never advance it.
        state.syncCursor = cache?.syncCursor ?? state.syncCursor ?? newestServerId(rows);
        state.hasMoreMessages = Boolean(cache?.messages?.length > rows.length ? cache.hasMore : data.hasMore);
      }
      state.chatMessagesReady = true;
      renderMessages(true);
      pollNewChatMessages();
    }
  }

  const messageNodeMarkup = new WeakMap();
  function patchMessageNodes(list, parts) {
    const old = new Map(Array.from(list.children).filter(node => node.dataset.renderKey).map(node => [node.dataset.renderKey, node]));
    const retained = new Set();
    let cursor = list.firstElementChild;
    for (const part of parts) {
      let node = old.get(part.key);
      if (!node || messageNodeMarkup.get(node) !== part.html) {
        const template = document.createElement('template');
        template.innerHTML = part.html.trim();
        const replacement = template.content.firstElementChild;
        replacement.dataset.renderKey = part.key;
        messageNodeMarkup.set(replacement, part.html);
        if (!node && part.animate) replacement.classList.add('new-anim');
        if (node) {
          if (cursor === node) cursor = replacement;
          node.replaceWith(replacement);
        }
        node = replacement;
      }
      if (node !== cursor) list.insertBefore(node, cursor);
      retained.add(node);
      cursor = node.nextElementSibling;
    }
    for (const node of Array.from(list.children)) if (!retained.has(node)) node.remove();
  }
  function renderMessages(scrollToBottom) {
    const list = $('#messages-list'), chat = getActiveChat();
    if (!state.searchMode && state.activeChatId && state.messageCache instanceof Map) {
      // Unconfirmed sends survive history refresh and bounded chat-cache eviction,
      // but never leave the currently authenticated in-memory session.
      const operations=[...(state.textOperations?.values()||[])].filter(op=>op.chatId===Number(state.activeChatId));
      if (operations.length) state.messages=mergeMessageRows(state.messages,operations.map(op=>op.row));
      state.messageCache.set(state.activeChatId, { messages: state.messages.slice(), hasMore: Boolean(state.hasMoreMessages), syncCursor: state.syncCursor });
      while (state.messageCache.size > 12) state.messageCache.delete(state.messageCache.keys().next().value);
    }
    $('#load-older-wrap').classList.toggle('hidden', !state.hasMoreMessages || state.searchMode);

    if (state.messages.length === 0) {
      if (state.activeAudio) { state.activeAudio.audio.pause(); state.activeAudio = null; }
      list.innerHTML = `<div class="empty-state">
        <div class="empty-icon-circle">${chat?.type === 'announcements' || chat?.type === 'school_announcements' ? ico('megaphone', 30) : ico('chats', 30)}</div>
        <h3>${state.searchMode ? 'Ничего не найдено' : 'Пока нет сообщений'}</h3>
        <p class="muted small">${state.searchMode ? 'Попробуйте другой запрос.' : 'Напишите первое сообщение — история сохранится.'}</p>
      </div>`;
      updateScrollBottomControl();
      return;
    }

    let lastDateStr = '';
    const htmlParts = [];
    const groupPositions = window.MBMessageGrouping?.positions(state.messages) || state.messages.map(() => 'single');
    for (let messageIndex = 0; messageIndex < state.messages.length; messageIndex += 1) {
      const m = state.messages[messageIndex];
      const ds = new Date(m.createdAt).toDateString();
      if (ds !== lastDateStr) { lastDateStr = ds; htmlParts.push({ key: 'date:' + ds, html: `<div class="date-divider">${escapeHtml(formatDateDivider(m.createdAt))}</div>` }); }

      const isOut = String(m.senderId) === String(state.user.id);
      const groupPosition = groupPositions[messageIndex] || 'single';
      const isGroupStart = groupPosition === 'start' || groupPosition === 'single';
      const isGroupEnd = groupPosition === 'end' || groupPosition === 'single';
      const isMultiUserChat = Boolean(chat && chat.type !== 'dm' && chat.type !== 'saved');
      const showSender = !isOut && isMultiUserChat && isGroupStart && m.sender;

      let bodyHtml = '';
      if (m.deleted) {
        bodyHtml = '<span>Сообщение удалено</span>';
      } else {
        if (m.forwardedFrom) bodyHtml += `<div class="msg-forwarded">${ico('forward', 13)} Переслано от ${escapeHtml(m.forwardedFrom)}</div>`;
        if (m.replyTo) {
          bodyHtml += `<div class="msg-reply-box" data-jump-msg="${m.replyTo.id}">
            <div class="msg-reply-sender">${escapeHtml(m.replyTo.senderName)}</div>
            <div class="msg-reply-text">${escapeHtml(m.replyTo.content)}</div>
          </div>`;
        }
        if (m.attachment && !m.attachment.url) {
          bodyHtml += `<button class="msg-file-card attachment-retry" type="button" data-refresh-attachment="${m.id}"><span class="msg-file-icon">${ico('file',22)}</span><div><div class="msg-file-name">${escapeHtml(m.attachment.name)}</div><div class="msg-file-size">Получить временную ссылку</div></div></button>`;
        } else if (m.msgType === 'image' && m.attachment) {
          bodyHtml += `<img class="msg-image" loading="lazy" decoding="async" src="${escapeHtml(m.attachment.url)}" alt="${escapeHtml(m.attachment.name)}" data-lightbox="${escapeHtml(m.attachment.url)}" />`;
        } else if (m.msgType === 'voice' && m.attachment) {
          bodyHtml += `<div class="voice-player" data-voice-url="${escapeHtml(m.attachment.url)}" data-duration="${m.voiceDuration || 0}">
            <button type="button" class="voice-play-btn">${ico('play', 14)}</button>
            <div class="voice-track-wrap">
              <div class="voice-progress"><div class="voice-progress-fill"></div></div>
              <div class="voice-meta"><span class="voice-time">${formatSeconds(m.voiceDuration)}</span><button type="button" class="voice-speed-btn">1x</button></div>
            </div>
          </div>`;
        } else if (m.msgType === 'file' && m.attachment && /^video\//i.test(m.attachment.mimeType || '')) {
          bodyHtml += `<video class="msg-video" controls playsinline preload="metadata"><source src="${escapeHtml(m.attachment.url)}" type="${escapeHtml(m.attachment.mimeType)}" />Ваш браузер не поддерживает воспроизведение видео.</video>`;
        } else if (m.msgType === 'file' && m.attachment) {
          bodyHtml += `<a class="msg-file-card" href="${escapeHtml(withDownloadParam(m.attachment.url))}" data-refresh-attachment="${m.id}" download="${escapeHtml(m.attachment.name)}">
            <span class="msg-file-icon">${ico('file', 22)}</span>
            <div><div class="msg-file-name">${escapeHtml(m.attachment.name)}</div><div class="msg-file-size">${formatBytes(m.attachment.size)}</div></div>
          </a>`;
        } else if (m.msgType === 'poll' && m.poll) {
          const total = Math.max(1, m.poll.totalVoters);
          bodyHtml += `<div class="poll-card">
            <div class="poll-question">${ico('poll', 16)} ${escapeHtml(m.poll.question)}</div>
            ${m.poll.options.map((o) => {
              const pct = m.poll.totalVoters > 0 ? Math.round((o.votes / total) * 100) : 0;
              const voted = m.poll.myVotes.includes(o.index);
              return `<button type="button" class="poll-option ${voted ? 'voted' : ''}" data-poll-id="${m.poll.id}" data-opt-index="${o.index}">
                <div class="poll-fill" style="width:${pct}%"></div>
                <span class="poll-opt-text">${voted ? '✓ ' : ''}${escapeHtml(o.text)}</span>
                <span class="poll-opt-pct">${o.votes} (${pct}%)</span>
              </button>`;
            }).join('')}
            <div class="poll-footer">${m.poll.isAnonymous ? 'Анонимный опрос' : 'Открытый опрос'} • Проголосовали: ${m.poll.totalVoters}</div>
          </div>`;
        }

        if (m.content && (m.msgType !== 'poll' || !m.poll)) {
          const big = isBigEmojiOnly(m.content);
          bodyHtml += `<div class="msg-text ${big ? 'big-emoji-text' : ''}">${formatMessageHtml(m.content)}</div>`;
        }
      }

      const reactionsHtml = (!m.deleted && m.reactions && m.reactions.length > 0)
        ? `<div class="msg-reactions">${m.reactions.map((r) =>
            `<button type="button" class="reaction-chip ${r.reactedByMe ? 'mine' : ''} ${r._pop ? 'pop' : ''}" data-react-msg="${m.id}" data-react-emoji="${escapeHtml(r.emoji)}">${escapeHtml(r.emoji)} ${r.count}</button>`
          ).join('')}</div>` : '';

      if (m.pending && m.sendUnconfirmed) {
        bodyHtml += `<div class="send-unconfirmed" role="status"><span>Отправка не подтверждена</span><div class="send-unconfirmed-actions">${m.sendRetryable ? `<button type="button" data-retry-send="${escapeHtml(m.id)}">Повторить</button>` : ''}<button type="button" data-dismiss-send="${escapeHtml(m.id)}">Скрыть</button></div><small>Сообщение могло сохраниться. Скрытие не удаляет его на сервере.</small></div>`;
      }
      const checksHtml = isOut && !m.deleted
        ? `<span class="msg-checks">${m.pending ? ico('clock', 12) : (m.isRead ? ico('checkDouble', 14) : ico('check', 14))}</span>` : '';

      const animate = Boolean(m._isNew);
      const rowCls = `msg-row ${isOut ? 'out' : 'in'} group-${groupPosition} ${m.pending ? 'pending' : ''}`;
      m._isNew = false;
      const avatarSlot = !isOut && isMultiUserChat
        ? (isGroupEnd ? renderAvatarHtml(m.sender, 'avatar-sm') : '<span class="msg-avatar-spacer" aria-hidden="true"></span>')
        : '';
      const metaVisibilityClass = isGroupEnd || m.pending ? '' : 'group-meta-hidden';

      htmlParts.push({ key: 'msg:' + m.id, animate, html: `
        <div class="${rowCls}" data-msg-id="${m.id}" data-sender-id="${escapeHtml(m.senderId || '')}">
          ${avatarSlot}
          <div class="msg-bubble ${m.deleted ? 'deleted' : ''}">
            ${showSender ? `<div class="msg-sender" style="color:${safeAvatarColor(m.sender.avatarColor)}">${escapeHtml(m.sender.displayName)} ${escapeHtml(m.sender.statusEmoji || '')}${m.sender.role && m.sender.role !== 'student' ? `<span class="role-badge">${escapeHtml(ROLE_SHORT[m.sender.role] || '')}</span>` : ''}</div>` : ''}
            ${bodyHtml}
            ${reactionsHtml}
            <div class="msg-meta ${metaVisibilityClass}">${m.editedAt && !m.deleted ? '<span>изм.</span>' : ''}<span>${formatTime(m.createdAt)}</span>${checksHtml}</div>
          </div>
          ${!m.deleted && !m.pending ? `<div class="msg-hover-actions">
            <button type="button" class="icon-btn small" data-quick-reply="${m.id}" title="Ответить">${ico('reply', 15)}</button>
            <button type="button" class="icon-btn small" data-open-ctx="${m.id}" title="Ещё">${ico('more', 15)}</button>
          </div>` : ''}
        </div>
      ` });
    }

    patchMessageNodes(list, htmlParts);
    if (state.activeAudio && !state.activeAudio.playerEl.isConnected) { state.activeAudio.audio.pause(); state.activeAudio = null; }
    if (scrollToBottom) {
      const sc = $('#messages-scroll');
      sc.scrollTop = sc.scrollHeight;
    }
    updateScrollBottomControl();
  }

  function jumpToMessage(msgId) {
    const row = document.querySelector(`.msg-row[data-msg-id="${msgId}"]`);
    if (!row) { toast('Сообщение выше в истории — нажмите «Загрузить ранние сообщения»'); return; }
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const b = row.querySelector('.msg-bubble');
    if (b) { b.classList.add('highlight'); setTimeout(() => b.classList.remove('highlight'), 1500); }
  }

  // ==================== 0ms OPTIMISTIC SEND & REACTIONS ====================
  function autoResizeTextarea(el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 130)}px`; }
  function toggleSendVoiceButton() {
    const has = $('#message-input').value.trim().length > 0;
    $('#btn-send-msg').classList.toggle('hidden', !has);
    $('#btn-voice-record').classList.toggle('hidden', has || Boolean(state.editingMsg));
  }

  function updateComposerContext() {
    const bar = $('#composer-context-bar');
    if (state.editingMsg) {
      $('#composer-context-title').textContent = 'Редактирование сообщения';
      $('#composer-context-text').textContent = state.editingMsg.content;
      bar.classList.remove('hidden');
    } else if (state.replyTo) {
      const name = state.replyTo.sender?.displayName || (state.replyTo.sender?.username ? '@' + state.replyTo.sender.username : 'Участник');
      $('#composer-context-title').textContent = `Ответ для ${name}`;
      $('#composer-context-text').textContent = state.replyTo.content || 'Вложение';
      bar.classList.remove('hidden');
    } else {
      bar.classList.add('hidden');
    }
  }

  let typingStopTimer = null;
  let lastTypingSent = 0;
  function broadcastActivity(action, chatId = state.activeChatId) {
    if (!state.user || appLocked || state.settings?.showTyping === false || !chatId) return;
    if (typeof window.__cloudSendActivity === 'function') {
      window.__cloudSendActivity(chatId, action);
    }
  }
  function stopTypingActivity() {
    if (typingStopTimer) { clearTimeout(typingStopTimer); broadcastActivity('stop'); }
    typingStopTimer = null;
    lastTypingSent = 0;
  }
  function notifyTyping() {
    if (!state.activeChatId || appLocked) return;
    const chatId = state.activeChatId;
    const isCurrent = capturePrivateState();
    const now = Date.now();
    if (now - lastTypingSent > 1800) {
      lastTypingSent = now;
      broadcastActivity('typing');
    }
    clearTimeout(typingStopTimer);
    typingStopTimer = setTimeout(() => { typingStopTimer = null; if (isCurrent()) broadcastActivity('stop', chatId); }, 2400);
  }

  function textOperationAllowed(operation) {
    return operation.isCurrent() && !logoutPending && state.textOperations.get(operation.row.id)===operation &&
      state.chats.some(chat=>Number(chat.id)===operation.chatId);
  }
  function updateTextOperationRow(operation,confirmed=null) {
    const {chatId,row}=operation;
    const update=rows=>confirmed ? acknowledgeMessage(rows,row.id,confirmed) :
      state.textOperations.has(row.id) ? mergeMessageRows(rows,[row]) : rows.filter(item=>item.id!==row.id);
    const cached=state.messageCache.get(chatId);
    if(cached) cached.messages=update(cached.messages);
    if(Number(state.activeChatId)===chatId&&!state.searchMode){
      state.messages=update(state.messages);renderMessages(false);
    }
  }
  function restoreUnsentText(operation) {
    const {chatId,body}=operation;
    const active=Number(state.activeChatId)===chatId&&!state.searchMode&&!state.editingMsg;
    const input=$('#message-input');
    const newer=active?input.value:state.drafts[chatId];
    state.drafts[chatId]=[body.content,newer].filter(Boolean).join('\n\n');
    saveDrafts();
    if(active){input.value=state.drafts[chatId];autoResizeTextarea(input);toggleSendVoiceButton();}
  }
  async function submitTextOperation(operation) {
    if(operation.running||!textOperationAllowed(operation))return;
    if(!state.chats.some(chat=>Number(chat.id)===operation.chatId&&chat.canPost!==false)){
      toast('Отправка в этот чат больше недоступна.','info');return;
    }
    if(!navigator.onLine){
      if(operation.keyed){operation.row={...operation.row,sendUnconfirmed:true,sendRetryable:true};updateTextOperationRow(operation);}
      else{state.textOperations.delete(operation.row.id);restoreUnsentText(operation);updateTextOperationRow(operation);}
      toast('Нет сети. Повторите после подключения.','info');return;
    }
    operation.running=true;operation.row={...operation.row,sendUnconfirmed:false,sendRetryable:false};
    updateTextOperationRow(operation);
    try {
      const result=await api('/api/chats/'+operation.chatId+'/messages',{method:'POST',body:operation.body});
      if(!textOperationAllowed(operation))return;
      if(!result.message?.id)throw Error('Сервер не подтвердил отправку сообщения');
      state.textOperations.delete(operation.row.id);
      updateTextOperationRow(operation,result.message);
      const summary=state.chats.find(chat=>Number(chat.id)===operation.chatId);
      if(summary?.lastMessage?.id===operation.row.id){
        summary.lastMessage={...summary.lastMessage,id:result.message.id,content:result.message.deleted?'':result.message.content,createdAt:result.message.createdAt};
        summary.updatedAt=result.message.createdAt;sortChats();renderChatList();
      }
    } catch(error) {
      if(!textOperationAllowed(operation))return;
      const retryable=!error.status||error.status>=500||[408,429].includes(error.status);
      if(operation.keyed&&(retryable||operation.ambiguous)){
        operation.ambiguous=true;
        operation.row={...operation.row,sendUnconfirmed:true,sendRetryable:retryable};
        updateTextOperationRow(operation);
        toast('Отправка не подтверждена. Повтор использует ту же операцию.','info');
      }else{
        state.textOperations.delete(operation.row.id);
        restoreUnsentText(operation);updateTextOperationRow(operation);
        toast(error.message||'Отправка не подтверждена. Проверьте историю перед повтором.','error');
      }
      loadChats().catch(()=>{});
    }finally{operation.running=false;}
  }
  function dismissTextOperation(id){
    const operation=state.textOperations.get(id);
    if(!operation||operation.running||!operation.row.sendUnconfirmed||!textOperationAllowed(operation))return;
    state.textOperations.delete(id);updateTextOperationRow(operation);
    loadChats().catch(()=>{});
  }
  async function sendCurrentMessage() {
    const chatId = state.activeChatId;
    if (!chatId || !state.user || appLocked || logoutPending || getActiveChat()?.canPost === false) return;
    if (state.searchMode) { toast('Закройте поиск сообщений перед отправкой.', 'info'); return; }
    const input = $('#message-input');
    const content = input.value.trim();
    if (!content) return;
    if (!navigator.onLine) { saveCurrentDraft(); toast('Нет сети. Сообщение сохранено в черновике.', 'info'); return; }

    $('#emoji-picker').classList.add('hidden');
    closeMentionPopover();
    stopTypingActivity();

    const isCurrent = capturePrivateState();
    if (state.editingMsg) {
      const editTarget = state.editingMsg;
      const original = { ...editTarget };
      const optimisticStamp = Date.now();
      editTarget.content = content;
      editTarget.editedAt = optimisticStamp;
      state.editingMsg = null;
      updateComposerContext();
      input.value = state.drafts[chatId] || '';
      autoResizeTextarea(input); toggleSendVoiceButton();
      renderMessages(false);
      try {
        const res = await api(`/api/messages/${editTarget.id}`, { method: 'PATCH', body: { content } });
        if (!isCurrent()) return;
        const cached = state.messageCache.get(chatId);
        if (cached && res.message) cached.messages = mergeMessageRows(cached.messages, [res.message]);
        if (state.activeChatId === chatId && !state.searchMode && res.message) {
          state.messages = mergeMessageRows(state.messages, [res.message]);
          renderMessages(false);
        }
      } catch (err) {
        if (!isCurrent() || !state.chats.some(chat=>Number(chat.id)===Number(chatId))) return;
        // Don't roll back a later edit or a server update.
        if (editTarget.editedAt === optimisticStamp && editTarget.content === content) Object.assign(editTarget, original);
        if (state.activeChatId === chatId && !state.searchMode) {
          renderMessages(false);
          input.value = [content, input.value].filter(Boolean).join('\n\n');
          autoResizeTextarea(input); toggleSendVoiceButton(); saveCurrentDraft();
        } else {
          state.drafts[chatId] = [content, state.drafts[chatId]].filter(Boolean).join('\n\n');
          saveDrafts();
        }
        toast(err.message, 'error');
      }
      return;
    }

    if(state.textOperations.size>=50){toast('Слишком много неподтверждённых отправок. Проверьте их перед продолжением.','info');return;}
    const replySnapshot = state.replyTo;
    const operationId = globalThis.crypto?.randomUUID?.() || null;
    const keyed=window.MESSENGER_B_CONFIG?.IDEMPOTENT_TEXT_SEND===true;
    if(keyed&&!operationId){toast('Безопасная отправка недоступна в этом браузере. Черновик сохранён.','error');return;}
    const tempId = 'tmp_' + (operationId || (Date.now() + '_' + Math.random().toString(36).slice(2, 6)));
    const optimisticMsg = {
      id: tempId,
      chatId,
      senderId: state.user.id,
      sender: {
        id: state.user.id, username: state.user.username, displayName: state.user.displayName,
        role: state.user.role, avatarUrl: state.user.avatarUrl, avatarColor: state.user.avatarColor, statusEmoji: state.user.statusEmoji || '',
      },
      content,
      msgType: 'text',
      replyTo: replySnapshot ? {
        id: replySnapshot.id,
        senderName: replySnapshot.sender?.displayName || (replySnapshot.sender?.username ? '@' + replySnapshot.sender.username : 'Участник'),
        content: replySnapshot.content || 'Вложение',
        msgType: replySnapshot.msgType,
      } : null,
      forwardedFrom: null,
      attachment: null,
      voiceDuration: null,
      poll: null,
      reactions: [],
      editedAt: null,
      deleted: false,
      isRead: false,
      pending: true,
      _isNew: true,
      createdAt: Date.now(),
    };

    const operation={chatId:Number(chatId),row:optimisticMsg,body:{content,replyToId:replySnapshot?.id||null,operationId},isCurrent,keyed,running:false,ambiguous:false};
    state.textOperations.set(tempId,operation);
    state.replyTo = null;
    updateComposerContext();
    delete state.drafts[chatId];
    saveDrafts();
    input.value = '';
    autoResizeTextarea(input);
    toggleSendVoiceButton();

    state.messages.push(optimisticMsg);
    const chat = getActiveChat();
    if (chat) {
      chat.lastMessage = { id: tempId, senderId: state.user.id, senderName: state.user.displayName, content, msgType: 'text', createdAt: optimisticMsg.createdAt };
      chat.updatedAt = optimisticMsg.createdAt;
      sortChats(); renderChatList();
    }
    renderMessages(true);

    await submitTextOperation(operation);
  }

  async function toggleReactionOptimistic(msgId, emoji) {
    const msg = state.messages.find((m) => String(m.id) === String(msgId));
    if (!msg || msg.pending || appLocked || !state.user || state.reactionPending.has(String(msgId))) return;
    const isCurrent = capturePrivateState();
    const chatId = state.activeChatId;
    const key = String(msgId);
    state.reactionPending.add(key);
    msg.reactions = msg.reactions || [];
    const previousReactions = msg.reactions.map((r) => ({ ...r }));
    const existing = msg.reactions.find((r) => r.emoji === emoji);
    if (existing) {
      if (existing.reactedByMe) {
        existing.count--;
        existing.reactedByMe = false;
        if (existing.count <= 0) msg.reactions = msg.reactions.filter((r) => r.emoji !== emoji);
      } else {
        existing.count++;
        existing.reactedByMe = true;
        existing._pop = true;
      }
    } else {
      msg.reactions.push({ emoji, count: 1, reactedByMe: true, _pop: true });
    }
    renderMessages(false);
    try {
      await api(`/api/messages/${msgId}/reactions`, { method: 'POST', body: { emoji } });
    } catch (err) {
      if (isCurrent()) {
        msg.reactions = previousReactions;
        if (state.activeChatId === chatId) renderMessages(false);
        toast(err.message || 'Не удалось сохранить реакцию', 'error');
      }
    } finally { if (isCurrent()) state.reactionPending.delete(key); }
  }

  // ==================== @MENTIONS AUTOCOMPLETE & EMOJI PICKER ====================
  function renderEmojiGrid() {
    const list = EMOJI_CATS[state.emojiCat] || EMOJI_CATS.popular;
    $('#emoji-grid').innerHTML = list.map((e) => `<button type="button" class="emoji-cell" data-ins-emoji="${e}">${e}</button>`).join('');
  }

  function insertAtCursor(el, text) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, start) + text + el.value.slice(end);
    el.selectionStart = el.selectionEnd = start + text.length;
    el.focus();
    autoResizeTextarea(el);
    toggleSendVoiceButton();
    saveCurrentDraft();
  }

  function closeMentionPopover() {
    state.mentionQuery = null;
    state.mentionStart = -1;
    $('#mention-popover')?.classList.add('hidden');
  }

  function updateMentionPopover() {
    const input = $('#message-input');
    const pos = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, pos);
    const match = before.match(/(^|\s)@([a-zA-Z0-9_]*)$/);
    if (!match) { closeMentionPopover(); return; }

    const query = match[2].toLowerCase();
    state.mentionQuery = query;
    state.mentionStart = pos - match[2].length - 1;
    const pool = (state.activeChatMembers.length > 0 ? state.activeChatMembers : state.users)
      .filter((u) => u.id !== state.user.id && (u.username.toLowerCase().includes(query) || u.displayName.toLowerCase().includes(query)))
      .slice(0, 6);

    if (pool.length === 0) { closeMentionPopover(); return; }
    state.mentionIdx = 0;
    const pop = $('#mention-popover');
    pop.innerHTML = pool.map((u, idx) => `
      <button type="button" class="mention-item ${idx === 0 ? 'active' : ''}" data-pick-mention="${escapeHtml(u.username)}">
        ${renderAvatarHtml(u, 'avatar-sm')}
        <div style="min-width:0"><div style="font-weight:600">${escapeHtml(u.displayName)}</div><div class="muted small">@${escapeHtml(u.username)}</div></div>
      </button>
    `).join('');
    pop.classList.remove('hidden');
  }

  function pickMention(username) {
    const input = $('#message-input');
    const pos = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, state.mentionStart);
    const after = input.value.slice(pos);
    const inserted = `@${username} `;
    input.value = before + inserted + after;
    input.selectionStart = input.selectionEnd = before.length + inserted.length;
    closeMentionPopover();
    input.focus();
    autoResizeTextarea(input);
    toggleSendVoiceButton();
  }

  // ==================== FILES & VOICE ====================
  function captureAttachmentContext(isVoice = false) {
    const chat = getActiveChat();
    if (!chat || !state.user || appLocked || logoutPending || state.searchMode || state.editingMsg || chat.canPost === false || state.activeSection !== 'chats') return null;
    const chatId = Number(chat.id);
    const isCurrent = capturePrivateState();
    const replySnapshot = state.replyTo;
    const caption = isVoice ? '' : $('#message-input').value.trim();
    return { chatId, caption, replySnapshot, replyToId: replySnapshot?.id || null,
      allowed: () => isCurrent() && !logoutPending && state.chats.some(row => Number(row.id) === chatId && row.canPost !== false) };
  }

  function renderAttachmentStatus() {
    const status = $('#attachment-status');
    if (!status) return;
    const job = state.attachmentJobs.get(Number(state.activeChatId));
    status.classList.toggle('hidden', !job);
    status.textContent = job ? 'Отправка вложений: ' + job.current + ' из ' + job.total : '';
    for (const id of ['#btn-attach-media','#btn-attach-file']) $(id).disabled = Boolean(job);
  }

  function finishAttachmentCaption(context) {
    if (!context.allowed()) return;
    const { chatId, caption, replySnapshot } = context;
    const active = Number(state.activeChatId) === chatId;
    if (caption && state.drafts[chatId] === caption) {
      if (!active || (!state.editingMsg && $('#message-input').value.trim() === caption)) {
        delete state.drafts[chatId];
        if (active) {
          $('#message-input').value = '';
          autoResizeTextarea($('#message-input')); toggleSendVoiceButton();
        }
        saveDrafts();
      }
    }
    if (active && state.replyTo === replySnapshot) { state.replyTo = null; updateComposerContext(); }
  }

  async function uploadAttachment(file, context, isVoice, voiceDuration, withCaption) {
    if (!context.allowed()) return false;
    const fd = new FormData();
    fd.append('file', file);
    const up = await api('/api/chats/' + context.chatId + '/upload', { method:'POST', body:fd });
    if (!context.allowed()) return false;
    if (!up.attachment?.id) throw Error('Сервер не подтвердил загрузку вложения');
    const result = await api('/api/chats/' + context.chatId + '/messages', {
      method:'POST',
      body:{content:withCaption ? context.caption : '',attachmentId:up.attachment.id,
        msgType:isVoice ? 'voice' : undefined,voiceDuration:isVoice ? voiceDuration : undefined,
        replyToId:withCaption ? context.replyToId : null,operationId:globalThis.crypto?.randomUUID?.()||null},
    });
    if (!context.allowed()) return false;
    if (!result.message?.id) throw Error('Сервер не подтвердил отправку вложения');
    if (withCaption) finishAttachmentCaption(context);
    const cache = state.messageCache.get(context.chatId);
    if (cache) cache.messages = mergeMessageRows(cache.messages,[result.message]);
    if (Number(state.activeChatId) === context.chatId && !state.searchMode) {
      state.messages = mergeMessageRows(state.messages,[result.message]);
      renderMessages(true);
    }
    return true;
  }

  async function uploadAndSendFiles(files, context = captureAttachmentContext(), isVoice = false, voiceDuration = null) {
    if (!context?.allowed()) return;
    const queue = Array.from(files || []).filter(file => file instanceof File);
    if (!queue.length) return;
    if (!navigator.onLine) { toast('Нет сети. Вложения не отправлены.', 'info'); return; }
    if (queue.some(file => !file.size || file.size > 25 * 1024 * 1024)) {
      toast('Выберите непустые файлы размером до 25 МБ каждый.', 'error'); return;
    }
    if (state.attachmentJobs.has(context.chatId)) { toast('Дождитесь завершения загрузки в этом чате.', 'info'); return; }
    const job = { current:1,total:queue.length };
    state.attachmentJobs.set(context.chatId,job);
    renderAttachmentStatus();
    let sent = 0;
    try {
      for (const file of queue) {
        if (!context.allowed()) break;
        job.current = sent + 1; renderAttachmentStatus();
        if (!await uploadAttachment(file,context,isVoice,voiceDuration,sent===0)) break;
        sent++;
      }
      if (sent && context.allowed()) loadChats().catch(() => {});
    } catch (error) {
      if (context.allowed()) toast('Отправлено ' + sent + ' из ' + queue.length + '. ' + (error.message || 'Ошибка отправки') + '. Проверьте историю перед повтором.', 'error');
    } finally {
      if (state.attachmentJobs.get(context.chatId) === job) {
        state.attachmentJobs.delete(context.chatId); renderAttachmentStatus();
      }
    }
  }

  async function startVoiceRecording() {
    if (voiceStarting || voiceCapture) return;
    const context = captureAttachmentContext(true);
    if (!context || state.attachmentJobs.has(context.chatId)) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast('Запись голосовых не поддерживается в этом браузере','error'); return;
    }
    const generation = ++voiceGeneration;
    voiceStarting = true;
    $('#btn-voice-record').disabled = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio:true });
      if (generation !== voiceGeneration || !context.allowed() || Number(state.activeChatId) !== context.chatId) {
        stream.getTracks().forEach(track=>track.stop()); return;
      }
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : (MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : '');
      const rec = mimeType ? new MediaRecorder(stream,{mimeType}) : new MediaRecorder(stream);
      const capture = { rec, stream, chunks:[], startedAt:Date.now(), context, timer:null };
      rec.ondataavailable = event => { if (event.data.size > 0) capture.chunks.push(event.data); };
      rec.onerror = () => { if (voiceCapture === capture) { stopVoiceRecording(false); toast('Ошибка записи голосового','error'); } };
      rec.start();
      voiceCapture = capture;
      broadcastActivity('voice',context.chatId);
      $('#composer-row').classList.add('hidden');
      $('#voice-recording-bar').classList.remove('hidden');
      $('#voice-rec-timer').textContent = '0:00';
      capture.timer = setInterval(()=>{
        $('#voice-rec-timer').textContent = formatSeconds((Date.now()-capture.startedAt)/1000);
        broadcastActivity('voice',context.chatId);
      },1500);
    } catch {
      stream?.getTracks().forEach(track=>track.stop());
      if (generation === voiceGeneration && context.allowed()) toast('Нет доступа к микрофону','error');
    } finally {
      if (generation === voiceGeneration) { voiceStarting=false; $('#btn-voice-record').disabled=false; }
    }
  }

  function stopVoiceRecording(shouldSend) {
    ++voiceGeneration;
    voiceStarting = false;
    $('#btn-voice-record').disabled = false;
    const capture = voiceCapture;
    voiceCapture = null;
    $('#voice-recording-bar').classList.add('hidden');
    $('#composer-row').classList.remove('hidden');
    if (!capture) return;
    clearInterval(capture.timer);
    broadcastActivity('stop',capture.context.chatId);
    const { rec,stream,context } = capture;
    const duration = Math.max(1,(Date.now()-capture.startedAt)/1000);
    rec.onstop = () => {
      stream.getTracks().forEach(track=>track.stop());
      if (!shouldSend || !context.allowed() || !capture.chunks.length) return;
      const mime = rec.mimeType || 'audio/webm';
      const file = new File(capture.chunks,'voice_'+Date.now()+'.'+(mime.includes('mp4')?'m4a':'webm'),{type:mime});
      void uploadAndSendFiles([file],context,true,duration);
    };
    try { if (rec.state !== 'inactive') rec.stop(); } catch {}
    stream.getTracks().forEach(track=>track.stop());
  }

  function handleVoicePlayerClick(playerEl, actionBtn) {
    const url = playerEl.dataset.voiceUrl;
    const playBtn = playerEl.querySelector('.voice-play-btn');
    const fill = playerEl.querySelector('.voice-progress-fill');
    const timeEl = playerEl.querySelector('.voice-time');
    const speedBtn = playerEl.querySelector('.voice-speed-btn');

    if (actionBtn === speedBtn) {
      const speeds = [1, 1.5, 2];
      const next = speeds[(speeds.indexOf(parseFloat(speedBtn.textContent) || 1) + 1) % speeds.length];
      speedBtn.textContent = `${next}x`;
      if (state.activeAudio?.playerEl === playerEl) state.activeAudio.audio.playbackRate = next;
      return;
    }
    if (state.activeAudio?.playerEl === playerEl) {
      if (state.activeAudio.audio.paused) { state.activeAudio.audio.play(); playBtn.innerHTML = ico('pause', 14); }
      else { state.activeAudio.audio.pause(); playBtn.innerHTML = ico('play', 14); }
      return;
    }
    if (state.activeAudio) { state.activeAudio.audio.pause(); state.activeAudio.playBtn.innerHTML = ico('play', 14); }
    const audio = new Audio(url);
    audio.playbackRate = parseFloat(speedBtn.textContent) || 1;
    state.activeAudio = { audio, playerEl, playBtn };
    playBtn.innerHTML = ico('pause', 14);
    audio.play().catch(() => toast('Не удалось воспроизвести голосовое', 'error'));
    audio.ontimeupdate = () => {
      const dur = audio.duration || parseFloat(playerEl.dataset.duration) || 1;
      fill.style.width = `${Math.min(100, (audio.currentTime / dur) * 100)}%`;
      timeEl.textContent = formatSeconds(audio.currentTime);
    };
    audio.onended = () => { playBtn.innerHTML = ico('play', 14); fill.style.width = '0%'; timeEl.textContent = formatSeconds(playerEl.dataset.duration); state.activeAudio = null; };
  }

  // ==================== MODALS: MESSAGE DATA, GROUP ADD, NEW CHAT, POLL ====================
  let modalReturnFocus = null;
  let modalGeneration = 0;
  function openModal(title, bodyHtml) {
    if (appLocked) return;
    if ($('#modal-overlay').classList.contains('hidden')) modalReturnFocus = document.activeElement;
    ++modalGeneration;
    ++state.chatInfoToken;
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = bodyHtml;
    $('#modal-overlay').classList.remove('hidden');
    $('#app-shell').inert = true;
    $('#modal-close').focus({ preventScroll: true });
  }
  function closeModal() {
    ++modalGeneration;
    ++state.chatInfoToken;
    $('#modal-overlay').classList.add('hidden');
    $('#modal-body').replaceChildren();
    $('#app-shell').inert = false;
    const previous = modalReturnFocus;
    modalReturnFocus = null;
    if (!appLocked && previous?.isConnected) previous.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', event => {
    if ($('#modal-overlay').classList.contains('hidden')) return;
    if (event.key === 'Escape') { event.preventDefault(); closeModal(); return; }
    if (event.key !== 'Tab') return;
    const focusable = Array.from($('#modal-card').querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]')).filter(el => el.getClientRects().length && el.tabIndex >= 0);
    if (!focusable.length) { event.preventDefault(); return; }
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !$('#modal-card').contains(document.activeElement))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !$('#modal-card').contains(document.activeElement))) { event.preventDefault(); first.focus(); }
  });

  async function openMessageInfoModal(msgId) {
    openModal('Данные сообщения', '<div class="muted small">Загрузка данных…</div>');
    const generation = modalGeneration;
    const isCurrent = capturePrivateState();
    try {
      const data = await api(`/api/messages/${msgId}/info`);
      if (!isCurrent() || generation !== modalGeneration) return;
      const readBy = Array.isArray(data.readBy) ? data.readBy : [];
      const reactions = Array.isArray(data.reactions) ? data.reactions : [];
      const totalReactions = reactions.reduce((acc, g) => acc + (g.users?.length || 0), 0);
      const totalRecipients = Number.isFinite(data.totalRecipients) ? data.totalRecipients : readBy.length;
      let activeEmojiFilter = 'all';

      const metaSummary = `
        <div class="list-row" style="margin-bottom:14px;flex-wrap:wrap;gap:6px">
          <span class="muted small">Отправлено: <strong style="color:var(--text)">${escapeHtml(formatShortDateTime(data.createdAt))}</strong></span>
          ${data.editedAt ? `<span class="muted small">• Изменено: <strong style="color:var(--text)">${escapeHtml(formatShortDateTime(data.editedAt))}</strong></span>` : ''}
        </div>`;

      const readHtml = readBy.length === 0
        ? '<p class="muted small" style="margin-bottom:6px">Пока никто не прочитал (или собеседники скрыли отчёты о прочтении).</p>'
        : `<div class="list-stack">${readBy.map((u) => `
            <div class="list-row">
              <div style="display:flex;align-items:center;gap:9px;min-width:0">
                ${renderAvatarHtml(u, 'avatar-sm')}
                <div style="min-width:0">
                  <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(u.displayName)} ${escapeHtml(u.statusEmoji || '')}</div>
                  <div class="muted small">@${escapeHtml(u.username)}</div>
                </div>
              </div>
              <span class="muted small" style="display:inline-flex;align-items:center;gap:4px;flex-shrink:0">
                ${u.readAt ? escapeHtml(formatShortDateTime(u.readAt)) : 'прочитано'}
                <span style="color:var(--accent);display:inline-flex">${ico('checkDouble', 14)}</span>
              </span>
            </div>`).join('')}</div>`;

      const renderReactionsBlock = () => {
        if (reactions.length === 0) {
          return '<p class="muted small">Реакций пока нет.</p>';
        }
        const pills = `
          <div class="pill-tabs" id="msg-info-react-tabs" style="margin-bottom:10px;gap:6px">
            <button type="button" class="pill-tab ${activeEmojiFilter === 'all' ? 'active' : ''}" data-info-emoji="all" style="padding:5px 10px;font-size:12.5px">Все (${totalReactions})</button>
            ${reactions.map((g) => `
              <button type="button" class="pill-tab ${activeEmojiFilter === g.emoji ? 'active' : ''}" data-info-emoji="${escapeHtml(g.emoji)}" style="padding:5px 10px;font-size:12.5px">${escapeHtml(g.emoji)} ${g.users.length}</button>
            `).join('')}
          </div>`;

        const flatList = [];
        for (const g of reactions) {
          if (activeEmojiFilter !== 'all' && g.emoji !== activeEmojiFilter) continue;
          for (const u of (g.users || [])) {
            flatList.push({ emoji: g.emoji, user: u });
          }
        }
        flatList.sort((a, b) => (b.user.reactedAt || 0) - (a.user.reactedAt || 0));

        const rows = `<div class="list-stack">${flatList.map(({ emoji, user: u }) => `
          <div class="list-row">
            <div style="display:flex;align-items:center;gap:9px;min-width:0">
              ${renderAvatarHtml(u, 'avatar-sm')}
              <div style="min-width:0">
                <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(u.displayName)}</div>
                <div class="muted small">@${escapeHtml(u.username)}${u.reactedAt ? ` • ${escapeHtml(formatShortDateTime(u.reactedAt))}` : ''}</div>
              </div>
            </div>
            <span style="font-size:19px;flex-shrink:0">${escapeHtml(emoji)}</span>
          </div>`).join('')}</div>`;

        return pills + rows;
      };

      const renderAll = () => {
        const readTitle = totalRecipients > 0
          ? `Прочитали (${readBy.length} из ${totalRecipients})`
          : `Прочитали (${readBy.length})`;
        $('#modal-body').innerHTML = `
          ${metaSummary}
          <h4 class="ico-title" style="margin-bottom:8px">${ico('eye', 16)} ${readTitle}</h4>
          ${readHtml}
          <h4 class="ico-title" style="margin:16px 0 8px">${ico('smile', 16)} Реакции (${totalReactions})</h4>
          <div id="msg-info-reactions-box">${renderReactionsBlock()}</div>
        `;
        const tabs = $('#msg-info-react-tabs');
        if (tabs) {
          tabs.onclick = (e) => {
            const btn = e.target.closest('[data-info-emoji]');
            if (!btn) return;
            activeEmojiFilter = btn.dataset.infoEmoji;
            renderAll();
          };
        }
      };

      renderAll();
    } catch (err) {
      if (isCurrent() && generation === modalGeneration) $('#modal-body').innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`;
    }
  }

  function openMessageContextMenu(msgId, x, y) {
    const msg = state.messages.find((m) => String(m.id) === String(msgId));
    if (!msg || msg.deleted || msg.pending) return;
    const menu = $('#msg-context-menu');
    const isMine = msg.senderId === state.user.id;
    const chat = getActiveChat();
    const canDelete = isMine || state.user.role === 'admin' || (state.user.role === 'teacher' && chat && chat.classId === state.user.classId);
    const canPin = chat && chat.canPin !== false;

    menu.innerHTML = `
      <div class="ctx-reactions">${QUICK_REACTIONS.map((e) => `<button type="button" class="ctx-react-btn" data-ctx-react="${e}">${e}</button>`).join('')}</div>
      <button type="button" class="ctx-item" data-ctx-act="reply">${ico('reply', 15)} Ответить</button>
      <button type="button" class="ctx-item" data-ctx-act="info">${ico('eye', 15)} Данные (прочтения/реакции)</button>
      <button type="button" class="ctx-item" data-ctx-act="forward">${ico('forward', 15)} Переслать</button>
      ${msg.content ? `<button type="button" class="ctx-item" data-ctx-act="copy">${ico('copy', 15)} Копировать текст</button>` : ''}
      ${isMine && msg.msgType === 'text' ? `<button type="button" class="ctx-item" data-ctx-act="edit">${ico('edit', 15)} Редактировать</button>` : ''}
      ${canPin ? `<button type="button" class="ctx-item" data-ctx-act="pin">${ico('pin', 15)} Закрепить</button>` : ''}
      ${canDelete ? `<button type="button" class="ctx-item danger" data-ctx-act="delete">${ico('trash', 15)} Удалить</button>` : ''}
    `;
    menu.classList.remove('hidden');
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(12, Math.min(x, window.innerWidth - rect.width - 12))}px`;
    menu.style.top = `${Math.max(12, Math.min(y, window.innerHeight - rect.height - 12))}px`;
    menu.dataset.msgId = String(msgId);
  }
  function closeContextMenu() { $('#msg-context-menu').classList.add('hidden'); }

  function openNewChatModal() {
    const eligible = state.users.filter((u) => u.id !== state.user.id);
    openModal('Новый чат или группа', `
      <div class="auth-tabs" id="new-chat-tabs">
        <button type="button" class="auth-tab active" data-nc-tab="dm">Личный чат</button>
        <button type="button" class="auth-tab" data-nc-tab="group">Новая группа</button>
      </div>
      <div id="nc-dm-panel">
        <p class="muted small" style="margin-bottom:10px">Доступны ваши друзья и одноклассники. Чтобы найти человека из другого класса — используйте поиск по @логину во вкладке «Друзья».</p>
        ${eligible.length === 0 ? '<p class="muted small">Пока нет доступных контактов.</p>' : `<div class="list-stack">${eligible.map((u) => `
          <div class="list-row">
            <div style="display:flex;align-items:center;gap:10px">${renderAvatarHtml(u, 'avatar-sm')}<div><div style="font-weight:600">${escapeHtml(u.displayName)}</div><div class="muted small">@${escapeHtml(u.username)} • ${u.isFriend ? 'Друг' : ('Класс ' + escapeHtml(u.className))}</div></div></div>
            <button type="button" class="btn btn-sm btn-primary" data-start-dm="${u.id}">Написать</button>
          </div>`).join('')}</div>`}
      </div>
      <form id="nc-group-panel" class="hidden">
        <div class="field"><label>Название группы</label><input type="text" id="new-group-title" placeholder="Например: Проект по физике" required /></div>
        <div class="field"><label>Описание (необязательно)</label><input type="text" id="new-group-desc" placeholder="О чём эта группа" /></div>
        <div class="field"><label>Участники (только друзья и одноклассники)</label>
          <div class="list-stack" style="max-height:190px;overflow-y:auto">
            ${eligible.map((u) => `
              <label class="list-row" style="cursor:pointer">
                <span>${escapeHtml(u.displayName)} <span class="muted small">@${escapeHtml(u.username)} • ${u.isFriend ? 'Друг' : ('Класс ' + escapeHtml(u.className))}</span></span>
                <input type="checkbox" name="groupMembers" value="${u.id}" style="width:auto" />
              </label>`).join('') || '<span class="muted small">Нет доступных участников</span>'}
          </div>
        </div>
        <button type="submit" class="btn btn-primary full-width">Создать группу</button>
      </form>
    `);
    $$('#new-chat-tabs button').forEach((btn) => {
      btn.onclick = () => {
        $$('#new-chat-tabs button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        $('#nc-dm-panel').classList.toggle('hidden', btn.dataset.ncTab !== 'dm');
        $('#nc-group-panel').classList.toggle('hidden', btn.dataset.ncTab !== 'group');
      };
    });
    $$('[data-start-dm]').forEach((btn) => { btn.onclick = async () => { await startDmWith(btn.dataset.startDm); closeModal(); }; });
    $('#nc-group-panel').onsubmit = async (e) => {
      e.preventDefault();
      const title = $('#new-group-title').value.trim(), description = $('#new-group-desc').value.trim();
      const memberIds = $$('input[name="groupMembers"]:checked').map((i) => i.value);
      try {
        const res = await api('/api/chats/group', { method: 'POST', body: { title, description, memberIds } });
        closeModal(); await loadChats(); openChat(res.chat.id);
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  async function startDmWith(userId) {
    try {
      const res = await api('/api/chats/dm', { method: 'POST', body: { userId } });
      await loadChats(); switchSection('chats'); openChat(res.chat.id);
    } catch (err) { toast(err.message, 'error'); }
  }

  function openPollModal() {
    const chatId=state.activeChatId;
    let pendingOperation=null;
    openModal('Создать опрос', `
      <form id="poll-form">
        <div class="field"><label>Вопрос опроса</label><input type="text" id="poll-q" placeholder="Например: Куда поедем на экскурсию?" required /></div>
        <div class="field"><label>Варианты (каждый с новой строки, минимум 2)</label><textarea id="poll-opts" rows="4" placeholder="Планетарий&#10;Музей&#10;Квест" required></textarea></div>
        <label class="list-row" style="margin-bottom:8px;cursor:pointer"><span>Несколько вариантов</span><input type="checkbox" id="poll-multi" style="width:auto" /></label>
        <label class="list-row" style="margin-bottom:14px;cursor:pointer"><span>Анонимный опрос</span><input type="checkbox" id="poll-anon" style="width:auto" /></label>
        <button id="poll-submit" type="submit" class="btn btn-primary full-width">Опубликовать</button>
      </form>
    `);
    $('#poll-form').onsubmit = async (e) => {
      e.preventDefault();
      const question = $('#poll-q').value.trim();
      const options = $('#poll-opts').value.split('\n').map((s) => s.trim()).filter(Boolean);
      if (!question || options.length < 2) { toast('Введите вопрос и минимум 2 варианта', 'error'); return; }
      if(new Set(options.map(option=>option.toLowerCase())).size!==options.length){toast('Варианты ответа должны быть различными','error');return;}
      const button=$('#poll-submit');
      if (button?.disabled) return;
      const isCurrent=capturePrivateState(),generation=modalGeneration;
      if(!isCurrent()||logoutPending||chatId!==state.activeChatId||getActiveChat()?.canPost===false)return;
      const poll={question,options,allowMultiple:$('#poll-multi').checked,isAnonymous:$('#poll-anon').checked};
      const fingerprint=JSON.stringify(poll);
      if(!pendingOperation||pendingOperation.fingerprint!==fingerprint)pendingOperation={fingerprint,id:globalThis.crypto?.randomUUID?.()||null};
      const controls=Array.from($('#poll-form').elements);
      controls.forEach(control=>control.disabled=true);
      try {
        await api(`/api/chats/${chatId}/messages`, {
          method:'POST',body:{operationId:pendingOperation.id,poll},
        });
        if (isCurrent() && generation===modalGeneration) closeModal();
      } catch(err) { if (isCurrent() && generation===modalGeneration) toast(err.message,'error'); }
      finally { if (button?.isConnected) controls.forEach(control=>control.disabled=false); }
    };
  }

  function openForwardModal(msg) {
    const targets = state.chats.filter((c) => c.canPost !== false);
    openModal('Переслать сообщение', `<div class="list-stack">${targets.map((c) => `
      <button type="button" class="list-row" data-fwd-chat="${c.id}"><span>${escapeHtml(c.title)}</span><span class="muted small">${ico('send', 14)}</span></button>
    `).join('')}</div>`);
    const controls=$$('[data-fwd-chat]'),operations=new Map();
    const isCurrent=capturePrivateState(),generation=modalGeneration;
    let sending=false;
    controls.forEach(btn=>{
      btn.onclick=async()=>{
        const target=Number(btn.dataset.fwdChat);
        if(sending||!isCurrent()||logoutPending||generation!==modalGeneration||!state.chats.some(chat=>Number(chat.id)===target&&chat.canPost!==false))return;
        if(!operations.has(target))operations.set(target,globalThis.crypto?.randomUUID?.()||null);
        sending=true;controls.forEach(control=>control.disabled=true);
        try {
          await api(`/api/chats/${btn.dataset.fwdChat}/messages`, {
            method: 'POST', body: { content: msg.content || '[Вложение]', forwardedFrom: msg.sender?.displayName || 'Участник', operationId:operations.get(target) },
          });
          if(isCurrent()&&generation===modalGeneration){toast('Сообщение переслано','success');closeModal();}
        } catch(err){if(isCurrent()&&generation===modalGeneration)toast(err.message,'error');}
        finally{sending=false;if(generation===modalGeneration)controls.forEach(control=>control.disabled=false);}
      };
    });
  }

  function renderChatInfoContent(chat, members, membersLoading, chatId, token) {
    if (!chat || token !== state.chatInfoToken) return;
    const memberIdsSet = new Set((members || []).map((m) => m.id));
    const canManageMembers = chat.type === 'group' && ['owner', 'admin'].includes(chat.memberRole);
    const addable = canManageMembers
      ? state.users.filter((u) => !memberIdsSet.has(u.id) && (u.classId === state.user.classId || u.isFriend))
      : [];
    const isPeerBlocked = chat.type === 'dm' && chat.otherUser && state.blockedIds.has(chat.otherUser.id);
    const memberContent = members?.length
      ? `<div class="list-stack">${members.map((m) => `
          <div class="list-row">
            <div style="display:flex;align-items:center;gap:8px">
              ${renderAvatarHtml(m, 'avatar-sm')}
              <div>
                <div style="font-weight:600">${escapeHtml(m.displayName)} ${escapeHtml(m.statusEmoji || '')}</div>
                <div class="muted small">@${escapeHtml(m.username)} • ${formatLastSeen(m.lastSeen, m.isOnline)}</div>
              </div>
            </div>
            ${m.id !== state.user.id ? `<button type="button" class="btn btn-sm btn-ghost" data-info-dm="${escapeHtml(m.id)}">Написать</button>` : '<span class="tag">Вы</span>'}
          </div>`).join('')}</div>`
      : (membersLoading
          ? '<div class="muted small" id="info-members-loading">Загружаем участников…</div>'
          : '<div class="muted small">Список участников пока недоступен.</div>');

    $('#modal-title').textContent = 'Информация о чате';
    $('#modal-body').innerHTML = `
      <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px">
        ${renderAvatarHtml(chat.type === 'dm' && chat.otherUser ? chat.otherUser : chat, 'avatar-lg')}
        <div><h3>${escapeHtml(chat.title)}</h3><p class="muted small">${escapeHtml(chat.description || (chat.otherUser ? `@${chat.otherUser.username}` : ''))}</p></div>
      </div>
      <div class="inline-actions" style="margin-bottom:14px">
        <button type="button" id="info-pin-chat" class="btn btn-sm btn-ghost">${ico('pin', 14)} ${chat.pinned ? 'Открепить' : 'Закрепить'}</button>
        <button type="button" id="info-mute-chat" class="btn btn-sm btn-ghost">${chat.muted ? ico('bell', 14) + ' Вкл. звук' : ico('bellOff', 14) + ' Без звука'}</button>
        ${chat.type === 'dm' && chat.otherUser ? `<button type="button" id="info-block-peer" class="btn btn-sm btn-danger">${ico('ban', 14)} ${isPeerBlocked ? 'Разблокировать' : 'В ЧС'}</button>` : ''}
        ${chat.type === 'group' ? '<button type="button" id="info-leave-group" class="btn btn-sm btn-danger">Покинуть группу</button>' : ''}
      </div>
      ${canManageMembers ? `
        <div style="margin-bottom:16px;padding:12px;border-radius:13px;background:var(--bg-input)">
          <div style="font-weight:700;font-size:13.5px;margin-bottom:8px" class="ico-title">${ico('userPlus', 15)} Добавить участника в группу</div>
          ${addable.length === 0
            ? '<p class="muted small">Все ваши друзья и одноклассники уже в группе.</p>'
            : `<div class="inline-actions">
                <select id="group-add-member-select" class="select-input" style="flex:1;min-width:160px;padding:7px 10px">
                  ${addable.map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.displayName)} (@${escapeHtml(u.username)})</option>`).join('')}
                </select>
                <button type="button" id="btn-group-add-member" class="btn btn-sm btn-primary">Добавить</button>
              </div>`}
        </div>` : ''}
      <h4 style="margin-bottom:8px">Участники (${members?.length || chat.memberCount || 0})</h4>
      <div id="chat-info-members">${memberContent}</div>
    `;

    $('#info-pin-chat').onclick = () => {
      const current = state.chats.find((x) => x.id === chatId);
      if (!current || state.pendingChatFlags.has(`${chatId}:pinned`)) return;
      closeModal();
      void saveChatFlag(chatId, 'pinned', !current.pinned);
    };
    $('#info-mute-chat').onclick = () => {
      const current = state.chats.find((x) => x.id === chatId);
      if (!current || state.pendingChatFlags.has(`${chatId}:muted`)) return;
      closeModal();
      void saveChatFlag(chatId, 'muted', !current.muted);
    };

    if ($('#btn-group-add-member')) {
      $('#btn-group-add-member').onclick = async () => {
        const select = $('#group-add-member-select');
        const button = $('#btn-group-add-member');
        const uid = select?.value;
        if (!uid || button.disabled) return;
        button.disabled = true;
        button.textContent = 'Добавляем…';
        try {
          await api(`/api/chats/${chatId}/members`, { method: 'POST', body: { userId: uid } });
          toast('Участник добавлен в группу', 'success');
          const latest = await api(`/api/chats/${chatId}/members`);
          if (token !== state.chatInfoToken) return;
          state.activeChatMembers = latest.members || [];
          state.chatMembersCache.set(chatId, state.activeChatMembers.slice());
          const current = state.chats.find((x) => x.id === chatId);
          if (current) current.memberCount = state.activeChatMembers.length;
          renderChatInfoContent(current || chat, state.activeChatMembers, false, chatId, token);
        } catch (err) {
          button.disabled = false;
          button.textContent = 'Добавить';
          toast(err.message || 'Не удалось добавить участника', 'error');
        }
      };
    }

    if ($('#info-block-peer')) {
      $('#info-block-peer').onclick = async () => {
        try {
          if (isPeerBlocked) {
            await api(`/api/privacy/block/${chat.otherUser.id}`, { method: 'DELETE' });
            state.blockedIds.delete(chat.otherUser.id);
            toast('Разблокирован', 'success');
          } else {
            await api(`/api/privacy/block/${chat.otherUser.id}`, { method: 'POST' });
            state.blockedIds.add(chat.otherUser.id);
            toast('Добавлен в ЧС');
          }
          closeModal();
        } catch (err) { toast(err.message || 'Не удалось обновить чёрный список', 'error'); }
      };
    }
    if ($('#info-leave-group')) {
      $('#info-leave-group').onclick = async () => {
        const button = $('#info-leave-group');
        button.disabled = true;
        try {
          await api(`/api/chats/${chatId}/members/${state.user.id}`, { method: 'DELETE' });
          state.activeChatId = null;
          $('#chat-active-container').classList.add('hidden');
          $('#chat-empty-state').classList.remove('hidden');
          closeModal();
          void loadChats();
        } catch (err) {
          button.disabled = false;
          toast(err.message || 'Не удалось покинуть группу', 'error');
        }
      };
    }
    $$('[data-info-dm]').forEach((b) => {
      b.onclick = async () => { const targetId = b.dataset.infoDm; closeModal(); await startDmWith(targetId); };
    });
  }

  function openChatInfoModal() {
    const chatId = Number(state.activeChatId);
    const chat = getActiveChat();
    if (!chatId || !chat) return;
    const hasCachedMembers = state.chatMembersCache.has(chatId);
    const cachedMembers = hasCachedMembers
      ? state.chatMembersCache.get(chatId).slice()
      : (state.activeChatMembers || []).slice();

    openModal('Информация о чате', '');
    const token = state.chatInfoToken;
    renderChatInfoContent(chat, cachedMembers, !hasCachedMembers, chatId, token);

    api(`/api/chats/${chatId}/members`).then((data) => {
      if (token !== state.chatInfoToken || state.activeChatId !== chatId || $('#modal-overlay').classList.contains('hidden')) return;
      const members = data.members || [];
      state.activeChatMembers = members;
      state.chatMembersCache.set(chatId, members.slice());
      while (state.chatMembersCache.size > 12) state.chatMembersCache.delete(state.chatMembersCache.keys().next().value);
      renderChatInfoContent(state.chats.find((x) => x.id === chatId) || chat, members, false, chatId, token);
    }).catch((err) => {
      if (!hasCachedMembers && token === state.chatInfoToken && !$('#modal-overlay').classList.contains('hidden')) {
        $('#chat-info-members').innerHTML = '<div class="muted small">Не удалось загрузить участников. Закройте и откройте информацию ещё раз.</div>';
      }
      console.warn('[Chat info] Member refresh failed:', err);
    });
  }

  async function saveChatFlag(chatId, field, value) {
    const chat = state.chats.find((x) => x.id === chatId);
    if (!chat || !['muted', 'pinned'].includes(field)) return;
    const lockKey = `${chatId}:${field}`;
    if (state.pendingChatFlags.has(lockKey)) return;
    const previous = Boolean(chat[field]);
    const next = Boolean(value);
    chat[field] = next;
    state.pendingChatFlags.add(lockKey);
    if (field === 'pinned') sortChats();
    renderChatList();
    if (state.activeChatId === chatId) renderActiveChatHeader();
    try {
      await api(`/api/chats/${chatId}`, { method: 'PATCH', body: { [field]: next } });
    } catch (err) {
      chat[field] = previous;
      if (field === 'pinned') sortChats();
      renderChatList();
      if (state.activeChatId === chatId) renderActiveChatHeader();
      toast(err.message || 'Не удалось сохранить настройку чата', 'error');
    } finally {
      state.pendingChatFlags.delete(lockKey);
    }
  }

  // ==================== FRIENDS (DISCORD-STYLE), SCHEDULE, HOMEWORK, WIDGETS ====================
  function renderFriendSearchResult(user) {
    const box = $('#friend-search-result');
    if (!box) return;
    if (!user) {
      box.innerHTML = '<span class="muted small">Пользователь с таким точным @логином не найден.</span>';
      return;
    }
    box.innerHTML = `<div class="list-row" style="flex-wrap:wrap">
      <div style="display:flex;align-items:center;gap:10px">${renderAvatarHtml(user, 'avatar-sm')}<div><div style="font-weight:700">${escapeHtml(user.displayName)}</div><div class="muted small">@${escapeHtml(user.username)} • Класс ${escapeHtml(user.className)}</div></div></div>
      <div class="inline-actions">
        ${renderFriendActionHtml(user)}
        <button type="button" class="btn btn-sm btn-ghost" data-cm-dm="${escapeHtml(user.id)}">Написать</button>
      </div>
    </div>`;
  }

  function renderFriends() {
    const reqCard = $('#friend-requests-card');
    if (reqCard) {
      reqCard.classList.toggle('hidden', state.incomingRequests.length === 0);
      $('#friend-requests-list').innerHTML = state.incomingRequests.map((r) => `
        <div class="list-row" style="flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:10px">${renderAvatarHtml(r.user, 'avatar-sm')}<div><div style="font-weight:700">${escapeHtml(r.user.displayName)}</div><div class="muted small">@${escapeHtml(r.user.username)} • Класс ${escapeHtml(r.user.className)}</div></div></div>
          <div class="inline-actions">
            <button type="button" class="btn btn-sm btn-primary" data-accept-friend="${r.friendshipId}">Принять</button>
            <button type="button" class="btn btn-sm btn-danger" data-remove-friend="${r.friendshipId}" data-remove-kind="decline">Отклонить</button>
          </div>
        </div>`).join('');

      let outCard = $('#friend-outgoing-card');
      if (!outCard) {
        outCard = document.createElement('div');
        outCard.id = 'friend-outgoing-card';
        outCard.className = 'settings-card hidden';
        outCard.style.marginBottom = '16px';
        outCard.innerHTML = `<h3 class="ico-title" style="margin-bottom:10px">${ico('clock', 17)} Исходящие заявки</h3><div id="friend-outgoing-list" class="list-stack"></div>`;
        reqCard.insertAdjacentElement('afterend', outCard);
      }
      outCard.classList.toggle('hidden', state.outgoingRequests.length === 0);
      $('#friend-outgoing-list').innerHTML = state.outgoingRequests.map((r) => `
        <div class="list-row" style="flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:10px">${renderAvatarHtml(r.user, 'avatar-sm')}<div><div style="font-weight:700">${escapeHtml(r.user.displayName)}</div><div class="muted small">@${escapeHtml(r.user.username)} • Класс ${escapeHtml(r.user.className)} • Ожидает ответа</div></div></div>
          <div class="inline-actions">
            <button type="button" class="btn btn-sm btn-ghost" data-remove-friend="${r.friendshipId}" data-remove-kind="cancel">Отменить заявку</button>
          </div>
        </div>`).join('');
    }
    if ($('#friends-count')) $('#friends-count').textContent = `Друзей: ${state.friends.length}`;
    const fl = $('#friends-list');
    if (!fl) return;
    if (state.friends.length === 0) {
      fl.innerHTML = '<div class="muted small">У вас пока нет друзей. Найдите одноклассника или друга из другого класса по точному @логину выше.</div>';
      return;
    }
    fl.innerHTML = state.friends.map((f) => `
      <div class="classmate-card">
        ${renderAvatarHtml(f.user)}
        <div class="classmate-info">
          <div class="classmate-name">${escapeHtml(f.user.displayName)}</div>
          <div class="muted small">@${escapeHtml(f.user.username)} • Класс ${escapeHtml(f.user.className)}</div>
          <div class="muted small" style="${f.user.isOnline ? 'color:var(--success);font-weight:600' : ''}">${formatLastSeen(f.user.lastSeen, f.user.isOnline)}</div>
        </div>
        <div class="inline-actions">
          <button type="button" class="btn btn-sm btn-primary" data-cm-dm="${f.user.id}">${ico('chats', 14)}</button>
          <button type="button" class="btn btn-sm btn-ghost" data-remove-friend="${f.friendshipId}" data-remove-kind="unfriend" title="Удалить из друзей">${ico('close', 14)}</button>
        </div>
      </div>`).join('');
  }

  function renderSchedule() {
    $('#schedule-day-tabs').innerHTML = DAYS_RU.map((d) => `<button type="button" class="pill-tab ${d.id === state.selectedDay ? 'active' : ''}" data-day-id="${d.id}">${d.full}</button>`).join('');
    const dayLessons = state.schedule.filter((s) => s.day_of_week === state.selectedDay);
    const now = new Date(), todayDow = now.getDay(), nowMin = now.getHours() * 60 + now.getMinutes();
    let liveStatus = `Расписание класса • ${state.className}`;
    if (todayDow >= 1 && todayDow <= 6) {
      for (const l of state.schedule.filter((s) => s.day_of_week === todayDow)) {
        if (l.start_time && l.end_time) {
          const [sh, sm] = l.start_time.split(':').map(Number), [eh, em] = l.end_time.split(':').map(Number);
          if (nowMin >= sh * 60 + sm && nowMin < eh * 60 + em) { liveStatus = `Сейчас идёт: ${l.subject} (до звонка ${eh * 60 + em - nowMin} мин.)`; break; }
          if (nowMin < sh * 60 + sm) { liveStatus = `Следующий урок: ${l.subject} в ${l.start_time}`; break; }
        }
      }
    }
    $('#schedule-live-status').textContent = liveStatus;
    const canEdit = ['admin', 'teacher', 'leader'].includes(state.user?.role);
    const list = $('#schedule-list');
    if (dayLessons.length === 0) { list.innerHTML = `<div class="settings-card muted">На этот день уроки ещё не добавлены.${canEdit ? ' Нажмите «Добавить урок».' : ''}</div>`; return; }
    list.innerHTML = dayLessons.map((l) => {
      let cur = false;
      if (state.selectedDay === todayDow && l.start_time && l.end_time) {
        const [sh, sm] = l.start_time.split(':').map(Number), [eh, em] = l.end_time.split(':').map(Number);
        cur = nowMin >= sh * 60 + sm && nowMin < eh * 60 + em;
      }
      return `<div class="lesson-card ${cur ? 'current-lesson' : ''}">
        <div class="lesson-top"><span class="lesson-num">Урок №${l.lesson_number}${cur ? ' • СЕЙЧАС' : ''}</span><span class="lesson-time">${escapeHtml(l.start_time || '')}${l.end_time ? ` – ${escapeHtml(l.end_time)}` : ''}</span></div>
        <div class="lesson-subject">${escapeHtml(l.subject)}</div>
        <div class="lesson-meta">${l.room ? `<span>Каб. ${escapeHtml(l.room)}</span>` : ''}${l.teacher ? `<span>${escapeHtml(l.teacher)}</span>` : ''}</div>
        ${l.notes ? `<p class="muted small" style="margin-top:8px">${escapeHtml(l.notes)}</p>` : ''}
        ${canEdit ? `<div class="inline-actions" style="margin-top:10px"><button type="button" class="btn btn-sm btn-ghost" data-edit-lesson="${l.id}">Изменить</button><button type="button" class="btn btn-sm btn-danger" data-del-lesson="${l.id}">Удалить</button></div>` : ''}
      </div>`;
    }).join('');
  }

  function openLessonModal(lesson = null) {
    openModal(lesson ? 'Редактировать урок' : 'Добавить урок', `
      <form id="lesson-form">
        <div class="form-grid-2">
          <div class="field"><label>День недели</label><select id="les-day" class="select-input" style="width:100%">${DAYS_RU.map((d) => `<option value="${d.id}" ${(lesson?.day_of_week || state.selectedDay) === d.id ? 'selected' : ''}>${d.full}</option>`).join('')}</select></div>
          <div class="field"><label>Номер урока</label><input type="number" id="les-num" min="1" max="12" value="${lesson?.lesson_number || 1}" required /></div>
        </div>
        <div class="field"><label>Предмет</label><input type="text" id="les-subject" value="${escapeHtml(lesson?.subject || '')}" placeholder="Алгебра" required /></div>
        <div class="form-grid-2">
          <div class="field"><label>Начало</label><input type="time" id="les-start" value="${escapeHtml(lesson?.start_time || '08:30')}" /></div>
          <div class="field"><label>Конец</label><input type="time" id="les-end" value="${escapeHtml(lesson?.end_time || '09:15')}" /></div>
        </div>
        <div class="form-grid-2">
          <div class="field"><label>Кабинет</label><input type="text" id="les-room" value="${escapeHtml(lesson?.room || '')}" placeholder="204" /></div>
          <div class="field"><label>Учитель</label><input type="text" id="les-teacher" value="${escapeHtml(lesson?.teacher || '')}" placeholder="Иванова М.П." /></div>
        </div>
        <div class="field"><label>Заметка</label><input type="text" id="les-notes" value="${escapeHtml(lesson?.notes || '')}" /></div>
        <button type="submit" class="btn btn-primary full-width">Сохранить</button>
      </form>
    `);
    $('#lesson-form').onsubmit = async (e) => {
      e.preventDefault();
      const body = { classId: state.user?.role === 'admin' ? state.selectedAcademicClassId : undefined, dayOfWeek: Number($('#les-day').value), lessonNumber: Number($('#les-num').value), subject: $('#les-subject').value.trim(), startTime: $('#les-start').value, endTime: $('#les-end').value, room: $('#les-room').value.trim(), teacher: $('#les-teacher').value.trim(), notes: $('#les-notes').value.trim() };
      try {
        if (lesson) await api(`/api/schedule/${lesson.id}`, { method: 'PATCH', body });
        else await api('/api/schedule', { method: 'POST', body });
        closeModal(); await loadSchedule();
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  function renderHomework() {
    const total = state.homework.length, done = state.homework.filter((h) => h.completed).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    $('#homework-progress-summary').textContent = total > 0 ? `Выполнено ${done} из ${total} заданий (${pct}%)` : 'Домашних заданий пока нет';
    $('#homework-progress-bar').style.width = `${pct}%`;
    const filtered = state.homework.filter((h) => (state.hwFilter === 'active' ? !h.completed : state.hwFilter === 'completed' ? h.completed : true));
    const todayIso = localDateIso();
    const canEdit = ['admin', 'teacher', 'leader'].includes(state.user?.role);
    const list = $('#homework-list');
    if (filtered.length === 0) { list.innerHTML = '<div class="settings-card muted">В этой категории заданий нет.</div>'; return; }
    list.innerHTML = filtered.map((h) => `
      <div class="hw-card ${h.completed ? 'done' : ''}">
        <button type="button" class="hw-check" data-toggle-hw="${h.id}" ${state.homeworkPending.has(h.id) ? 'disabled aria-busy="true"' : ''} title="${h.completed ? 'Отметить как невыполненное' : 'Отметить выполненным'}">${h.completed ? ico('check', 14) : ''}</button>
        <div class="hw-body">
          <div class="hw-top"><span class="tag">${escapeHtml(h.subject)}</span>${h.priority === 'high' ? '<span class="tag tag-high">Важно</span>' : ''}${!h.completed && h.dueDate < todayIso ? '<span class="tag tag-overdue">Просрочено</span>' : ''}<span class="muted small">Срок: ${escapeHtml(h.dueDate)}</span></div>
          <div style="font-weight:700;font-size:15.5px;margin-bottom:4px">${escapeHtml(h.title)}</div>
          ${h.description ? `<p class="muted small" style="white-space:pre-wrap">${escapeHtml(h.description)}</p>` : ''}
          ${canEdit ? `<div class="inline-actions" style="margin-top:8px"><button type="button" class="btn btn-sm btn-ghost" data-edit-hw="${h.id}">Изменить</button><button type="button" class="btn btn-sm btn-danger" data-del-hw="${h.id}">Удалить</button></div>` : ''}
        </div>
      </div>`).join('');
  }

  function openHomeworkModal(hw = null) {
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    openModal(hw ? 'Редактировать ДЗ' : 'Новое домашнее задание', `
      <form id="hw-form">
        <div class="form-grid-2">
          <div class="field"><label>Предмет</label><input type="text" id="hw-subject" value="${escapeHtml(hw?.subject || '')}" required /></div>
          <div class="field"><label>Срок сдачи</label><input type="date" id="hw-due" value="${escapeHtml(hw?.dueDate || tomorrow)}" required /></div>
        </div>
        <div class="field"><label>Краткое задание</label><input type="text" id="hw-title" value="${escapeHtml(hw?.title || '')}" required /></div>
        <div class="field"><label>Подробности</label><textarea id="hw-desc" rows="3">${escapeHtml(hw?.description || '')}</textarea></div>
        <div class="field"><label>Приоритет</label><select id="hw-priority" class="select-input" style="width:100%"><option value="normal" ${hw?.priority !== 'high' ? 'selected' : ''}>Обычный</option><option value="high" ${hw?.priority === 'high' ? 'selected' : ''}>Высокий</option></select></div>
        <button type="submit" class="btn btn-primary full-width">Сохранить</button>
      </form>
    `);
    $('#hw-form').onsubmit = async (e) => {
      e.preventDefault();
      const body = { classId: state.user?.role === 'admin' ? state.selectedAcademicClassId : undefined, subject: $('#hw-subject').value.trim(), title: $('#hw-title').value.trim(), description: $('#hw-desc').value.trim(), dueDate: $('#hw-due').value, priority: $('#hw-priority').value };
      try {
        if (hw) await api(`/api/homework/${hw.id}`, { method: 'PATCH', body });
        else await api('/api/homework', { method: 'POST', body });
        closeModal(); await loadHomework();
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  function updatePomoUI() {
    $('#pomo-display').textContent = formatSeconds(state.pomoSeconds);
    $('#pomo-mode-badge').textContent = state.pomoIsBreak ? 'Перерыв 5 мин' : 'Учёба 25 мин';
    $('#pomo-start').textContent = state.pomoTimer ? 'Пауза' : 'Старт';
  }
  function stopPomoTimer() {
    if (state.pomoTimer !== null) clearInterval(state.pomoTimer);
    state.pomoTimer = null;
    state.pomoDeadline = 0;
  }
  function tickPomoTimer(now = Date.now()) {
    if (!state.pomoDeadline) return;
    state.pomoSeconds = Math.max(0, Math.ceil((state.pomoDeadline - now) / 1000));
    if (state.pomoSeconds === 0) {
      stopPomoTimer();
      playNotificationSound();
      toast(state.pomoIsBreak ? 'Перерыв окончен!' : 'Пора на перерыв 5 мин.', 'success');
      state.pomoIsBreak = !state.pomoIsBreak;
      state.pomoSeconds = state.pomoIsBreak ? 300 : 1500;
    }
    updatePomoUI();
  }
  function clearPrivateWidgets() {
    stopPomoTimer();
    state.pomoSeconds = 1500;
    state.pomoIsBreak = false;
    state.grades = [];
    $('#quick-notes-area').value = '';
    $('#quick-notes-status').textContent = 'На этом устройстве';
    $('#grade-storage-status').textContent = '';
    renderGrades();
    updatePomoUI();
  }
  function hydratePrivateWidgets() {
    state.grades = readStoredGrades(state.user?.id);
    $('#quick-notes-area').value = readStoredNotes(state.user?.id);
    $('#quick-notes-status').textContent = 'На этом устройстве';
    $('#grade-storage-status').textContent = '';
    renderGrades();
  }
  function commitGrades() {
    const saved = saveWidgetValue('grades', state.grades);
    $('#grade-storage-status').textContent = saved ? '' : 'Не удалось сохранить оценки на устройстве.';
    renderGrades();
  }
  function renderGrades() {
    $('#grade-list-view').innerHTML = state.grades.map((g, i) => `<button type="button" class="grade-chip" data-rm-grade="${i}" aria-label="Удалить оценку ${g}">${g}</button>`).join('');
    if (state.grades.length === 0) { $('#grade-avg-badge').textContent = '—'; $('#grade-advice').textContent = 'Добавьте оценки для прогноза.'; return; }
    const sum = state.grades.reduce((a, b) => a + b, 0), avg = sum / state.grades.length;
    $('#grade-avg-badge').textContent = avg.toFixed(2);
    if (avg >= 4.5) $('#grade-advice').textContent = 'Отличный результат — твёрдая пятёрка.';
    else {
      const target = avg >= 3.5 ? 4.5 : 3.5;
      const need5 = Math.max(0, Math.ceil((target * state.grades.length - sum) / (5 - target)));
      $('#grade-advice').textContent = `До ${target === 4.5 ? '5 (4.50)' : '4 (3.50)'} нужно пятёрок подряд: ${need5}.`;
    }
  }

  function renderClassmates() {
    const myClassOnly = state.users.filter((u) => state.user?.role === 'admin' || u.classId === state.user?.classId || u.role === 'admin');
    $('#classmates-count').textContent = state.user?.role === 'admin' ? `Всего в школе: ${myClassOnly.length}` : `В классе ${state.className}: ${myClassOnly.length}`;
    $('#classmates-list').innerHTML = myClassOnly.map((u) => {
      const friendBtn = renderFriendActionHtml(u, { compact: true });
      return `
      <div class="classmate-card">
        ${renderAvatarHtml(u)}
        <div class="classmate-info">
          <div class="classmate-name">${escapeHtml(u.displayName)} ${escapeHtml(u.statusEmoji || '')}</div>
          <div class="muted small">@${escapeHtml(u.username)} • ${escapeHtml(u.className || '')} • ${escapeHtml(ROLE_SHORT[u.role] || 'Ученик')}</div>
          <div class="muted small" style="${u.isOnline ? 'color:var(--success);font-weight:600' : ''}">${formatLastSeen(u.lastSeen, u.isOnline)}</div>
        </div>
        ${u.id !== state.user?.id ? `<div class="inline-actions">
          ${friendBtn}
          <button type="button" class="btn btn-sm btn-primary" data-cm-dm="${escapeHtml(u.id)}">Написать</button>
        </div>` : '<span class="tag">Вы</span>'}
      </div>`;
    }).join('');
  }

  // ==================== SETTINGS & ADMIN ====================
  function hydrateSettingsUI() {
    const u = state.user, s = state.settings;
    if (!u || !s) return;
    $('#rail-profile-btn').innerHTML = renderAvatarHtml(u, 'avatar-sm');
    $('#settings-avatar-preview').outerHTML = renderAvatarHtml(u, 'avatar-lg').replace('<div class="avatar', '<div id="settings-avatar-preview" class="avatar');
    $('#settings-profile-name').textContent = `${u.displayName} ${u.statusEmoji || ''}`;
    $('#settings-profile-meta').textContent = `@${u.username} • ${u.email} • Класс ${u.className || state.className} • ${ROLE_LABELS[u.role] || 'Ученик'}`;

    $('#prof-display-name').value = u.displayName || '';
    $('#prof-username').value = u.username || '';
    $('#prof-status-emoji').value = u.statusEmoji || '';
    $('#prof-avatar-color').value = u.avatarColor || '#2AABEE';
    $('#prof-bio').value = u.bio || '';

    hydratePreferenceUI();

    const isAdmin = u.role === 'admin', isManager = u.role === 'admin' || u.role === 'teacher';
    const isAcad = ['admin', 'teacher', 'leader'].includes(u.role);
    $$('.admin-only').forEach((el) => el.classList.toggle('hidden', !isAdmin));
    $$('.manager-only').forEach((el) => el.classList.toggle('hidden', !isManager));
    $$('.academic-editor-only').forEach((el) => el.classList.toggle('hidden', !isAcad));
    if ($('#tab-btn-manage')) $('#tab-btn-manage').innerHTML = `${ico('shield', 15)} ${isAdmin ? 'Администрирование' : 'Мой класс'}`;
    if ($('#rail-admin-label')) $('#rail-admin-label').textContent = isAdmin ? 'Админ' : 'Класс';
    populateClassSelectors();
  }

  function hydratePreferenceUI() {
    const s = state.settings;
    if (!s) return;
    syncSettingsChoiceButtons(s);
    $('#pref-wallpaper').value = s.wallpaper;
    if ($('#pref-bubble-style')) $('#pref-bubble-style').value = s.bubbleStyle || 'classic';
    $('#pref-font-size').value = String(s.fontSize);
    $('#pref-bubble-radius').value = String(s.bubbleRadius);
    if ($('#pref-animations')) $('#pref-animations').checked = s.animationsEnabled !== false;
    if ($('#pref-large-emojis')) $('#pref-large-emojis').checked = s.largeEmojis !== false;
    $('#pref-compact-mode').checked = s.compactMode;
    $('#pref-send-on-enter').checked = s.sendOnEnter;

    $('#priv-last-seen').value = s.showLastSeen;
    $('#priv-allow-dm').value = s.allowDm;
    $('#priv-allow-group').value = s.allowGroupAdd;
    if ($('#priv-allow-friends')) $('#priv-allow-friends').value = s.allowFriendRequests || 'all';
    if ($('#priv-show-typing')) {
      $('#priv-show-typing').checked=s.showTyping!==false;
      $('#priv-show-typing').disabled=window.MESSENGER_B_CONFIG?.AUTHENTICATED_ACTIVITY!==true;
      $('#typing-unavailable-note')?.classList.toggle('hidden',!$('#priv-show-typing').disabled);
    }
    $('#priv-read-receipts').checked = s.showReadReceipts;
    if ($('#priv-hide-preview')) $('#priv-hide-preview').checked = Boolean(s.hideNotifPreview);
    $('#btn-remove-pin').classList.toggle('hidden', !s.hasAppLockPin);

    $('#notif-sound').checked = s.soundEnabled;
    $('#notif-desktop').checked = s.desktopNotifications;
  }

  function populateClassSelectors() {
    const opts = state.classes.map((c) => `<option value="${c.id}" ${c.id === state.selectedAcademicClassId ? 'selected' : ''}>Класс ${escapeHtml(c.name)}</option>`).join('');
    if ($('#schedule-class-select')) $('#schedule-class-select').innerHTML = opts;
    if ($('#homework-class-select')) $('#homework-class-select').innerHTML = opts;
  }

  function syncSettingsChoiceButtons(settings = state.settings) {
    if (!settings) return;
    const mark = (button, active) => {
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    };
    $$('#pref-theme-group [data-theme-val]').forEach((b) => mark(b, b.dataset.themeVal === settings.theme));
    $$('#pref-accent-group [data-accent-val]').forEach((b) => mark(b, b.dataset.accentVal === settings.accent));
  }

  let settingsSaveQueue = Promise.resolve();
  let settingsSaveRevision = 0;
  let confirmedSettings = null;
  let privacyLoadGeneration = 0;
  let adminLoadGeneration = 0;
  function setSettingsSaveStatus(message = '', error = false) {
    const status = $('#settings-save-status');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('save-error', error);
  }
  async function saveSettingPatch(patch) {
    if (!state.user || !state.settings || appLocked || logoutPending) return false;
    const userId = state.user.id;
    const isCurrent = capturePrivateState();
    const current = () => isCurrent() && !logoutPending;
    if (!confirmedSettings) confirmedSettings = { ...state.settings };
    const changes = { ...patch };
    const next = { ...state.settings, ...changes };
    // Never put a raw PIN in state, and never optimistically claim a PIN exists.
    delete next.appLockPin;
    delete next.removeAppLockPin;
    const revision = ++settingsSaveRevision;
    applySettings(next);
    syncSettingsChoiceButtons(next);
    setSettingsSaveStatus('Сохранение…');

    const task = settingsSaveQueue.then(async () => {
      if (!current()) return false;
      try {
        const res = await api('/api/settings', { method: 'PATCH', body: changes, expectedUserId: userId });
        if (!current()) return false;
        if (!res.settings || typeof res.settings !== 'object') throw Error('Сервер не подтвердил сохранение настроек');
        if (changes.appLockPin && res.settings.hasAppLockPin !== true ||
            changes.removeAppLockPin && res.settings.hasAppLockPin !== false) throw Error('Сервер не подтвердил изменение PIN');
        confirmedSettings = { ...res.settings };
        if (revision === settingsSaveRevision) {
          applySettings(res.settings);
          hydratePreferenceUI();
          setSettingsSaveStatus('Настройки сохранены');
        }
        return true;
      } catch (err) {
        if (!current()) return false;
        if (revision === settingsSaveRevision) {
          applySettings(confirmedSettings || state.settings);
          hydratePreferenceUI();
          setSettingsSaveStatus('Не удалось подтвердить сохранение', true);
        }
        toast(err.message || 'Не удалось сохранить настройки', 'error');
        return false;
      }
    });
    settingsSaveQueue = task.then(() => {}, () => {});
    return task;
  }

  async function loadPrivacyLists() {
    if (!state.user || appLocked || logoutPending) return;
    const generation = ++privacyLoadGeneration;
    const isCurrent = capturePrivateState();
    const userId = state.user.id;
    try {
      const [blk, ses] = await Promise.all([api('/api/privacy/blocked', { expectedUserId: userId }), api('/api/auth/sessions', { expectedUserId: userId })]);
      if (!isCurrent() || logoutPending || generation !== privacyLoadGeneration) return;
      state.blockedIds = new Set(blk.blocked.map((b) => b.id));
      $('#blocked-users-list').innerHTML = blk.blocked.length === 0 ? '<span class="muted small">Чёрный список пуст</span>'
        : blk.blocked.map((u) => `<div class="list-row"><span>${escapeHtml(u.displayName)} (@${escapeHtml(u.username)})</span><button type="button" class="btn btn-sm btn-ghost" data-unblock="${u.id}">Разблокировать</button></div>`).join('');
      const sessionNote = ses.complete === false
        ? '<p class="muted small">Supabase не показывает браузерному приложению полный перечень других устройств. Кнопка выше отзывает остальные сеансы на стороне Auth.</p>'
        : '';
      $('#sessions-list').innerHTML = sessionNote + ses.sessions.map((s) => `<div class="list-row"><div><div style="font-weight:600;font-size:13.5px">${s.isCurrent ? 'Текущее устройство' : 'Другая сессия'}</div><div class="muted small">${escapeHtml(s.deviceInfo.slice(0, 68))}</div></div><span class="tag">Активна</span></div>`).join('');
    } catch {}
  }

  async function loadDedicatedAdminPanel() {
    if (appLocked || logoutPending || (state.user?.role !== 'admin' && state.user?.role !== 'teacher')) return;
    const generation = ++adminLoadGeneration;
    const isCurrent = capturePrivateState();
    const userId = state.user.id;
    try {
      const [st, usersData] = await Promise.all([api('/api/manage/stats', { expectedUserId: userId }), api('/api/users', { expectedUserId: userId })]);
      if (!isCurrent() || logoutPending || generation !== adminLoadGeneration || !['admin', 'teacher'].includes(state.user?.role)) return;
      state.users = usersData.users || state.users;
      const visibleUsers = state.user.role === 'admin'
        ? state.users
        : state.users.filter((user) => user.classId === state.user.classId);
      const onlineNow = visibleUsers.filter((user) => user.isOnline).length;
      if ($('#badge-online')) { $('#badge-online').textContent = String(onlineNow); $('#badge-online').classList.remove('hidden'); }
      if ($('#mbadge-online')) { $('#mbadge-online').textContent = String(onlineNow); $('#mbadge-online').classList.remove('hidden'); }
      if ($('#admin-page-title')) $('#admin-page-title').textContent = state.user.role === 'admin' ? 'Админ-панель' : `Управление классом ${state.className}`;
      if ($('#adm-stats-title')) $('#adm-stats-title').textContent = `Статистика • ${st.scopeLabel || 'Вся школа'}`;
      if ($('#adm-stats-grid')) {
        $('#adm-stats-grid').innerHTML =
          `<div class="stat-box"><div class="stat-val" style="color:var(--success)">${onlineNow}</div><div class="stat-lbl">В сети сейчас</div></div>` +
          `<div class="stat-box"><div class="stat-val">${st.users ?? state.users.length}</div><div class="stat-lbl">Пользователей</div></div>` +
          (st.scope === 'school' ? `<div class="stat-box"><div class="stat-val">${st.classes ?? state.classes.length}</div><div class="stat-lbl">Классов</div></div>` : `<div class="stat-box"><div class="stat-val">${st.leaders ?? 0}</div><div class="stat-lbl">Старост</div></div>`) +
          `<div class="stat-box"><div class="stat-val">${st.messages ?? '—'}</div><div class="stat-lbl">Сообщений</div></div>` +
          `<div class="stat-box"><div class="stat-val">${st.homework ?? 0}</div><div class="stat-lbl">ДЗ</div></div>`;
      }
      if ($('#adm-classes-chips')) $('#adm-classes-chips').innerHTML = state.classes.map((c) => `<span class="tag">${escapeHtml(c.name)}</span>`).join('');
      renderDedicatedAdminPanel();
    } catch {}
  }

  function renderDedicatedAdminPanel() {
    const el = $('#adm-users-list');
    if (!el || !state.user) return;
    const isAdmin = state.user.role === 'admin';
    const q = ($('#adm-user-search')?.value || '').trim().toLowerCase();
    const filter = $('#adm-user-filter')?.value || 'all';
    let list = isAdmin ? state.users : state.users.filter((u) => u.classId === state.user.classId);
    const onlineCount = list.filter((u) => u.isOnline).length;
    const onlineStat = $('#adm-stats-grid .stat-box .stat-val');
    if (onlineStat) onlineStat.textContent = String(onlineCount);
    if ($('#adm-users-heading')) $('#adm-users-heading').textContent = `Все пользователи (${list.length}) • В сети: ${onlineCount}`;
    if ($('#badge-online')) { $('#badge-online').textContent = String(onlineCount); $('#badge-online').classList.remove('hidden'); }
    if ($('#mbadge-online')) { $('#mbadge-online').textContent = String(onlineCount); $('#mbadge-online').classList.remove('hidden'); }

    list = list.filter((u) => {
      if (filter === 'online' && !u.isOnline) return false;
      if (['admin', 'teacher', 'leader', 'student'].includes(filter) && u.role !== filter) return false;
      if (q && !(u.displayName + ' ' + u.username + ' ' + (u.email || '') + ' ' + (u.className || '')).toLowerCase().includes(q)) return false;
      return true;
    });
    if (list.length === 0) { el.innerHTML = '<div class="muted small" style="padding:12px">Пользователи не найдены.</div>'; return; }
    el.innerHTML = list.map((u) => {
      const st = u.isOnline ? '<span style="color:var(--success);font-weight:600">в сети</span>' : escapeHtml(formatLastSeen(u.lastSeen, false));
      const left = `<div style="display:flex;align-items:center;gap:10px;min-width:0">${renderAvatarHtml(u, 'avatar-sm')}<div style="min-width:0"><div style="font-weight:700">${escapeHtml(u.displayName)} <span class="muted small">@${escapeHtml(u.username)}</span></div><div class="muted small">${st} • Класс ${escapeHtml(u.className || '7Б')}${u.email ? ' • ' + escapeHtml(u.email) : ''}</div></div></div>`;
      if (u.id === state.user.id) return `<div class="list-row" style="flex-wrap:wrap">${left}<span class="tag">Вы • ${escapeHtml(ROLE_SHORT[u.role] || '')}</span></div>`;
      if (isAdmin) {
        const clsOpts = state.classes.map((c) => `<option value="${c.id}" ${c.id === u.classId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
        return `<div class="list-row" style="flex-wrap:wrap">${left}<div class="inline-actions">
          <select class="select-input" style="min-width:85px;padding:6px 8px" data-adm-class="${u.id}">${clsOpts}</select>
          <select class="select-input" style="min-width:135px;padding:6px 8px" data-adm-role="${u.id}">
            <option value="student" ${u.role === 'student' ? 'selected' : ''}>Ученик</option>
            <option value="leader" ${u.role === 'leader' ? 'selected' : ''}>Староста</option>
            <option value="teacher" ${u.role === 'teacher' ? 'selected' : ''}>Классрук</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Админ</option>
          </select>
          <button type="button" class="btn btn-sm btn-ghost" data-adm-dm="${u.id}" title="Написать">${ico('chats', 15)}</button>
        </div></div>`;
      }
      const canT = ['student', 'leader'].includes(u.role) && u.classId === state.user.classId;
      return `<div class="list-row" style="flex-wrap:wrap">${left}<div class="inline-actions">${canT ? `<button type="button" class="btn btn-sm ${u.role === 'leader' ? 'btn-danger' : 'btn-primary'}" data-adm-leader="${u.id}" data-next-role="${u.role === 'leader' ? 'student' : 'leader'}">${u.role === 'leader' ? 'Снять старосту' : 'Назначить старостой'}</button>` : `<span class="tag">${escapeHtml(ROLE_SHORT[u.role] || '')}</span>`}<button type="button" class="btn btn-sm btn-ghost" data-adm-dm="${u.id}">${ico('chats', 15)}</button></div></div>`;
    }).join('');
  }

  function renderAdminUsers() {
    const el = $('#admin-users-list');
    if (!el || !state.user) return;
    const isAdmin = state.user.role === 'admin';
    $('#manage-users-title').textContent = isAdmin ? 'Управление пользователями' : `Ученики класса ${state.className}`;
    const list = isAdmin ? state.users : state.users.filter((u) => u.classId === state.user.classId && ['student', 'leader'].includes(u.role));
    el.innerHTML = list.map((u) => `<div class="list-row"><div><div style="font-weight:600">${escapeHtml(u.displayName)} <span class="muted small">@${escapeHtml(u.username)}</span></div><div class="muted small">Класс ${escapeHtml(u.className || '')} • ${escapeHtml(ROLE_LABELS[u.role] || '')}</div></div>${u.id === state.user.id ? '<span class="tag">Вы</span>' : `<button type="button" class="btn btn-sm btn-ghost" onclick="document.querySelector('[data-section=admin]').click()">Открыть в Админке</button>`}</div>`).join('');
  }

  // ==================== FRIEND ACTIONS ====================
  async function handleSendFriendRequest(userId) {
    if (!userId || state.friendActionPending.has(`add:${userId}`)) return;
    state.friendActionPending.add(`add:${userId}`);
    try {
      const res = await api('/api/friends/request', { method: 'POST', body: { userId } });
      if (res.info === 'already_friends') toast('Этот пользователь уже у вас в друзьях', 'info');
      else if (res.info === 'already_pending') toast('Заявка уже отправлена и ожидает ответа', 'info');
      else if (res.status === 'accepted') toast('Встречная заявка принята — вы теперь друзья!', 'success');
      else toast('Заявка в друзья отправлена', 'success');
      await loadFriends();
      await loadUsers();
    } catch (err) {
      toast(err.message || 'Не удалось отправить заявку', 'error');
    } finally {
      state.friendActionPending.delete(`add:${userId}`);
    }
  }

  async function handleAcceptFriend(friendshipId) {
    const id = Number(friendshipId);
    if (!id || state.friendActionPending.has(`acc:${id}`)) return;
    state.friendActionPending.add(`acc:${id}`);
    try {
      await api(`/api/friends/${id}/accept`, { method: 'POST' });
      toast('Заявка принята! Теперь вы друзья.', 'success');
      await loadFriends();
      await loadUsers();
    } catch (err) {
      toast(err.message || 'Не удалось принять заявку', 'error');
    } finally {
      state.friendActionPending.delete(`acc:${id}`);
    }
  }

  async function handleRemoveFriend(friendshipId, kind = '') {
    const id = Number(friendshipId);
    if (!id || state.friendActionPending.has(`rem:${id}`)) return;
    state.friendActionPending.add(`rem:${id}`);
    try {
      await api(`/api/friends/${id}`, { method: 'DELETE' });
      if (kind === 'cancel') toast('Исходящая заявка отменена');
      else if (kind === 'decline') toast('Заявка отклонена');
      else if (kind === 'unfriend') toast('Пользователь удалён из друзей');
      else toast('Список друзей обновлён');
      await loadFriends();
      await loadUsers();
    } catch (err) {
      toast(err.message || 'Не удалось обновить список друзей', 'error');
    } finally {
      state.friendActionPending.delete(`rem:${id}`);
    }
  }

  // ==================== NAVIGATION & BOOT ====================
  function switchSection(section) {
    if (!['chats','announcements','schedule','homework','widgets','admin','settings'].includes(section)) return;
    if (section === 'announcements') {
      switchSection('chats');
      const ann = state.chats.find((c) => c.type === 'announcements') || state.chats.find((c) => c.type === 'school_announcements');
      if (ann) openChat(ann.id);
      $$('.rail-btn[data-section], .mnav-btn[data-section]').forEach((b) => { const active = b.dataset.section === 'announcements'; b.classList.toggle('active', active); b.setAttribute('aria-current', active ? 'page' : 'false'); });
      return;
    }
    if (section !== 'chats') { stopVoiceRecording(false); stopTypingActivity(); }
    state.activeSection = section;
    if (section !== 'chats') $('#app-shell')?.classList.remove('in-mobile-chat');
    $$('.section-view').forEach((v) => v.classList.toggle('active', v.id === `section-${section}`));
    $$('.rail-btn[data-section], .mnav-btn[data-section]').forEach((b) => { const active = b.dataset.section === section; b.classList.toggle('active', active); b.setAttribute('aria-current', active ? 'page' : 'false'); });
    if (section === 'admin') loadDedicatedAdminPanel();
    else if (section === 'settings') { hydrateSettingsUI(); }
    else if (section === 'schedule') renderSchedule();
    else if (section === 'homework') renderHomework();
    else if (section === 'widgets') { loadFriends(); renderClassmates(); }
  }

  function clearPrivateAppState() {
    ++privateStateEpoch;
    ++settingsSaveRevision;
    ++privacyLoadGeneration;
    ++adminLoadGeneration;
    confirmedSettings = null;
    setSettingsSaveStatus();
    for (const id of ['#priv-pin-input', '#pwd-current', '#pwd-new', '#prof-display-name', '#prof-username', '#prof-status-emoji', '#prof-bio', '#avatar-upload-input']) {
      const input = $(id);
      if (input) input.value = '';
    }
    for (const id of ['#blocked-users-list', '#sessions-list', '#admin-users-list', '#adm-users-list', '#adm-stats-grid']) $(id)?.replaceChildren();
    for (const id of ['#btn-set-pin', '#btn-remove-pin', '#profile-form button[type="submit"]', '#password-form button[type="submit"]']) if ($(id)) $(id).disabled = false;
    ++state.chatOpenToken;
    ++messageLoadGeneration;
    stopVoiceRecording(false);
    stopTypingActivity();
    pickerContexts.clear();
    state.attachmentJobs.clear();
    state.textOperations.clear();
    state.readReceipts.clear();
    clearPrivateWidgets();
    if (state.activeAudio) { state.activeAudio.audio.pause(); state.activeAudio = null; }
    renderAttachmentStatus();
    stopLiveSync();
    state.replyTo = null;
    state.editingMsg = null;
    state.searchMode = false;
    state.drafts = Object.create(null);
    $('#message-input').value = '';
    $('#in-chat-search-input').value = '';
    closeModal();
    $('#lightbox').classList.add('hidden');
    $('#lightbox-img').removeAttribute('src');
    $('#toast-container').replaceChildren();
    updateComposerContext();
    closeMentionPopover();
    state.schedule = [];
    state.homework = [];
    state.lastFriendSearchUser = null;
    handledLiveMessageIds.clear();
    notifiedMessageIds.clear();
    state.chatMessagesReady = false;
    state.syncCursor = null;
    state.newBelowCount = 0;
    state.reactionPending.clear();
    state.chats = [];
    state.activeChatMembers = [];
    state.activeChatId = null;
    state.messages = [];
    state.users = [];
    state.friends = [];
    state.incomingRequests = [];
    state.outgoingRequests = [];
    state.messageCache.clear();
    state.chatMembersCache.clear();
    for (const activity of state.activityMap.values()) for (const entry of activity.values()) clearTimeout(entry.timer);
    state.activityMap.clear();
    renderChatList();
    renderMessages(false);
  }

  async function initializeAuthenticatedApp() {
    if (!state.user || appLocked) return;
    if (appInitPromise) return appInitPromise;
    if (initializedAppUserId === state.user.id) return;

    const userId = state.user.id;
    const isCurrent = capturePrivateState();
    const task = (async () => {
      hydratePrivateWidgets();
      $('#app-shell').classList.remove('hidden');
      hydrateSettingsUI();
      if (state.activeSection === 'settings' && $('#settings-tab-privacy')?.classList.contains('active')) void loadPrivacyLists();
      updateNotifPromptUI();
      renderEmojiGrid();
      connectRealtime();
      await refreshAllData();
      if (!isCurrent()) return;
      initializedAppUserId = userId;
      startLiveSync();

      if (window.MESSENGER_B_CONFIG?.VAPID_PUBLIC_KEY && 'Notification' in window && Notification.permission === 'granted') {
        ensureWebPushSubscription({ create: false })
          .then(() => updateNotifPromptUI())
          .catch((err) => {
            lastWebPushError = describeWebPushError(err);
            console.warn('[Web Push] Existing subscription sync:', err);
            updateNotifPromptUI();
          });
      }
      const requestedChatId = pendingNotificationChatId || Number(new URLSearchParams(location.search).get('openChat'));
      pendingNotificationChatId = null;
      const requestedChat = requestedChatId ? state.chats.find((c) => Number(c.id) === requestedChatId) : null;
      const general = state.chats.find((c) => c.type === 'class' && c.classId === state.user.classId) || state.chats.find((c) => c.type === 'class') || state.chats[0];
      if (requestedChat) {
        openChat(requestedChat.id);
        history.replaceState({}, '', location.pathname);
      } else if (general && window.innerWidth > 820) openChat(general.id);
    })();

    appInitPromise = task;
    try { await task; }
    finally { if (appInitPromise === task) appInitPromise = null; }
  }

  async function enterApp(meData, options = {}) {
    if (passwordRecoveryPending && options.allowRecovery !== true) return;
    if (state.user?.id !== meData.user.id) ++privateStateEpoch;
    state.user = meData.user;
    state.drafts = Object.create(null);
    state.classes = meData.classes || state.classes;
    state.className = meData.user.className || meData.defaultClass || '7Б';
    state.selectedAcademicClassId = meData.user.classId || state.classes[0]?.id || null;
    state.blockedIds = new Set(meData.blockedIds || []);
    applySettings(meData.settings);
    confirmedSettings = { ...meData.settings };

    $('#sidebar-class-title').textContent = `Класс ${state.className}`;
    $('#auth-view').classList.add('hidden');
    const needsPin = Boolean(state.settings?.hasAppLockPin) && sessionStorage.getItem('mb_pin_unlocked') !== String(state.user.id);
    appLocked = needsPin;
    if (needsPin) {
      $('#app-shell').classList.add('hidden');
      $('#pin-lock-screen').classList.remove('hidden');
      $('#pin-unlock-error').classList.add('hidden');
      $('#pin-unlock-input').value = '';
      setTimeout(() => $('#pin-unlock-input')?.focus(), 0);
      return;
    }

    state.drafts = loadDrafts(state.user.id);
    $('#pin-lock-screen').classList.add('hidden');
    await initializeAuthenticatedApp();
  }

  async function boot() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
        .then(() => updateNotifPromptUI())
        .catch((err) => console.warn('[Service Worker] Registration failed:', err));
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault(); state.deferredInstallPrompt = e;
      $('#pwa-install-btn-auth').classList.remove('hidden'); $('#pwa-install-btn-settings').classList.remove('hidden');
    });
    const notesEl = $('#quick-notes-area');
    notesEl.addEventListener('input', () => {
      if (!state.user || appLocked || logoutPending) return;
      const saved = saveWidgetValue('quick_notes', notesEl.value);
      $('#quick-notes-status').textContent = saved ? 'На этом устройстве' : 'Не удалось сохранить';
    });
    renderGrades(); updatePomoUI();

    try {
      const cfg = await api('/api/config');
      state.className = cfg.defaultClass || '7Б'; state.classes = cfg.classes || [];
      $('#auth-class-name').textContent = `Основной класс ${state.className} • Учебный мессенджер`;
      const regSel = $('#reg-class-select');
      if (regSel && state.classes.length > 0) {
        regSel.innerHTML = state.classes.map((c) => `<option value="${c.id}" ${c.id === cfg.defaultClassId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
      }
    } catch {}

    try {
      const me = await api('/api/auth/me');
      if (passwordRecoveryPending) return;
      await enterApp(me);
    } catch (error) {
      if (error?.status !== 401) console.warn('[Boot] Initialization failed:', error?.message || 'Unknown error');
      $('#app-shell').classList.add('hidden');
      $('#auth-view').classList.remove('hidden');
    }
  }

  // ==================== EVENT LISTENERS ====================
  const recoveryForms = {
    request: $('#recovery-request-form'),
    update: $('#recovery-update-form'),
  };
  function showRecoveryView(mode) {
    $('#login-form').classList.toggle('hidden', mode !== 'login');
    $('#register-form').classList.toggle('hidden', mode !== 'login' || !$('#register-tab').classList.contains('active'));
    recoveryForms.request.classList.toggle('hidden', mode !== 'request');
    recoveryForms.update.classList.toggle('hidden', mode !== 'update');
    $('#auth-tabs').classList.toggle('hidden', mode !== 'login');
    $('#recovery-status').classList.add('hidden');
    if (mode === 'request') {
      recoveryForms.request.elements.email.value = $('#login-form').elements.identifier.value.trim();
      $('#recovery-request-error').classList.add('hidden');
    }
    if (mode === 'update') $('#recovery-update-error').classList.add('hidden');
  }

  function showLoginWithRecoveryStatus(message = '') {
    showRecoveryView('login');
    if (message) {
      $('#recovery-status').textContent = message;
      $('#recovery-status').classList.remove('hidden');
    }
    $('#auth-view').classList.remove('hidden');
  }

  const activatePasswordRecovery = () => {
    if (state.user) {
      saveCurrentDraft();
      appLocked = true;
      initializedAppUserId = null;
      appInitPromise = null;
      clearPrivateAppState();
      state.user = null;
      setTimeout(() => { void window.__cloudDisconnectRealtime?.(); }, 0);
    }
    passwordRecoveryPending = true;
    window.__MB_PASSWORD_RECOVERY_PENDING__ = true;
    $('#app-shell').classList.add('hidden');
    $('#pin-lock-screen').classList.add('hidden');
    $('#auth-view').classList.remove('hidden');
    showRecoveryView('update');
  };
  document.addEventListener('messenger-b:session-changed', () => {
    if (!state.user || passwordRecoveryPending) return;
    saveCurrentDraft();
    appLocked = true;
    $('#app-shell').classList.add('hidden');
    $('#pin-lock-screen').classList.add('hidden');
    sessionStorage.removeItem('mb_pin_unlocked');
    clearPrivateAppState();
    state.user = null;
    location.reload();
  });
  document.addEventListener('messenger-b:password-recovery', activatePasswordRecovery);
  if (passwordRecoveryPending) activatePasswordRecovery();
  document.addEventListener('messenger-b:password-recovery-error', () => {
    showLoginWithRecoveryStatus('Ссылка для восстановления недействительна или устарела. Запросите новую ссылку.');
  });
  $$(".auth-tab").forEach((btn) => btn.addEventListener('click', () => {
    $$(".auth-tab").forEach((b) => b.classList.remove('active')); btn.classList.add('active');
    showRecoveryView('login');
  }));
  $('#forgot-password-btn').addEventListener('click', () => showRecoveryView('request'));
  $$("[data-recovery-back]").forEach((btn) => btn.addEventListener('click', () => showRecoveryView('login')));

  recoveryForms.request.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('#recovery-request-error');
    errorEl.classList.add('hidden');
    const submit = recoveryForms.request.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await api('/api/auth/recovery/request', { method: 'POST', body: { email: recoveryForms.request.elements.email.value.trim() } });
      showLoginWithRecoveryStatus('Если адрес зарегистрирован, письмо со ссылкой для восстановления будет отправлено.');
    } catch (err) {
      errorEl.textContent = err.message || 'Не удалось отправить запрос. Попробуйте позже.';
      errorEl.classList.remove('hidden');
    } finally { submit.disabled = false; }
  });

  recoveryForms.update.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('#recovery-update-error');
    errorEl.classList.add('hidden');
    const fd = new FormData(recoveryForms.update);
    const password = String(fd.get('password') || '');
    if (password !== String(fd.get('confirmPassword') || '')) {
      errorEl.textContent = 'Пароли не совпадают.';
      errorEl.classList.remove('hidden');
      return;
    }
    const submit = recoveryForms.update.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await api('/api/auth/recovery/update', { method: 'POST', body: { password } });
      recoveryForms.update.reset();
      const status = $('#recovery-status');
      status.textContent = 'Пароль изменён. Теперь можно перейти в Мессенджер.';
      status.classList.remove('hidden');
      $('#auth-tabs').classList.add('hidden');
      recoveryForms.update.classList.add('hidden');
      $('#recovery-continue-btn').classList.remove('hidden');
    } catch (err) {
      errorEl.textContent = err.message || 'Не удалось изменить пароль. Запросите новую ссылку и повторите попытку.';
      errorEl.classList.remove('hidden');
    } finally { submit.disabled = false; }
  });

  $('#recovery-continue-btn').addEventListener('click', async () => {
    try {
      $('#recovery-continue-btn').disabled = true;
      await enterApp(await api('/api/auth/me'), { allowRecovery: true });
      passwordRecoveryPending = false;
      window.__MB_PASSWORD_RECOVERY_PENDING__ = false;
      $('#recovery-continue-btn').classList.add('hidden');
      $('#recovery-status').classList.add('hidden');
    } catch (err) {
      $('#recovery-continue-btn').disabled = false;
      $('#recovery-status').textContent = err.message || 'Не удалось открыть Мессенджер. Попробуйте войти вручную.';
    }
  });

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const errEl = $('#login-error'); errEl.classList.add('hidden');
    const fd = new FormData(e.target);
    try {
      await api('/api/auth/login', { method: 'POST', body: { identifier: fd.get('identifier'), password: fd.get('password') } });
      await enterApp(await api('/api/auth/me'));
    } catch (err) { errEl.textContent = err.message; errEl.classList.remove('hidden'); }
  });
  $('#register-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const errEl = $('#register-error'); errEl.classList.add('hidden');
    const fd = new FormData(e.target);
    try {
      await api('/api/auth/register', { method: 'POST', body: { displayName: fd.get('displayName'), username: fd.get('username'), email: fd.get('email'), password: fd.get('password') } });
      await enterApp(await api('/api/auth/me'));
      toast('Добро пожаловать в Мессенджер Б!', 'success');
    } catch (err) { errEl.textContent = err.message; errEl.classList.remove('hidden'); }
  });

  $('#pin-unlock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submit = $('#pin-unlock-form button[type="submit"]');
    if (submit.disabled || !state.user || !appLocked) return;
    const userId = state.user.id, epoch = privateStateEpoch;
    const current = () => state.user?.id === userId && privateStateEpoch === epoch && appLocked && !logoutPending;
    submit.disabled = true;
    $('#pin-unlock-error').classList.add('hidden');
    try {
      const res = await api('/api/settings/verify-pin', { method: 'POST', body: { pin: $('#pin-unlock-input').value.trim() }, expectedUserId: userId });
      if (!current()) return;
      if (res.valid) {
        // Finish/cancel older preference writes before reading authoritative state.
        await settingsSaveQueue;
        if (!current()) return;
        const fresh = await api('/api/auth/me', { expectedUserId: userId });
        if (!current() || fresh.user?.id !== userId) return;
        state.user = fresh.user;
        state.blockedIds = new Set(fresh.blockedIds || []);
        applySettings(fresh.settings);
        confirmedSettings = { ...fresh.settings };
        sessionStorage.setItem('mb_pin_unlocked', String(state.user.id));
        appLocked = false;
        state.drafts = loadDrafts(state.user?.id);
        $('#pin-lock-screen').classList.add('hidden');
        $('#pin-unlock-input').value = '';
        await initializeAuthenticatedApp();
      } else {
        $('#pin-unlock-error').textContent = res.locked ? 'Слишком много попыток. Попробуйте позже.' : 'Неверный PIN-код';
        $('#pin-unlock-error').classList.remove('hidden');
        $('#pin-unlock-input').value = '';
        $('#pin-unlock-input').focus();
      }
    } catch (err) {
      if (!current()) return;
      $('#pin-unlock-error').textContent = err.message || 'Не удалось проверить PIN-код';
      $('#pin-unlock-error').classList.remove('hidden');
    } finally { submit.disabled = false; }
  });
  $('#quick-lock-btn').addEventListener('click', async () => {
    if (!state.settings?.hasAppLockPin) return;
    saveCurrentDraft();
    sessionStorage.removeItem('mb_pin_unlocked');
    appLocked = true;
    initializedAppUserId = null;
    appInitPromise = null;
    $('#app-shell').classList.add('hidden');
    $('#pin-lock-screen').classList.remove('hidden');
    $('#pin-unlock-error').classList.add('hidden');
    $('#pin-unlock-input').value = '';
    const disconnect = window.__cloudDisconnectRealtime?.();
    clearPrivateAppState();
    await disconnect;
    setTimeout(() => $('#pin-unlock-input')?.focus(), 0);
  });

  $$('.rail-btn[data-section], .mnav-btn[data-section]').forEach((b) => b.addEventListener('click', () => switchSection(b.dataset.section)));
  $('#rail-profile-btn').addEventListener('click', () => switchSection('settings'));
  $('#quick-theme-btn').addEventListener('click', () => saveSettingPatch({ theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark' }));
  $('#mobile-theme-btn')?.addEventListener('click', () => $('#quick-theme-btn').click());

  $('#chat-search-input').addEventListener('input', renderChatList);
  $('#chat-search-clear').addEventListener('click', () => {
    const input = $('#chat-search-input'); input.value = ''; renderChatList(); input.focus();
  });
  document.addEventListener('keydown', (event) => {
    if (!state.user || appLocked || !$('#modal-overlay').classList.contains('hidden') || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
    event.preventDefault();
    if (state.activeSection !== 'chats') switchSection('chats');
    if ($('#app-shell').classList.contains('in-mobile-chat') && window.innerWidth <= 820) closeMobileChatView();
    const search = $('#chat-search-input');
    search.focus({ preventScroll: true });
  });
  $('#chat-folders').addEventListener('click', (e) => {
    const b = e.target.closest('.folder-pill'); if (!b) return;
    state.activeFolder = b.dataset.folder; $$('.folder-pill').forEach((p) => p.classList.toggle('active', p === b)); renderChatList();
  });
  $('#chat-list').addEventListener('click', (e) => { const item = e.target.closest('.chat-item'); if (item) openChat(Number(item.dataset.chatId)); });
  $('#btn-new-chat').addEventListener('click', openNewChatModal);
  $('#mobile-back-btn').addEventListener('click', backToChatList);

  $('#btn-chat-info').addEventListener('click', openChatInfoModal);
  $('#chat-header-info').addEventListener('click', openChatInfoModal);
  $('#btn-chat-mute').addEventListener('click', () => { const c = getActiveChat(); if (!c || state.pendingChatFlags.has(`${c.id}:muted`)) return; void saveChatFlag(c.id, 'muted', !c.muted); });
  $('#btn-chat-search').addEventListener('click', () => { $('#in-chat-search-bar').classList.toggle('hidden'); $('#in-chat-search-input').focus(); });
  $('#in-chat-search-go').addEventListener('click', () => { const q = $('#in-chat-search-input').value.trim(); state.searchMode = Boolean(q); loadMessages(state.activeChatId, { q }).catch(err => toast(err.message, 'error')); });
  $('#in-chat-search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#in-chat-search-go').click(); });
  $('#in-chat-search-close').addEventListener('click', () => { $('#in-chat-search-bar').classList.add('hidden'); $('#in-chat-search-input').value = ''; if (state.searchMode) { state.searchMode = false; loadMessages(state.activeChatId).catch(err => toast(err.message, 'error')); } });

  $('#pinned-bar-jump').addEventListener('click', () => { const c = getActiveChat(); if (c?.pinnedMessage) jumpToMessage(c.pinnedMessage.id); });
  $('#pinned-bar-unpin').addEventListener('click', async () => { if (state.activeChatId) await api(`/api/chats/${state.activeChatId}/pin`, { method: 'POST', body: { messageId: null } }).catch((err) => toast(err.message, 'error')); });

  $('#btn-load-older').addEventListener('click', async () => {
    if (state.loadingOlder || !state.hasMoreMessages || state.messages.length === 0) return;
    state.loadingOlder = true;
    const isCurrent = capturePrivateState();
    const token = state.chatOpenToken;
    const first = state.messages.find(m => serverMessageId(m.id));
    try { if (first) await loadMessages(state.activeChatId, { before: first.id }); }
    catch (error) { if (isCurrent() && token === state.chatOpenToken) toast(error.message || 'Не удалось загрузить историю', 'error'); }
    finally { if (isCurrent() && token === state.chatOpenToken) state.loadingOlder = false; }
  });
  $('#messages-scroll').addEventListener('scroll', () => {
    const sc = $('#messages-scroll');
    if (sc.scrollTop < 60 && state.hasMoreMessages && !state.loadingOlder && !state.searchMode) $('#btn-load-older').click();
    updateScrollBottomControl();
    if (isViewingChat(state.activeChatId) && isNearChatBottom() && getActiveChat()?.unreadCount > 0) {
      const last = state.messages.filter(m => !m.pending && Number.isSafeInteger(Number(m.id))).at(-1);
      if (last) void markChatRead(state.activeChatId, last.id);
    }
  });
  $('#btn-scroll-bottom')?.addEventListener('click', () => { const sc = $('#messages-scroll'); sc.scrollTo({ top: sc.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }); });

  let messagePointerGesture = null;

  function resetMessagePointerGesture() {
    const gesture = messagePointerGesture;
    if (!gesture) return;
    if (gesture.timer) clearTimeout(gesture.timer);
    gesture.row.classList.remove('is-swiping');
    gesture.row.style.removeProperty('--mb-swipe-offset');
    gesture.row.style.removeProperty('--mb-swipe-progress');
    messagePointerGesture = null;
  }

  $('#messages-list').addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.button !== 0) return;
    const row = e.target.closest('.msg-row[data-msg-id]');
    if (!row || !e.target.closest('.msg-bubble')) return;
    if (e.target.closest('button, a, input, video, audio, .msg-reactions, .msg-reply-box, [data-lightbox]')) return;
    const msg = state.messages.find((item) => String(item.id) === String(row.dataset.msgId));
    if (!msg || msg.deleted || msg.pending) return;
    resetMessagePointerGesture();
    const gesture = {
      pointerId: e.pointerId, row, msgId: String(msg.id),
      startX: e.clientX, startY: e.clientY, timer: null,
      swiping: false, longPressed: false, cancelled: false,
    };
    messagePointerGesture = gesture;
    gesture.timer = window.setTimeout(() => {
      if (messagePointerGesture !== gesture || gesture.cancelled || gesture.swiping || gesture.longPressed) return;
      gesture.longPressed = true;
      try { navigator.vibrate?.(8); } catch {}
      openMessageContextMenu(gesture.msgId, gesture.startX, gesture.startY);
    }, 520);
  });

  document.addEventListener('pointermove', (e) => {
    const gesture = messagePointerGesture;
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    const dx = e.clientX - gesture.startX;
    const dy = e.clientY - gesture.startY;
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) * 1.15) {
      gesture.cancelled = true;
      if (gesture.timer) clearTimeout(gesture.timer);
      return;
    }
    if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
      gesture.cancelled = true;
      if (gesture.timer) clearTimeout(gesture.timer);
      return;
    }
    if (dx > 10 && dx > Math.abs(dy) * 1.15) {
      if (gesture.timer) clearTimeout(gesture.timer);
      gesture.swiping = true;
      gesture.row.classList.add('is-swiping');
      const progress = Math.min(1, dx / 76);
      gesture.row.style.setProperty('--mb-swipe-offset', Math.min(76, dx) + 'px');
      gesture.row.style.setProperty('--mb-swipe-progress', String(progress));
    }
  });

  document.addEventListener('pointerup', (e) => {
    const gesture = messagePointerGesture;
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    if (gesture.timer) clearTimeout(gesture.timer);
    const dx = e.clientX - gesture.startX;
    const dy = e.clientY - gesture.startY;
    const shouldReply = gesture.swiping && !gesture.longPressed && dx >= 68 && Math.abs(dy) < 42;
    const msg = shouldReply ? state.messages.find((item) => String(item.id) === gesture.msgId && !item.deleted && !item.pending) : null;
    gesture.row.classList.remove('is-swiping');
    gesture.row.style.removeProperty('--mb-swipe-offset');
    gesture.row.style.removeProperty('--mb-swipe-progress');
    messagePointerGesture = null;
    if (msg) {
      state.replyTo = msg;
      state.editingMsg = null;
      updateComposerContext();
      $('#message-input').focus();
    }
  });

  document.addEventListener('pointercancel', resetMessagePointerGesture);

  async function downloadFreshAttachment(messageId,element) {
    const isCurrent=capturePrivateState(), chatId=state.activeChatId;
    if (element.getAttribute('aria-busy')==='true') return;
    element.setAttribute('aria-busy','true');
    try {
      const data=await api('/api/messages/'+messageId+'/attachment');
      if (!isCurrent() || chatId!==state.activeChatId || !element.isConnected) return;
      const url=new URL(data.url,location.origin);
      if (!['https:','http:'].includes(url.protocol)) throw Error('Некорректная ссылка');
      const link=document.createElement('a');
      link.href=withDownloadParam(url.href);
      link.download=data.name||'Файл';
      link.rel='noopener noreferrer';
      document.body.append(link);link.click();link.remove();
    } catch (error) {
      if (isCurrent() && chatId===state.activeChatId) toast(error.message||'Вложение недоступно','error');
    } finally { element.removeAttribute('aria-busy'); }
  }

  $('#messages-list').addEventListener('click', async (e) => {
    const retry=e.target.closest('[data-retry-send]');
    if(retry){const op=state.textOperations.get(retry.dataset.retrySend);if(op?.row.sendRetryable)await submitTextOperation(op);return;}
    const dismiss=e.target.closest('[data-dismiss-send]');
    if(dismiss){dismissTextOperation(dismiss.dataset.dismissSend);return;}
    const attachment=e.target.closest('[data-refresh-attachment]');
    if (attachment) { e.preventDefault(); await downloadFreshAttachment(attachment.dataset.refreshAttachment,attachment); return; }
    const mention = e.target.closest('[data-mention]');
    if (mention) {
      const uname = mention.dataset.mention;
      const found = state.users.find((u) => u.username.toLowerCase() === uname.toLowerCase()) || (await api(`/api/users/search?q=${encodeURIComponent(uname)}`)).user;
      if (found && found.id !== state.user.id) {
        const renderMentionModal = () => {
          openModal(`@${found.username}`, `
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">${renderAvatarHtml(found, 'avatar-lg')}<div><h3>${escapeHtml(found.displayName)}</h3><div class="muted small">Класс ${escapeHtml(found.className)} • ${formatLastSeen(found.lastSeen, found.isOnline)}</div></div></div>
            <div class="inline-actions" id="mnt-actions">
              <button type="button" id="mnt-dm" class="btn btn-primary btn-sm">Написать в ЛС</button>
              ${renderFriendActionHtml(found)}
            </div>
          `);
          $('#mnt-dm').onclick = () => { closeModal(); startDmWith(found.id); };
          const acts = $('#mnt-actions');
          if (acts) {
            acts.onclick = async (ev) => {
              const addB = ev.target.closest('[data-add-friend]');
              if (addB) { await handleSendFriendRequest(addB.dataset.addFriend); renderMentionModal(); return; }
              const accB = ev.target.closest('[data-accept-friend]');
              if (accB) { await handleAcceptFriend(accB.dataset.acceptFriend); renderMentionModal(); return; }
              const remB = ev.target.closest('[data-remove-friend]');
              if (remB) { await handleRemoveFriend(remB.dataset.removeFriend, remB.dataset.removeKind); renderMentionModal(); }
            };
          }
        };
        renderMentionModal();
      }
      return;
    }
    const jump = e.target.closest('[data-jump-msg]'); if (jump) { jumpToMessage(Number(jump.dataset.jumpMsg)); return; }
    const lb = e.target.closest('[data-lightbox]'); if (lb) { $('#lightbox-img').src = lb.dataset.lightbox; $('#lightbox').classList.remove('hidden'); return; }
    const vp = e.target.closest('.voice-player'); if (vp && (e.target.closest('.voice-play-btn') || e.target.closest('.voice-speed-btn'))) { handleVoicePlayerClick(vp, e.target.closest('button')); return; }
    const po = e.target.closest('.poll-option');
    if (po) {
      try {
        const chatId = state.activeChatId;
        await api(`/api/polls/${po.dataset.pollId}/vote`, { method: 'POST', body: { optionIndex: Number(po.dataset.optIndex) } });
        if (chatId && chatId === state.activeChatId) await loadMessages(chatId);
      } catch (err) { toast(err.message || 'Не удалось проголосовать', 'error'); }
      return;
    }
    const rc = e.target.closest('[data-react-msg]'); if (rc) { toggleReactionOptimistic(rc.dataset.reactMsg, rc.dataset.reactEmoji); return; }
    const qr = e.target.closest('[data-quick-reply]'); if (qr) { const m = state.messages.find((x) => String(x.id) === qr.dataset.quickReply); if (m) { state.replyTo = m; state.editingMsg = null; updateComposerContext(); $('#message-input').focus(); } return; }
    const ctx = e.target.closest('[data-open-ctx]'); if (ctx) { e.stopPropagation(); const r = ctx.getBoundingClientRect(); openMessageContextMenu(ctx.dataset.openCtx, r.left, r.bottom + 4); }
  });
  $('#messages-list').addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.msg-row'); if (!row) return;
    e.preventDefault();
    if (messagePointerGesture?.row === row) {
      if (messagePointerGesture.timer) clearTimeout(messagePointerGesture.timer);
      messagePointerGesture.longPressed = true;
    }
    openMessageContextMenu(row.dataset.msgId, e.clientX, e.clientY);
  });

  $('#msg-context-menu').addEventListener('click', async (e) => {
    const menu = $('#msg-context-menu'), msgId = menu.dataset.msgId;
    const msg = state.messages.find((m) => String(m.id) === msgId);
    closeContextMenu(); if (!msg) return;
    const rBtn = e.target.closest('[data-ctx-react]');
    if (rBtn) { toggleReactionOptimistic(msgId, rBtn.dataset.ctxReact); return; }
    const act = e.target.closest('[data-ctx-act]')?.dataset.ctxAct;
    if (act === 'reply') { state.replyTo = msg; state.editingMsg = null; updateComposerContext(); $('#message-input').focus(); }
    else if (act === 'info') { openMessageInfoModal(msg.id); }
    else if (act === 'edit') { saveCurrentDraft(); state.editingMsg = msg; state.replyTo = null; updateComposerContext(); $('#message-input').value = msg.content; autoResizeTextarea($('#message-input')); toggleSendVoiceButton(); $('#message-input').focus(); }
    else if (act === 'copy') { navigator.clipboard?.writeText(msg.content).then(() => toast('Скопировано', 'success')); }
    else if (act === 'forward') { openForwardModal(msg); }
    else if (act === 'pin') { await api(`/api/chats/${state.activeChatId}/pin`, { method: 'POST', body: { messageId: msg.id } }).catch((err) => toast(err.message, 'error')); }
    else if (act === 'delete') { await api(`/api/messages/${msg.id}`, { method: 'DELETE' }).catch((err) => toast(err.message, 'error')); }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#msg-context-menu')) closeContextMenu();
    if (!e.target.closest('#emoji-picker') && !e.target.closest('#btn-emoji-picker')) $('#emoji-picker')?.classList.add('hidden');
    if (!e.target.closest('#mention-popover') && e.target !== $('#message-input')) closeMentionPopover();
  });

  // Composer, Emoji Picker & @Mentions
  const msgInput = $('#message-input');
  msgInput.addEventListener('input', () => { autoResizeTextarea(msgInput); toggleSendVoiceButton(); saveCurrentDraft(); notifyTyping(); updateMentionPopover(); });
  msgInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const pop = $('#mention-popover');
    if (pop && !pop.classList.contains('hidden')) {
      const items = $$('#mention-popover .mention-item');
      if (e.key === 'ArrowDown') { e.preventDefault(); state.mentionIdx = (state.mentionIdx + 1) % items.length; items.forEach((it, i) => it.classList.toggle('active', i === state.mentionIdx)); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); state.mentionIdx = (state.mentionIdx - 1 + items.length) % items.length; items.forEach((it, i) => it.classList.toggle('active', i === state.mentionIdx)); return; }
      if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); const sel = items[state.mentionIdx]; if (sel) pickMention(sel.dataset.pickMention); return; }
      if (e.key === 'Escape') { closeMentionPopover(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && state.settings?.sendOnEnter !== false) { e.preventDefault(); sendCurrentMessage(); }
  });
  $('#mention-popover').addEventListener('click', (e) => { const it = e.target.closest('[data-pick-mention]'); if (it) pickMention(it.dataset.pickMention); });
  $('#btn-emoji-picker').addEventListener('click', (e) => { e.stopPropagation(); $('#emoji-picker').classList.toggle('hidden'); });
  $('#emoji-tabs').addEventListener('click', (e) => {
    const t = e.target.closest('[data-ecat]'); if (!t) return;
    state.emojiCat = t.dataset.ecat; $$('#emoji-tabs .emoji-tab').forEach((b) => b.classList.toggle('active', b === t)); renderEmojiGrid();
  });
  $('#emoji-grid').addEventListener('click', (e) => { const c = e.target.closest('[data-ins-emoji]'); if (c) insertAtCursor(msgInput, c.dataset.insEmoji); });
  $('#btn-send-msg').addEventListener('click', sendCurrentMessage);
  $('#composer-context-cancel').addEventListener('click', () => { state.replyTo = null; if (state.editingMsg) { state.editingMsg = null; msgInput.value = state.drafts[state.activeChatId] || ''; autoResizeTextarea(msgInput); toggleSendVoiceButton(); } updateComposerContext(); });
  for (const [buttonId,inputId] of [['#btn-attach-media','#media-upload-input'],['#btn-attach-file','#file-upload-input']]) {
    $(buttonId).addEventListener('click', () => {
      const context = captureAttachmentContext();
      if (!context) { toast('Закройте редактирование или поиск перед отправкой вложений.','info'); return; }
      pickerContexts.set(inputId,context);
      $(inputId).click();
    });
    $(inputId).addEventListener('change', event => {
      const files = Array.from(event.target.files || []);
      event.target.value = '';
      const context = pickerContexts.get(inputId);
      pickerContexts.delete(inputId);
      if (context && files.length) void uploadAndSendFiles(files,context);
    });
  }
  $('#chat-pane').addEventListener('dragover', (e) => e.preventDefault());
  $('#chat-pane').addEventListener('drop', (e) => { e.preventDefault(); const files = Array.from(e.dataTransfer?.files || []); if (files.length && state.activeChatId) uploadAndSendFiles(files); });
  $('#btn-voice-record').addEventListener('click', startVoiceRecording);
  $('#btn-voice-cancel').addEventListener('click', () => stopVoiceRecording(false));
  $('#btn-voice-send').addEventListener('click', () => stopVoiceRecording(true));
  $('#btn-create-poll').addEventListener('click', openPollModal);

  // Friends (Discord-style) events
  $('#friend-search-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('#friend-search-input').value.trim().replace(/^@/, '');
    const box = $('#friend-search-result');
    box.innerHTML = '<span class="muted small">Поиск...</span>';
    try {
      const res = await api(`/api/users/search?q=${encodeURIComponent(q)}`);
      state.lastFriendSearchUser = res.user || null;
      renderFriendSearchResult(state.lastFriendSearchUser);
    } catch (err) {
      state.lastFriendSearchUser = null;
      box.innerHTML = `<span class="form-error">${escapeHtml(err.message)}</span>`;
    }
  });
  $('#section-widgets').addEventListener('click', async (e) => {
    const addF = e.target.closest('[data-add-friend]');
    if (addF) { await handleSendFriendRequest(addF.dataset.addFriend); return; }
    const accF = e.target.closest('[data-accept-friend]');
    if (accF) { await handleAcceptFriend(accF.dataset.acceptFriend); return; }
    const remF = e.target.closest('[data-remove-friend]');
    if (remF) { await handleRemoveFriend(remF.dataset.removeFriend, remF.dataset.removeKind || ''); return; }
    const dmB = e.target.closest('[data-cm-dm]');
    if (dmB) { startDmWith(dmB.dataset.cmDm); }
  });

  // Schedule, Homework, Widgets, Settings, Admin events
  $('#schedule-day-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-day-id]'); if (b) { state.selectedDay = Number(b.dataset.dayId); renderSchedule(); } });
  $('#btn-add-lesson').addEventListener('click', () => openLessonModal(null));
  $('#schedule-list').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit-lesson]'); if (ed) { const l = state.schedule.find((x) => x.id === Number(ed.dataset.editLesson)); if (l) openLessonModal(l); return; }
    const del = e.target.closest('[data-del-lesson]'); if (del) { await api(`/api/schedule/${del.dataset.delLesson}`, { method: 'DELETE' }); await loadSchedule(); }
  });
  $('#homework-filter-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-hw-filter]'); if (b) { state.hwFilter = b.dataset.hwFilter; $$('#homework-filter-tabs .pill-tab').forEach((t) => t.classList.toggle('active', t === b)); renderHomework(); } });
  $('#btn-add-homework').addEventListener('click', () => openHomeworkModal(null));
  $('#homework-list').addEventListener('click', async (e) => {
    const tog = e.target.closest('[data-toggle-hw]');
    if (tog) {
      const id = Number(tog.dataset.toggleHw);
      const item = state.homework.find((x) => x.id === id);
      if (!item || state.homeworkPending.has(id)) return;
      const previous = Boolean(item.completed);
      item.completed = !previous;
      state.homeworkPending.add(id);
      renderHomework();
      updateNavBadges();
      try {
        const saved = await api(`/api/homework/${id}/toggle`, { method: 'POST' });
        if (typeof saved.completed === 'boolean') item.completed = saved.completed;
      } catch (err) {
        item.completed = previous;
        toast(err.message || 'Не удалось сохранить выполнение ДЗ', 'error');
      } finally {
        state.homeworkPending.delete(id);
        renderHomework();
        updateNavBadges();
      }
      return;
    }
    const ed = e.target.closest('[data-edit-hw]'); if (ed) { const h = state.homework.find((x) => x.id === Number(ed.dataset.editHw)); if (h) openHomeworkModal(h); return; }
    const del = e.target.closest('[data-del-hw]'); if (del) { await api(`/api/homework/${del.dataset.delHw}`, { method: 'DELETE' }); await loadHomework(); }
  });

  $('#pomo-start').addEventListener('click', () => {
    if (!state.user || appLocked || logoutPending) return;
    if (state.pomoTimer !== null) {
      tickPomoTimer();
      stopPomoTimer();
    } else {
      const isCurrent = capturePrivateState();
      state.pomoDeadline = Date.now() + state.pomoSeconds * 1000;
      const timer = setInterval(() => {
        if (state.pomoTimer === timer && isCurrent() && !logoutPending) tickPomoTimer();
      }, 1000);
      state.pomoTimer = timer;
    }
    updatePomoUI();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.user && !appLocked && !logoutPending) tickPomoTimer();
  });
  $('#pomo-reset').addEventListener('click', () => {
    if (!state.user || appLocked || logoutPending) return;
    stopPomoTimer(); state.pomoSeconds = state.pomoIsBreak ? 300 : 1500; updatePomoUI();
  });
  $('#pomo-switch').addEventListener('click', () => {
    if (!state.user || appLocked || logoutPending) return;
    stopPomoTimer(); state.pomoIsBreak = !state.pomoIsBreak; state.pomoSeconds = state.pomoIsBreak ? 300 : 1500; updatePomoUI();
  });
  $$('.grade-btn').forEach((b) => b.addEventListener('click', () => {
    if (!state.user || appLocked || logoutPending) return;
    state.grades.push(Number(b.dataset.grade)); commitGrades();
  }));
  $('#grade-clear').addEventListener('click', () => {
    if (!state.user || appLocked || logoutPending) return;
    state.grades = []; commitGrades();
  });
  $('#grade-list-view').addEventListener('click', (e) => {
    if (!state.user || appLocked || logoutPending) return;
    const c = e.target.closest('[data-rm-grade]');
    if (!c) return;
    const index = Number(c.dataset.rmGrade);
    if (!Number.isInteger(index) || index < 0 || index >= state.grades.length) return;
    state.grades.splice(index, 1); commitGrades();
    const next = $('#grade-list-view').children[Math.min(index, state.grades.length - 1)];
    (next || $('#grade-clear')).focus();
  });

  $('#settings-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-settings-tab]'); if (!b) return;
    $$('#settings-tabs .pill-tab').forEach((t) => t.classList.toggle('active', t === b));
    $$('.settings-panel').forEach((p) => p.classList.toggle('active', p.id === `settings-tab-${b.dataset.settingsTab}`));
    if (b.dataset.settingsTab === 'privacy') loadPrivacyLists();
    if (b.dataset.settingsTab === 'admin') loadDedicatedAdminPanel();
  });
  $('#btn-upload-avatar').addEventListener('click', () => $('#avatar-upload-input').click());
  $('#avatar-upload-input').addEventListener('change', async (e) => {
    const f = e.target.files?.[0]; if (!f || !state.user || appLocked || logoutPending) return;
    const userId = state.user.id, isCurrent = capturePrivateState();
    const current = () => isCurrent() && !logoutPending;
    e.target.value = '';
    try {
      const fd = new FormData(); fd.append('avatar', f);
      const res = await api('/api/profile/avatar', { method: 'POST', body: fd, expectedUserId: userId });
      if (!current()) return;
      if (res.user?.id !== userId) throw Error('Сервер не подтвердил обновление аватара');
      state.user = res.user; hydrateSettingsUI(); toast('Аватар обновлён', 'success');
    } catch (err) { if (current()) toast(err.message, 'error'); }
  });
  $('#profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user || appLocked || logoutPending) return;
    const button = e.target.querySelector('button[type="submit"]');
    if (button.disabled) return;
    const userId = state.user.id, isCurrent = capturePrivateState();
    const current = () => isCurrent() && !logoutPending;
    button.disabled = true;
    try {
      const res = await api('/api/profile', { method: 'PATCH', body: { displayName: $('#prof-display-name').value.trim(), username: $('#prof-username').value.trim(), statusEmoji: $('#prof-status-emoji').value.trim(), avatarColor: $('#prof-avatar-color').value, bio: $('#prof-bio').value.trim() }, expectedUserId: userId });
      if (!current()) return;
      if (res.user?.id !== userId) throw Error('Сервер не подтвердил сохранение профиля');
      state.user = res.user; hydrateSettingsUI(); toast('Профиль сохранён', 'success');
    } catch (err) { if (current()) toast(err.message, 'error'); }
    finally { if (current()) button.disabled = false; }
  });
  $('#password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user || appLocked || logoutPending) return;
    const button = e.target.querySelector('button[type="submit"]');
    if (button.disabled) return;
    const userId = state.user.id, isCurrent = capturePrivateState();
    const current = () => isCurrent() && !logoutPending;
    button.disabled = true;
    try {
      const res = await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: $('#pwd-current').value, newPassword: $('#pwd-new').value }, expectedUserId: userId });
      if (!current()) return;
      if (res.ok !== true) throw Error('Сервер не подтвердил смену пароля');
      e.target.reset();
      toast('Пароль обновлён', 'success');
      if (res.cleanupFailed) toast('Не удалось подтвердить завершение временного сеанса. Проверьте настройки активных сеансов.', 'info');
    } catch (err) { if (current()) toast(err.message, 'error'); }
    finally { if (current()) button.disabled = false; }
  });

  $('#pref-theme-group').addEventListener('click', (e) => { const b = e.target.closest('[data-theme-val]'); if (b) saveSettingPatch({ theme: b.dataset.themeVal }); });
  $('#pref-accent-group').addEventListener('click', (e) => { const b = e.target.closest('[data-accent-val]'); if (b) saveSettingPatch({ accent: b.dataset.accentVal }); });
  $('#pref-wallpaper').addEventListener('change', (e) => saveSettingPatch({ wallpaper: e.target.value }));
  $('#pref-bubble-style')?.addEventListener('change', (e) => saveSettingPatch({ bubbleStyle: e.target.value }));
  $('#pref-font-size').addEventListener('change', (e) => saveSettingPatch({ fontSize: Number(e.target.value) }));
  $('#pref-bubble-radius').addEventListener('change', (e) => saveSettingPatch({ bubbleRadius: Number(e.target.value) }));
  $('#pref-animations')?.addEventListener('change', (e) => saveSettingPatch({ animationsEnabled: e.target.checked }));
  $('#pref-large-emojis')?.addEventListener('change', (e) => saveSettingPatch({ largeEmojis: e.target.checked }));
  $('#pref-compact-mode').addEventListener('change', (e) => saveSettingPatch({ compactMode: e.target.checked }));
  $('#pref-send-on-enter').addEventListener('change', (e) => saveSettingPatch({ sendOnEnter: e.target.checked }));

  $('#priv-last-seen').addEventListener('change', (e) => saveSettingPatch({ showLastSeen: e.target.value }));
  $('#priv-allow-dm').addEventListener('change', (e) => saveSettingPatch({ allowDm: e.target.value }));
  $('#priv-allow-group').addEventListener('change', (e) => saveSettingPatch({ allowGroupAdd: e.target.value }));
  $('#priv-allow-friends')?.addEventListener('change', (e) => saveSettingPatch({ allowFriendRequests: e.target.value }));
  $('#priv-show-typing')?.addEventListener('change', (e) => saveSettingPatch({ showTyping: e.target.checked }));
  $('#priv-read-receipts').addEventListener('change', (e) => saveSettingPatch({ showReadReceipts: e.target.checked }));
  $('#priv-hide-preview')?.addEventListener('change', (e) => saveSettingPatch({ hideNotifPreview: e.target.checked }));

  async function changeAppLockPin(remove) {
    if (!state.user || appLocked || logoutPending) return;
    const input = $('#priv-pin-input'), setButton = $('#btn-set-pin'), removeButton = $('#btn-remove-pin');
    if (setButton.disabled || removeButton.disabled) return;
    const pin = input.value.trim();
    if (!remove && !/^\d{4,6}$/.test(pin)) { toast('Введите 4–6 цифр', 'error'); return; }
    const userId = state.user.id, isCurrent = capturePrivateState();
    const current = () => isCurrent() && !logoutPending;
    setButton.disabled = removeButton.disabled = true;
    try {
      const saved = await saveSettingPatch(remove ? { removeAppLockPin: true } : { appLockPin: pin });
      if (!saved || !current()) return;
      if (remove) sessionStorage.removeItem('mb_pin_unlocked');
      else sessionStorage.setItem('mb_pin_unlocked', String(userId));
      input.value = '';
      toast(remove ? 'PIN отключён' : 'PIN установлен', 'success');
    } finally { if (current()) setButton.disabled = removeButton.disabled = false; }
  }
  $('#btn-set-pin').addEventListener('click', () => changeAppLockPin(false));
  $('#btn-remove-pin').addEventListener('click', () => changeAppLockPin(true));
  $('#blocked-users-list').addEventListener('click', async (e) => { const b = e.target.closest('[data-unblock]'); if (b) { await api(`/api/privacy/block/${b.dataset.unblock}`, { method: 'DELETE' }); toast('Разблокирован', 'success'); loadPrivacyLists(); } });
  $('#btn-revoke-other-sessions')?.addEventListener('click', async () => {
    if (!window.confirm('Завершить все остальные сеансы этого аккаунта? Текущий телефон/браузер останется подключён.')) return;
    try {
      const result = await api('/api/auth/sessions/revoke-others', { method: 'POST', body: {} });
      toast(result.note || 'Остальные сеансы завершены', 'success');
      await loadPrivacyLists();
    } catch (err) { toast(err.message || 'Не удалось завершить другие сеансы', 'error'); }
  });
  $('#notif-sound').addEventListener('change', (e) => saveSettingPatch({ soundEnabled: e.target.checked }));
  $('#notif-desktop').addEventListener('change', async (e) => {
    if (e.target.checked && 'Notification' in window && Notification.permission !== 'granted') {
      const ok = await requestAndEnableNotifications();
      if (!ok) e.target.checked = false;
      return;
    }
    saveSettingPatch({ desktopNotifications: e.target.checked });
  });
  $('#btn-test-sound').addEventListener('click', playNotificationSound);
  $('#btn-enable-push')?.addEventListener('click', enableWebPushFromSettings);
  $('#btn-test-notif')?.addEventListener('click', async () => {
    if (!('Notification' in window)) { toast('Браузер не поддерживает уведомления', 'error'); return; }
    if (Notification.permission !== 'granted') {
      const enabled = await requestAndEnableNotifications();
      if (!enabled) return;
    }
    try {
      const pushReady = await ensureWebPushSubscription({ create: true });
      if (!pushReady) {
        updateNotifPromptUI();
        toast('Фоновая Push-подписка отсутствует. Нажмите «Подключить фоновый Push» и проверьте состояние браузера.', 'error');
        return;
      }
      const result = await api('/api/push/test', { method: 'POST', body: {} });
      const sent = Number(result?.sent || 0);
      const failed = Number(result?.failed || 0);
      if (sent > 0) toast(`Push принят каналами доставки: ${sent}. Ошибок: ${failed}.`, failed ? 'info' : 'success');
      else toast('Подписка есть, но ни один Push не был доставлен. Проверьте конфигурацию VAPID/FCM и журналы Edge Function.', 'error');
    } catch (err) {
      const message = describeWebPushError(err);
      lastWebPushError = message;
      updateNotifPromptUI();
      toast(message || 'Тестовый Push не отправлен', 'error');
    }
  });
  $('#mobile-notif-btn')?.addEventListener('click', requestAndEnableNotifications);
  $('#btn-enable-notif-banner')?.addEventListener('click', requestAndEnableNotifications);
  $('#btn-dismiss-notif-banner')?.addEventListener('click', () => { localStorage.setItem('mb_notif_dismissed', '1'); $('#notif-prompt-banner')?.classList.add('hidden'); });

  $('#schedule-class-select')?.addEventListener('change', (e) => { state.selectedAcademicClassId = Number(e.target.value); if ($('#homework-class-select')) $('#homework-class-select').value = e.target.value; Promise.all([loadSchedule(),loadHomework()]).catch(error=>toast(error.message,'error')); });
  $('#homework-class-select')?.addEventListener('change', (e) => { state.selectedAcademicClassId = Number(e.target.value); if ($('#schedule-class-select')) $('#schedule-class-select').value = e.target.value; Promise.all([loadSchedule(),loadHomework()]).catch(error=>toast(error.message,'error')); });
  $('#btn-refresh-admin')?.addEventListener('click', loadDedicatedAdminPanel);
  $('#adm-user-search')?.addEventListener('input', renderDedicatedAdminPanel);
  $('#adm-user-filter')?.addEventListener('change', renderDedicatedAdminPanel);
  $('#adm-btn-add-class')?.addEventListener('click', async () => {
    const inp = $('#adm-new-class-input'), name = inp.value.trim();
    if (name.length < 2) { toast('Введите название класса', 'error'); return; }
    try { const res = await api('/api/admin/classes', { method: 'POST', body: { name } }); state.classes = res.classes || state.classes; inp.value = ''; populateClassSelectors(); loadDedicatedAdminPanel(); loadChats(); toast(`Класс ${name} добавлен`, 'success'); }
    catch (err) { toast(err.message, 'error'); }
  });
  $('#adm-users-list')?.addEventListener('change', async (e) => {
    const cs = e.target.closest('[data-adm-class]'); if (cs) { try { await api(`/api/admin/users/${cs.dataset.admClass}/class`, { method: 'PATCH', body: { classId: Number(cs.value) } }); await loadDedicatedAdminPanel(); toast('Класс обновлён', 'success'); } catch (err) { toast(err.message, 'error'); } return; }
    const rs = e.target.closest('[data-adm-role]'); if (rs) { try { await api(`/api/manage/users/${rs.dataset.admRole}/role`, { method: 'PATCH', body: { role: rs.value } }); await loadDedicatedAdminPanel(); toast('Роль обновлена', 'success'); } catch (err) { toast(err.message, 'error'); } }
  });
  $('#adm-users-list')?.addEventListener('click', async (e) => {
    const dm = e.target.closest('[data-adm-dm]'); if (dm) { startDmWith(dm.dataset.admDm); return; }
    const lb = e.target.closest('[data-adm-leader]'); if (lb) { try { await api(`/api/manage/users/${lb.dataset.admLeader}/role`, { method: 'PATCH', body: { role: lb.dataset.nextRole } }); await loadDedicatedAdminPanel(); toast('Роль обновлена', 'success'); } catch (err) { toast(err.message, 'error'); } }
  });

  $('#btn-logout').addEventListener('click', async () => {
    const button = $('#btn-logout');
    if (!state.user || appLocked || logoutPending) return;
    saveCurrentDraft();
    if (button) button.disabled = true;
    logoutPending = true;
    pickerContexts.clear();
    stopVoiceRecording(false);
    stopTypingActivity();
    try {
      await api('/api/auth/logout', { method: 'POST' });
      sessionStorage.removeItem('mb_pin_unlocked');
      location.reload();
    } catch (err) {
      logoutPending = false;
      if (button) button.disabled = false;
      toast(err.message || 'Не удалось выйти из аккаунта', 'error');
    }
  });
  const triggerInstall = async () => { if (!state.deferredInstallPrompt) return; state.deferredInstallPrompt.prompt(); await state.deferredInstallPrompt.userChoice; state.deferredInstallPrompt = null; $('#pwa-install-btn-auth').classList.add('hidden'); $('#pwa-install-btn-settings').classList.add('hidden'); };
  $('#pwa-install-btn-auth').addEventListener('click', triggerInstall);
  $('#pwa-install-btn-settings').addEventListener('click', triggerInstall);
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal-overlay').addEventListener('click', (e) => { if (e.target === $('#modal-overlay')) closeModal(); });
  $('#lightbox-close').addEventListener('click', () => $('#lightbox').classList.add('hidden'));
  $('#lightbox').addEventListener('click', (e) => { if (e.target === $('#lightbox')) $('#lightbox').classList.add('hidden'); });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (ev) => {
      if (ev.data?.type === 'OPEN_CHAT' && ev.data.chatId) {
        const chatId = Number(ev.data.chatId);
        if (!Number.isSafeInteger(chatId) || chatId <= 0) return;
        if (appLocked || !state.user || !initializedAppUserId) { pendingNotificationChatId = chatId; return; }
        if (state.chats.some(chat => Number(chat.id) === chatId)) { switchSection('chats'); openChat(chatId); }
        return;
      }
      if (ev.data?.type === 'PUSH_FOREGROUND' && ev.data.payload) {
        if (appLocked || !state.user || !initializedAppUserId) return;
        const payload = ev.data.payload;
        const chatId = Number(payload.chatId || 0);
        // A delayed push from an old account or revoked membership must not
        // display its preview in the current account.
        const chat = state.chats.find(c=>Number(c.id)===chatId);
        if (!chat || !Number.isSafeInteger(chatId) || chatId<=0 ||
            (payload.recipientId!=null&&String(payload.recipientId)!==String(state.user.id))) return;
        const notificationKey = payload.eventId || (payload.messageId ? `message:${payload.messageId}` : null);
        if (!markMessageNotified(notificationKey)) return;
        if (isViewingChat(chatId) && isNearChatBottom()) return;
        if(state.settings?.desktopNotifications===false || chat.muted)return;
        if (state.settings?.soundEnabled !== false) playNotificationSound();
        const preview=state.settings?.hideNotifPreview?'Новое сообщение':(payload.body||'Новое сообщение');
        showInAppPush(chat,{sender:{displayName:''},content:preview},false,{
          title:chat.title||'Мессенджер Б',body:preview,
        });
      }
    });
  }

  boot();
})();