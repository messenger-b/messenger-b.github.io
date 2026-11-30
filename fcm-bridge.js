(() => {
  'use strict';

  const cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return;
  window.__MB_NATIVE_PUSH__ = true;

  const PushNotifications = cap.Plugins && cap.Plugins.PushNotifications;
  if (!PushNotifications) {
    console.error('[FCM] Capacitor PushNotifications plugin is not available');
    return;
  }

  let currentPerm = 'default';
  let tokenStatus = localStorage.getItem('mb_fcm_token') ? 'pending' : 'missing';

  // Подставляем Notification и PushManager до загрузки остальных скриптов.
  if (!('PushManager' in window)) {
    window.PushManager = function PushManager() {};
  }

  if (!('Notification' in window)) {
    function NativeNotification() {}
    Object.defineProperty(NativeNotification, 'permission', {
      get: () => currentPerm,
    });
    NativeNotification.requestPermission = async () => {
      try {
        let perm = await PushNotifications.checkPermissions();
        if (perm.receive !== 'granted') perm = await PushNotifications.requestPermissions();
        currentPerm = perm.receive === 'granted' ? 'granted' : 'denied';
        if (currentPerm === 'granted') {
          tokenStatus = 'registering';
          await PushNotifications.register();
        }
      } catch (error) {
        currentPerm = 'denied';
        tokenStatus = 'error';
        console.warn('[FCM] Permission request failed:', error);
      }
      syncApkUi();
      return currentPerm;
    };
    window.Notification = NativeNotification;
  }

  const cfg = window.MESSENGER_B_CONFIG || {};
  const SUPABASE_URL = (cfg.SUPABASE_URL || localStorage.getItem('mb_sb_url') || '').trim();
  const SUPABASE_ANON_KEY = (cfg.SUPABASE_ANON_KEY || localStorage.getItem('mb_sb_key') || '').trim();
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !window.supabase) {
    console.error('[FCM] Supabase client configuration is missing');
    return;
  }

  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      storage: window.localStorage,
      storageKey: 'messenger-b-session-v1',
    },
  });

  function showToast(text, isError = false) {
    const box = document.getElementById('toast-container');
    if (!box) {
      alert(text);
      return;
    }
    const el = document.createElement('div');
    el.style.cssText = 'padding:10px 14px;border-radius:10px;color:#fff;margin-bottom:8px;font-size:14px;box-shadow:0 4px 14px rgba(0,0,0,.35);background:' + (isError ? '#991b1b' : '#1e293b') + ';';
    el.textContent = text;
    box.appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }

  function syncApkUi() {
    const statusEl = document.getElementById('notif-perm-status');
    if (statusEl) {
      if (currentPerm !== 'granted') {
        statusEl.textContent = currentPerm === 'denied'
          ? 'Android: разрешение на уведомления запрещено в настройках устройства'
          : 'Android: ожидаем разрешение на уведомления';
      } else if (tokenStatus === 'saved') {
        statusEl.textContent = 'Android: разрешение выдано, FCM-токен сохранён на сервере';
      } else if (tokenStatus === 'waiting-auth') {
        statusEl.textContent = 'Android: FCM-токен получен; войдите в аккаунт для привязки устройства';
      } else if (tokenStatus === 'error') {
        statusEl.textContent = 'Android: не удалось привязать FCM-токен. Подробности — в журнале приложения';
      } else {
        statusEl.textContent = 'Android: разрешение выдано, получаем FCM-токен…';
      }
    }

    if (currentPerm === 'granted') {
      document.getElementById('notif-prompt-banner')?.classList.add('hidden');
      document.getElementById('mobile-notif-btn')?.classList.add('hidden');
    }
  }

  async function saveFcmToken(token) {
    if (!token) {
      tokenStatus = 'missing';
      syncApkUi();
      return false;
    }

    const previousToken = localStorage.getItem('mb_fcm_token');
    localStorage.setItem('mb_fcm_token', token);
    tokenStatus = 'pending';
    syncApkUi();

    const { data: { session } } = await sb.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) {
      tokenStatus = 'waiting-auth';
      syncApkUi();
      return false;
    }

    if (previousToken && previousToken !== token) {
      const { error: deleteError } = await sb.from('push_subscriptions')
        .delete()
        .eq('user_id', userId)
        .eq('endpoint', `fcm://${previousToken}`);
      if (deleteError) console.warn('[FCM] Could not remove old token:', deleteError.message);
    }

    const { error } = await sb.rpc('claim_push_subscription', {
      p_endpoint: `fcm://${token}`,
      p_p256dh: 'fcm',
      p_auth: 'fcm',
    });

    if (error) {
      tokenStatus = 'error';
      console.warn('[FCM] Save token error:', error.message);
      syncApkUi();
      return false;
    }

    tokenStatus = 'saved';
    syncApkUi();
    return true;
  }

  async function enableNativePush() {
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive !== 'granted') perm = await PushNotifications.requestPermissions();
    currentPerm = perm.receive === 'granted' ? 'granted' : 'denied';

    if (currentPerm === 'granted') {
      tokenStatus = 'registering';
      await PushNotifications.register();

      const cached = localStorage.getItem('mb_fcm_token');
      const saved = cached ? await saveFcmToken(cached) : false;

      const { data: { session } } = await sb.auth.getSession();
      if (session?.user?.id) {
        const { error } = await sb.from('user_settings').upsert({
          user_id: session.user.id,
          desktop_notifications: true,
        }, { onConflict: 'user_id' });
        if (error) console.warn('[FCM] Could not update notification setting:', error.message);
      }

      syncApkUi();
      if (saved) {
        showToast('Разрешение выдано, FCM-токен сохранён');
      } else {
        showToast('Разрешение выдано. Получаем FCM-токен и привязываем устройство к аккаунту');
      }
      return true;
    }

    tokenStatus = 'missing';
    syncApkUi();
    showToast('Разрешите уведомления в настройках Android', true);
    return false;
  }

  window.__enableNativePush = enableNativePush;

  sb.auth.onAuthStateChange((_event, session) => {
    const cached = localStorage.getItem('mb_fcm_token');
    if (session?.user?.id && cached) {
      // Не выполняем сетевые запросы внутри auth callback.
      setTimeout(() => {
        saveFcmToken(cached).catch((error) => {
          tokenStatus = 'error';
          console.warn('[FCM] Token sync error:', error);
          syncApkUi();
        });
      }, 0);
    }
  });

  PushNotifications.addListener('registration', (token) => {
    saveFcmToken(token?.value).catch((error) => {
      tokenStatus = 'error';
      console.warn('[FCM] Token save error:', error);
      syncApkUi();
    });
  });

  PushNotifications.addListener('registrationError', (error) => {
    tokenStatus = 'error';
    console.warn('[FCM] Registration error:', error);
    syncApkUi();
  });

  PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
    const chatId = action?.notification?.data?.chatId;
    if (chatId) {
      window.location.href = `/?openChat=${encodeURIComponent(chatId)}`;
    }
  });

  // Перехват кнопок уведомлений до обработчиков app.js.
  window.addEventListener('click', async (e) => {
    const target = e.target && e.target.closest ? e.target : null;
    if (!target) return;

    if (target.closest('[data-settings-tab="notifications"]')) {
      setTimeout(syncApkUi, 50);
      return;
    }

    if (target.closest('#btn-enable-notif-banner') || target.closest('#mobile-notif-btn')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      try {
        await enableNativePush();
      } catch (error) {
        tokenStatus = 'error';
        syncApkUi();
        showToast(`Ошибка включения: ${error?.message || error}`, true);
      }
      return;
    }

    if (target.closest('#btn-test-notif')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      try {
        const { data: { session } } = await sb.auth.getSession();
        if (!session?.access_token) {
          showToast('Сначала войдите в аккаунт', true);
          return;
        }

        const cached = localStorage.getItem('mb_fcm_token');
        if (!cached) {
          showToast('FCM-токен ещё не получен. Сначала включите уведомления', true);
          return;
        }

        const saved = await saveFcmToken(cached);
        if (!saved) {
          showToast('FCM-токен не удалось привязать к аккаунту', true);
          return;
        }

        const res = await fetch(`${SUPABASE_URL}/functions/v1/send-web-push`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${session.access_token}`,
            'apikey': SUPABASE_ANON_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ test: true }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast(`Ошибка: ${data.error || res.status}`, true);
          return;
        }
        const channels = data.channels || {};
        const fcm = channels.fcm || { attempts: 0, sent: 0, failed: 0 };
        const web = channels.webPush || { attempts: 0, sent: 0, failed: 0 };
        const fcmLabel = Number(fcm.attempts) > 0
          ? `Android FCM: принято ${fcm.sent || 0}/${fcm.attempts}`
          : 'Android FCM: токен не найден';
        const webLabel = Number(web.attempts) > 0
          ? `Web Push: ${web.sent || 0}/${web.attempts}`
          : '';
        const failure = Array.isArray(data.failures) && data.failures.length
          ? ` Причина: ${data.failures[0].message || 'ошибка отправки'}`
          : '';
        showToast(`${fcmLabel}${webLabel ? ` · ${webLabel}` : ''}.${failure}`, Number(data.failed || 0) > 0);
      } catch (error) {
        showToast(`Ошибка отправки: ${error?.message || error}`, true);
      }
    }
  }, true);

  window.addEventListener('change', async (e) => {
    const input = e.target;
    if (!input || input.id !== 'notif-desktop') return;
    e.stopImmediatePropagation();

    const enabled = !!input.checked;
    try {
      if (enabled) {
        const ok = await enableNativePush();
        if (!ok) input.checked = false;
      } else {
        const { data: { session } } = await sb.auth.getSession();
        if (session?.user?.id) {
          const { error } = await sb.from('user_settings').upsert({
            user_id: session.user.id,
            desktop_notifications: false,
          }, { onConflict: 'user_id' });
          if (error) throw error;
        }
        showToast('Уведомления отключены');
      }
    } catch (error) {
      showToast(`Ошибка сохранения: ${error?.message || error}`, true);
    }
  }, true);

  document.addEventListener('DOMContentLoaded', () => {
    syncApkUi();
    setTimeout(syncApkUi, 1000);
  });

  (async () => {
    try {
      if (typeof PushNotifications.createChannel === 'function') {
        await PushNotifications.createChannel({
          id: 'mb_messages',
          name: 'Сообщения',
          description: 'Уведомления о новых сообщениях Мессенджера Б',
          importance: 5,
          visibility: 1,
          vibration: true,
          sound: 'default',
        });
      }

      // Never show the native notification permission prompt on page load.
      // Ask only from the explicit "Enable notifications" button.
      const perm = await PushNotifications.checkPermissions();
      currentPerm = perm.receive === 'granted' ? 'granted' : (perm.receive === 'denied' ? 'denied' : 'default');

      if (currentPerm === 'granted') {
        tokenStatus = 'registering';
        await PushNotifications.register();
      }
      syncApkUi();
    } catch (error) {
      tokenStatus = 'error';
      console.warn('[FCM] Init error:', error);
      syncApkUi();
    }
  })();
})();
