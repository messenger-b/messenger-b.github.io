import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const bridge=readFileSync(new URL('../supabase-bridge.js',import.meta.url),'utf8');
const slice=(source,a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i+1);assert.ok(i>=0&&j>i,a);return source.slice(i,j);};
const queueSource=slice(app,'  let settingsSaveQueue = Promise.resolve();','  async function loadPrivacyLists()');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
 const initial={theme:'dark',accent:'blue',showLastSeen:'all',hasAppLockPin:false};
 const state={user:{id:'alice'},settings:{...initial}};
 const requests=[],toasts=[],nodes=new Map();
 let epoch=0,hydrateCount=0;
 const c={state,appLocked:false,logoutPending:false,
  $:id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',classList:{toggle(){}}});return nodes.get(id);},
  capturePrivateState:()=>{const token=epoch,userId=state.user?.id;return()=>token===epoch&&userId===state.user?.id&&!c.appLocked;},
  applySettings:s=>{state.settings=s;},syncSettingsChoiceButtons(){},hydratePreferenceUI(){hydrateCount++;},
  toast:(...args)=>toasts.push(args),
  api:(url,opts)=>new Promise((resolve,reject)=>requests.push({url,opts,resolve,reject})),
 };
 vm.runInNewContext(queueSource,c);
 return {c,state,initial,requests,toasts,nodes,invalidate:()=>{epoch++;},hydrated:()=>hydrateCount};
}
test('settings serialize only explicit changed fields, retain remote settings and preserve profile forms',async()=>{
 const f=fixture();
 const first=f.c.saveSettingPatch({theme:'light'}),second=f.c.saveSettingPatch({accent:'emerald'});
 await flush();
 assert.equal(f.requests.length,1);
 assert.equal(JSON.stringify(f.requests[0].opts.body),'{"theme":"light"}');
 assert.equal(f.requests[0].opts.expectedUserId,'alice');
 f.requests[0].resolve({settings:{...f.initial,theme:'light',showLastSeen:'nobody'}});
 assert.equal(await first,true);await flush();
 assert.equal(f.requests.length,2);
 assert.equal(JSON.stringify(f.requests[1].opts.body),'{"accent":"emerald"}');
 f.requests[1].resolve({settings:{...f.initial,theme:'light',accent:'emerald',showLastSeen:'nobody'}});
 assert.equal(await second,true);
 assert.equal(f.state.settings.theme,'light');
 assert.equal(f.state.settings.accent,'emerald');
 assert.equal(f.state.settings.showLastSeen,'nobody');
 assert.equal(f.hydrated(),1);
 assert.equal(f.nodes.get('#settings-save-status').textContent,'Настройки сохранены');
});
test('failed save rolls back; a raw PIN is never stored in UI state and false acknowledgement fails',async()=>{
 const f=fixture();
 const first=f.c.saveSettingPatch({theme:'light'});
 assert.equal(f.state.settings.theme,'light');
 await flush();f.requests[0].reject(Error('offline'));
 assert.equal(await first,false);assert.equal(f.state.settings.theme,'dark');
 assert.equal(f.nodes.get('#settings-save-status').textContent,'Не удалось подтвердить сохранение');
 const pin=f.c.saveSettingPatch({appLockPin:'1234'});
 assert.equal(f.state.settings.hasAppLockPin,false);
 assert.equal(Object.hasOwn(f.state.settings,'appLockPin'),false);
 await flush();f.requests[1].resolve({settings:{...f.initial}});
 assert.equal(await pin,false);
 const good=f.c.saveSettingPatch({appLockPin:'1234'});await flush();
 f.requests[2].resolve({settings:{...f.initial,hasAppLockPin:true}});
 assert.equal(await good,true);assert.equal(f.state.settings.hasAppLockPin,true);
 assert.equal(Object.hasOwn(f.state.settings,'appLockPin'),false);
});
test('session switch invalidates both in-flight confirmation and queued writes',async()=>{
 const f=fixture();
 const first=f.c.saveSettingPatch({theme:'light'}),second=f.c.saveSettingPatch({accent:'emerald'});
 await flush();assert.equal(f.requests.length,1);
 f.invalidate();f.state.user={id:'bob'};f.state.settings={theme:'dark',accent:'coral'};
 f.requests[0].resolve({settings:{...f.initial,theme:'light'}});
 assert.equal(await first,false);assert.equal(await second,false);
 assert.equal(f.requests.length,1);assert.equal(f.state.settings.accent,'coral');assert.equal(f.toasts.length,0);
});
test('PIN and preference APIs require a current session and confirmed affected row',()=>{
 const settings=slice(bridge,"      if (method === 'PATCH' && pathname === '/api/settings')","      if (method === 'POST' && pathname === '/api/settings/verify-pin')");
 assert.match(settings,/if \(Object\.keys\(patch\)\.length\)/);
 assert.match(settings,/from\('user_settings'\)\.update\(patch\)\.eq\('user_id', me\.id\)\.select/);
 assert.match(settings,/affectedRowResponse\(result/);
 assert.match(settings,/if \(!requestCurrent\(\)\) return staleSession\(\)/);
 assert.match(bridge,/init\.expectedUserId != null && init\.expectedUserId !== me\.id/);
 const password=slice(bridge,"      if (method === 'POST' && pathname === '/api/auth/change-password')","      if (method === 'GET' && pathname === '/api/auth/sessions')");
 assert.match(password,/changePasswordWithReauth\(/);
 assert.match(password,/if \(!currentPassword \|\| newPassword\.length < 6\)/);
});
test('privacy and administrator snapshots ignore stale account responses',async()=>{
 const state={user:{id:'alice',role:'admin'},blockedIds:new Set(['own']),users:[]};
 const requests=[];let epoch=0,writes=0;
 const c={state,appLocked:false,logoutPending:false,privacyLoadGeneration:0,adminLoadGeneration:0,
 capturePrivateState:()=>{const token=epoch,id=state.user.id;return()=>token===epoch&&state.user.id===id;},
 api:(url,opts)=>new Promise(resolve=>requests.push({url,opts,resolve})),
 $:()=>{writes++;throw Error('stale DOM access');}};
 vm.runInNewContext(slice(app,'  async function loadPrivacyLists()','  function renderDedicatedAdminPanel()'),c);
 const privacy=c.loadPrivacyLists(),admin=c.loadDedicatedAdminPanel();
 assert.equal(requests.length,4);
 epoch++;state.user={id:'bob',role:'student'};state.blockedIds=new Set(['bob-only']);
 requests[0].resolve({blocked:[{id:'foreign'}]});requests[1].resolve({sessions:[]});requests[2].resolve({users:99});requests[3].resolve({users:[{id:'foreign'}]});
 await Promise.all([privacy,admin]);assert.deepEqual([...state.blockedIds],['bob-only']);assert.equal(state.users.length,0);assert.equal(writes,0);
});

test('password verification mismatch or stale account never performs a credential update',async()=>{
 const helper=slice(bridge,'  async function changePasswordWithReauth(','  function jsonRes(');
 const calls=[];let current=true;
 const c={URL,Response};vm.runInNewContext(helper,c);
 const config={projectUrl:'https://synthetic.example.invalid',apiKey:'public-key',email:'synthetic@example.invalid',userId:'alice',currentPassword:'old',newPassword:'new-secret',isCurrent:()=>current};
 let answer=await c.changePasswordWithReauth({...config,fetcher:async(url,opts)=>{calls.push([url,opts.method]);return new Response(JSON.stringify({error:'invalid credentials'}),{status:400});}});
 assert.equal(answer.status,400);assert.equal(calls.length,1);assert.match(calls[0][0],/token\?grant_type=password/);
 calls.length=0;
 answer=await c.changePasswordWithReauth({...config,fetcher:async(url,opts)=>{calls.push([url,opts.method]);if(url.includes('token?'))return new Response(JSON.stringify({access_token:'synthetic-token',user:{id:'bob'}}));return new Response(null,{status:204});}});
 assert.equal(answer.status,400);assert.equal(calls.length,2);assert.match(calls[1][0],/logout\?scope=local/);assert.ok(calls.every(x=>x[1]!=='PUT'));
 calls.length=0;
 answer=await c.changePasswordWithReauth({...config,fetcher:async(url,opts)=>{calls.push([url,opts.method]);if(url.includes('token?')){current=false;return new Response(JSON.stringify({access_token:'synthetic-token',user:{id:'alice'}}));}return new Response(null,{status:204});}});
 assert.equal(answer.status,401);assert.equal(calls.length,2);assert.ok(calls.every(x=>x[1]!=='PUT'));
});

test('theme and accent choices enumerate buttons, with accessible pressed state',()=>{
 const make=(key,value)=>({dataset:{[key]:value},active:false,pressed:null,classList:{toggle(name,active){this.owner.active=active;}},setAttribute(name,value){if(name==='aria-pressed')this.pressed=value;}});
 const theme=[make('themeVal','dark'),make('themeVal','light')],accent=[make('accentVal','blue'),make('accentVal','emerald')];
 for(const item of [...theme,...accent])item.classList.owner=item;
 const c={state:{settings:{theme:'light',accent:'emerald'}},$$:selector=>selector.includes('theme')?theme:accent};
 vm.runInNewContext(slice(app,'  function syncSettingsChoiceButtons(','  let settingsSaveQueue'),c);
 c.syncSettingsChoiceButtons();
 assert.deepEqual(theme.map(x=>[x.active,x.pressed]),[[false,'false'],[true,'true']]);
 assert.deepEqual(accent.map(x=>[x.active,x.pressed]),[[false,'false'],[true,'true']]);
});
