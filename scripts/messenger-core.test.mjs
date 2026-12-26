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

test('draft and widget storage is per-account, excludes unowned legacy data and ignores corrupt values', () => {
  const start = app.indexOf('  function widgetStorageKey('), end = app.indexOf('  function capturePrivateState()',start);
  assert.ok(start>=0&&end>start);
  const values = new Map([
    ['mb_drafts','{"1":"legacy"}'],
    ['mb_drafts:alice','{"1":"Alice","x":"ignored","2":5,"__proto__":"ignored"}'],
    ['mb_drafts:bob','{"1":"Bob"}'],
    ['mb_grades','[5]'],
    ['mb_grades:alice','[5,4,0,"5",6]'],
    ['mb_grades:bob','[2]'],
    ['mb_quick_notes','legacy note'],
    ['mb_quick_notes:alice','Alice note'],
    ['mb_quick_notes:bob','Bob note'],
  ]);
  const context = { localStorage:{ getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v) },state:{user:{id:'alice'},drafts:{'3':'new'}},appLocked:false,logoutPending:false };
  vm.runInNewContext(app.slice(start,end),context);
  assert.equal(context.loadDrafts('alice')['1'],'Alice');
  assert.equal(context.loadDrafts('bob')['1'],'Bob');
  assert.equal(context.loadDrafts('charlie')['1'],undefined);
  assert.equal(context.loadDrafts('alice')['2'],undefined);
  assert.equal(context.loadDrafts('alice').x,undefined);
  assert.equal(context.loadDrafts('alice').__proto__,undefined);
  assert.equal(context.readStoredGrades().length,0);
  assert.deepEqual(Array.from(context.readStoredGrades('alice')),[5,4]);
  assert.deepEqual(Array.from(context.readStoredGrades('bob')),[2]);
  assert.equal(context.readStoredGrades('charlie').length,0);
  assert.equal(context.readStoredNotes('alice'),'Alice note');
  assert.equal(context.readStoredNotes('bob'),'Bob note');
  assert.equal(context.readStoredNotes('charlie'),'');
  assert.equal(context.saveWidgetValue('grades',[3]),true);
  assert.equal(context.saveWidgetValue('quick_notes','new note'),true);
  assert.equal(values.get('mb_grades:alice'),'[3]');
  assert.equal(values.get('mb_grades:bob'),'[2]');
  assert.equal(values.get('mb_quick_notes:alice'),'new note');
  assert.equal(values.get('mb_quick_notes:bob'),'Bob note');
  assert.equal(values.get('mb_grades'),'[5]');
  assert.equal(values.get('mb_quick_notes'),'legacy note');
  context.appLocked=true;
  assert.equal(context.saveWidgetValue('quick_notes','locked'),false);
  context.appLocked=false; context.logoutPending=true;
  assert.equal(context.saveWidgetValue('grades',[1]),false);
  context.logoutPending=false;
  context.localStorage.setItem=()=>{throw Error('quota');};
  assert.equal(context.saveWidgetValue('quick_notes','unsaved'),false);
  context.localStorage.setItem=(k,v)=>values.set(k,v);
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
  assert.match(app,/if \(appLocked \|\| !state\.user \|\| !initializedAppUserId\) return;\s*const payload = ev\.data\.payload/);
});
test('presence lookup overlaps signed avatar resolution and only DM peers are formatted', () => {
  const bridge=read('supabase-bridge.js');
  assert.match(bridge,/const \[avatarMap, visibilityRes\] = await Promise\.all/);
  assert.match(bridge,/dmIds\.has\(Number\(x\.chat_id\)\)/);
  assert.match(bridge,/if \(membershipsRes\.error\) throw new Error/);
});

test('message formatting tokenizes raw input once and escapes HTML and URL attributes', () => {
  const start=app.indexOf('  function escapeHtml('),end=app.indexOf('  function getInitials(',start);
  const c={URL};
  vm.runInNewContext(app.slice(start,end),c);
  assert.equal(c.formatMessageHtml('**bold** *em* '+String.fromCharCode(96)+'@alice https://example.invalid'+String.fromCharCode(96)), '<strong>bold</strong> <em>em</em> <code>@alice https://example.invalid</code>');
  assert.equal(c.formatMessageHtml('<img src=x onerror=alert(1)>'),'&lt;img src=x onerror=alert(1)&gt;');
  const link=c.formatMessageHtml('https://example.invalid/?a=1&b=2.');
  assert.match(link,/href="https:\/\/example\.invalid\/\?a=1&amp;b=2"/);
  assert.match(link,/<\/a>\.$/);
  assert.equal(c.formatMessageHtml('@alice'),'<span class="mention" data-mention="alice">@alice</span>');
  assert.equal(c.safeAvatarColor('red;background:url(https://example.invalid)'), '#2AABEE');
  assert.equal(c.safeAvatarColor('#aabbcc'),'#aabbcc');
});
test('notification keys deduplicate realtime and web push but preserve reaction event identity', () => {
  const start=app.indexOf('  function notificationEventKey('),end=app.indexOf('  function showInAppPush(',start);
  const c={notifiedMessageIds:new Set()};
  vm.runInNewContext(app.slice(start,end),c);
  assert.equal(c.markMessageNotified(42),true);
  assert.equal(c.markMessageNotified('message:42'),false);
  assert.equal(c.markMessageNotified('reaction:42:1'),true);
  assert.equal(c.markMessageNotified('reaction:42:2'),true);
});
test('mobile list, hidden tab, search and lock never count as viewing a chat', () => {
  const start=app.indexOf('  function isViewingChat('),end=app.indexOf('  function handleRealtimeEvent(',start);
  let mobile=true,open=true,focused=true;
  const c={state:{user:{id:'u'},searchMode:false,activeSection:'chats',activeChatId:2},appLocked:false,document:{hidden:false,hasFocus:()=>focused},window:{matchMedia:()=>({matches:mobile})},$:()=>({classList:{contains:()=>open}})};
  vm.runInNewContext(app.slice(start,end),c);
  assert.equal(c.isViewingChat(2),true);
  open=false;assert.equal(c.isViewingChat(2),false);
  mobile=false;assert.equal(c.isViewingChat(2),true);
  focused=false;assert.equal(c.isViewingChat(2),false);
  focused=true;c.state.searchMode=true;assert.equal(c.isViewingChat(2),false);
  c.state.searchMode=false;c.appLocked=true;assert.equal(c.isViewingChat(2),false);
});
test('missing, malformed and future presence timestamps do not imply online', () => {
  const bridge=read('supabase-bridge.js'),start=bridge.indexOf('  function formatProfile('),end=bridge.indexOf('  async function formatProfiles(',start);
  const c={cachedProfile:null,onlinePresenceIds:new Set(),offlinePresenceIds:new Set(),cachedFriendships:new Map(),cachedFriendIds:new Set(),toMs:v=>v?new Date(v).getTime():Date.now()};
  vm.runInNewContext(bridge.slice(start,end),c);
  for(const stamp of [null,undefined,'invalid',Date.now()+10000]){
    const p=c.formatProfile({id:'u',last_seen:stamp},null,true);
    assert.equal(p.isOnline,false);
  }
  assert.equal(c.formatProfile({id:'u',last_seen:null},null,true).lastSeen,null);
  c.onlinePresenceIds.add('u');assert.equal(c.formatProfile({id:'u'},null,true).isOnline,false);
  assert.equal(c.formatProfile({id:'u',last_seen:new Date().toISOString()},null,true).isOnline,true);
  assert.equal(c.formatProfile({id:'u'},null,false).isOnline,false);
});

test('session identity changes clear private caches and notify an already signed-in UI', () => {
  const bridge=read('supabase-bridge.js'),start=bridge.indexOf('  function observeSessionIdentity('),end=bridge.indexOf('  sb.auth.onAuthStateChange',start);
  let emitted=0,invalidated=0,retired=0;
  const c={sessionIdentity:undefined,sessionEpoch:0,realtimeGeneration:0,
    signedStorageUrlCache:new Map(),pendingAttachments:new Map(),cachedFriendIds:new Set(),cachedFriendships:new Map(),
    invalidateProfileCache:()=>invalidated++,window:{},setTimeout:fn=>fn(),retireRealtimeChannel:()=>retired++,
    document:{dispatchEvent:()=>emitted++},CustomEvent:class{}};
  vm.runInNewContext(bridge.slice(start,end),c);
  assert.equal(c.observeSessionIdentity('alice'),false);
  c.signedStorageUrlCache.set('chat_1/file',{url:'private'});
  assert.equal(c.observeSessionIdentity('alice'),false);
  assert.equal(c.signedStorageUrlCache.size,1);
  assert.equal(c.observeSessionIdentity('bob'),true);
  assert.equal(c.signedStorageUrlCache.size,0);
  assert.equal(c.sessionEpoch,2);
  assert.equal(emitted,1);assert.equal(retired,1);assert.equal(invalidated,2);
});
test('parallel profile lookups share one request and old completion cannot populate a new session cache', async () => {
  const bridge=read('supabase-bridge.js'),start=bridge.indexOf('  async function getCurrentProfile('),end=bridge.indexOf('  async function fetchCurrentProfile(',start);
  let resolve,reads=0,userId='alice';
  const c={sessionEpoch:1,sessionIdentity:'alice',profileLoad:null,cachedProfile:null,cachedProfileAt:0,
    sb:{auth:{getSession:async()=>({data:{session:{user:{id:userId}}}})}},
    observeSessionIdentity:()=>false,fetchCurrentProfile:()=>{reads++;return new Promise(r=>resolve=r);}};
  vm.runInNewContext(bridge.slice(start,end),c);
  const a=c.getCurrentProfile(),b=c.getCurrentProfile();
  await new Promise(r=>setImmediate(r));
  assert.equal(reads,1);
  c.sessionEpoch++;c.profileLoad=null;userId='bob';
  resolve({id:'alice'});
  assert.equal(await a,null);assert.equal(await b,null);
  assert.equal(c.cachedProfile,null);
});

test('initial auth event during getSession does not discard the correct first profile', async () => {
  const bridge=read('supabase-bridge.js'),start=bridge.indexOf('  async function getCurrentProfile('),end=bridge.indexOf('  async function fetchCurrentProfile(',start);
  let release;
  const c={sessionEpoch:0,sessionIdentity:undefined,profileLoad:null,cachedProfile:null,cachedProfileAt:0,
    sb:{auth:{getSession:()=>new Promise(r=>release=r)}},observeSessionIdentity:()=>false,fetchCurrentProfile:async id=>({id})};
  vm.runInNewContext(bridge.slice(start,end),c);
  const lookup=c.getCurrentProfile();c.sessionIdentity='alice';c.sessionEpoch=1;
  release({data:{session:{user:{id:'alice'}}}});
  assert.equal((await lookup).id,'alice');
});
test('chat summary refresh removes cached histories for lost membership and clears the active view', () => {
  const start=app.indexOf('  function replaceChatSummaries('),end=app.indexOf('  async function loadChats(',start);
  const node=()=>({value:'private',classList:{add(){},remove(){}},removeAttribute(){}});
  const nodes=new Map();
  const c={state:{chats:[],readReceipts:new Map(),activeChatId:2,chatOpenToken:0,messageCache:new Map([[1,{}],[2,{}]]),chatMembersCache:new Map([[2,{}]]),messages:[{id:1}],chatMessagesReady:true},messageLoadGeneration:0,
    $:key=>{if(!nodes.has(key))nodes.set(key,node());return nodes.get(key);},closeModal(){},updateComposerContext(){},closeMentionPopover(){},renderMessages(){},stopVoiceRecording(){},stopTypingActivity(){}};
  vm.runInNewContext(app.slice(start,end),c);
  c.replaceChatSummaries([{id:1}]);
  assert.equal(c.state.activeChatId,null);assert.equal(c.state.messageCache.has(2),false);assert.equal(c.state.messageCache.has(1),true);
  assert.equal(c.state.chatMembersCache.size,0);assert.equal(c.state.messages.length,0);assert.equal(c.state.chatOpenToken,1);
});
test('signed URL response from a previous session is discarded and cannot repopulate cache', async () => {
  const bridge=read('supabase-bridge.js'),start=bridge.indexOf('  async function resolveStorageUrls('),end=bridge.indexOf('  async function signedStorageUrl(',start);
  let release;
  const c={sessionEpoch:1,signedStorageUrlCache:new Map(),storageObjectPath:v=>v,
    sb:{storage:{from:()=>({createSignedUrls:()=>new Promise(r=>release=r)})}},console};
  vm.runInNewContext(bridge.slice(start,end),c);
  const response=c.resolveStorageUrls(['chat_1/file']);
  c.sessionEpoch++;c.signedStorageUrlCache.clear();
  release({data:[{path:'chat_1/file',signedUrl:'old-session-url'}]});
  assert.equal((await response).size,0);assert.equal(c.signedStorageUrlCache.size,0);
});

const syncStart=app.indexOf('  function serverMessageId('),syncEnd=app.indexOf('  function markLiveMessageHandled(',syncStart);
function syncFixture(){const c={};vm.runInNewContext(app.slice(syncStart,syncEnd),c);return c;}
test('out-of-order deliveries merge in server ID order without duplicates',()=>{
  const c=syncFixture(),rows=c.mergeMessageRows([{id:9},{id:2},{id:'tmp_1',createdAt:100}],[{id:5},{id:'9',content:'updated'}]);
  assert.equal(Array.from(rows,r=>String(r.id)).join(','),'2,5,9,tmp_1');
  assert.equal(rows[2].content,'updated');
});
test('exact acknowledgement preserves a different pending send with identical text',()=>{
  const c=syncFixture(),rows=c.acknowledgeMessage([{id:'tmp_a',content:'same'},{id:'tmp_b',content:'same'},{id:20,content:'same'}],'tmp_b',{id:20,content:'same'});
  assert.equal(Array.from(rows,r=>String(r.id)).join(','),'20,tmp_a');
});
test('late event cannot replace a newer chat preview',()=>{
  const c=syncFixture();
  assert.equal(c.isNewerPreview({id:42},{id:41}),false);
  assert.equal(c.isNewerPreview({id:42},{id:43}),true);
  assert.equal(c.isNewerPreview({id:'tmp_a',createdAt:100},{id:43,createdAt:90}),false);
});
test('merge invariant across 100 deterministic shuffled streams and repeated deliveries',()=>{
  const c=syncFixture();
  for(let seed=1;seed<=100;seed++){
    let random=seed,rows=[],input=Array.from({length:80},(_,i)=>({id:i+1}));
    for(let i=input.length-1;i>0;i--){random=(random*1664525+1013904223)>>>0;const j=random%(i+1);[input[i],input[j]]=[input[j],input[i]];}
    for(let i=0;i<input.length;i+=7)rows=c.mergeMessageRows(rows,input.slice(i,i+7).concat(input.slice(Math.max(0,i-2),i)));
    assert.equal(Array.from(rows,r=>r.id).join(','),Array.from({length:80},(_,i)=>i+1).join(','));
  }
});
test('incremental recovery advances only the server response cursor, not the largest realtime ID',async()=>{
  const c=syncFixture(),start=app.indexOf('  async function pollNewChatMessages('),end=app.indexOf('  async function pollLiveState(',start);
  Object.assign(c,{state:{user:{id:'u'},chatMessagesReady:true,activeChatId:2,activeSection:'chats',searchMode:false,chatOpenToken:1,syncCursor:10,messages:[{id:10},{id:100}],messageCache:new Map()},appLocked:false,liveMessageSyncInFlight:false,navigator:{onLine:true},document:{visibilityState:'visible'},capturePrivateState:()=>()=>true,messageLoadGeneration:1,canPollActiveChat:()=>true,isViewingChat:()=>false,isNearChatBottom:()=>false,renderChatList(){},updateNavBadges(){},renderMessages(){},console});
  let url;c.api=async u=>{url=u;return{messages:[{id:11},{id:12}]};};
  c.applyIncomingBatch=(_,rows)=>{c.state.messages=c.mergeMessageRows(c.state.messages,rows);};
  vm.runInNewContext(app.slice(start,end),c);
  await c.pollNewChatMessages();
  assert.match(url,/after=10&limit=30/);
  assert.equal(c.state.syncCursor,12);
  assert.equal(Array.from(c.state.messages,r=>r.id).join(','),'10,11,12,100');
});

test('stale snapshots cannot revert newer edits or resurrect deleted messages',()=>{
  const c=syncFixture();
  const edited={id:1,content:'new',editedAt:200};
  assert.equal(c.reconcileSnapshotMessage(edited,{id:1,content:'old',editedAt:100}),edited);
  const deleted={id:1,content:'',deleted:true};
  assert.equal(c.reconcileSnapshotMessage(deleted,{id:1,content:'old',deleted:false}),deleted);
  assert.equal(c.reconcileSnapshotMessage(edited,{id:1,content:'',deleted:true}).deleted,true);
});
test('pending optimistic reaction survives a stale snapshot until its request completes',()=>{
  const c=syncFixture(),current={id:1,reactions:[{emoji:'👍',count:1}]};
  assert.equal(c.reconcileSnapshotMessage(current,{id:1,reactions:[]},true),current);
  assert.equal(c.reconcileSnapshotMessage(current,{id:1,reactions:[]},false).reactions.length,0);
});
test('batch merge of 1000 shuffled messages preserves every ID and pending row',()=>{
  const c=syncFixture(),incoming=Array.from({length:1000},(_,i)=>({id:1000-i}));
  const merged=c.mergeMessageRows([{id:500},{id:'tmp_x',createdAt:1}],incoming);
  assert.equal(merged.length,1001);assert.equal(merged[999].id,1000);assert.equal(merged[1000].id,'tmp_x');
  assert.equal(Array.from(merged.slice(0,1000),m=>m.id).every((id,i)=>id===i+1),true);
});

test('inactive chat cache receives mutations without touching the active conversation',()=>{
  const start=app.indexOf('  function applyMessageMutation('),end=app.indexOf('  function handleRealtimeEvent(',start);
  let renders=0;
  const c={state:{activeChatId:1,messages:[{id:1,content:'active'}],messageCache:new Map([[2,{messages:[{id:20,content:'old'}]}]])},renderMessages:()=>renders++};
  vm.runInNewContext(app.slice(start,end),c);
  c.applyMessageMutation(2,20,row=>({...row,content:'updated'}));
  assert.equal(c.state.messageCache.get(2).messages[0].content,'updated');
  assert.equal(c.state.messages[0].content,'active');
  assert.equal(renders,0);
});
test('mutation in search updates both result and independently cached normal history',()=>{
  const start=app.indexOf('  function applyMessageMutation('),end=app.indexOf('  function handleRealtimeEvent(',start);
  let renders=0;
  const c={state:{activeChatId:2,searchMode:true,messages:[{id:20,content:'old'}],messageCache:new Map([[2,{messages:[{id:19,content:'previous'},{id:20,content:'old'}]}]])},renderMessages:()=>renders++};
  vm.runInNewContext(app.slice(start,end),c);
  c.applyMessageMutation(2,20,row=>({...row,deleted:true,content:''}));
  assert.equal(c.state.messages[0].deleted,true);
  assert.equal(c.state.messageCache.get(2).messages[1].deleted,true);
  assert.equal(c.state.messageCache.get(2).messages[0].content,'previous');
  assert.equal(renders,1);
});
test('reopened history snapshot cannot revive a deleted cache row or regress a confirmed edit',()=>{
  const c=syncFixture(),cached=[{id:1,content:'',deleted:true},{id:2,content:'new',editedAt:200}];
  const rows=c.mergeHistorySnapshot(cached,[{id:1,content:'old',deleted:false},{id:2,content:'old',editedAt:100},{id:3,content:'fresh'}],new Set());
  assert.equal(rows[0].deleted,true);assert.equal(rows[0].content,'');
  assert.equal(rows[1].content,'new');assert.equal(rows[2].id,3);
});

test('attachment registry isolates concurrent uploads, rejects cross-chat use and consumes tickets once',()=>{
  const bridge=read('supabase-bridge.js'),start=bridge.indexOf('  function rememberAttachment('),end=bridge.indexOf('  function observeSessionIdentity(',start);
  const c={pendingAttachments:new Map(),sessionIdentity:'alice',sessionEpoch:7};
  vm.runInNewContext(bridge.slice(start,end),c);
  assert.equal(c.rememberAttachment({id:'first'},1,'alice',7),true);
  assert.equal(c.rememberAttachment({id:'second'},2,'alice',7),true);
  assert.equal(c.takeAttachment('first',2,'alice'),null);
  assert.equal(c.takeAttachment('first',1,'bob'),null);
  assert.equal(c.takeAttachment('second',2,'alice').id,'second');
  assert.equal(c.takeAttachment('first',1,'alice').id,'first');
  assert.equal(c.takeAttachment('first',1,'alice'),null);
  assert.equal(c.rememberAttachment({id:'old'},1,'alice',6),false);
  c.rememberAttachment({id:'expired'},1,'alice',7);
  c.pendingAttachments.get('expired').expiresAt=0;
  assert.equal(c.takeAttachment('expired',1,'alice'),null);
  c.rememberAttachment({id:'old-session'},1,'alice',7);
  c.sessionEpoch++;c.sessionIdentity='bob';
  assert.equal(c.takeAttachment('old-session',1,'bob'),null);
});
test('attachment queue uses its captured chat, and a delayed response cannot erase another draft',async()=>{
  const start=app.indexOf('  function captureAttachmentContext('),end=app.indexOf('  async function startVoiceRecording(',start);
  const input={value:'caption'},calls=[],uploads=[];
  const state={activeChatId:1,activeSection:'chats',user:{id:'alice'},chats:[{id:1},{id:2}],drafts:{1:'caption',2:'different'},replyTo:{id:5},attachmentJobs:new Map(),messageCache:new Map(),messages:[]};
  const c={state,appLocked:false,logoutPending:false,getActiveChat:()=>state.chats.find(x=>x.id===state.activeChatId),capturePrivateState:()=>()=>true,$:()=>input,FormData,File,navigator:{onLine:true},saveDrafts(){},updateComposerContext(){},autoResizeTextarea(){},toggleSendVoiceButton(){},renderMessages(){},toast(){},loadChats:async()=>{},mergeMessageRows:(a,b)=>a.concat(b),api:async(url,opts)=>{
    calls.push({url,body:opts.body});
    if(url.endsWith('/upload'))return new Promise(resolve=>uploads.push(resolve));
    return {message:{id:calls.length}};
  }};
  vm.runInNewContext(app.slice(start,end),c);
  c.renderAttachmentStatus=()=>{};
  const ctx=c.captureAttachmentContext();
  const task=c.uploadAndSendFiles([new File(['a'],'a.txt'),new File(['b'],'b.txt')],ctx);
  await new Promise(r=>setImmediate(r));
  state.activeChatId=2;input.value='different';state.replyTo={id:99};
  uploads[0]({attachment:{id:'a'}});
  await new Promise(r=>setImmediate(r));
  uploads[1]({attachment:{id:'b'}});
  await task;
  assert.deepEqual(calls.map(x=>x.url),['/api/chats/1/upload','/api/chats/1/messages','/api/chats/1/upload','/api/chats/1/messages']);
  assert.equal(calls[1].body.content,'caption');assert.equal(calls[1].body.replyToId,5);
  assert.equal(calls[3].body.content,'');assert.equal(calls[3].body.replyToId,null);
  assert.equal(input.value,'different');assert.equal(state.drafts[2],'different');assert.equal(state.replyTo.id,99);
});
test('attachment job does not submit a message after session invalidation during upload',async()=>{
  const start=app.indexOf('  async function uploadAttachment('),end=app.indexOf('  async function uploadAndSendFiles(',start);
  let current=true,release,calls=0;
  const c={FormData,File,api:()=>{calls++;return new Promise(r=>release=r);}};
  vm.runInNewContext(app.slice(start,end),c);
  const work=c.uploadAttachment(new File(['x'],'x.txt'),{chatId:1,allowed:()=>current},false,null,true);
  current=false;release({attachment:{id:'x'}});
  assert.equal(await work,false);assert.equal(calls,1);
});
test('read receipts serialize and coalesce concurrent updates, without marking newer messages read',async()=>{
  const start=app.indexOf('  async function markChatRead('),end=app.indexOf("  window.addEventListener('focus'",start);
  const requests=[],chat={id:1,lastMessage:{id:9},unreadCount:2};
  const c={state:{chats:[chat],readReceipts:new Map()},serverMessageId:v=>Number(v)||0,isViewingChat:()=>true,isNearChatBottom:()=>true,navigator:{onLine:true},capturePrivateState:()=>()=>true,renderChatList(){},updateNavBadges(){},api:(_,opts)=>new Promise(resolve=>requests.push({id:opts.body.messageId,resolve}))};
  vm.runInNewContext(app.slice(start,end),c);
  const task=c.markChatRead(1,5);
  await c.markChatRead(1,6);await c.markChatRead(1,9);await c.markChatRead(1,8);
  assert.equal(requests.length,1);assert.equal(chat.unreadCount,2);
  requests[0].resolve({});await new Promise(r=>setImmediate(r));
  assert.equal(requests[1].id,9);assert.equal(chat.unreadCount,2);
  requests[1].resolve({});await task;assert.equal(chat.unreadCount,0);
  await c.markChatRead(1,9);assert.equal(requests.length,2);
});
test('a failed read receipt remains retryable and does not erase unread state',async()=>{
  const start=app.indexOf('  async function markChatRead('),end=app.indexOf("  window.addEventListener('focus'",start);
  const chat={id:1,lastMessage:{id:10},unreadCount:1};let calls=0;
  const c={state:{chats:[chat],readReceipts:new Map()},serverMessageId:v=>Number(v)||0,isViewingChat:()=>true,isNearChatBottom:()=>true,navigator:{onLine:true},capturePrivateState:()=>()=>true,renderChatList(){},updateNavBadges(){},api:async()=>{if(++calls===1)throw Error('offline');return{};}};
  vm.runInNewContext(app.slice(start,end),c);
  await c.markChatRead(1,10);assert.equal(chat.unreadCount,1);
  await c.markChatRead(1,10);assert.equal(chat.unreadCount,0);assert.equal(calls,2);
});

test('read acknowledgement cannot overtake the confirmed incremental cursor',async()=>{
  const start=app.indexOf('  async function markChatRead('),end=app.indexOf("  window.addEventListener('focus'",start);
  const chat={id:1,lastMessage:{id:99},unreadCount:2},sent=[];
  const c={state:{activeChatId:1,syncCursor:12,chats:[chat],readReceipts:new Map()},serverMessageId:v=>Number(v)||0,isViewingChat:()=>true,isNearChatBottom:()=>true,navigator:{onLine:true},capturePrivateState:()=>()=>true,renderChatList(){},updateNavBadges(){},api:async(_,opts)=>{sent.push(opts.body.messageId);return{};}};
  vm.runInNewContext(app.slice(start,end),c);
  await c.markChatRead(1,99);assert.deepEqual(sent,[12]);assert.equal(chat.unreadCount,2);
  c.state.syncCursor=99;await c.markChatRead(1,99);assert.deepEqual(sent,[12,99]);assert.equal(chat.unreadCount,0);
});
test('late microphone permission after chat navigation stops the acquired stream',async()=>{
  const start=app.indexOf('  async function startVoiceRecording('),end=app.indexOf('  function handleVoicePlayerClick(',start);
  let release,stopped=0,recorders=0;
  const node={disabled:false,classList:{add(){},remove(){}}};
  const c={voiceStarting:false,voiceCapture:null,voiceGeneration:0,state:{activeChatId:1,attachmentJobs:new Map()},captureAttachmentContext:()=>({chatId:1,allowed:()=>true}),$:()=>node,navigator:{mediaDevices:{getUserMedia:()=>new Promise(r=>release=r)}},MediaRecorder:class{constructor(){recorders++;}},toast(){},clearInterval(){},broadcastActivity(){}};
  vm.runInNewContext(app.slice(start,end),c);
  const task=c.startVoiceRecording();
  assert.equal(c.voiceStarting,true);c.stopVoiceRecording(false);c.state.activeChatId=2;
  release({getTracks:()=>[{stop(){stopped++;}}]});
  await task;assert.equal(stopped,1);assert.equal(recorders,0);assert.equal(c.voiceStarting,false);
});
test('cancel recording stops tracks immediately and never sends from delayed onstop',()=>{
  const start=app.indexOf('  function stopVoiceRecording('),end=app.indexOf('  function handleVoicePlayerClick(',start);
  let stopped=0,sent=0;
  const node={disabled:false,classList:{add(){},remove(){}}},rec={state:'recording',stop(){this.state='inactive';}};
  const c={voiceGeneration:1,voiceStarting:false,voiceCapture:{rec,stream:{getTracks:()=>[{stop(){stopped++;}}]},context:{chatId:1,allowed:()=>true},chunks:[new Blob(['audio'])],startedAt:Date.now(),timer:1},$:()=>node,clearInterval(){},broadcastActivity(){},File,uploadAndSendFiles(){sent++;}};
  vm.runInNewContext(app.slice(start,end),c);
  c.stopVoiceRecording(false);assert.equal(c.voiceCapture,null);assert.equal(stopped,1);
  rec.onstop();assert.equal(sent,0);assert.equal(stopped,2);
});
test('completed upload preserves a newer caption in the same chat and a newer reply context',()=>{
  const start=app.indexOf('  function finishAttachmentCaption('),end=app.indexOf('  async function uploadAttachment(',start);
  const input={value:'new caption'},state={activeChatId:1,drafts:{1:'new caption'},replyTo:{id:9}};
  const c={state,$:()=>input,saveDrafts(){},updateComposerContext(){},autoResizeTextarea(){},toggleSendVoiceButton(){}};
  vm.runInNewContext(app.slice(start,end),c);
  c.finishAttachmentCaption({chatId:1,caption:'old caption',replySnapshot:{id:1},allowed:()=>true});
  assert.equal(input.value,'new caption');assert.equal(state.drafts[1],'new caption');assert.equal(state.replyTo.id,9);
});

test('active chat polling is suspended on the mobile list, search and other sections',()=>{
  const start=app.indexOf('  function canPollActiveChat('),end=app.indexOf('  async function pollActiveChatChanges(',start);
  let mobile=true,open=true;
  const c={state:{user:{id:'u'},activeChatId:2,activeSection:'chats',searchMode:false},appLocked:false,window:{matchMedia:()=>({matches:mobile})},$:()=>({classList:{contains:()=>open}})};
  vm.runInNewContext(app.slice(start,end),c);
  assert.equal(c.canPollActiveChat(),true);
  open=false;assert.equal(c.canPollActiveChat(),false);
  mobile=false;assert.equal(c.canPollActiveChat(),true);
  c.state.activeSection='homework';assert.equal(c.canPollActiveChat(),false);
  c.state.activeSection='chats';c.state.searchMode=true;assert.equal(c.canPollActiveChat(),false);
  c.state.searchMode=false;c.appLocked=true;assert.equal(c.canPollActiveChat(),false);
});
test('incremental polling neither starts nor applies responses to a closed conversation pane',async()=>{
  const c=syncFixture(),start=app.indexOf('  async function pollNewChatMessages('),end=app.indexOf('  async function pollLiveState(',start);
  let open=false,calls=0,release;
  Object.assign(c,{state:{user:{id:'u'},chatMessagesReady:true,activeChatId:2,activeSection:'chats',searchMode:false,chatOpenToken:1,syncCursor:10,messages:[{id:10}],messageCache:new Map()},appLocked:false,liveMessageSyncInFlight:false,navigator:{onLine:true},document:{visibilityState:'visible'},capturePrivateState:()=>()=>true,messageLoadGeneration:1,canPollActiveChat:()=>open,console,api:()=>{calls++;return new Promise(r=>release=r);}});
  vm.runInNewContext(app.slice(start,end),c);
  await c.pollNewChatMessages();assert.equal(calls,0);
  open=true;const task=c.pollNewChatMessages();assert.equal(calls,1);
  open=false;release({messages:[{id:11}]});await task;
  assert.equal(c.state.syncCursor,10);assert.equal(c.state.messages.length,1);assert.equal(c.liveMessageSyncInFlight,false);
});

test('late send acknowledgement cannot resurrect deleted or overwrite edited message',()=>{
 const c=syncFixture(),pending={id:'tmp_a',pending:true};
 let result=c.acknowledgeMessage([pending,{id:20,deleted:true,content:'',isRead:true}],pending.id,{id:20,deleted:false,content:'old',isRead:false});
 assert.equal(result.length,1);assert.equal(result[0].deleted,true);assert.equal(result[0].content,'');
 result=c.acknowledgeMessage([pending,{id:20,content:'new',editedAt:30,isRead:true,reactions:[{emoji:'x'}]}],pending.id,{id:20,content:'old',editedAt:null,isRead:false,reactions:[]});
 assert.equal(result[0].content,'new');assert.equal(result[0].isRead,true);assert.equal(result[0].reactions.length,1);
});

function foregroundPushFixture({locked=false,initialized=true,settings={},chats=[{id:1,title:'Known chat'}],viewing=false}={}){
 const start=app.indexOf("      if (ev.data?.type === 'PUSH_FOREGROUND'"),end=app.indexOf('\n    });\n  }\n\n  boot();',start);
 assert.ok(start>=0&&end>start);
 const displayed=[],notified=new Set();let sounds=0;
 const c={appLocked:locked,initializedAppUserId:initialized?'alice':null,state:{user:{id:'alice'},chats,settings},markMessageNotified:key=>{if(notified.has(key))return false;notified.add(key);return true;},isViewingChat:()=>viewing,isNearChatBottom:()=>true,playNotificationSound:()=>{sounds++;},showInAppPush:(chat,msg,mention,preview)=>displayed.push(preview)};
 vm.runInNewContext('function receive(ev){'+app.slice(start,end)+'}',c);
 return{receive:payload=>c.receive({data:{type:'PUSH_FOREGROUND',payload}}),displayed,notified,get sounds(){return sounds;}};
}
test('foreground push does not leak preview in locked, uninitialized or unknown chat',()=>{
 for(const opts of [{locked:true},{initialized:false},{chats:[]}]){
  const f=foregroundPushFixture(opts);f.receive({chatId:1,messageId:8,body:'private'});
  assert.equal(f.displayed.length,0);assert.equal(f.sounds,0);assert.equal(f.notified.size,0);
 }
});
test('foreground push rejects explicit mismatched recipient before deduplication',()=>{
 const f=foregroundPushFixture();f.receive({chatId:1,messageId:8,recipientId:'bob',body:'private'});
 assert.equal(f.displayed.length,0);assert.equal(f.notified.size,0);
 f.receive({chatId:1,messageId:8,recipientId:'alice',body:'allowed'});
 assert.equal(f.displayed.length,1);assert.equal(f.displayed[0].body,'allowed');
});
test('foreground preview respects current privacy settings and trusted chat title',()=>{
 const f=foregroundPushFixture({settings:{hideNotifPreview:true,soundEnabled:false}});
 f.receive({chatId:1,messageId:8,body:'private',title:'untrusted title'});
 f.receive({chatId:1,messageId:8,body:'duplicate'});
 assert.equal(f.displayed.length,1);assert.equal(f.displayed[0].body,'Новое сообщение');
 assert.equal(f.displayed[0].title,'Known chat');assert.equal(f.sounds,0);
});
test('foreground notification honors mute, disabled preference and currently viewed chat',()=>{
 for(const opts of [{chats:[{id:1,muted:true}]},{settings:{desktopNotifications:false}},{viewing:true}]){
  const f=foregroundPushFixture(opts);f.receive({chatId:1,messageId:8,body:'private'});
  assert.equal(f.displayed.length,0);assert.equal(f.sounds,0);
 }
});

test('Pomodoro derives elapsed time from a deadline and resets when private widgets clear', () => {
  const start=app.indexOf('  function stopPomoTimer('),end=app.indexOf('  function renderGrades(',start);
  assert.ok(start>=0&&end>start);
  const state={pomoTimer:1,pomoDeadline:10000,pomoSeconds:25,pomoIsBreak:false,grades:[5]};
  const nodes=new Map();
  const context={state,clearInterval:id=>assert.equal(id,1),updatePomoUI(){},renderGrades(){},playNotificationSound(){},toast(){},$:id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id);}};
  vm.runInNewContext(app.slice(start,end),context);
  context.tickPomoTimer(7250);
  assert.equal(state.pomoSeconds,3);
  context.tickPomoTimer(12000);
  assert.equal(state.pomoTimer,null);
  assert.equal(state.pomoDeadline,0);
  assert.equal(state.pomoIsBreak,true);
  assert.equal(state.pomoSeconds,300);
  nodes.set('#quick-notes-area',{value:'private note'});
  context.clearPrivateWidgets();
  assert.equal(state.pomoSeconds,1500);
  assert.equal(state.pomoIsBreak,false);
  assert.equal(state.grades.length,0);
  assert.equal(nodes.get('#quick-notes-area').value,'');
});

test('incremental polling uses healthy cadence, fast fallback and bounded catch-up', async () => {
  const start=app.indexOf('  function incrementalPollDelay('),end=app.indexOf('  async function pollLiveState(',start);
  assert.ok(start>=0&&end>start);
  let now=0,calls=0,full=false;
  const state={chatMessagesReady:true,syncCursor:1,chatOpenToken:1};
  const context={state,realtimeReady:true,nextIncrementalPollAt:0,realtimeConnectGeneration:1,liveMessageSyncInFlight:false,navigator:{onLine:true},document:{visibilityState:'visible'},performance:{now:()=>now},canPollActiveChat:()=>true,capturePrivateState:()=>()=>true,pollNewChatMessages:async()=>{calls++;return full;}};
  vm.runInNewContext(app.slice(start,end),context);
  await context.pollIncrementalTick(now);
  assert.equal(calls,1);
  assert.equal(context.nextIncrementalPollAt,4000);
  now=1000; await context.pollIncrementalTick(now); assert.equal(calls,1);
  now=4000; full=true; await context.pollIncrementalTick(now); assert.equal(calls,2);
  assert.equal(context.nextIncrementalPollAt,5000);
  now=5000; full=false; await context.pollIncrementalTick(now); assert.equal(calls,3);
  assert.equal(context.nextIncrementalPollAt,9000);
  context.realtimeReady=false; context.nextIncrementalPollAt=0;
  now=6000; await context.pollIncrementalTick(now); assert.equal(calls,4);
  assert.equal(context.nextIncrementalPollAt,7000);
  context.document.visibilityState='hidden'; now=8000; await context.pollIncrementalTick(now); assert.equal(calls,4);
  context.document.visibilityState='visible'; context.liveMessageSyncInFlight=true; await context.pollIncrementalTick(now); assert.equal(calls,4);
  context.liveMessageSyncInFlight=false; context.navigator.onLine=false; await context.pollIncrementalTick(now); assert.equal(calls,4);
});
