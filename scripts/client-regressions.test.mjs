import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const groupingContext = { window: {}, Date };
vm.runInNewContext(read('message-grouping.js'), groupingContext);
const group = groupingContext.window.MBMessageGrouping;
const dateContext = { window: {}, Date };
vm.runInNewContext(read('homework-date.js'), dateContext);
const dateKey = (item) => dateContext.window.MBHomeworkDate.getSortKey(item, new Date(2026, 11, 23));
const stamp = Date.UTC(2026, 11, 23, 12);
const msg = (createdAt, senderId = 'a', extras = {}) => ({ createdAt, senderId, ...extras });

test('grouping joins exactly five minutes but not one millisecond more', () => {
  assert.equal(group.canJoin(msg(stamp), msg(stamp + 300000)), true);
  assert.equal(group.canJoin(msg(stamp), msg(stamp + 300001)), false);
});
test('grouping handles seconds and milliseconds consistently', () => {
  assert.equal(group.canJoin(msg(stamp / 1000), msg(stamp + 1000)), true);
  assert.equal(group.canJoin(msg(String(stamp / 1000)), msg(stamp + 1000)), true);
});
test('grouping rejects different senders, invalid timestamps, reverse order and system rows', () => {
  assert.equal(group.canJoin(msg(stamp), msg(stamp, 'b')), false);
  assert.equal(group.canJoin(msg(stamp), msg('invalid')), false);
  assert.equal(group.canJoin(msg(stamp), msg(stamp - 1)), false);
  assert.equal(group.canJoin(msg(stamp), msg(stamp, 'a', { msg_type: 'system' })), false);
  assert.equal(group.canJoin(msg(stamp, 'a', { msgType: 'system' }), msg(stamp)), false);
});
test('grouping separates midnight and labels a three-message group', () => {
  const midnight = new Date(2026, 11, 24).getTime();
  assert.equal(group.canJoin(msg(midnight - 1), msg(midnight)), false);
  assert.deepEqual(Array.from(group.positions([msg(stamp), msg(stamp+1), msg(stamp+2), msg(stamp+3,'b')])), ['start','middle','end','single']);
});
test('homework parses valid ISO, numeric and Russian dates', () => {
  assert.equal(dateKey({ dueDate: '2028-02-29' }), '2028-02-29');
  assert.equal(dateKey({ title: 'На 05.01.27' }), '2027-01-05');
  assert.equal(dateKey({ title: '23 декабря 2026' }), '2026-12-23');
  assert.equal(dateKey({ description: 'К 5 янв.' }), '2026-01-05');
});
test('homework rejects invalid dates and month prefixes inside words', () => {
  assert.equal(dateKey({ dueDate: '2026-02-29' }), null);
  assert.equal(dateKey({ title: '3 маршрута' }), null);
  assert.equal(dateKey({ title: '5 маяк' }), null);
  assert.equal(dateKey({ title: '12 декабрьский' }), null);
});

const workerSource=read('sw.js');
const shellVersion=workerSource.match(/const ASSET_VERSION = '([^']+)'/)[1];
const shellCache=workerSource.match(/const CACHE_NAME = '([^']+)'/)[1];
const appAsset='/app.js?v='+shellVersion;
function worker({ offline = false, previous = [], visible = null, live = false } = {}) {
  const active=new Map();
  const events = {}, calls = { matches: [], puts: [], added: [], deleted: [], notifications: [], posted: [], opened: [] };
  const cached = { match: async path => { calls.matches.push(path); return { cached: path }; }, put: async (...args) => { calls.puts.push(args); }, addAll: async paths => { calls.added.push(...paths); } };
  const self = {
    location: { origin: 'https://messenger-b.github.io' },
    addEventListener: (name, handler) => { events[name] = handler; },
    skipWaiting: async () => {},
    clients: { claim: async () => {}, matchAll: async () => visible ? [visible] : [], openWindow: async path => calls.opened.push(path) },
    registration: { getNotifications: async ({tag})=>live?(active.has(tag)?[active.get(tag)]:[]):previous, showNotification: async (title,options)=>{
      calls.notifications.push({title,options});
      if(live)active.set(options.tag,{title,body:options.body,data:options.data,close:()=>active.delete(options.tag)});
    } },
  };
  vm.runInNewContext(read('sw.js'), {
    self, URL, Response,
    caches: { open: async () => cached, keys: async () => ['other-cache','messenger-b-shell-old',shellCache], delete: async key => calls.deleted.push(key) },
    fetch: async req => { if (offline) throw Error('offline'); return { url: req.url, ok: true }; },
  });
  const request = (path, mode = 'navigate', method = 'GET') => {
    let promise;
    events.fetch({ request: { url: new URL(path, self.location.origin).href, mode, method }, respondWith: value => { promise = value; } });
    return promise;
  };
  const fire = (name, data = {}) => {
    let promise;
    events[name]({ ...data, waitUntil: value => { promise = value; } });
    return promise;
  };
  return { request, fire, calls };
}
test('worker precaches versioned shell and deletes only old Messenger B caches', async () => {
  const w = worker();
  await w.fire('install');
  assert.ok(w.calls.added.includes(appAsset));
  assert.ok(w.calls.added.includes('/vendor/supabase-js-2.121.0.js'));
  assert.ok(w.calls.added.includes('/index.html'));
  await w.fire('activate');
  assert.deepEqual(w.calls.deleted, ['messenger-b-shell-old']);
});
test('worker does not intercept OAuth, authentication, API or unknown navigation', () => {
  const w = worker({ offline: true });
  for (const path of ['/oauth/consent.html?authorization_id=test', '/auth/callback', '/api/messages', '/?code=test', '/?openChat=1&code=test', '/unknown.html']) {
    assert.equal(w.request(path), undefined, path);
  }
  assert.equal(w.request('/oauth/consent.js', 'cors'), undefined);
  assert.equal(w.request('/app.js', 'cors', 'POST'), undefined);
  assert.equal(w.request('https://example.invalid/app.js', 'cors'), undefined);
});
test('worker offline fallback uses exact current cache keys only', async () => {
  const w = worker({ offline: true });
  assert.equal((await w.request('/?openChat=1')).cached, '/index.html');
  assert.equal((await w.request(appAsset,'cors')).cached, appAsset);
  assert.equal(w.request('/app.js?v=old','cors'), undefined);
  assert.equal(w.request('/app.js?token=test','cors'), undefined);
  assert.deepEqual(w.calls.matches, ['/index.html',appAsset]);
});
test('worker online navigation never overwrites the precached shell', async () => {
  const w = worker();
  assert.equal((await w.request('/')).ok, true);
  assert.equal((await w.request('/?openChat=2')).ok, true);
  assert.deepEqual(w.calls.puts, []);
});
test('worker tolerates null push payload and keeps a safe fallback', async () => {
  const w = worker();
  await w.fire('push', { data: { json: () => null } });
  assert.equal(w.calls.notifications.length, 1);
  assert.equal(w.calls.notifications[0].options.body, 'Новое сообщение');
});
test('worker de-duplicates event IDs rather than parent message IDs', async () => {
  const previous = [{ data: { eventIds: ['reaction:1'], messageIds: ['42'], lines: ['first'], count: 1 } }];
  const w = worker({ previous });
  await w.fire('push', { data: { json: () => ({ eventId: 'reaction:1', messageId: 42, chatId: 1 }) } });
  assert.equal(w.calls.notifications.length, 0);
  await w.fire('push', { data: { json: () => ({ eventId: 'reaction:2', messageId: 42, chatId: 1, body: 'second' }) } });
  assert.equal(w.calls.notifications.length, 1);
  assert.equal(w.calls.notifications[0].options.data.count, 2);
});
test('visible clients receive foreground events instead of OS notifications', async () => {
  const posted = [];
  const w = worker({ visible: { url: 'https://messenger-b.github.io/', visibilityState: 'visible', postMessage: value => posted.push(value) } });
  await w.fire('push', { data: { json: () => ({ messageId: 1 }) } });
  assert.equal(posted[0].type, 'PUSH_FOREGROUND');
  assert.equal(w.calls.notifications.length, 0);
});

test('OAuth windows do not intercept foreground push intended for Messenger B', async () => {
  const w = worker({ visible: { url: 'https://messenger-b.github.io/oauth/consent.html', visibilityState: 'visible', postMessage: () => assert.fail('OAuth must not receive chat push') } });
  await w.fire('push', { data: { json: () => ({ messageId: 1, chatId: 4 }) } });
  assert.equal(w.calls.notifications.length, 1);
});
test('opening a chat clears only its notification group', async () => {
  let closed = 0;
  const w = worker({ previous: [{ close: () => { closed++; } }] });
  await w.fire('message', { source: { url: 'https://messenger-b.github.io/' }, data: { type: 'CLEAR_CHAT_NOTIFICATION', chatId: '4' } });
  assert.equal(closed, 1);
  await w.fire('message', { source: { url: 'https://messenger-b.github.io/oauth/consent.html' }, data: { type: 'CLEAR_CHAT_NOTIFICATION', chatId: '4' } });
  await w.fire('message', { source: { url: 'https://messenger-b.github.io/' }, data: { type: 'CLEAR_CHAT_NOTIFICATION', chatId: 'bad' } });
  assert.equal(closed, 1);
});

test('simultaneous background push events serialize per chat and preserve both lines',async()=>{
 const w=worker({live:true}),push=(id,chatId=1)=>w.fire('push',{data:{json:()=>({messageId:id,chatId,body:'msg '+id})}});
 await Promise.all([push(1),push(2),push(2)]);
 assert.equal(w.calls.notifications.length,2);
 const latest=w.calls.notifications.at(-1).options;
 assert.equal(latest.data.count,2);assert.equal(latest.data.eventIds.join(','),'message:1,message:2');
});
test('chat clear is ordered after in-flight push and before later push',async()=>{
 const w=worker({live:true}),push=id=>w.fire('push',{data:{json:()=>({messageId:id,chatId:4})}});
 const clear=()=>w.fire('message',{source:{url:'https://messenger-b.github.io/'},data:{type:'CLEAR_CHAT_NOTIFICATION',chatId:'4'}});
 await Promise.all([push(1),clear(),push(2)]);
 assert.equal(w.calls.notifications.at(-1).options.data.count,1);
 assert.equal(w.calls.notifications.at(-1).options.data.eventIds.join(','),'message:2');
});
test('test notification never accumulates previous test payload',async()=>{
 const w=worker({live:true}),push=()=>w.fire('push',{data:{json:()=>({test:true,body:'test'})}});
 await Promise.all([push(),push()]);
 assert.equal(w.calls.notifications.at(-1).options.data.count,1);
 assert.equal(w.calls.notifications.at(-1).options.data.lines.length,1);
});
