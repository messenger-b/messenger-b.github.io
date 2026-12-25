import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../supabase-bridge.js', import.meta.url), 'utf8');
const block = source.slice(source.indexOf('  function retireRealtimeChannel()'), source.indexOf('  // ==================== FETCH INTERCEPTOR'));
assert.ok(block.includes('window.__cloudDisconnectRealtime'));
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

function fixture({ getProfile = async () => ({ id: 'alice' }), remove = async () => {}, enrich = async rows => rows, config = {} } = {}) {
  const channels = [], removed = [], events = [], banners = [];
  const listeners = new Map(), intervals = new Map(), writes = [];
  let timer = 0;
  const window = {
    MESSENGER_B_CONFIG:config,
    addEventListener: (name, fn) => listeners.set('window:' + name, fn),
    removeEventListener: (name, fn) => { if (listeners.get('window:' + name) === fn) listeners.delete('window:' + name); },
  };
  const document = {
    visibilityState: 'visible',
    addEventListener: (name, fn) => listeners.set('document:' + name, fn),
    removeEventListener: (name, fn) => { if (listeners.get('document:' + name) === fn) listeners.delete('document:' + name); },
  };
  const sb = {
    channel(topic, config) {
      const handlers = new Map(), tracks = [];
      const channel = {
        topic, config, tracks, handlers,
        on(type, filter, cb) { handlers.set(type + ':' + (filter.table || '') + ':' + filter.event, cb); return this; },
        subscribe(cb) { this.status = cb; return this; },
        presenceState() { return { alice: [] }; },
        track(value) { tracks.push(value); return Promise.resolve(); },
        untrack() { return Promise.resolve(); },
      };
      channels.push(channel);
      return channel;
    },
    removeChannel(channel) { removed.push(channel); return remove(channel); },
    from() { return { update: () => ({ eq: (...args) => { writes.push(args); return Promise.resolve({}); } }) }; },
  };
  const context = {
    window, document, sb, console, Date, Promise, Set,
    getCurrentProfile: getProfile, enrichMessages: enrich,
    setInterval(fn) { const id = ++timer; intervals.set(id, fn); return id; },
    clearInterval(id) { intervals.delete(id); },
  };
  vm.runInNewContext('let realtimeChannel=null,realtimeGeneration=0,realtimeRemoval=Promise.resolve(),wsEmit=()=>{},presenceReady=false,onlinePresenceIds=new Set(),offlinePresenceIds=new Set();\n' + block, context);
  return {
    connect: () => window.__cloudConnectRealtime((...args) => events.push(args), (...args) => banners.push(args)),
    disconnect: () => window.__cloudDisconnectRealtime(),
    channels, removed, events, banners, listeners, intervals, writes,
  };
}

test('overlapping profile lookups create only the latest realtime channel', async () => {
  const first = deferred(), second = deferred();
  let calls = 0;
  const f = fixture({ getProfile: () => ++calls === 1 ? first.promise : second.promise });
  const a = f.connect(); await tick();
  const b = f.connect(); await tick();
  second.resolve({ id: 'bob' }); await b;
  first.resolve({ id: 'alice' }); await a;
  assert.equal(f.channels.length, 1);
  assert.equal(f.channels[0].topic, 'messenger-b-data-v1');
  assert.equal(f.channels[0].config.config.private,false);
});

test('disconnect invalidates an unfinished connect before it can create a channel', async () => {
  const profile = deferred(), f = fixture({ getProfile: () => profile.promise });
  const p = f.connect(); await tick();
  await f.disconnect();
  profile.resolve({ id: 'alice' }); await p;
  assert.equal(f.channels.length, 0);
  assert.equal(f.intervals.size, 0);
});

test('concurrent reconnects wait for the removal of the previous channel', async () => {
  const release = deferred(), f = fixture({ remove: () => release.promise });
  await f.connect();
  const old = f.channels[0];
  const a = f.connect(); await tick();
  const b = f.connect(); await tick();
  assert.equal(f.channels.length, 1);
  assert.equal(f.removed[0], old);
  old.status('CLOSED');
  old.handlers.get('postgres_changes:chat_members:INSERT')({});
  assert.equal(f.events.length, 0);
  assert.equal(f.banners.length, 0);
  release.resolve(); await Promise.all([a,b]);
  assert.equal(f.channels.length, 2);
  assert.equal(f.listeners.size, 2);
  assert.equal(f.intervals.size, 1);
  f.channels[1].status('SUBSCRIBED');
  await tick();
  assert.equal(f.banners.length, 1);
  assert.equal(f.banners[0][0], false);
  assert.equal(f.channels[1].tracks.length, 0);
});

test('late message enrichment after disconnect cannot emit data', async () => {
  const payload = deferred();
  let started = false;
  const f = fixture({ enrich: () => { started = true; return payload.promise; } });
  await f.connect();
  const old = f.channels[0];
  old.handlers.get('postgres_changes:messages:INSERT')({ new: { id: 123 } });
  await tick();
  assert.equal(started, true);
  await f.disconnect();
  payload.resolve([{ id: 123, chatId: 2 }]); await tick();
  assert.equal(f.events.length, 0);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.intervals.size, 0);
});

test('old heartbeat and visibility callbacks cannot operate on a newer generation', async () => {
  const f = fixture(); await f.connect();
  const heartbeat = [...f.intervals.values()][0];
  const visible = f.listeners.get('document:visibilitychange');
  await f.connect();
  heartbeat(); visible();
  assert.equal(f.writes.length, 0);
  assert.equal(f.channels[1].tracks.length, 0);
  await f.disconnect();
  assert.equal(f.intervals.size, 0);
  assert.equal(f.listeners.size, 0);
});

test('no authenticated profile means no anonymous realtime subscription', async () => {
  const f = fixture({ getProfile: async () => null });
  await f.connect();
  assert.equal(f.channels.length, 0);
  assert.equal(f.banners[0][0], true);
});

test('untrusted public presence and broadcast are not subscribed or tracked',async()=>{
 const f=fixture();await f.connect();
 const ch=f.channels[0];ch.status('SUBSCRIBED');await tick();
 assert.equal([...ch.handlers.keys()].some(k=>k.startsWith('presence:')||k.startsWith('broadcast:')),false);
 assert.equal(ch.tracks.length,0);
 assert.equal(ch.handlers.has('postgres_changes:messages:INSERT'),true);
});

test('activated private data channel is personal and excludes public presence/broadcast',async()=>{
 const config={PRIVATE_DATA_CHANNEL:true,AUTHENTICATED_ACTIVITY:true};
 const f=fixture({config});await f.connect();
 const ch=f.channels[0];assert.equal(ch.topic,'mb-data:alice');assert.equal(ch.config.config.private,true);
 assert.equal([...ch.handlers.keys()].some(k=>k.startsWith('presence:')||k.startsWith('broadcast:')),false);
 assert.equal(ch.handlers.has('postgres_changes:messages:INSERT'),true);
 const event=ch.handlers.get('postgres_changes:mb_chat_activity:*');
 assert.equal(typeof event,'function');
 const expiry=new Date(Date.now()+4500).toISOString();
 event({new:{user_id:'bob',chat_id:5,action:'typing',expires_at:expiry}});
 assert.equal(f.events.length,1);assert.equal(f.events[0][0],'activity:update');assert.equal(f.events[0][1].userId,'bob');assert.ok(f.events[0][1].ttl<=4200);
 for(const row of [{user_id:'alice',chat_id:5,action:'typing',expires_at:expiry},{user_id:'bob',chat_id:5,action:'spoof',expires_at:expiry},{user_id:'bob',chat_id:5,action:'typing',expires_at:new Date(Date.now()-1000).toISOString()},{user_id:'bob',chat_id:5,action:'voice',expires_at:new Date(Date.now()+60000).toISOString()}])event({new:row});
 assert.equal(f.events.length,1);
 await f.disconnect();event({new:{user_id:'bob',chat_id:5,action:'voice',expires_at:expiry}});assert.equal(f.events.length,1);
});
test('release config enables only reviewed private activity switches',()=>{
 const config=readFileSync(new URL('../config.js',import.meta.url),'utf8');
 assert.match(config,/PRIVATE_DATA_CHANNEL:\s*true/);assert.match(config,/AUTHENTICATED_ACTIVITY:\s*true/);
});
