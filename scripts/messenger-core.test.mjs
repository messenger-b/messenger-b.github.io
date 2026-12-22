import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const app = read('app.js'), html = read('index.html');
test('retired module is absent from all client runtime assets', () => {
  for (const path of ['app.js','supabase-bridge.js','index.html','styles.css','sw.js','manifest.webmanifest','icons.js','fcm-bridge.js','config.js']) assert.doesNotMatch(read(path), /alce/i, path);
  const desktop = [...html.matchAll(/class="rail-btn[^"]*" data-section="([^"]+)"/g)].map(m=>m[1]).sort();
  const mobile = [...html.matchAll(/class="mnav-btn[^"]*" data-section="([^"]+)"/g)].map(m=>m[1]).sort();
  assert.deepEqual(desktop,mobile);
  assert.deepEqual(desktop,['admin','announcements','chats','homework','schedule','settings','widgets']);
  for (const section of desktop.filter(s=>s!=='announcements')) assert.ok(html.includes('id="section-'+section+'"'));
});
test('chat list skips identical renders and preserves focused chat on changed markup', () => {
  const start=app.indexOf('  const chatListMarkup = new WeakMap();'),end=app.indexOf('  let chatListRenderQueued',start);
  assert.ok(start>=0&&end>start);
  const focused={closest:()=>({dataset:{chatId:'42'}})};
  let writes=0, focus=0;
  const list={contains:n=>n===focused,set innerHTML(value){writes++;},querySelector:selector=>({focus:()=>{assert.equal(selector,'[data-chat-id="42"]');focus++;}})};
  const context={document:{activeElement:focused}};
  vm.runInNewContext(app.slice(start,end),context);
  context.updateChatListHtml(list,'first'); context.updateChatListHtml(list,'first');
  assert.equal(writes,1);
  context.updateChatListHtml(list,'second'); assert.equal(writes,2); assert.equal(focus,2);
});
test('chat composer ignores IME composition keys and provides accessible search', () => {
  assert.match(app,/e\.isComposing \|\| e\.keyCode === 229/);
  assert.match(html,/id="chat-search-clear"[^>]*aria-label="Очистить поиск"/);
  assert.match(app,/class="chat-item .*aria-current=/);
});

test('draft storage is per-account, excludes unowned legacy drafts and ignores corrupt values', () => {
  const start = app.indexOf('  function readStoredGrades('), end = app.indexOf('  function capturePrivateState()',start);
  assert.ok(start>=0&&end>start);
  const values = new Map([
    ['mb_drafts','{"1":"legacy"}'],
    ['mb_drafts:alice','{"1":"Alice","x":"ignored","2":5,"__proto__":"ignored"}'],
    ['mb_drafts:bob','{"1":"Bob"}'],
    ['mb_grades','invalid'],
  ]);
  const context = { localStorage:{ getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v) },state:{user:{id:'alice'},drafts:{'3':'new'}} };
  vm.runInNewContext(app.slice(start,end),context);
  assert.equal(context.loadDrafts('alice')['1'],'Alice');
  assert.equal(context.loadDrafts('bob')['1'],'Bob');
  assert.equal(context.loadDrafts('charlie')['1'],undefined);
  assert.equal(context.loadDrafts('alice')['2'],undefined);
  assert.equal(context.loadDrafts('alice').x,undefined);
  assert.equal(context.loadDrafts('alice').__proto__,undefined);
  assert.equal(context.readStoredGrades().length,0);
  context.saveDrafts();
  assert.equal(JSON.parse(values.get('mb_drafts:alice'))['3'],'new');
  assert.equal(JSON.parse(values.get('mb_drafts:bob'))['1'],'Bob');
  assert.equal(JSON.parse(values.get('mb_drafts'))['1'],'legacy');
});
test('private state guards invalidate outstanding operations on lock and account change', () => {
  const start=app.indexOf('  function capturePrivateState('),end=app.indexOf('  function closeMobileChatView',start);
  const context={state:{user:{id:'alice'}},appLocked:false,privateStateEpoch:0};
  vm.runInNewContext(app.slice(start,end),context);
  const check=context.capturePrivateState();
  assert.equal(check(),true);
  context.appLocked=true; assert.equal(check(),false);
  context.appLocked=false; context.privateStateEpoch++; assert.equal(check(),false);
  const next=context.capturePrivateState();
  context.state.user={id:'bob'}; assert.equal(next(),false);
});
test('concurrent search responses cannot overwrite newer results or populate the chat history cache', async () => {
  const start=app.indexOf('  async function loadMessages('),end=app.indexOf('  function renderMessages(',start);
  const requests=[];
  const context={
    state:{chatOpenToken:1,activeChatId:2,searchMode:true,messages:[],chatMessagesReady:true},
    messageLoadGeneration:0,URLSearchParams,
    capturePrivateState:()=>()=>true,
    api:url=>new Promise(resolve=>requests.push({url,resolve})),
    renderMessages:()=>{},pollNewChatMessages:()=>{},
  };
  vm.runInNewContext(app.slice(start,end),context);
  const first=context.loadMessages(2,{q:'first'});
  const second=context.loadMessages(2,{q:'second'});
  requests[1].resolve({messages:[{id:2}],hasMore:false});
  await second;
  requests[0].resolve({messages:[{id:1}],hasMore:false});
  await first;
  assert.equal(context.state.messages[0].id,2);
  assert.match(app,/if \(!state\.searchMode && state\.activeChatId && state\.messageCache/);
});
test('PIN and push routing remain account- and lock-aware', () => {
  assert.match(app,/sessionStorage\.getItem\('mb_pin_unlocked'\) !== String\(state\.user\.id\)/);
  assert.match(app,/sessionStorage\.setItem\('mb_pin_unlocked', String\(state\.user\.id\)\)/);
  assert.match(app,/if \(appLocked \|\| !state\.user \|\| !initializedAppUserId\) \{ pendingNotificationChatId/);
  assert.match(app,/if \(appLocked \|\| !state\.user\) return;\s*const payload = ev\.data\.payload/);
});
test('presence lookup overlaps signed avatar resolution and only DM peers are formatted', () => {
  const bridge=read('supabase-bridge.js');
  assert.match(bridge,/const \[avatarMap, visibilityRes\] = await Promise\.all/);
  assert.match(bridge,/dmIds\.has\(Number\(x\.chat_id\)\)/);
  assert.match(bridge,/if \(membershipsRes\.error\) throw new Error/);
});
