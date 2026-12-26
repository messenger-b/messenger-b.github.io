(() => {
  'use strict';

  const cfg = window.MESSENGER_B_CONFIG || {};
  const savedUrl = localStorage.getItem('mb_sb_url') || '';
  const savedKey = localStorage.getItem('mb_sb_key') || '';
  const SUPABASE_URL = (cfg.SUPABASE_URL || savedUrl).trim();
  const SUPABASE_ANON_KEY = (cfg.SUPABASE_ANON_KEY || savedKey).trim();
  window.__CLOUD_MODE__ = true;

  function showCloudSetupScreen() {
    document.addEventListener('DOMContentLoaded', () => {
      document.body.innerHTML = `
        <div class="auth-view" style="display:flex">
          <div class="auth-card" style="max-width:480px">
            <div class="auth-header">
              <div class="auth-logo">Б</div>
              <h1>Подключение Supabase</h1>
              <p class="muted">Бесплатная облачная база 24/7 для «Мессенджер Б»</p>
            </div>
            <div class="info-banner">
              Вставьте <strong>Project URL</strong> и <strong>anon public key</strong> из вашего проекта Supabase (Project Settings → API) или впишите их в файл <code>config.js</code>.
            </div>
            <form id="sb-setup-form">
              <div class="field"><label>Supabase Project URL</label><input type="text" id="sb-url" placeholder="https://xxxxxxxx.supabase.co" required /></div>
              <div class="field"><label>Supabase anon public key</label><input type="text" id="sb-key" placeholder="eyJhbGciOi..." required /></div>
              <button type="submit" class="btn btn-primary full-width">Сохранить и открыть мессенджер</button>
            </form>
          </div>
        </div>
      `;
      document.getElementById('sb-setup-form').onsubmit = (e) => {
        e.preventDefault();
        localStorage.setItem('mb_sb_url', document.getElementById('sb-url').value.trim());
        localStorage.setItem('mb_sb_key', document.getElementById('sb-key').value.trim());
        location.reload();
      };
    });
  }

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !window.supabase) {
    showCloudSetupScreen();
    return;
  }

  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storage: window.localStorage,
      storageKey: 'messenger-b-session-v1',
    },
  });

  let passwordRecoveryActive = false;
  const nativeFetch = window.fetch.bind(window);
  let wsEmit = () => {};
  let realtimeChannel = null;
  let realtimeGeneration = 0;
  let realtimeRemoval = Promise.resolve();

  let cachedProfile = null;
  let cachedProfileAt = 0;
  let cachedClasses = null;
  let cachedClassesAt = 0;
  let cachedFriendIds = new Set();
  let cachedFriendships = new Map(); // otherUserId -> { id, status: 'friends'|'incoming'|'outgoing', createdAt }
  let onlinePresenceIds = new Set();
  const offlinePresenceIds = new Set();
  let presenceReady = false;
  const signedStorageUrlCache = new Map();
  let sessionIdentity;
  let sessionEpoch = 0;
  let profileLoad = null;
  const pendingAttachments = new Map();
  const PROFILE_COLUMNS = 'id, username, display_name, role, class_id, bio, status_emoji, avatar_url, avatar_color, created_at';

  // Auth changes can originate in another tab. Invalidate synchronously;
  // do not await Supabase operations inside its auth callback.
  function rememberAttachment(att, chatId, userId, epoch) {
    if (epoch !== sessionEpoch || userId !== sessionIdentity) return false;
    const now = Date.now();
    for (const [key,entry] of pendingAttachments) if (entry.expiresAt <= now) pendingAttachments.delete(key);
    pendingAttachments.set(att.id,{att,chatId:Number(chatId),userId,epoch,expiresAt:now+15*60*1000});
    while (pendingAttachments.size>100) pendingAttachments.delete(pendingAttachments.keys().next().value);
    return true;
  }
  function takeAttachment(id,chatId,userId) {
    const entry = pendingAttachments.get(id);
    if (!entry || entry.expiresAt <= Date.now() || entry.epoch !== sessionEpoch ||
        entry.userId !== userId || sessionIdentity !== userId || entry.chatId !== Number(chatId)) return null;
    pendingAttachments.delete(id);
    return entry.att;
  }

  function observeSessionIdentity(next, notify = true) {
    if (sessionIdentity === next) return false;
    const previous = sessionIdentity;
    sessionIdentity = next;
    ++sessionEpoch;
    invalidateProfileCache();
    signedStorageUrlCache.clear();
    cachedFriendIds = new Set();
    cachedFriendships = new Map();
    pendingAttachments.clear();
    const generation = ++realtimeGeneration;
    if (previous != null) {
      setTimeout(() => {
        if (generation === realtimeGeneration) void retireRealtimeChannel();
      }, 0);
      if (notify) document.dispatchEvent(new CustomEvent('messenger-b:session-changed'));
    }
    return previous != null;
  }

  sb.auth.onAuthStateChange((event, session) => {
    observeSessionIdentity(session?.user?.id || null, event !== 'PASSWORD_RECOVERY' && !passwordRecoveryActive);
    if (event === 'PASSWORD_RECOVERY') {
      passwordRecoveryActive = true;
      window.__MB_PASSWORD_RECOVERY_PENDING__ = true;
      document.dispatchEvent(new CustomEvent('messenger-b:password-recovery'));
      return;
    }
    if (event === 'SIGNED_OUT' && passwordRecoveryActive) {
      passwordRecoveryActive = false;
      return;
    }
    if (event === 'INITIAL_SESSION' && !session) {
      const authError = new URLSearchParams(location.hash.slice(1)).get('error');
      if (authError) {
        history.replaceState(null, '', location.pathname + location.search);
        document.dispatchEvent(new CustomEvent('messenger-b:password-recovery-error'));
      }
    }
  });

  function validStoragePath(path) {
    return /^(avatars|chat_\d+)\//.test(path) && !/[\\\\\x00-\x1f\x7f]/.test(path) &&
      path.split('/').every(part=>part && part!=='.' && part!=='..');
  }
  function storageObjectPath(value) {
    const raw = String(value || '').trim();
    if (!raw) return null;
    if (!/^https?:\/\//i.test(raw)) {
      const path = raw.replace(/^\/+/, '');
      return validStoragePath(path) ? path : null;
    }
    try {
      const url = new URL(raw);
      const configured = new URL(SUPABASE_URL);
      if (url.origin !== configured.origin) return null;
      const markers = [
        '/storage/v1/object/public/messenger-files/',
        '/storage/v1/object/sign/messenger-files/',
        '/storage/v1/object/authenticated/messenger-files/',
      ];
      const marker = markers.find((item) => url.pathname.startsWith(item));
      if (!marker) return null;
      const path = decodeURIComponent(url.pathname.slice(url.pathname.indexOf(marker) + marker.length));
      return validStoragePath(path) ? path : null;
    } catch { return null; }
  }

  async function resolveStorageUrls(values, expiresIn = 3600) {
    const epoch = sessionEpoch;
    const originalToPath = new Map();
    for (const value of values || []) {
      if (!value) continue;
      const path = storageObjectPath(value);
      if (path) originalToPath.set(String(value), path);
    }
    const now = Date.now();
    for (const [path, entry] of signedStorageUrlCache) if (entry.expiresAt <= now) signedStorageUrlCache.delete(path);
    const missing = [...new Set([...originalToPath.values()])]
      .filter((path) => !signedStorageUrlCache.has(path) || signedStorageUrlCache.get(path).expiresAt <= now + 60_000);
    if (missing.length) {
      const { data, error } = await sb.storage.from('messenger-files').createSignedUrls(missing, expiresIn);
      if (epoch !== sessionEpoch) return new Map();
      if (error) console.warn('[Storage] Не удалось создать временные ссылки:', error.message);
      for (const item of (data || [])) {
        if (item.path && item.signedUrl) {
          signedStorageUrlCache.set(item.path, { url: item.signedUrl, expiresAt: now + Math.max(60, expiresIn - 120) * 1000 });
        }
      }
    }
    const result = new Map();
    for (const [original, path] of originalToPath) {
      const entry = signedStorageUrlCache.get(path);
      result.set(original, entry && entry.expiresAt > Date.now() ? entry.url : null);
    }
    while (signedStorageUrlCache.size > 600) signedStorageUrlCache.delete(signedStorageUrlCache.keys().next().value);
    return result;
  }

  async function signedStorageUrl(value) {
    if (!value) return null;
    const resolved = await resolveStorageUrls([value]);
    return resolved.get(String(value)) || null;
  }
  let lastProfileError = '';

  function invalidateProfileCache() { cachedProfile = null; cachedProfileAt = 0; profileLoad = null; }
  function invalidateClassesCache() { cachedClasses = null; cachedClassesAt = 0; }

  // Only enable after the reviewed server contract has been deployed.
  function supportsIdempotentTextSend() {
    return window.MESSENGER_B_CONFIG?.IDEMPOTENT_TEXT_SEND === true;
  }
  async function insertTextWithOperation(chatId,body,userId) {
    return insertMessageWithOperation('send_text_once',chatId,body.operationId,{
      p_content:body.content || '',p_reply_to_id:body.replyToId || null,p_forwarded_from_name:body.forwardedFrom || null,
    },userId);
  }
  async function insertMessageWithOperation(rpcName,chatId,operationId,parameters,userId) {
    if (typeof operationId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId)) {
      return {data:null,error:{code:'22023',message:'Некорректный идентификатор отправки'}};
    }
    const epoch=sessionEpoch;
    const args={p_chat_id:chatId,p_operation_id:operationId,...parameters};
    let result;
    for (let attempt=0;attempt<2;attempt++) {
      if (epoch!==sessionEpoch || sessionIdentity!==userId) return {data:null,error:{code:'42501',message:'Сессия изменилась'}};
      try { result=await sb.rpc(rpcName,args); }
      catch(error) { result={data:null,error:{message:error?.message || 'Ошибка соединения'},status:0}; }
      if (result?.data && !result.error) break;
      if(!result)result={data:null,error:{message:'Нет ответа'},status:0};
      // Only a transport/server error is ambiguous. Never retry a definitive
      // database rejection, and never fall back to an unkeyed INSERT.
      const status=Number(result.status);
      const transient=status===0 || [502,503,504].includes(status);
      if (!transient || attempt===1) return result;
    }
    if (epoch!==sessionEpoch || sessionIdentity!==userId) return {data:null,error:{code:'42501',message:'Сессия изменилась'}};
    if (!result?.data) return {data:null,error:{message:'Нет подтверждения операции'}};
    const row=await sb.from('messages').select('*').eq('id',result.data).eq('chat_id',chatId).eq('sender_id',userId).maybeSingle();
    if(epoch!==sessionEpoch||sessionIdentity!==userId)return {data:null,error:{code:'42501',message:'Сессия изменилась'}};
    return row;
  }
  function requireCloudResult(result, label) {
    if (!result || result.error) throw Error(label + ': ' + (result?.error?.message || 'Нет ответа облака'));
    return result;
  }

  function requireCloudRows(result, label) {
    const data = requireCloudResult(result,label).data;
    if (!Array.isArray(data)) throw Error(label + ': Некорректный ответ облака');
    return data;
  }

  function affectedRowResponse(result, label) {
    if (result?.error) return jsonRes({error:result.error.message || label},403);
    if (!result?.data) return jsonRes({error:label + ': запись отсутствует или нет доступа'},404);
    return null;
  }

  // Reauthenticate independently of the persistent app session. Some Auth
  // deployments ignore current_password unless their global requirement is on.
  // The verification session is never persisted and is locally revoked.
  async function changePasswordWithReauth({ projectUrl, apiKey, email, userId, currentPassword, newPassword, isCurrent, fetcher }) {
    const changedSession = { status: 401, error: 'Сессия изменилась' };
    if (!isCurrent()) return changedSession;
    if (!email || !currentPassword || newPassword.length < 6) return { status: 400, error: 'Укажите текущий пароль и новый пароль (не менее 6 символов)' };
    const root = new URL(projectUrl);
    const loopback = root.hostname === '127.0.0.1' || root.hostname === 'localhost';
    if (root.username || root.password || root.search || root.hash || root.pathname !== '/' ||
        !(root.protocol === 'https:' || root.protocol === 'http:' && loopback)) return { status: 400, error: 'Некорректный адрес сервера авторизации' };
    const request = (path, method, token, body) => fetcher(new URL('/auth/v1/' + path, root).href, {
      method, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { apikey: apiKey, Authorization: 'Bearer ' + (token || apiKey), 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let temporaryToken = null, result;
    try {
      const login = await request('token?grant_type=password', 'POST', null, { email, password: currentPassword });
      const auth = await login.json().catch(() => null);
      if (login.ok && typeof auth?.access_token === 'string') temporaryToken = auth.access_token;
      if (!isCurrent()) result = changedSession;
      else if (!login.ok || !temporaryToken || auth?.user?.id !== userId) result = { status: 400, error: 'Не удалось подтвердить текущий пароль' };
      else {
        const updated = await request('user', 'PUT', temporaryToken, { password: newPassword, current_password: currentPassword });
        const updatedUser = await updated.json().catch(() => null);
        if (!updated.ok || (updatedUser?.id || updatedUser?.user?.id) !== userId) result = { status: 400, error: 'Сервер не подтвердил смену пароля' };
        else result = { status: 200, ok: true };
      }
    } catch {
      result = { status: 503, error: 'Не удалось подтвердить смену пароля. Проверьте соединение и возможность входа.' };
    } finally {
      if (temporaryToken) {
        try {
          const ended = await request('logout?scope=local', 'POST', temporaryToken);
          if (!ended.ok && result?.ok) result.cleanupFailed = true;
        } catch { if (result?.ok) result.cleanupFailed = true; }
      }
    }
    return result;
  }

  function jsonRes(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  function toMs(iso) {
    return iso ? new Date(iso).getTime() : Date.now();
  }

  async function getClassesList(force = false) {
    if (!force && cachedClasses && (Date.now() - cachedClassesAt) < 60_000) return cachedClasses;
    const result = await sb.from('classes').select('id, name').order('name');
    // A cached server directory is safe to reuse temporarily; invented IDs are not.
    if (result.error && cachedClasses && !force) return cachedClasses;
    const raw = requireCloudRows(result,'Список классов');
    const def = raw.find((c) => c.name === '7Б') || raw[0];
    const ordered = def ? [def, ...raw.filter((c) => c.id !== def.id)] : raw;
    cachedClasses = ordered;
    cachedClassesAt = Date.now();
    return ordered;
  }

  async function getClassesMap() {
    const list = await getClassesList();
    return new Map(list.map((c) => [c.id, c.name]));
  }

  async function getCurrentProfile(force = false) {
    const epochBeforeSession = sessionEpoch;
    const identityBeforeSession = sessionIdentity;
    const { data: { session } } = await sb.auth.getSession();
    const user = session?.user || null;
    // The initial auth event may be delivered while getSession is pending.
    if (epochBeforeSession !== sessionEpoch && !(identityBeforeSession === undefined && sessionIdentity === (user?.id || null))) return null;
    if (observeSessionIdentity(user?.id || null) || !user) return null;
    const epoch = sessionEpoch;
    if (!force && cachedProfile?.id === user.id && Date.now() - cachedProfileAt < 25_000) return cachedProfile;
    if (profileLoad?.epoch === epoch && profileLoad.userId === user.id) return profileLoad.promise;
    const request = { epoch, userId: user.id, promise: null };
    profileLoad = request;
    request.promise = fetchCurrentProfile(user.id, epoch).then(full => {
      if (sessionEpoch !== epoch || profileLoad !== request) return null;
      if (full) { cachedProfile = full; cachedProfileAt = Date.now(); }
      return full;
    }).finally(() => { if (profileLoad === request) profileLoad = null; });
    return request.promise;
  }

  async function fetchCurrentProfile(userId, epoch) {
    lastProfileError = '';
    let { data: prof, error } = await sb.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle();
    if (epoch !== sessionEpoch) return null;
    if (error && /jwt|expired|token/i.test(error.message || '')) {
      await sb.auth.refreshSession();
      if (epoch !== sessionEpoch) return null;
      const refreshed = await sb.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle();
      prof = refreshed.data;
      error = refreshed.error;
    }
    if (epoch !== sessionEpoch) return null;
    if (error) lastProfileError = error.message;
    if (!prof && !error) {
      const rpcRes = await sb.rpc('ensure_my_profile');
      if (epoch !== sessionEpoch) return null;
      if (rpcRes.error) lastProfileError = rpcRes.error.message;
      const retry = await sb.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle();
      if (retry.error) lastProfileError = retry.error.message;
      prof = retry.data;
    }
    if (!prof || epoch !== sessionEpoch) return null;
    const [ownEmailRes, cmap, avatarUrl] = await Promise.all([
      sb.rpc('get_my_email'), getClassesMap(), signedStorageUrl(prof.avatar_url),
    ]);
    if (epoch !== sessionEpoch) return null;
    return { ...prof, avatar_url: avatarUrl, email: ownEmailRes.data || '', className: cmap.get(prof.class_id) || '7Б' };
  }

  function formatProfile(p, cmap = null, canSeeLastSeen = false) {
    if (!p) return null;
    const lastSeenVisible = Boolean(canSeeLastSeen || p.id === cachedProfile?.id);
    const rawStamp = lastSeenVisible && p.last_seen != null ? toMs(p.last_seen) : null;
    const stamp = Number.isFinite(rawStamp) && rawStamp > 0 ? rawStamp : null;
    const age = stamp === null ? Infinity : Date.now() - stamp;
    const recentlySeen = age >= 0 && age < 18_000;
    // Presence is derived from the server-authorized visibility RPC, not
    // self-asserted public-channel identity keys.
    const isOnlineNow = lastSeenVisible && recentlySeen;
    const className = p.className || p.class_name || (cmap && cmap.get(p.class_id)) || p.classes?.name || '7Б';
    const rel = cachedFriendships.get(p.id) || null;
    return {
      id: p.id,
      email: p.id === cachedProfile?.id ? (p.email || '') : '',
      username: p.username,
      displayName: p.display_name,
      role: p.role,
      classId: p.class_id,
      className,
      bio: p.bio || '',
      statusEmoji: p.status_emoji || '',
      avatarUrl: p.avatar_url || null,
      avatarColor: p.avatar_color || '#2AABEE',
      isOnline: Boolean(isOnlineNow),
      canSeeLastSeen: lastSeenVisible,
      isFriend: rel?.status === 'friends' || cachedFriendIds.has(p.id),
      friendshipStatus: rel?.status || 'none',
      friendshipId: rel?.id || null,
      lastSeen: stamp,
    };
  }

  async function countVisibleOnline(ids) {
    if (!ids.length) return 0;
    let count=0;
    for (let offset=0;offset<ids.length;offset+=200) {
      const rows=requireCloudRows(await sb.rpc('get_profile_presence_visibility',{p_user_ids:ids.slice(offset,offset+200)}),'Онлайн-статусы');
      const now=Date.now();
      count+=rows.filter(row=>row.can_see_last_seen && row.last_seen && now-new Date(row.last_seen).getTime()>=0 && now-new Date(row.last_seen).getTime()<18000).length;
    }
    return count;
  }

  async function formatProfiles(rows, cmap = null) {
    const profiles = (rows || []).filter(Boolean);
    if (!profiles.length) return [];
    const ids = [...new Set(profiles.map((p) => p.id).filter(Boolean))];
    const [avatarMap, visibilityRes] = await Promise.all([
      resolveStorageUrls(profiles.map(p => p.avatar_url)),
      ids.length ? sb.rpc('get_profile_presence_visibility', { p_user_ids: ids }) : { data: [], error: null },
    ]);
    let visible = new Map();
    if (ids.length) {
      const { data, error } = visibilityRes;
      if (!error) {
        visible = new Map((data || []).map((x) => [x.user_id, {
          allowed: Boolean(x.can_see_last_seen),
          lastSeen: x.can_see_last_seen && x.last_seen ? toMs(x.last_seen) : null,
        }]));
      }
    }
    return profiles.map((p) => {
      const presence = visible.get(p.id);
      return formatProfile({
        ...p,
        avatar_url: avatarMap.get(String(p.avatar_url || '')) || null,
        last_seen: presence?.allowed ? presence.lastSeen : null,
      }, cmap, presence?.allowed === true);
    });
  }

  const SETTINGS_COLUMNS = 'user_id, theme, accent, wallpaper, font_size, bubble_radius, bubble_style, compact_mode, animations_enabled, large_emojis, send_on_enter, sound_enabled, desktop_notifications, hide_notif_preview, show_last_seen, show_typing, allow_dm, allow_group_add, allow_friend_requests, show_read_receipts';

  async function getCurrentSettings(userId) {
    const [{ data, error }, pinRes] = await Promise.all([
      sb.from('user_settings').select(SETTINGS_COLUMNS).eq('user_id', userId).maybeSingle(),
      sb.rpc('has_my_app_lock_pin'),
    ]);
    if (error) throw error;
    if (pinRes.error) throw pinRes.error;
    return { ...(data || {}), has_app_lock_pin: pinRes.data === true };
  }

  function formatSettings(s) {
    return {
      theme: s?.theme || 'dark',
      accent: s?.accent || 'blue',
      wallpaper: s?.wallpaper || 'tg-dots',
      fontSize: s?.font_size || 15,
      bubbleRadius: s?.bubble_radius || 18,
      bubbleStyle: s?.bubble_style || 'classic',
      compactMode: Boolean(s?.compact_mode),
      animationsEnabled: s?.animations_enabled !== false,
      largeEmojis: s?.large_emojis !== false,
      sendOnEnter: s?.send_on_enter !== false,
      soundEnabled: s?.sound_enabled !== false,
      desktopNotifications: s?.desktop_notifications !== false,
      hideNotifPreview: Boolean(s?.hide_notif_preview),
      showLastSeen: s?.show_last_seen || 'all',
      showTyping: s?.show_typing !== false,
      allowDm: s?.allow_dm || 'all',
      allowGroupAdd: s?.allow_group_add || 'class_friends',
      allowFriendRequests: s?.allow_friend_requests || 'all',
      showReadReceipts: s?.show_read_receipts !== false,
      hasAppLockPin: Boolean(s?.has_app_lock_pin),
    };
  }

  function canPostInChat(me, chat) {
    if (!me || !chat) return false;
    if (chat.type === 'school_announcements') return me.role === 'admin';
    if (chat.type === 'announcements') {
      return me.role === 'admin' || ((me.role === 'teacher' || me.role === 'leader') && me.class_id === chat.class_id);
    }
    return true;
  }

  async function refreshFriendIds(myId, strict = false) {
    const epoch = sessionEpoch;
    try {
      const { data, error } = await sb
        .from('friendships')
        .select('id, requester_id, addressee_id, status, created_at')
        .or(`requester_id.eq.${myId},addressee_id.eq.${myId}`)
        .order('created_at', { ascending: false });
      if (error) throw Error(error.message || 'Не удалось загрузить друзей');
      if (!Array.isArray(data)) throw Error('Некорректный список друзей');
      const acceptedSet = new Set();
      const relMap = new Map();
      for (const f of (data || [])) {
        const otherId = f.requester_id === myId ? f.addressee_id : f.requester_id;
        const relStatus = f.status === 'accepted'
          ? 'friends'
          : (f.addressee_id === myId ? 'incoming' : 'outgoing');
        if (!relMap.has(otherId) || relStatus === 'friends') {
          relMap.set(otherId, { id: f.id, status: relStatus, createdAt: toMs(f.created_at) });
        }
        if (f.status === 'accepted') acceptedSet.add(otherId);
      }
      if (epoch !== sessionEpoch || sessionIdentity !== myId) throw Error('Сессия изменилась');
      cachedFriendIds = acceptedSet;
      cachedFriendships = relMap;
      return data || [];
    } catch (error) {
      if (strict) throw error;
      return [];
    }
  }

  async function enrichMessages(rows, myId, strict = false) {
    if (!rows || rows.length === 0) return [];
    const msgIds = rows.map((r) => r.id);
    const replyIds = [...new Set(rows.map((r) => r.reply_to_id).filter(Boolean))];
    const hasPolls = rows.some((r) => r.msg_type === 'poll');

    const [reactRes, pollsRes, repliesRes, readRes] = await Promise.all([
      sb.from('message_reactions').select('message_id, user_id, emoji').in('message_id', msgIds),
      hasPolls ? sb.from('polls').select('id, message_id, question, options, allow_multiple, is_anonymous, closed').in('message_id', msgIds) : { data: [] },
      replyIds.length ? sb.from('messages').select('id, chat_id, content, msg_type, deleted_at, sender_id').in('id', replyIds) : { data: [] },
      sb.rpc('get_message_read_status', { p_message_ids: msgIds }),
    ]);
    if (strict) {
      requireCloudRows(reactRes,'Реакции');
      requireCloudRows(pollsRes,'Опросы');
      requireCloudRows(repliesRes,'Ответы на сообщения');
      requireCloudRows(readRes,'Статус прочтения');
    }
    // Vote identities are never fetched by the browser. The SECURITY DEFINER RPC
    // returns only per-option totals and this user's own choices.
    const pollResultsRes = hasPolls && (pollsRes.data || []).length
      ? await sb.rpc('get_poll_results', { p_message_ids: msgIds })
      : { data: [], error: null };
    if (strict) requireCloudRows(pollResultsRes,'Результаты опросов');
    if (pollsRes.error) console.warn('[Polls] Не удалось загрузить опросы:', pollsRes.error.message);
    if (pollResultsRes.error) console.warn('[Polls] Не удалось загрузить сводку голосов:', pollResultsRes.error.message);

    const replies = repliesRes.data || [];
    const allSenderIds = [...new Set([
      ...rows.map((r) => r.sender_id).filter(Boolean),
      ...replies.map((r) => r.sender_id).filter(Boolean),
    ])];

    const sendersRes = allSenderIds.length
      ? await sb.from('profiles').select('id, username, display_name, role, avatar_url, avatar_color, status_emoji').in('id', allSenderIds)
      : { data: [] };

    const senderRows = strict ? requireCloudRows(sendersRes,'Авторы сообщений') : (sendersRes.data || []);
    const [senderAvatarMap, attachmentUrlMap] = await Promise.all([
      resolveStorageUrls(senderRows.map((u) => u.avatar_url)),
      resolveStorageUrls(rows.map((r) => r.attachment_url)),
    ]);
    const senderMap = new Map(senderRows.map((u) => [u.id, {
      ...u,
      avatar_url: senderAvatarMap.get(String(u.avatar_url || '')) || null,
    }]));
    const replyMap = new Map(replies.map((r) => [r.id, r]));
    const pollMap = new Map((pollsRes.data || []).map((p) => [p.message_id, p]));
    const pollResultsById = new Map((pollResultsRes.data || []).map((row) => [Number(row.poll_id), row]));
    const readMap = new Map((readRes.data || []).map((x) => [Number(x.message_id), Boolean(x.is_read)]));

    const reactByMsg = new Map();
    for (const rr of (reactRes.data || [])) {
      if (!reactByMsg.has(rr.message_id)) reactByMsg.set(rr.message_id, new Map());
      const m = reactByMsg.get(rr.message_id);
      if (!m.has(rr.emoji)) m.set(rr.emoji, { emoji: rr.emoji, count: 0, reactedByMe: false });
      const entry = m.get(rr.emoji);
      entry.count++;
      if (rr.user_id === myId) entry.reactedByMe = true;
    }

    return rows.map((r) => {
      const s = senderMap.get(r.sender_id);
      const candidateReply = r.reply_to_id ? replyMap.get(r.reply_to_id) : null;
      const rep = candidateReply && String(candidateReply.chat_id)===String(r.chat_id) ? candidateReply : null;
      const repSender = rep ? senderMap.get(rep.sender_id) : null;
      const p = pollMap.get(r.id);

      let poll = null;
      if (p && !r.deleted_at) {
        const opts = Array.isArray(p.options) ? p.options : [];
        const result = pollResultsById.get(Number(p.id));
        const counts = Array.isArray(result?.vote_counts)
          ? result.vote_counts.map((value) => Number(value) || 0)
          : opts.map(() => 0);
        const myVotes = Array.isArray(result?.my_votes)
          ? result.my_votes.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value >= 0 && value < opts.length)
          : [];
        poll = {
          id: p.id,
          question: p.question,
          options: opts.map((text, idx) => ({ index: idx, text, votes: counts[idx] || 0, voters: [] })),
          totalVoters: Number(result?.total_voters || 0),
          myVotes,
          allowMultiple: Boolean(p.allow_multiple),
          isAnonymous: Boolean(p.is_anonymous),
          closed: Boolean(p.closed),
        };
      }

      return {
        id: r.id,
        chatId: r.chat_id,
        senderId: r.sender_id,
        sender: s ? {
          id: s.id, username: s.username, displayName: s.display_name, role: s.role,
          avatarUrl: s.avatar_url, avatarColor: s.avatar_color, statusEmoji: s.status_emoji || '',
        } : null,
        content: r.deleted_at ? '' : r.content,
        msgType: r.msg_type,
        replyTo: rep ? {
          id: rep.id,
          senderName: repSender ? (repSender.display_name || ('@' + repSender.username)) : 'Участник',
          content: rep.deleted_at ? 'Сообщение удалено' : (rep.content || (rep.msg_type === 'voice' ? 'Голосовое сообщение' : rep.msg_type === 'image' ? 'Фото' : 'Вложение')),
          msgType: rep.msg_type,
        } : null,
        forwardedFrom: r.forwarded_from_name || null,
        attachment: r.attachment_url && !r.deleted_at ? {
          id: r.id, name: r.attachment_name || 'Файл', mimeType: r.attachment_mime || 'application/octet-stream',
          size: r.attachment_size || 0, url: attachmentUrlMap.get(String(r.attachment_url || '')) || null,
        } : null,
        voiceDuration: r.voice_duration,
        poll,
        reactions: reactByMsg.has(r.id) ? Array.from(reactByMsg.get(r.id).values()) : [],
        editedAt: r.edited_at ? toMs(r.edited_at) : null,
        deleted: Boolean(r.deleted_at),
        isRead: r.sender_id === myId && Boolean(readMap.get(Number(r.id))),
        createdAt: toMs(r.created_at),
      };
    });
  }

  async function buildChatSummaries(me) {
    const [membershipsRes, cmap] = await Promise.all([
      sb.from('chat_members').select('chat_id, role, muted, pinned_chat, last_read_message_id, chats(*)').eq('user_id', me.id),
      getClassesMap(),
    ]);
    if (membershipsRes.error) throw new Error(membershipsRes.error.message || 'Не удалось загрузить список чатов');
    const memberships = requireCloudRows(membershipsRes,'Не удалось загрузить список чатов');
    if (memberships.length === 0) return [];

    const chatIds = memberships.map((m) => m.chat_id);
    const [allMembersRes, activityRes] = await Promise.all([
      sb.from('chat_members').select('chat_id, user_id, last_read_message_id, profiles(id, username, display_name, role, class_id, bio, status_emoji, avatar_url, avatar_color, created_at)').in('chat_id', chatIds),
      sb.rpc('get_chat_activity', { p_chat_ids: chatIds }),
    ]);

    const activityRows = requireCloudRows(activityRes,'Не удалось загрузить активность чатов');
    // The deployed RPC is required. A transient failure must never fan out
    // into two extra database queries per membership or fabricate zero counts.
    const activityIds = new Set(activityRows.map(row=>Number(row.chat_id)));
    if (chatIds.some(id=>!activityIds.has(Number(id)))) throw Error('Список чатов изменился. Повторите синхронизацию.');

    const membersByChat = new Map();
    for (const row of requireCloudRows(allMembersRes,'Не удалось загрузить участников чатов')) {
      if (!membersByChat.has(row.chat_id)) membersByChat.set(row.chat_id, []);
      membersByChat.get(row.chat_id).push(row);
    }

    const activityByChat = new Map((activityRows || []).map((row) => [Number(row.chat_id), row]));
    if (allMembersRes.error) throw new Error(allMembersRes.error.message || 'Не удалось загрузить участников чатов');
    const dmIds = new Set(memberships.filter(m => m.chats?.type === 'dm').map(m => Number(m.chat_id)));
    const peerRows = [...new Map((allMembersRes.data || [])
      .filter(x => dmIds.has(Number(x.chat_id)) && x.user_id !== me.id && x.profiles)
      .map(x => [x.profiles.id, x.profiles])).values()];
    const formattedPeers = await formatProfiles(peerRows, cmap);
    const peerMap = new Map(formattedPeers.map((p) => [p.id, p]));

    return memberships.map((m) => {
      const c = m.chats;
      if (!c) return null;
      const members = membersByChat.get(c.id) || [];
      let title = c.title;
      let avatarColor = c.avatar_color;
      let avatarUrl = null;
      let otherUser = null;

      if (c.type === 'dm') {
        const peer = members.find((x) => x.user_id !== me.id)?.profiles;
        if (peer) {
          otherUser = peerMap.get(peer.id) || formatProfile(peer, cmap);
          title = otherUser.displayName;
          avatarColor = otherUser.avatarColor;
          avatarUrl = otherUser.avatarUrl;
        }
      }

      const stats = activityByChat.get(Number(c.id));
      const lm = stats?.last_message_id ? {
        id: stats.last_message_id,
        sender_id: stats.last_sender_id,
        content: stats.last_content,
        msg_type: stats.last_msg_type,
        deleted_at: stats.last_deleted_at,
        created_at: stats.last_created_at,
      } : null;
      const unreadCount = Number(stats?.unread_count || 0);

      return {
        id: c.id,
        slug: c.slug,
        classId: c.class_id,
        type: c.type,
        title,
        description: c.description,
        avatarColor,
        avatarUrl,
        otherUser,
        memberRole: m.role,
        memberCount: members.length,
        canPost: canPostInChat(me, c),
        canPin: canPostInChat(me, c),
        muted: Boolean(m.muted),
        pinned: Boolean(m.pinned_chat),
        pinnedMessage: c.pinned_message_id ? { id: c.pinned_message_id, senderName: 'Закреплено', content: 'Нажмите, чтобы перейти к сообщению' } : null,
        unreadCount,
        lastReadMessageId: m.last_read_message_id || 0,
        lastMessage: lm ? {
          id: lm.id,
          senderId: lm.sender_id,
          senderName: '',
          content: lm.deleted_at ? 'Сообщение удалено' : (lm.content || (lm.msg_type === 'voice' ? 'Голосовое сообщение' : lm.msg_type === 'image' ? 'Фото' : lm.msg_type === 'poll' ? 'Опрос' : 'Файл')),
          msgType: lm.msg_type,
          createdAt: toMs(lm.created_at),
        } : null,
        updatedAt: lm ? toMs(lm.created_at) : toMs(c.updated_at),
      };
    }).filter(Boolean);
  }

  window.__cloudSendActivity = (chatId, action) => {
    if (window.MESSENGER_B_CONFIG?.AUTHENTICATED_ACTIVITY !== true || !cachedProfile ||
        !Number.isSafeInteger(Number(chatId)) || Number(chatId)<=0 ||
        !['typing','voice','stop'].includes(action)) return;
    // The database derives identity from auth.uid(); there is no userId payload.
    Promise.resolve(sb.rpc('mb_set_activity',{p_chat_id:Number(chatId),p_action:action}))
      .catch(()=>{});
  };

  // Invalidate the previous generation synchronously, then serialize channel
  // removal. Concurrent reconnects must never reuse or emit from an old channel.
  function retireRealtimeChannel() {
    const channel = realtimeChannel;
    realtimeChannel = null;
    wsEmit = () => {};
    presenceReady = false;
    onlinePresenceIds.clear();
    offlinePresenceIds.clear();
    if (window.__mbPresenceHeartbeat) {
      clearInterval(window.__mbPresenceHeartbeat);
      window.__mbPresenceHeartbeat = null;
    }
    if (window.__mbVisChange) {
      document.removeEventListener('visibilitychange', window.__mbVisChange);
      window.__mbVisChange = null;
    }
    if (window.__mbPageHide) {
      window.removeEventListener('pagehide', window.__mbPageHide);
      window.__mbPageHide = null;
    }
    if (channel) {
      realtimeRemoval = realtimeRemoval.then(async () => {
        try {
          await sb.removeChannel(channel);
        } catch (error) {
          console.warn('[Realtime] Не удалось корректно отключить канал:', error?.message || error);
        }
      });
    }
    return realtimeRemoval;
  }

  window.__cloudConnectRealtime = async (onEvent, onBanner) => {
    const generation = ++realtimeGeneration;
    await retireRealtimeChannel();
    if (generation !== realtimeGeneration) return;
    let me;
    try {
      me = await getCurrentProfile();
    } catch (error) {
      if (generation === realtimeGeneration) onBanner(true, 'Не удалось подключиться к облаку...');
      return;
    }
    if (generation !== realtimeGeneration) return;
    if (!me?.id) {
      onBanner(true, 'Не удалось получить профиль для подключения...');
      return;
    }
    const myId = me.id;
    const privateData = window.MESSENGER_B_CONFIG?.PRIVATE_DATA_CHANNEL === true;
    const channel = sb.channel(privateData ? 'mb-data:'+myId : 'messenger-b-data-v1', {
      config: { private:privateData },
    });
    realtimeChannel = channel;
    const isCurrent = () => generation === realtimeGeneration && realtimeChannel === channel;
    const emit = (...args) => { if (isCurrent()) onEvent(...args); };
    wsEmit = emit;

    // Protect both the start and the completion of asynchronous handlers.
    const scoped = {
      on(type, filter, handler) {
        channel.on(type, filter, (...args) => {
          if (!isCurrent()) return;
          try {
            const result = handler(...args);
            if (result && typeof result.catch === 'function') {
              result.catch(error => {
                if (isCurrent()) console.warn('[Realtime] Ошибка обработчика:', error?.message || error);
              });
            }
          } catch (error) {
            if (isCurrent()) console.warn('[Realtime] Ошибка обработчика:', error?.message || error);
          }
        });
        return scoped;
      },
      subscribe(handler) {
        channel.subscribe((status) => {
          if (!isCurrent()) return;
          Promise.resolve(handler(status)).catch(error => {
            if (isCurrent()) console.warn('[Realtime] Ошибка подписки:', error?.message || error);
          });
        });
      },
    };
    if (window.MESSENGER_B_CONFIG?.AUTHENTICATED_ACTIVITY === true) {
      scoped.on('postgres_changes',{event:'*',schema:'public',table:'mb_chat_activity'},({new:row})=>{
        if (!row?.user_id || row.user_id===myId || !['typing','voice','stop'].includes(row.action)) return;
        const remaining=new Date(row.expires_at).getTime()-Date.now();
        if (!Number.isFinite(remaining) || remaining<=0 || remaining>10000) return;
        emit('activity:update',{chatId:Number(row.chat_id),userId:row.user_id,action:row.action,ttl:Math.min(4200,remaining)});
      });
    }
    scoped
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, async (payload) => {
        if (!isCurrent()) return;
        const cur = await getCurrentProfile();
        if (!isCurrent() || cur?.id !== myId) return;
        const [enriched] = await enrichMessages([payload.new], cur.id);
        if (enriched) emit('message:new', { chatId: enriched.chatId, message: enriched });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, async (payload) => {
        if (!isCurrent()) return;
        const cur = await getCurrentProfile();
        if (!isCurrent() || cur?.id !== myId) return;
        if (payload.new.deleted_at) {
          emit('message:deleted', { chatId: payload.new.chat_id, messageId: payload.new.id });
        } else {
          const [enriched] = await enrichMessages([payload.new], cur.id);
          if (enriched) emit('message:updated', { chatId: enriched.chatId, message: enriched });
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, async (payload) => {
        if (!isCurrent()) return;
        const msgId = payload.new?.message_id || payload.old?.message_id;
        if (!msgId) return;
        const cur = await getCurrentProfile();
        if (!isCurrent() || cur?.id !== myId) return;
        const { data: msg } = await sb.from('messages').select('*').eq('id', msgId).maybeSingle();
        if (!isCurrent() || !msg) return;
        const [enriched] = await enrichMessages([msg], cur.id);
        if (enriched) emit('message:reaction', { chatId: msg.chat_id, messageId: msgId, reactions: enriched.reactions });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'polls' }, async (payload) => {
        if (!isCurrent()) return;
        const messageId = payload.new?.message_id;
        if (!messageId) return;
        const cur = await getCurrentProfile();
        if (!isCurrent() || cur?.id !== myId) return;
        const { data: message, error } = await sb.from('messages').select('*').eq('id', messageId).maybeSingle();
        if (!isCurrent() || error || !message) return;
        const [enriched] = await enrichMessages([message], cur.id);
        if (enriched) emit('message:updated', { chatId: enriched.chatId, message: enriched });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_members' }, (payload) => {
        if (!isCurrent()) return;
        const row = payload.new;
        if (row && row.chat_id && row.last_read_message_id) {
          emit('chat:read', {
            chatId: Number(row.chat_id),
            userId: row.user_id,
            lastReadMessageId: Number(row.last_read_message_id),
          });
        }
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_members' }, () => emit('user:updated', {}))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'chat_members' }, () => emit('user:updated', {}))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => emit('friends:updated', {}))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'schedule_items' }, () => emit('schedule:updated', {}))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'homework_items' }, () => emit('homework:updated', {}))
      .subscribe(async (status) => {
        if (!isCurrent()) return;
        if (status === 'SUBSCRIBED') {
          onBanner(false);
          if (document.visibilityState==='visible') {
            Promise.resolve(sb.from('profiles').update({last_seen:new Date().toISOString()}).eq('id',myId)).catch(()=>{});
          }
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          presenceReady = false;
          onlinePresenceIds.clear();
          offlinePresenceIds.clear();
          onBanner(true, 'Переподключение к облаку...');
        }
      });

    const markOfflineNow = () => {
      if (!isCurrent()) return;
      // last_seen is not forced to "offline": another tab may still be active.
    };
    window.__mbPageHide = markOfflineNow;
    window.addEventListener('pagehide', markOfflineNow);

    window.__mbVisChange = () => {
      if (isCurrent() && document.visibilityState === 'visible') {
        Promise.resolve(sb.from('profiles').update({last_seen:new Date().toISOString()}).eq('id',myId)).catch(()=>{});
      }
    };
    document.addEventListener('visibilitychange', window.__mbVisChange);

    window.__mbPresenceHeartbeat = setInterval(() => {
      if (isCurrent() && document.visibilityState === 'visible') {
        Promise.resolve(sb.from('profiles').update({last_seen:new Date().toISOString()}).eq('id',myId)).catch(()=>{});
      }
    }, 12_000);
  };

  window.__cloudDisconnectRealtime = async () => {
    ++realtimeGeneration;
    await retireRealtimeChannel();
  };

  // ==================== FETCH INTERCEPTOR ====================
  window.fetch = async (input, init = {}) => {
    const urlStr = typeof input === 'string' ? input : input.url;
    if (!urlStr.startsWith('/api/')) return nativeFetch(input, init);

    const urlObj = new URL(urlStr, location.origin);
    const pathname = urlObj.pathname;
    const query = Object.fromEntries(urlObj.searchParams.entries());
    const method = (init.method || 'GET').toUpperCase();
    let body = {};
    if (init.body && typeof init.body === 'string') {
      try { body = JSON.parse(init.body); } catch {}
    }

    try {
      if (method === 'GET' && pathname === '/api/config') {
        const ordered = await getClassesList();
        const def = ordered[0];
        return jsonRes({ defaultClass: def?.name || '7Б', defaultClassId: def?.id ?? null, classes: ordered, isFirstUserSetup: false, maxUploadMb: 25 });
      }

      if (method === 'POST' && pathname === '/api/auth/register') {
        const { data, error } = await sb.auth.signUp({
          email: String(body.email || '').trim().toLowerCase(),
          password: String(body.password || ''),
          options: {
            data: {
              username: String(body.username || '').trim().toLowerCase().replace(/^@/, ''),
              display_name: String(body.displayName || '').trim(),
              requested_role: 'student',
            },
          },
        });
        if (error) {
          const msg = /already registered/i.test(error.message)
            ? 'Эта почта уже зарегистрирована — перейдите на вкладку «Вход»'
            : error.message;
          return jsonRes({ error: msg }, 400);
        }
        if (!data.session) {
          return jsonRes({ error: 'Отключите "Confirm email" в Supabase → Authentication → Providers → Email' }, 400);
        }
        invalidateProfileCache();
        const me = await getCurrentProfile(true);
        return jsonRes({ user: formatProfile(me), settings: formatSettings({ has_app_lock_pin: false }) }, 201);
      }

      if (method === 'POST' && pathname === '/api/auth/recovery/request') {
        const email = String(body.email || '').trim().toLowerCase();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return jsonRes({ error: 'Введите корректный адрес электронной почты' }, 400);
        }
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
        if (error) return jsonRes({ error: 'Не удалось отправить письмо восстановления. Попробуйте позже.' }, 400);
        return jsonRes({ ok: true });
      }

      if (method === 'POST' && pathname === '/api/auth/recovery/update') {
        if (!passwordRecoveryActive) return jsonRes({ error: 'Ссылка восстановления недействительна или устарела' }, 401);
        const password = String(body.password || '');
        if (password.length < 6) return jsonRes({ error: 'Пароль должен содержать не менее 6 символов' }, 400);
        const { error } = await sb.auth.updateUser({ password });
        if (error) return jsonRes({ error: error.message }, 400);
        return jsonRes({ ok: true });
      }

      if (method === 'POST' && pathname === '/api/auth/recovery/finish') {
        if (!passwordRecoveryActive) return jsonRes({ error: 'Сессия восстановления завершена или недействительна' }, 401);
        const { error } = await sb.auth.signOut({ scope: 'local' });
        if (error) return jsonRes({ error: error.message }, 400);
        passwordRecoveryActive = false;
        return jsonRes({ ok: true });
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const email = String(body.identifier || '').trim().toLowerCase();
        if (!email.includes('@')) return jsonRes({ error: 'Для входа используйте email. @username предназначен для поиска пользователей.' }, 401);
        const { error } = await sb.auth.signInWithPassword({ email, password: String(body.password || '') });
        if (error) {
          const msg = /email not confirmed/i.test(error.message)
            ? 'Подтвердите электронную почту по ссылке из письма. Если письма нет, обратитесь к администратору.'
            : 'Неверная почта/логин или пароль';
          return jsonRes({ error: msg }, 401);
        }
        invalidateProfileCache();
        const me = await getCurrentProfile(true);
        if (!me) return jsonRes({ error: 'Ошибка профиля: ' + (lastProfileError || 'выполните SQL-скрипт в Supabase') }, 500);
        const s = await getCurrentSettings(me.id);
        return jsonRes({ user: formatProfile(me), settings: formatSettings(s) });
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        const current = cachedProfile;
        await window.__cloudDisconnectRealtime();
        if (current?.id) {
          const endpoints = [];
          try {
            const registration = await navigator.serviceWorker?.getRegistration();
            const subscription = await registration?.pushManager?.getSubscription();
            if (subscription?.endpoint) {
              endpoints.push(subscription.endpoint);
              await subscription.unsubscribe().catch(() => false);
            }
          } catch (pushError) { console.warn('[Push] Не удалось отменить Web Push на этом устройстве:', pushError); }
          const nativeToken = localStorage.getItem('mb_fcm_token');
          if (nativeToken) endpoints.push(`fcm://${nativeToken}`);
          if (endpoints.length) {
            const { error: pushDeleteError } = await sb.from('push_subscriptions')
              .delete().eq('user_id', current.id).in('endpoint', endpoints);
            if (pushDeleteError) console.warn('[Push] Не удалось отвязать Push этого устройства:', pushDeleteError.message);
          }
        }
        invalidateProfileCache();
        signedStorageUrlCache.clear();
        pendingAttachments.clear();
        cachedFriendIds = new Set();
        cachedFriendships = new Map();
        // A logout on this browser must not terminate the user's other devices.
        const { error: signOutError } = await sb.auth.signOut({ scope: 'local' });
        if (signOutError) return jsonRes({ error: signOutError.message }, 400);
        return jsonRes({ ok: true });
      }

      const me = await getCurrentProfile();
      if (!me) return jsonRes({ error: 'Требуется авторизация' }, 401);
      // A caller's expected account is a race guard, never an authorization source.
      if (init.expectedUserId != null && init.expectedUserId !== me.id) return jsonRes({ error: 'Сессия изменилась' }, 401);
      const requestEpoch = sessionEpoch;
      const requestCurrent = () => requestEpoch === sessionEpoch && sessionIdentity === me.id;
      const staleSession = () => jsonRes({ error: 'Сессия изменилась' }, 401);

      if (method === 'GET' && pathname === '/api/auth/me') {
        const [s, blockedRes, ordered] = await Promise.all([
          getCurrentSettings(me.id),
          sb.from('blocked_users').select('blocked_id').eq('blocker_id', me.id),
          getClassesList(),
          refreshFriendIds(me.id,true),
        ]);
        if (!requestCurrent()) return staleSession();
        return jsonRes({
          user: formatProfile(me),
          settings: formatSettings(s),
          blockedIds: requireCloudRows(blockedRes,'Список блокировок').map(b=>b.blocked_id),
          classes: ordered,
          defaultClass: '7Б',
        });
      }

      if (method === 'POST' && pathname === '/api/auth/change-password') {
        const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
        const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
        if (!currentPassword || newPassword.length < 6) return jsonRes({ error: 'Укажите текущий пароль и новый пароль (не менее 6 символов)' }, 400);
        if (!requestCurrent()) return staleSession();
        const result = await changePasswordWithReauth({
          projectUrl: SUPABASE_URL, apiKey: SUPABASE_ANON_KEY, email: me.email, userId: me.id,
          currentPassword, newPassword, isCurrent: requestCurrent, fetcher: nativeFetch,
        });
        if (!requestCurrent()) return staleSession();
        return result.ok ? jsonRes({ ok: true, cleanupFailed: result.cleanupFailed === true }) : jsonRes({ error: result.error }, result.status);
      }

      if (method === 'GET' && pathname === '/api/auth/sessions') {
        if (!(await getCurrentProfile())) return jsonRes({ error: 'Требуется авторизация' }, 401);
        return jsonRes({
          sessions: [{ id: 'current', deviceInfo: navigator.userAgent.slice(0, 65), lastActiveAt: Date.now(), isCurrent: true }],
          complete: false,
          note: 'Supabase Auth не раскрывает браузерному клиенту полный список устройств. Можно завершить остальные сеансы отдельной командой.',
        });
      }
      if (method === 'POST' && pathname === '/api/auth/sessions/revoke-others') {
        if (!(await getCurrentProfile())) return jsonRes({ error: 'Требуется авторизация' }, 401);
        const { error } = await sb.auth.signOut({ scope: 'others' });
        if (error) return jsonRes({ error: error.message }, 400);
        return jsonRes({ ok: true, note: 'Обновляющие токены остальных сеансов отозваны. Уже выданные access token могут работать до истечения срока.' });
      }

      if (method === 'PATCH' && pathname === '/api/profile') {
        if (!requestCurrent()) return staleSession();
        const result = await sb.from('profiles').update({
          display_name: body.displayName,
          username: String(body.username || '').toLowerCase().replace(/^@/, ''),
          bio: body.bio || '',
          status_emoji: body.statusEmoji || '',
          avatar_color: body.avatarColor || '#2AABEE',
        }).eq('id', me.id).select('id').maybeSingle();
        if (!requestCurrent()) return staleSession();
        const failed = affectedRowResponse(result, 'Не удалось сохранить профиль');
        if (failed) return failed;
        invalidateProfileCache();
        const updated = await getCurrentProfile(true);
        if (!requestCurrent() || updated?.id !== me.id) return staleSession();
        return jsonRes({ user: formatProfile(updated) });
      }

      if (method === 'POST' && pathname === '/api/profile/avatar') {
        const file = init.body.get('avatar');
        if (!(file instanceof File) || !file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) {
          return jsonRes({ error: 'Аватар должен быть изображением размером не более 5 МБ' }, 400);
        }
        const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'png';
        const pathKey = `avatars/${me.id}/${Date.now()}.${ext}`;
        if (!requestCurrent()) return staleSession();
        const { error } = await sb.storage.from('messenger-files').upload(pathKey, file, { upsert: false, contentType: file.type, cacheControl: '300' });
        if (!requestCurrent()) return staleSession();
        if (error) return jsonRes({ error: error.message }, 400);
        const result = await sb.from('profiles').update({ avatar_url: pathKey }).eq('id', me.id).select('id').maybeSingle();
        if (!requestCurrent()) return staleSession();
        const failed = affectedRowResponse(result, 'Не удалось сохранить аватар');
        if (failed) return failed;
        invalidateProfileCache();
        const updated = await getCurrentProfile(true);
        if (!requestCurrent() || updated?.id !== me.id) return staleSession();
        return jsonRes({ avatarUrl: updated.avatar_url || null, user: formatProfile(updated) });
      }

      if (method === 'PATCH' && pathname === '/api/settings') {
        const patch = {};
        if (body.theme) patch.theme = body.theme;
        if (body.accent) patch.accent = body.accent;
        if (body.wallpaper) patch.wallpaper = body.wallpaper;
        if (body.fontSize) patch.font_size = Number(body.fontSize);
        if (body.bubbleRadius) patch.bubble_radius = Number(body.bubbleRadius);
        if (body.bubbleStyle) patch.bubble_style = body.bubbleStyle;
        if (typeof body.compactMode === 'boolean') patch.compact_mode = body.compactMode;
        if (typeof body.animationsEnabled === 'boolean') patch.animations_enabled = body.animationsEnabled;
        if (typeof body.largeEmojis === 'boolean') patch.large_emojis = body.largeEmojis;
        if (typeof body.sendOnEnter === 'boolean') patch.send_on_enter = body.sendOnEnter;
        if (typeof body.soundEnabled === 'boolean') patch.sound_enabled = body.soundEnabled;
        if (typeof body.desktopNotifications === 'boolean') patch.desktop_notifications = body.desktopNotifications;
        if (typeof body.hideNotifPreview === 'boolean') patch.hide_notif_preview = body.hideNotifPreview;
        if (body.showLastSeen) patch.show_last_seen = body.showLastSeen;
        if (typeof body.showTyping === 'boolean') patch.show_typing = body.showTyping;
        if (body.allowDm) patch.allow_dm = body.allowDm;
        if (body.allowGroupAdd) patch.allow_group_add = body.allowGroupAdd;
        if (body.allowFriendRequests) patch.allow_friend_requests = body.allowFriendRequests;
        if (typeof body.showReadReceipts === 'boolean') patch.show_read_receipts = body.showReadReceipts;
        if (!requestCurrent()) return staleSession();
        if (body.removeAppLockPin || body.appLockPin) {
          const pin = body.removeAppLockPin ? null : String(body.appLockPin);
          const { error: pinError } = await sb.rpc('set_my_app_lock_pin', { p_pin: pin });
          if (!requestCurrent()) return staleSession();
          if (pinError) return jsonRes({ error: pinError.message }, 400);
        }

        // PIN-only operations do not rewrite ordinary preference rows.
        if (Object.keys(patch).length) {
          const result = await sb.from('user_settings').update(patch).eq('user_id', me.id).select(SETTINGS_COLUMNS).maybeSingle();
          if (!requestCurrent()) return staleSession();
          const failed = affectedRowResponse(result, 'Не удалось сохранить настройки');
          if (failed) return failed;
        }
        const settings = await getCurrentSettings(me.id);
        if (!requestCurrent()) return staleSession();
        return jsonRes({ settings: formatSettings(settings) });
      }

      if (method === 'POST' && pathname === '/api/settings/verify-pin') {
        if (!requestCurrent()) return staleSession();
        const { data, error } = await sb.rpc('verify_my_app_lock_pin', { p_pin: String(body.pin || '') });
        if (!requestCurrent()) return staleSession();
        if (error) return jsonRes({ error: error.message }, 400);
        return jsonRes({ valid: data === true });
      }

      if (method === 'POST' && pathname === '/api/push/subscription') {
        const endpoint = String(body.endpoint || '').trim();
        const p256dh = String(body.keys?.p256dh || '').trim();
        const authKey = String(body.keys?.auth || '').trim();
        let endpointUrl;
        try { endpointUrl = new URL(endpoint); } catch { return jsonRes({ error: 'Некорректный push endpoint' }, 400); }
        if (endpointUrl.protocol !== 'https:' || !p256dh || !authKey) return jsonRes({ error: 'Некорректная push-подписка' }, 400);
        const { error } = await sb.rpc('claim_push_subscription', { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: authKey });
        if (error) return jsonRes({ error: error.message }, 400);
        return jsonRes({ ok: true }, 201);
      }
      if (method === 'DELETE' && pathname === '/api/push/subscription') {
        const endpoint = String(body.endpoint || '').trim();
        if (endpoint) requireCloudResult(await sb.from('push_subscriptions').delete().eq('user_id',me.id).eq('endpoint',endpoint),'Не удалось удалить подписку');
        return jsonRes({ ok: true });
      }
      if (method === 'POST' && pathname === '/api/push/test') {
        const { data, error } = await sb.functions.invoke('send-web-push', { body: { test: true } });
        if (error) return jsonRes({ error: error.message || 'Не удалось вызвать Push Function' }, 502);
        return jsonRes(data || { ok: true });
      }

      if (method === 'GET' && pathname === '/api/privacy/blocked') {
        const [blockedRes, cmap] = await Promise.all([
          sb.from('blocked_users').select('blocked_id').eq('blocker_id', me.id),
          getClassesMap(),
        ]);
        const ids = requireCloudRows(blockedRes,'Список блокировок').map(b=>b.blocked_id);
        if (ids.length === 0) return jsonRes({ blocked: [] });
        const profs = requireCloudRows(await sb.from('profiles').select(PROFILE_COLUMNS).in('id',ids),'Профили заблокированных');
        return jsonRes({ blocked: await formatProfiles(profs || [], cmap) });
      }

      let m;
      if (method === 'POST' && (m = pathname.match(/^\/api\/privacy\/block\/([^/]+)$/))) {
        requireCloudResult(await sb.from('blocked_users').upsert({ blocker_id: me.id, blocked_id: m[1] }),'Не удалось заблокировать пользователя');
        return jsonRes({ ok: true });
      }
      if (method === 'DELETE' && (m = pathname.match(/^\/api\/privacy\/block\/([^/]+)$/))) {
        requireCloudResult(await sb.from('blocked_users').delete().eq('blocker_id', me.id).eq('blocked_id', m[1]),'Не удалось снять блокировку');
        return jsonRes({ ok: true });
      }

      // ==================== FRIENDS & PRIVATE @USERNAME SEARCH ====================
      if (method === 'GET' && pathname === '/api/friends') {
        const [rows, cmap] = await Promise.all([refreshFriendIds(me.id,true), getClassesMap()]);
        const otherIds = [...new Set(rows.map((r) => (r.requester_id === me.id ? r.addressee_id : r.requester_id)))];
        const profs = otherIds.length ? requireCloudRows(await sb.from('profiles').select(PROFILE_COLUMNS).in('id', otherIds),'Профили друзей') : [];
        const formatted = await formatProfiles(profs || [], cmap);
        const pMap = new Map(formatted.map((p) => [p.id, p]));

        const friends = [];
        const incoming = [];
        const outgoing = [];
        for (const r of rows) {
          const otherId = r.requester_id === me.id ? r.addressee_id : r.requester_id;
          const u = pMap.get(otherId);
          if (!u) continue;
          const entry = { friendshipId: r.id, createdAt: toMs(r.created_at), user: u };
          if (r.status === 'accepted') friends.push(entry);
          else if (r.addressee_id === me.id) incoming.push(entry);
          else outgoing.push(entry);
        }
        return jsonRes({ friends, incoming, outgoing });
      }

      if (method === 'GET' && pathname === '/api/users/search') {
        const q = String(query.q || '').trim().replace(/^@/, '');
        if (q.length < 2) return jsonRes({ user: null });
        const [searchRes, cmap] = await Promise.all([
          sb.rpc('search_user_by_username', { p_username: q }),
          getClassesMap(),
          refreshFriendIds(me.id,true),
        ]);
        if (!requireCloudRows(searchRes,'Поиск пользователя').length) return jsonRes({ user: null });
        return jsonRes({ user: (await formatProfiles(searchRes.data, cmap))[0] || null });
      }

      if (method === 'POST' && pathname === '/api/friends/request') {
        const targetId = body.userId;
        if (!targetId || targetId === me.id) return jsonRes({ error: 'Некорректный пользователь' }, 400);
        const { data, error } = await sb.rpc('send_friend_request', { p_target_id: targetId });
        if (error) return jsonRes({ error: error.message || 'Не удалось отправить заявку' }, 400);
        const row = Array.isArray(data) ? data[0] : data;
        await refreshFriendIds(me.id);
        return jsonRes({
          status: row?.status || 'pending',
          friendshipId: row?.friendship_id || null,
          info: row?.info || 'created',
        }, row?.info === 'created' ? 201 : 200);
      }

      if (method === 'POST' && (m = pathname.match(/^\/api\/friends\/(\d+)\/accept$/))) {
        const result = await sb.from('friendships').update({status:'accepted'}).eq('id',Number(m[1])).eq('addressee_id',me.id).select('id').maybeSingle();
        const failure = affectedRowResponse(result,'Не удалось принять заявку'); if (failure) return failure;
        await refreshFriendIds(me.id);
        return jsonRes({ ok: true });
      }

      if (method === 'DELETE' && (m = pathname.match(/^\/api\/friends\/(\d+)$/))) {
        const result = await sb.from('friendships').delete().eq('id',Number(m[1])).select('id').maybeSingle();
        const failure = affectedRowResponse(result,'Не удалось удалить заявку'); if (failure) return failure;
        await refreshFriendIds(me.id);
        return jsonRes({ ok: true });
      }

      if (method === 'GET' && pathname === '/api/users') {
        const [cmap] = await Promise.all([getClassesMap(), refreshFriendIds(me.id,true)]);
        let q = sb.from('profiles').select(PROFILE_COLUMNS).order('display_name');
        if (me.role !== 'admin') {
          const friendArr = Array.from(cachedFriendIds);
          const filters = [`class_id.eq.${me.class_id}`, 'role.eq.admin'];
          if (friendArr.length > 0) filters.push(`id.in.(${friendArr.join(',')})`);
          q = q.or(filters.join(','));
        }
        const data = requireCloudRows(await q,'Список пользователей');
        return jsonRes({ users: await formatProfiles(data, cmap) });
      }

      if (method === 'POST' && pathname === '/api/admin/classes') {
        const { error } = await sb.rpc('admin_add_class', { p_name: body.name });
        if (error) return jsonRes({ error: error.message }, 403);
        invalidateClassesCache();
        return jsonRes({ classes: await getClassesList(true) }, 201);
      }

      if (method === 'PATCH' && (m = pathname.match(/^\/api\/admin\/users\/([^/]+)\/class$/))) {
        const { error } = await sb.rpc('admin_change_user_class', { p_target_id: m[1], p_class_id: Number(body.classId) });
        if (error) return jsonRes({ error: error.message }, 403);
        return jsonRes({ ok: true });
      }

      if (method === 'PATCH' && (m = pathname.match(/^\/api\/manage\/users\/([^/]+)\/role$/))) {
        const { error } = await sb.rpc('manage_change_user_role', { p_target_id: m[1], p_role: body.role });
        if (error) return jsonRes({ error: error.message }, 403);
        return jsonRes({ ok: true });
      }

      if (method === 'GET' && pathname === '/api/manage/stats') {
        if (me.role === 'admin') {
          const [u, c, t, msgs, hw, roster] = await Promise.all([
            sb.from('profiles').select('id', { count: 'exact', head: true }),
            sb.from('classes').select('*', { count: 'exact', head: true }),
            sb.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'teacher'),
            sb.from('messages').select('*', { count: 'exact', head: true }).is('deleted_at', null),
            sb.from('homework_items').select('*', { count: 'exact', head: true }),
            sb.from('profiles').select('id'),
          ]);
          for (const result of [u,c,t,msgs,hw]) requireCloudResult(result,'Статистика');
          const online=await countVisibleOnline(requireCloudRows(roster,'Список пользователей').map(row=>row.id));
          return jsonRes({ scope: 'school', scopeLabel: 'Вся школа', online, users: u.count || 0, classes: c.count || 0, teachers: t.count || 0, messages: msgs.count || 0, homework: hw.count || 0 });
        }
        if (me.role === 'teacher') {
          const [u, l, hw] = await Promise.all([
            sb.from('profiles').select('id').eq('class_id', me.class_id),
            sb.from('profiles').select('id', { count: 'exact', head: true }).eq('class_id', me.class_id).eq('role', 'leader'),
            sb.from('homework_items').select('*', { count: 'exact', head: true }).eq('class_id', me.class_id),
          ]);
          requireCloudResult(l,'Статистика'); requireCloudResult(hw,'Статистика');
          const classIds=requireCloudRows(u,'Список класса').map(row=>row.id);
          const classOnline=await countVisibleOnline(classIds);
          return jsonRes({ scope: 'class', scopeLabel: `Класс ${me.className}`, online: classOnline, users: classIds.length, leaders: l.count || 0, messages: '—', homework: hw.count || 0 });
        }
        return jsonRes({ error: 'Нет доступа' }, 403);
      }

      // ==================== CHATS & ADD GROUP MEMBERS ====================
      if (method === 'GET' && pathname === '/api/chats') {
        return jsonRes({ chats: await buildChatSummaries(me) });
      }

      if (method === 'POST' && pathname === '/api/chats/dm') {
        const { data: chatId, error } = await sb.rpc('create_or_get_dm', { p_target_id: body.userId });
        if (error) return jsonRes({ error: error.message }, 403);
        const chats = await buildChatSummaries(me);
        return jsonRes({ chat: chats.find((c) => c.id === chatId), created: true }, 201);
      }

      if (method === 'POST' && pathname === '/api/chats/group') {
        const { data: chatId, error } = await sb.rpc('create_group_chat', { p_title: body.title, p_description: body.description || '', p_member_ids: body.memberIds || [] });
        if (error) return jsonRes({ error: error.message }, 400);
        const chats = await buildChatSummaries(me);
        return jsonRes({ chat: chats.find((c) => c.id === chatId) }, 201);
      }

      if (method === 'POST' && (m = pathname.match(/^\/api\/chats\/(\d+)\/members$/))) {
        const { error } = await sb.rpc('add_group_member', { p_chat_id: Number(m[1]), p_user_id: body.userId });
        if (error) return jsonRes({ error: error.message }, 403);
        return jsonRes({ ok: true }, 201);
      }

      if (method === 'GET' && (m = pathname.match(/^\/api\/chats\/(\d+)\/members$/))) {
        const chatId = Number(m[1]);
        const [myMembership, memsRes, cmap] = await Promise.all([
          sb.from('chat_members').select('chat_id').eq('chat_id', chatId).eq('user_id', me.id).maybeSingle(),
          sb.from('chat_members').select('role, profiles(id, username, display_name, role, class_id, bio, status_emoji, avatar_url, avatar_color, created_at)').eq('chat_id', chatId),
          getClassesMap(),
        ]);
        if (!myMembership.data) return jsonRes({ error: 'Нет доступа к чату' }, 403);
        const rows = requireCloudRows(memsRes,'Участники чата');
        const formatted = await formatProfiles(rows.map((x) => x.profiles).filter(Boolean), cmap);
        const byId = new Map(formatted.map((p) => [p.id, p]));
        return jsonRes({ members: rows.map((x) => ({ ...(byId.get(x.profiles?.id) || formatProfile(x.profiles, cmap)), memberRole: x.role })) });
      }

      if (method === 'GET' && (m = pathname.match(/^\/api\/chats\/(\d+)$/))) {
        const chatId = Number(m[1]);
        const [chats, memsRes, cmap] = await Promise.all([
          buildChatSummaries(me),
          sb.from('chat_members').select('role, profiles(id, username, display_name, role, class_id, bio, status_emoji, avatar_url, avatar_color, created_at)').eq('chat_id', chatId),
          getClassesMap(),
        ]);
        const chat = chats.find((c) => c.id === chatId);
        if (!chat) return jsonRes({ error: 'Нет доступа' }, 403);
        const memberRows = requireCloudRows(memsRes,'Участники чата');
        const formattedMembers = await formatProfiles(memberRows.map((x) => x.profiles), cmap);
        const memberProfiles = new Map(formattedMembers.map((p) => [p.id, p]));
        return jsonRes({ chat, members: memberRows.map((x) => ({ ...(memberProfiles.get(x.profiles?.id) || formatProfile(x.profiles, cmap)), memberRole: x.role })) });
      }

      if (method === 'PATCH' && (m = pathname.match(/^\/api\/chats\/(\d+)$/))) {
        const chatId = Number(m[1]);
        const patch = {};
        if (typeof body.muted === 'boolean') patch.muted = body.muted;
        if (typeof body.pinned === 'boolean') patch.pinned_chat = body.pinned;
        if (!Object.keys(patch).length) return jsonRes({ ok: true });
        const result = await sb.from('chat_members').update(patch).eq('chat_id',chatId).eq('user_id',me.id).select('chat_id').maybeSingle();
        const failure = affectedRowResponse(result,'Не удалось сохранить настройку чата'); if (failure) return failure;
        return jsonRes({ ok: true });
      }

      if (method === 'DELETE' && (m = pathname.match(/^\/api\/chats\/(\d+)\/members\/([^/]+)$/))) {
        const { error } = await sb.rpc('remove_group_member', { p_chat_id: Number(m[1]), p_user_id: m[2] });
        if (error) return jsonRes({ error: error.message }, 403);
        return jsonRes({ ok: true });
      }

      if (method === 'POST' && (m = pathname.match(/^\/api\/chats\/(\d+)\/read$/))) {
        if (body.messageId) {
          const { error } = await sb.rpc('mark_chat_read', { p_chat_id: Number(m[1]), p_message_id: Number(body.messageId) });
          if (error) return jsonRes({ error: error.message }, 400);
        }
        return jsonRes({ ok: true });
      }

      if (method === 'POST' && (m = pathname.match(/^\/api\/chats\/(\d+)\/pin$/))) {
        const chatId = Number(m[1]);
        const msgId = body.messageId ? Number(body.messageId) : null;
        const { error } = await sb.rpc('set_chat_pinned_message', {
          p_chat_id: chatId,
          p_message_id: msgId,
        });
        if (error) return jsonRes({ error: error.message }, 400);
        const pm = msgId ? { id: msgId, senderName: 'Закреплено', content: 'Нажмите, чтобы перейти к сообщению' } : null;
        wsEmit('chat:pinned_message', { chatId, pinnedMessage: pm });
        return jsonRes({ pinnedMessage: pm });
      }

      // ==================== MESSAGES & MESSAGE INFO ("ДАННЫЕ") ====================
      if (method === 'GET' && (m = pathname.match(/^\/api\/messages\/(\d+)\/info$/))) {
        const msgId = Number(m[1]);
        const { data: msg } = await sb.from('messages').select('id, chat_id, sender_id, created_at, edited_at').eq('id', msgId).maybeSingle();
        if (!msg) return jsonRes({ error: 'Сообщение не найдено' }, 404);

        const [readRes, reactRes, membersCountRes, cmap] = await Promise.all([
          sb.rpc('get_message_readers', { p_message_id: msgId }),
          sb.rpc('get_message_reactions_detail', { p_message_id: msgId }),
          sb.from('chat_members').select('user_id', { count: 'exact', head: true }).eq('chat_id', msg.chat_id),
          getClassesMap(),
        ]);
        if (readRes.error) return jsonRes({ error: readRes.error.message }, 403);
        if (reactRes.error) return jsonRes({ error: reactRes.error.message }, 403);

        const rawReaders = readRes.data || [];
        const formattedReaders = await formatProfiles(rawReaders, cmap);
        const readAtMap = new Map(rawReaders.map((r) => [r.id, r.read_at ? toMs(r.read_at) : null]));
        const readBy = formattedReaders.map((u) => ({ ...u, readAt: readAtMap.get(u.id) || null }));

        const rawReactions = reactRes.data || [];
        const formattedReactors = await formatProfiles(rawReactions, cmap);
        const reactorMap = new Map(formattedReactors.map((p) => [p.id, p]));
        const reactGroups = new Map();
        for (const r of rawReactions) {
          const profile = reactorMap.get(r.id);
          if (!profile) continue;
          if (!reactGroups.has(r.emoji)) reactGroups.set(r.emoji, []);
          reactGroups.get(r.emoji).push({
            ...profile,
            reactedAt: r.reacted_at ? toMs(r.reacted_at) : null,
          });
        }
        const reactions = Array.from(reactGroups.entries()).map(([emoji, users]) => ({ emoji, users }));
        const totalMembers = membersCountRes.count || 0;
        const totalRecipients = msg.sender_id ? Math.max(0, totalMembers - 1) : totalMembers;

        return jsonRes({
          readBy,
          reactions,
          totalRecipients,
          isMine: msg.sender_id === me.id,
          createdAt: toMs(msg.created_at),
          editedAt: msg.edited_at ? toMs(msg.edited_at) : null,
        });
      }

      if (method === 'GET' && (m = pathname.match(/^\/api\/chats\/(\d+)\/messages$/))) {
        const chatId = Number(m[1]);
        const requestedLimit = Number(query.limit) || 40;
        const limit = Math.max(1, Math.min(100, Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 40));
        let q = sb.from('messages').select('*').eq('chat_id', chatId);
        let rows = [];
        let hasMore = false;

        // Incremental mode only fetches rows newer than the client's high-water ID.
        if (query.after !== undefined) {
          const afterId = Number(query.after);
          if (!Number.isSafeInteger(afterId) || afterId < 0) {
            return jsonRes({ error: 'Некорректный курсор сообщений' }, 400);
          }
          q = q.gt('id', afterId).order('id', { ascending: true }).limit(limit);
          const { data, error } = await q;
          if (error) return jsonRes({ error: error.message }, 403);
          rows = data || [];
        } else {
          q = q.order('id', { ascending: false }).limit(limit + 1);
          if (query.before) q = q.lt('id', Number(query.before));
          if (query.q) {
            const literal = String(query.q).slice(0, 256).replace(/[\\%_]/g, '\\$&');
            q = q.is('deleted_at', null).ilike('content', '%' + literal + '%');
          }
          const { data, error } = await q;
          if (error) return jsonRes({ error: error.message }, 403);
          rows = data || [];
          hasMore = !query.q && rows.length > limit;
          rows = rows.slice(0, limit).reverse();
        }

        return jsonRes({ messages: await enrichMessages(rows, me.id, true), hasMore });
      }

      if (method === 'POST' && (m = pathname.match(/^\/api\/chats\/(\d+)\/upload$/))) {
        const uploadEpoch = sessionEpoch;
        const file = init.body instanceof FormData ? init.body.get('file') : null;
        if (!(file instanceof File) || !file.size || file.size > 25 * 1024 * 1024) {
          return jsonRes({ error: 'Файл не должен превышать 25 МБ' }, 400);
        }
        const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'bin';
        const pathKey = `chat_${m[1]}/${me.id}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
        const { error } = await sb.storage.from('messenger-files').upload(pathKey, file, { upsert: false, contentType: file.type || 'application/octet-stream', cacheControl: '300' });
        if (error) return jsonRes({ error: error.message }, 400);
        if (uploadEpoch !== sessionEpoch || me.id !== sessionIdentity) return jsonRes({error:'Сессия изменилась'},401);
        const signedUrl = await signedStorageUrl(pathKey).catch(()=>null);
        const att = { id: pathKey, name: file.name, mimeType: file.type || 'application/octet-stream', size: file.size, url: signedUrl };
        if (!rememberAttachment(att,m[1],me.id,uploadEpoch)) return jsonRes({error:'Сессия изменилась'},401);
        return jsonRes({ attachment: att }, 201);
      }

      if (method === 'POST' && (m = pathname.match(/^\/api\/chats\/(\d+)\/messages$/))) {
        const chatId = Number(m[1]),sendEpoch=sessionEpoch;
        if (body.poll && body.attachmentId) return jsonRes({error:'Опрос не может содержать вложение'},400);
        const att = body.attachmentId ? takeAttachment(body.attachmentId,chatId,me.id) : null;
        if (body.attachmentId && !att) return jsonRes({ error: 'Вложение не найдено или загружено в другой чат. Загрузите файл ещё раз.' }, 400);
        let msgType = 'text';
        if (body.poll) msgType = 'poll';
        else if (att) {
          if (body.msgType === 'voice' || att.mimeType.startsWith('audio/')) msgType = 'voice';
          else if (att.mimeType.startsWith('image/')) msgType = 'image';
          else msgType = 'file';
        }
        let inserted = null;
        let error = null;
        const mediaOnce=window.MESSENGER_B_CONFIG?.IDEMPOTENT_MEDIA_SEND===true;
        if (msgType==='poll' && mediaOnce) {
          const result=await insertMessageWithOperation('send_poll_once',chatId,body.operationId,{
            p_question:body.poll.question,p_options:body.poll.options,p_allow_multiple:Boolean(body.poll.allowMultiple),
            p_is_anonymous:Boolean(body.poll.isAnonymous),p_reply_to_id:body.replyToId||null,
            p_forwarded_from_name:body.forwardedFrom||null,
          },me.id);
          inserted=result.data;error=result.error;
        } else if (att && mediaOnce) {
          const result=await insertMessageWithOperation('send_attachment_once',chatId,body.operationId,{
            p_path:att.id,p_name:att.name,p_content:body.content||'',p_reply_to_id:body.replyToId||null,
            p_voice_duration:body.voiceDuration||null,
          },me.id);
          inserted=result.data;error=result.error;
        } else if (msgType === 'poll') {
          const { data: messageId, error: pollError } = await sb.rpc('create_poll_message', {
            p_chat_id: chatId,
            p_question: body.poll.question,
            p_options: body.poll.options,
            p_allow_multiple: Boolean(body.poll.allowMultiple),
            p_is_anonymous: Boolean(body.poll.isAnonymous),
            p_reply_to_id: body.replyToId || null,
            p_forwarded_from_name: body.forwardedFrom || null,
          });
          error = pollError;
          if (!error && messageId) {
            const result = await sb.from('messages').select('*').eq('id', messageId).maybeSingle();
            inserted = result.data;
            error = result.error;
          }
        } else if (msgType === 'text' && supportsIdempotentTextSend()) {
          const result=await insertTextWithOperation(chatId,body,me.id);
          inserted=result.data; error=result.error;
        } else {
          const result = await sb.from('messages').insert({
            chat_id: chatId,
            sender_id: me.id,
            content: body.content || '',
            msg_type: msgType,
            reply_to_id: body.replyToId || null,
            forwarded_from_name: body.forwardedFrom || null,
            attachment_url: att?.id || null,
            attachment_name: att?.name || null,
            attachment_mime: att?.mimeType || null,
            attachment_size: att?.size || null,
            voice_duration: body.voiceDuration || null,
          }).select('*').maybeSingle();
          inserted = result.data;
          error = result.error;
        }
        const currentSend=()=>sendEpoch===sessionEpoch&&sessionIdentity===me.id;
        if(!currentSend())return jsonRes({error:'Сессия изменилась'},401);
        if (error || !inserted) {
          console.warn('[Messages] create failed:', error?.message || 'empty response');
          const denied=error?.code==='42501';
          const invalid=error?.code==='22023';
          return jsonRes({error:denied?'Нет прав отправлять сообщения в этот чат':invalid?'Некорректные данные сообщения':'Отправка не подтверждена. Проверьте историю перед повтором.'},denied?403:invalid?400:503);
        }

        if (sb.functions?.invoke && !inserted.deleted_at) {
          sb.functions.invoke('send-web-push', { body: { messageId: inserted.id } })
            .then(({ data: pushData, error: pushError }) => {
              if (pushError) console.warn('[Push] Edge Function call failed:', pushError.message);
              else if (pushData?.ok === false) console.warn('[Push] Server could not deliver notification:', pushData);
              else console.info('[Push] send-web-push result:', pushData);
            })
            .catch((pushError) => console.warn('[Push] Edge Function call failed:', pushError?.message || pushError));
        }

        if (msgType === 'poll' || body.replyToId) {
          // A committed message is not a failed send merely because optional
          // enrichment or a signed URL request failed.
          try {
            const [full] = await enrichMessages([inserted], me.id);
            if(!currentSend())return jsonRes({error:'Сессия изменилась'},401);
            if (full) return jsonRes({message:full},201);
          } catch (error) { console.warn('[Messages] reply enrichment deferred'); }
        }

        const insertedAttachmentUrl = !inserted.deleted_at&&inserted.attachment_url ? await signedStorageUrl(inserted.attachment_url).catch(()=>null) : null;
        if(!currentSend())return jsonRes({error:'Сессия изменилась'},401);
        const fastMsg = {
          id: inserted.id,
          chatId: inserted.chat_id,
          senderId: me.id,
          sender: {
            id: me.id, username: me.username, displayName: me.display_name, role: me.role,
            avatarUrl: me.avatar_url, avatarColor: me.avatar_color, statusEmoji: me.status_emoji || '',
          },
          content: inserted.deleted_at ? '' : inserted.content,
          msgType: inserted.msg_type,
          replyTo: null,
          forwardedFrom: inserted.forwarded_from_name || null,
          attachment: inserted.attachment_url && !inserted.deleted_at ? {
            id: inserted.id, name: inserted.attachment_name || 'Файл', mimeType: inserted.attachment_mime || 'application/octet-stream',
            size: inserted.attachment_size || 0, url: insertedAttachmentUrl,
          } : null,
          voiceDuration: inserted.deleted_at ? null : inserted.voice_duration,
          poll: null,
          reactions: [],
          editedAt: inserted.edited_at ? toMs(inserted.edited_at) : null,
          deleted: Boolean(inserted.deleted_at),
          isRead: false,
          createdAt: toMs(inserted.created_at),
        };
        return jsonRes({ message: fastMsg }, 201);
      }

      if (method === 'GET' && (m = pathname.match(/^\/api\/messages\/(\d+)\/attachment$/))) {
        const epoch=sessionEpoch;
        const result=await sb.from('messages').select('id,chat_id,attachment_url,attachment_name,deleted_at').eq('id',Number(m[1])).maybeSingle();
        if (result.error) return jsonRes({error:'Не удалось проверить доступ к вложению'},503);
        const row=result.data;
        if (!row || row.deleted_at || !row.attachment_url) return jsonRes({error:'Вложение недоступно'},404);
        const path=storageObjectPath(row.attachment_url);
        if (!path || !path.startsWith('chat_'+row.chat_id+'/')) return jsonRes({error:'Некорректный путь вложения'},404);
        if (epoch!==sessionEpoch || sessionIdentity!==me.id) return jsonRes({error:'Сессия изменилась'},401);
        const signed=await sb.storage.from('messenger-files').createSignedUrl(path,300);
        if (epoch!==sessionEpoch || sessionIdentity!==me.id) return jsonRes({error:'Сессия изменилась'},401);
        if (signed.error || !signed.data?.signedUrl) return jsonRes({error:'Не удалось получить временную ссылку'},403);
        return jsonRes({url:signed.data.signedUrl,name:row.attachment_name||'Файл'});
      }

      if (method === 'PATCH' && (m = pathname.match(/^\/api\/messages\/(\d+)$/))) {
        const { data, error } = await sb.from('messages').update({ content: body.content, edited_at: new Date().toISOString() }).eq('id', Number(m[1])).select('*').maybeSingle();
        if (error || !data) return jsonRes({ error: error?.message || 'Ошибка' }, 403);
        const [enriched] = await enrichMessages([data], me.id);
        return jsonRes({ message: enriched });
      }

      if (method === 'DELETE' && (m = pathname.match(/^\/api\/messages\/(\d+)$/))) {
        const result = await sb.from('messages').update({ deleted_at:new Date().toISOString(),content:'' }).eq('id',Number(m[1])).select('id').maybeSingle();
        const failure = affectedRowResponse(result,'Не удалось удалить сообщение'); if (failure) return failure;
        return jsonRes({ ok: true });
      }

      if (method === 'POST' && (m = pathname.match(/^\/api\/messages\/(\d+)\/reactions$/))) {
        const msgId = Number(m[1]);
        const emoji = String(body.emoji || '').trim();
        if (!Number.isSafeInteger(msgId) || msgId <= 0 || !emoji || emoji.length > 16) {
          return jsonRes({ error: 'Некорректная реакция' }, 400);
        }
        const { data: targetMessage, error: targetError } = await sb.from('messages')
          .select('id, chat_id, sender_id, deleted_at').eq('id', msgId).maybeSingle();
        if (targetError || !targetMessage || targetMessage.deleted_at) {
          return jsonRes({ error: targetError?.message || 'Сообщение не найдено' }, 404);
        }
        const { data: ex, error: existingError } = await sb.from('message_reactions')
          .select('message_id').eq('message_id', msgId).eq('user_id', me.id).eq('emoji', emoji);
        if (existingError) return jsonRes({ error: existingError.message }, 400);
        if (ex && ex.length > 0) {
          const { error: deleteError } = await sb.from('message_reactions')
            .delete().eq('message_id', msgId).eq('user_id', me.id).eq('emoji', emoji);
          if (deleteError) return jsonRes({ error: deleteError.message }, 400);
        } else {
          const { error: insertError } = await sb.from('message_reactions')
            .insert({ message_id: msgId, user_id: me.id, emoji });
          if (insertError) return jsonRes({ error: insertError.message }, 400);

          // Notify the original author only, and only for a newly added reaction.
          if (targetMessage.sender_id !== me.id && sb.functions?.invoke) {
            sb.functions.invoke('send-web-push', {
              body: { reactionMessageId: msgId, reactionEmoji: emoji },
            }).then(({ data: pushData, error: pushError }) => {
              if (pushError) console.warn('[Push] Reaction notification failed:', pushError.message);
              else if (pushData?.ok === false) console.warn('[Push] Reaction notification was not delivered:', pushData);
            }).catch((pushError) => console.warn('[Push] Reaction notification failed:', pushError?.message || pushError));
          }
        }
        return jsonRes({ ok: true });
      }

      if (method === 'POST' && (m = pathname.match(/^\/api\/polls\/(\d+)\/vote$/))) {
        const pollId = Number(m[1]);
        const idx = Number(body.optionIndex);
        if (!Number.isSafeInteger(pollId) || pollId <= 0 || !Number.isInteger(idx)) {
          return jsonRes({ error: 'Некорректный опрос или вариант ответа' }, 400);
        }
        const { error } = await sb.rpc('toggle_poll_vote', {
          p_poll_id: pollId,
          p_option_index: idx,
        });
        if (error) return jsonRes({ error: error.message }, 400);
        const { data: pollRow, error: pollError } = await sb.from('polls').select('message_id').eq('id', pollId).maybeSingle();
        if (pollError || !pollRow) return jsonRes({ error: 'Опрос обновлён, но не удалось перечитать результат' }, 500);
        const { data: message, error: messageError } = await sb.from('messages').select('*').eq('id', pollRow.message_id).maybeSingle();
        if (messageError || !message) return jsonRes({ error: 'Опрос обновлён, но сообщение не найдено' }, 500);
        const [enriched] = await enrichMessages([message], me.id);
        return jsonRes({ ok: true, message: enriched || null });
      }

      // Schedule & Homework
      if (method === 'GET' && pathname === '/api/schedule') {
        const cid = (me.role === 'admin' && Number(query.classId)) ? Number(query.classId) : me.class_id;
        const data = requireCloudRows(await sb.from('schedule_items').select('*').eq('class_id',cid).order('day_of_week').order('lesson_number'),'Расписание');
        return jsonRes({ items: data || [], classId: cid });
      }
      if (method === 'POST' && pathname === '/api/schedule') {
        const cid = (me.role === 'admin' && Number(body.classId)) ? Number(body.classId) : me.class_id;
        const { data, error } = await sb.from('schedule_items').insert({
          class_id: cid, day_of_week: body.dayOfWeek, lesson_number: body.lessonNumber,
          subject: body.subject, start_time: body.startTime || '', end_time: body.endTime || '',
          room: body.room || '', teacher: body.teacher || '', notes: body.notes || '', updated_by: me.id,
        }).select('*').maybeSingle();
        if (error) return jsonRes({ error: 'Нет прав редактировать расписание' }, 403);
        return jsonRes({ item: data }, 201);
      }
      if (method === 'PATCH' && (m = pathname.match(/^\/api\/schedule\/(\d+)$/))) {
        const result = await sb.from('schedule_items').update({
          day_of_week: body.dayOfWeek, lesson_number: body.lessonNumber, subject: body.subject,
          start_time: body.startTime, end_time: body.endTime, room: body.room, teacher: body.teacher, notes: body.notes,
        }).eq('id',Number(m[1])).select('id').maybeSingle();
        const failure = affectedRowResponse(result,'Не удалось изменить расписание'); if (failure) return failure;
        return jsonRes({ ok: true });
      }
      if (method === 'DELETE' && (m = pathname.match(/^\/api\/schedule\/(\d+)$/))) {
        const result = await sb.from('schedule_items').delete().eq('id',Number(m[1])).select('id').maybeSingle();
        const failure = affectedRowResponse(result,'Не удалось удалить расписание'); if (failure) return failure;
        return jsonRes({ ok: true });
      }

      if (method === 'GET' && pathname === '/api/homework') {
        const cid = (me.role === 'admin' && Number(query.classId)) ? Number(query.classId) : me.class_id;
        const [itemsRes, progressRes] = await Promise.all([
          sb.from('homework_items').select('*').eq('class_id', cid).order('due_date'),
          sb.from('homework_progress').select('homework_id, completed').eq('user_id', me.id),
        ]);
        const items = requireCloudRows(itemsRes,'Домашние задания');
        const prog = requireCloudRows(progressRes,'Выполнение заданий');
        const doneSet = new Set(prog.filter((p) => p.completed).map((p) => p.homework_id));
        return jsonRes({
          classId: cid,
          items: (items || []).map((h) => ({
            id: h.id, classId: h.class_id, subject: h.subject, title: h.title,
            description: h.description, dueDate: h.due_date, priority: h.priority,
            completed: doneSet.has(h.id), createdAt: toMs(h.created_at),
          })),
        });
      }
      if (method === 'POST' && pathname === '/api/homework') {
        const cid = (me.role === 'admin' && Number(body.classId)) ? Number(body.classId) : me.class_id;
        const { data, error } = await sb.from('homework_items').insert({
          class_id: cid, subject: body.subject, title: body.title, description: body.description || '',
          due_date: body.dueDate, priority: body.priority || 'normal', created_by: me.id,
        }).select('*').maybeSingle();
        if (error) return jsonRes({ error: 'Нет прав добавлять ДЗ' }, 403);
        return jsonRes({ item: data }, 201);
      }
      if (method === 'PATCH' && (m = pathname.match(/^\/api\/homework\/(\d+)$/))) {
        const result = await sb.from('homework_items').update({
          subject: body.subject, title: body.title, description: body.description, due_date: body.dueDate, priority: body.priority,
        }).eq('id',Number(m[1])).select('id').maybeSingle();
        const failure = affectedRowResponse(result,'Не удалось изменить задание'); if (failure) return failure;
        return jsonRes({ ok: true });
      }
      if (method === 'DELETE' && (m = pathname.match(/^\/api\/homework\/(\d+)$/))) {
        const result = await sb.from('homework_items').delete().eq('id',Number(m[1])).select('id').maybeSingle();
        const failure = affectedRowResponse(result,'Не удалось удалить задание'); if (failure) return failure;
        return jsonRes({ ok: true });
      }
      if (method === 'POST' && (m = pathname.match(/^\/api\/homework\/(\d+)\/toggle$/))) {
        const id = Number(m[1]);
        const { data: ex, error: readError } = await sb.from('homework_progress').select('completed').eq('homework_id', id).eq('user_id', me.id).maybeSingle();
        if (readError) return jsonRes({ error: readError.message }, 400);
        const next = !Boolean(ex?.completed);
        const { error: writeError } = await sb.from('homework_progress').upsert({ homework_id: id, user_id: me.id, completed: next });
        if (writeError) return jsonRes({ error: writeError.message || 'Не удалось сохранить выполнение ДЗ' }, 400);
        return jsonRes({ completed: next });
      }

      return jsonRes({ error: 'Неизвестный маршрут' }, 404);
    } catch (err) {
      return jsonRes({ error: err.message || 'Ошибка облака' }, 500);
    }
  };
})();