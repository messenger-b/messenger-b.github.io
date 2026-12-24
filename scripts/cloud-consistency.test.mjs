import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const bridge=read('supabase-bridge.js'),app=read('app.js');
const slice=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+1);assert.ok(i>=0&&j>i,a);return s.slice(i,j);};
const helpers=slice(bridge,'  function requireCloudResult(','  function toMs(');
function context(extra={}){const c={Response,...extra};vm.runInNewContext(helpers,c);return c;}
test('cloud read error is not an authoritative empty dataset',()=>{
  const c=context();assert.throws(()=>c.requireCloudRows({data:null,error:{message:'network'}},'users'),/network/);
  assert.throws(()=>c.requireCloudRows({data:null,error:null},'users'),/Некорректный/);
  assert.equal(c.requireCloudRows({data:[],error:null},'users').length,0);
});
test('zero affected rows are rejected rather than confirmed',async()=>{
  const c=context();const missing=c.affectedRowResponse({data:null,error:null},'update');
  assert.equal(missing.status,404);assert.equal(missing.headers.get('Cache-Control'),'no-store');
  assert.equal(c.affectedRowResponse({data:{id:3},error:null},'update'),null);
  assert.equal(c.affectedRowResponse({data:null,error:{message:'denied'}},'update').status,403);
});
test('activity RPC outage never expands into per-chat message queries',async()=>{
  const calls=[];let count=0;
  const c=context({getClassesMap:async()=>new Map(),sb:{from:table=>{calls.push(table);return {select:()=>({eq:()=>Promise.resolve({data:Array.from({length:50},(_,i)=>({chat_id:i+1})),error:null}),in:()=>Promise.resolve({data:[],error:null})})};},rpc:async()=>{count++;return {data:null,error:{message:'RPC unavailable'}};}}});
  vm.runInNewContext(slice(bridge,'  async function buildChatSummaries(','  window.__cloudSendActivity'),c);
  await assert.rejects(c.buildChatSummaries({id:'u'}),/RPC unavailable/);
  assert.deepEqual(calls,['chat_members','chat_members']);assert.equal(count,1);
});
test('missing activity membership is a stale snapshot, not an empty chat preview',async()=>{
  const c=context({getClassesMap:async()=>new Map(),sb:{from:()=>({select:()=>({eq:async()=>({data:[{chat_id:1}],error:null}),in:async()=>({data:[],error:null})})}),rpc:async()=>({data:[],error:null})}});
  vm.runInNewContext(slice(bridge,'  async function buildChatSummaries(','  window.__cloudSendActivity'),c);
  await assert.rejects(c.buildChatSummaries({id:'u'}),/изменился/);
});
test('failed reactions query does not erase existing reactions in history repair',async()=>{
  const c=context({sb:{from:()=>({select:()=>({in:async()=>({data:null,error:{message:'reaction read failed'}})})}),rpc:async()=>({data:[],error:null})}});
  vm.runInNewContext(slice(bridge,'  async function enrichMessages(','  async function buildChatSummaries('),c);
  await assert.rejects(c.enrichMessages([{id:1,msg_type:'text'}],'u',true),/reaction read failed/);
});
test('friendship read failure preserves cached friends and strict reads reject',async()=>{
  const c=context({sessionEpoch:1,sessionIdentity:'u',cachedFriendIds:new Set(['friend']),cachedFriendships:new Map([['friend',{}]]),sb:{from:()=>({select:()=>({or:()=>({order:async()=>({data:null,error:{message:'offline'}})})})})}});
  vm.runInNewContext(slice(bridge,'  async function refreshFriendIds(','  async function enrichMessages('),c);
  await assert.rejects(c.refreshFriendIds('u',true),/offline/);
  assert.equal(c.cachedFriendIds.has('friend'),true);
  await c.refreshFriendIds('u');assert.equal(c.cachedFriendIds.has('friend'),true);
});
test('late academic response cannot overwrite selected class',async()=>{
  const state={user:{role:'admin'},selectedAcademicClassId:1,schedule:[]},requests=[];
  const c={state,capturePrivateState:()=>()=>true,renderSchedule(){},api:url=>new Promise(resolve=>requests.push({url,resolve}))};
  vm.runInNewContext(slice(app,'  let scheduleLoadGeneration=','  function localDateIso('),c);
  const old=c.loadSchedule();state.selectedAcademicClassId=2;const fresh=c.loadSchedule();
  requests[1].resolve({items:[{id:2}]});await fresh;requests[0].resolve({items:[{id:1}]});await old;
  assert.equal(state.schedule[0].id,2);
});
test('a partial startup failure does not suppress successful datasets or stop initialization',async()=>{
  let chats=0,friends=0,toasts=0;
  const c={state:{activeChatId:null},capturePrivateState:()=>()=>true,loadChats:async()=>{chats++;},loadUsers:async()=>{throw Error('offline');},loadFriends:async()=>{friends++;},loadSchedule:async()=>{},loadHomework:async()=>{},toast(){toasts++;}};
  vm.runInNewContext(slice(app,'  async function refreshAllData(','  // Supabase Realtime remains'),c);
  await c.refreshAllData();assert.equal(chats,1);assert.equal(friends,1);assert.equal(toasts,1);
});

test('class directory never invents class IDs on a network failure',async()=>{
  let result={data:null,error:{message:'unavailable'}};
  const c=context({cachedClasses:null,cachedClassesAt:0,sb:{from:()=>({select:()=>({order:async()=>result})})}});
  vm.runInNewContext(slice(bridge,'  async function getClassesList(','  async function getClassesMap('),c);
  await assert.rejects(c.getClassesList(),/unavailable/);
  assert.equal(c.cachedClasses,null);
  result={data:[{id:83,name:'7Б'},{id:17,name:'7А'}],error:null};
  assert.equal((await c.getClassesList())[0].id,83);
  c.cachedClassesAt=0;result={data:null,error:{message:'unavailable'}};
  assert.equal((await c.getClassesList())[0].id,83);
  await assert.rejects(c.getClassesList(true),/unavailable/);
});
