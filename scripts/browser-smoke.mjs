// Real browser, synthetic API. No credentials, real users, or external network.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const root=fileURLToPath(new URL('../',import.meta.url));
const staticFiles=new Set(['index.html','styles.css','icons.js','fcm-bridge.js','homework-date.js','message-grouping.js','app.js','sw.js','manifest.webmanifest','icons/icon.svg','vendor/supabase-js-2.121.0.js']);
const mime={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',svg:'image/svg+xml',webmanifest:'application/manifest+json'};
const pairUsers={
  alice:{id:'synthetic-alice',username:'alice',displayName:'Алиса Тест',role:'student',classId:1,className:'7Б',avatarColor:'#2AABEE',isOnline:true,canSeeLastSeen:true},
  bob:{id:'synthetic-bob',username:'bob',displayName:'Борис Тест',role:'student',classId:1,className:'7Б',avatarColor:'#805ad5',isOnline:true,canSeeLastSeen:true},
};
const pairMessages=[{id:1,chatId:1,senderId:pairUsers.bob.id,sender:pairUsers.bob,content:'Начало парной переписки',msgType:'text',createdAt:Date.now(),reactions:[],deleted:false,pending:false}];
const pairReads={alice:0,bob:0};
let pairNext=2;
const pairTrace=[];
async function handlePair(req,res,url){
  const actor=url.searchParams.get('actor'), user=pairUsers[actor];
  const send=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  if(!user)return send({error:'Unknown fixture actor'},403);
  const peer=actor==='alice'?'bob':'alice';
  const expose=m=>({...m,isRead:m.senderId===user.id&&pairReads[peer]>=m.id});
  const route=url.pathname.slice('/__fixture_pair'.length);
  let body={};
  if(req.method==='POST'){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>10000)return send({error:'Fixture body limit'},413);}body=JSON.parse(raw||'{}');}
  if(route==='/chats')return send({chats:[{id:1,title:'Общий чат',type:'class',classId:1,canPost:true,canPin:true,memberCount:2,avatarColor:'#2AABEE',unreadCount:pairMessages.filter(m=>m.senderId!==user.id&&m.id>pairReads[actor]).length,updatedAt:pairMessages.at(-1).createdAt,lastMessage:expose(pairMessages.at(-1))}]});
  if(route==='/chats/1/read'&&req.method==='POST'){
    const id=Number(body.messageId);
    if(pairMessages.some(m=>m.id===id)){pairReads[actor]=Math.max(pairReads[actor],id);pairTrace.push({actor,op:'read',id});}
    return send({ok:true});
  }
  if(route==='/chats/1/messages'){
    if(req.method==='POST'){
      const content=String(body.content||'').trim();
      if(!content)return send({error:'Empty message'},400);
      const item={id:pairNext++,chatId:1,senderId:user.id,sender:user,content,msgType:'text',createdAt:Date.now(),reactions:[],deleted:false,pending:false};
      const reply=pairMessages.find(m=>m.id===body.replyToId);
      if(reply)item.replyTo={id:reply.id,senderName:reply.sender.displayName,content:reply.content,msgType:reply.msgType};
      pairMessages.push(item);pairTrace.push({actor,op:'send',id:item.id});
      await sleep(60);return send({message:expose(item)},201);
    }
    const limit=Math.max(1,Math.min(100,Number(url.searchParams.get('limit'))||40));
    let rows=pairMessages.slice();
    if(url.searchParams.has('after')){
      const after=Number(url.searchParams.get('after'));
      const page=rows.filter(m=>m.id>after).slice(0,limit).map(expose);
      pairTrace.push({actor,op:'after',after,ids:page.map(m=>m.id)});
      return send({messages:page,hasMore:false});
    }
    if(url.searchParams.has('before'))rows=rows.filter(m=>m.id<Number(url.searchParams.get('before')));
    if(url.searchParams.has('q'))rows=rows.filter(m=>m.content.includes(url.searchParams.get('q')));
    return send({messages:rows.slice(-limit).map(expose),hasMore:rows.length>limit&&!url.searchParams.has('q')});
  }
  return send({error:'Unknown pair route'},404);
}
const fixture = [
  '(() => {',
  'const alice={id:"synthetic-alice",email:"alice@example.invalid",username:"alice",displayName:"Алиса Тест",role:"student",classId:1,className:"7Б",avatarColor:"#2AABEE",isOnline:true};',
  'const bob={id:"synthetic-bob",username:"bob",displayName:"Борис Тест",role:"student",classId:1,className:"7Б",avatarColor:"#805ad5",isOnline:true,canSeeLastSeen:true};',
  'const pair=new URLSearchParams(location.search).get("pair");',
  'const isBob=pair==="bob"||new URLSearchParams(location.search).get("widgetAccount")==="bob";const user=isBob?bob:alice, peer=isBob?alice:bob;',
  'const classes=[{id:1,name:"7Б"}];',
  'let settings={theme:"dark",accent:"blue",wallpaper:"tg-dots",fontSize:15,bubbleRadius:18,bubbleStyle:"classic",animationsEnabled:false,largeEmojis:true,compactMode:false,sendOnEnter:true,soundEnabled:false,desktopNotifications:false,hideNotifPreview:true,showLastSeen:"all",showTyping:true,allowDm:"all",allowGroupAdd:"class_friends",allowFriendRequests:"all",showReadReceipts:true,hasAppLockPin:new URLSearchParams(location.search).has("pin")};',
  'let chats=[{id:1,title:"Общий чат",type:"class",classId:1,canPost:true,canPin:true,memberCount:2,avatarColor:"#2AABEE",unreadCount:0,updatedAt:Date.now(),lastMessage:{id:1,content:"Тестовое сообщение",senderId:peer.id,createdAt:Date.now()}},{id:2,title:"Борис Тест",type:"dm",canPost:true,canPin:true,memberCount:2,otherUser:peer,unreadCount:2,updatedAt:Date.now()-1000}];',
  'function message(id,content,sender=peer,chatId=1){return {id,chatId,senderId:sender.id,sender,content,msgType:"text",createdAt:Date.now(),reactions:[],isRead:false,deleted:false,pending:false};}',
  'const stress=new URLSearchParams(location.search).has("stress");',
  'let messages=stress?Array.from({length:125},(_,i)=>message(i+1,"История "+(i+1),i%2?user:peer)): [message(1,"Тестовое сообщение")], next=stress?126:2;',
  'let listener=null, plans=[], reactionGate=null, releaseReaction=null, uploadGate=null, releaseUpload=null, uploads=new Map(), operations=new Map(), uploadSeq=0, stats={operationIds:[],posts:0,reads:[],after:[],before:[],latest:[],reactions:0,edits:0,deletes:0,uploads:[],attachments:[],downloads:[]};',
  'function deliver(item){listener?.("message:new",{chatId:item.chatId,message:structuredClone(item)});}',
  'window.__fixture={stats,holdUpload:()=>{uploadGate=new Promise(r=>releaseUpload=r);},releaseUpload:()=>{releaseUpload?.();uploadGate=null;releaseUpload=null;},holdReaction:()=>{reactionGate=new Promise(r=>releaseReaction=r);},releaseReaction:()=>{releaseReaction?.();reactionGate=null;releaseReaction=null;},plan:(...items)=>plans.push(...items),append:(count)=>{const added=Array.from({length:count},(_,i)=>message(next++,"Пропущенное "+(i+1)));messages.push(...added);deliver(added.at(-1));return added.map(x=>x.id);},emit:id=>{const m=messages.find(x=>x.id===id);if(m)deliver(m);},removeChat:id=>{chats=chats.filter(x=>x.id!==id);},offline:value=>{Object.defineProperty(navigator,"onLine",{configurable:true,get:()=>!value});window.dispatchEvent(new Event(value?"offline":"online"));}};',
  'const native=window.fetch.bind(window);',
  'const pairChannel=pair?new BroadcastChannel("mb-fixture-pair"):null;',
  'let dropRealtime=false;',
  'window.__fixture.actor=user.id;window.__fixture.dropRealtime=value=>{dropRealtime=value;};window.__fixture.remoteSetting=patch=>{settings={...settings,...patch};};',
  'if(pairChannel)pairChannel.onmessage=event=>{if(!dropRealtime&&event.data?.message)deliver(event.data.message);};',
  'async function pairRequest(url,opts,method){const target=new URL("/__fixture_pair"+url.pathname.slice(4),location.origin);target.search=url.search;target.searchParams.set("actor",pair);const response=await native(target.href,opts);if(method==="POST"&&url.pathname.endsWith("/messages")&&response.ok){const data=await response.clone().json();pairChannel.postMessage({message:data.message});}return response;}',

  'window.__cloudConnectRealtime=async(onEvent,onBanner)=>{listener=onEvent;window.__fixture.setRealtimeHealth=healthy=>onBanner(!healthy);onBanner(false);};',
  'window.__cloudDisconnectRealtime=async()=>{listener=null;};',
  'window.__cloudSendActivity=()=>{};',
  'window.fetch=async (input,opts={})=>{',
  ' const url=new URL(typeof input==="string"?input:input.url,location.origin);',
  ' if(url.origin!==location.origin)throw Error("External network blocked by smoke fixture");',
  ' if(!url.pathname.startsWith("/api/"))return native(input,opts);',
  ' const path=url.pathname, method=opts.method||"GET", body=typeof opts.body==="string"?JSON.parse(opts.body):{};',
  ' const out=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});',
  ' if(path==="/api/config")return out({classes,defaultClass:"7Б",defaultClassId:1});',
  ' if(path==="/api/auth/me")return out({user,classes,defaultClass:"7Б",settings,blockedIds:[]});',
  ' if(pair&&(path==="/api/chats"||path==="/api/chats/1/messages"||path==="/api/chats/1/read"))return pairRequest(url,opts,method);',
  ' if(path==="/api/chats")return out({chats});',
  ' if(path==="/api/users")return out({users:[user,peer]});',
  ' if(path==="/api/friends")return out({friends:[],incoming:[],outgoing:[]});',
  ' if(path==="/api/schedule")return out({items:[]});',
  ' if(path==="/api/homework")return out({items:[{id:1,subject:"Математика",title:"Решить пример",dueDate:"2027-01-10",completed:false,priority:"normal",description:"Синтетическое задание"}]});',
  ' if(path==="/api/settings/verify-pin")return out({valid:body.pin==="1234"});',
  ' if(path==="/api/privacy/blocked")return out({blocked:[]});',
  ' if(path==="/api/auth/sessions")return out({sessions:[],complete:false});',
  ' if(path==="/api/settings"&&method==="PATCH"){(stats.settingPatches||=[]).push(Object.keys(body).sort());if(window.__fixture.rejectSettingsOnce){window.__fixture.rejectSettingsOnce=false;return out({error:"Синтетический отказ настройки"},403);}const {appLockPin,removeAppLockPin,...ordinary}=body;settings={...settings,...ordinary};if(appLockPin)settings.hasAppLockPin=true;if(removeAppLockPin)settings.hasAppLockPin=false;return out({settings});}',
  ' if(/^\\/api\\/chats\\/\\d+\\/members$/.test(path))return out({members:[user,peer]});',
  ' if(/^\\/api\\/chats\\/\\d+\\/read$/.test(path)){stats.reads.push({chatId:Number(path.split("/")[3]),messageId:body.messageId});return out({ok:true});}',
  ' if(/^\\/api\\/chats\\/\\d+\\/upload$/.test(path)&&method==="POST"){const chatId=Number(path.split("/")[3]),file=opts.body.get("file"),id="fixture-file-"+(++uploadSeq);const attachment={id,name:file.name,mimeType:file.type||"application/octet-stream",size:file.size,url:location.origin+"/icons/icon.svg"};uploads.set(id,{attachment,chatId});stats.uploads.push({chatId,name:file.name});if(uploadGate)await uploadGate;return out({attachment},201);}',
  ' if(/^\\/api\\/chats\\/\\d+\\/messages$/.test(path)){',
  '  const id=Number(path.split("/")[3]);',
  '  if(method==="POST"){stats.posts++;stats.operationIds.push(body.operationId);const plan=plans.shift()||{};const scopedKey=String(id)+":"+body.operationId;if(window.MESSENGER_B_CONFIG.IDEMPOTENT_TEXT_SEND&&body.operationId&&operations.has(scopedKey)){return out({message:operations.get(scopedKey)},201);}if(plan.fail){await new Promise(r=>setTimeout(r,plan.delay||0));return out({error:"Синтетический отказ сети"},503);}const item=message(next++,body.content,user,id);if(body.attachmentId){const up=uploads.get(body.attachmentId);if(!up||up.chatId!==id)return out({error:"Invalid attachment"},400);uploads.delete(body.attachmentId);item.attachment=up.attachment;item.msgType=body.msgType||"file";item.voiceDuration=body.voiceDuration;stats.attachments.push({chatId:id,name:up.attachment.name,content:body.content,replyToId:body.replyToId});}if(body.replyToId){const reply=messages.find(x=>x.id===body.replyToId);if(reply)item.replyTo={id:reply.id,senderName:reply.sender.displayName,content:reply.content,msgType:reply.msgType};}messages.push(item);if(window.MESSENGER_B_CONFIG.IDEMPOTENT_TEXT_SEND&&body.operationId)operations.set(scopedKey,item);if(plan.emit)deliver(item);await new Promise(r=>setTimeout(r,plan.delay||0));if(plan.lostAck)return out({error:"Lost acknowledgement"},503);return out({message:item},201);}',
  '  const limit=Number(url.searchParams.get("limit"))||40;let rows=messages.filter(m=>m.chatId===id).sort((a,b)=>a.id-b.id);',
  '  if(url.searchParams.has("after")){const after=Number(url.searchParams.get("after"));stats.after.push(after);rows=rows.filter(m=>m.id>after);return out({messages:rows.slice(0,limit),hasMore:false});}',
  '  if(!url.searchParams.has("before")&&!url.searchParams.has("q")&&!url.searchParams.has("after"))stats.latest.push(id);',
  '  if(url.searchParams.has("before")){const before=Number(url.searchParams.get("before"));stats.before.push(before);rows=rows.filter(m=>m.id<before);}',
  '  if(url.searchParams.has("q"))rows=rows.filter(m=>m.content.includes(url.searchParams.get("q")));',
  '  return out({messages:rows.slice(-limit),hasMore:!url.searchParams.has("q")&&rows.length>limit});',
  ' }',
  ' if(/^\\/api\\/messages\\/\\d+\\/attachment$/.test(path)&&method==="GET"){const id=Number(path.split("/")[3]),item=messages.find(m=>m.id===id);if(!item?.attachment||item.deleted)return out({error:"Not found"},404);stats.downloads.push(id);return out({url:location.origin+"/icons/icon.svg?fresh=1",name:item.attachment.name});}',
  ' if(/^\\/api\\/messages\\/\\d+\\/reactions$/.test(path)&&method==="POST"){stats.reactions++;const id=Number(path.split("/")[3]),item=messages.find(m=>m.id===id);if(!item)return out({error:"Not found"},404);const index=item.reactions.findIndex(r=>r.emoji===body.emoji);if(index>=0)item.reactions.splice(index,1);else item.reactions.push({emoji:body.emoji,count:1,reactedByMe:true});if(reactionGate)await reactionGate;listener?.("message:reaction",{chatId:item.chatId,messageId:item.id,reactions:structuredClone(item.reactions)});return out({ok:true});}',
  ' if(/^\\/api\\/messages\\/\\d+$/.test(path)){const item=messages.find(m=>m.id===Number(path.split("/")[3]));if(!item)return out({error:"Not found"},404);if(method==="PATCH"){stats.edits++;item.content=body.content;item.editedAt=Date.now();listener?.("message:updated",{chatId:item.chatId,message:structuredClone(item)});return out({message:item});}if(method==="DELETE"){stats.deletes++;item.content="";item.deleted=true;listener?.("message:deleted",{chatId:item.chatId,messageId:item.id});return out({ok:true});}}',
  ' if(path.startsWith("/api/push/"))return out({enabled:false,subscriptions:0});',
  ' return out({error:"Fixture route not implemented: "+path},404);',
  '};})();',
].join('\n');

const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname.startsWith('/__fixture_pair/'))return await handlePair(req,res,url);
    const path=url.pathname==='/'?'index.html':url.pathname.slice(1);
    let data;
    if(path==='config.js')data='window.MESSENGER_B_CONFIG = {};';
    else if(path==='supabase-bridge.js')data=fixture;
    else if(staticFiles.has(path)){
      data=await readFile(join(root,path));
      if(path==='index.html')data=data.toString('utf8').replace(/<script\s+src="https:\/\/[^"]+"[^>]*><\/script>/g,'');
    }else{res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Type':mime[path.split('.').pop()]||'application/octet-stream','Cache-Control':'no-store'});
    res.end(data);
  }catch{res.writeHead(500);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const temp=await mkdtemp(join(tmpdir(),'mb-chrome-'));
let chrome,ws,ws2;
const exceptions=[], bootDiagnostics=[];
async function until(fn,label,ms=12000){
  const end=Date.now()+ms; let last;
  while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(error){last=error;}await sleep(100);}
  throw Error('Timed out: '+label+(last?'; '+last.message:''));
}
try{
  chrome=spawn(process.env.CHROME_BIN||'google-chrome',[
    '--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu',
    '--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-sync','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0','--user-data-dir='+temp,'--window-size=1280,900','about:blank'
  ],{stdio:['ignore','ignore','pipe']});
  let chromeError,chromeStderr='';
  chrome.on('error',error=>{chromeError=error;});
  chrome.stderr.on('data',chunk=>{chromeStderr=(chromeStderr+chunk.toString()).slice(-4000);});
  const port=await until(async()=>{
    if(chromeError)throw chromeError;
    if(chrome.exitCode!==null)throw Error('Chrome exited '+chrome.exitCode+' '+chromeStderr);
    return (await readFile(join(temp,'DevToolsActivePort'),'utf8')).split('\n')[0];
  },'Chrome DevTools port',30000).catch(error=>{throw Error(error.message+'\n'+chromeStderr);});
  const tab=await until(async()=>(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page'),'Chrome tab');
  ws=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  let seq=0;const pending=new Map();
  ws.addEventListener('message',event=>{
    const data=JSON.parse(event.data);
    if(data.method==='Runtime.exceptionThrown')exceptions.push(data.params.exceptionDetails.exception?.description||data.params.exceptionDetails.text);
    if(data.method==='Runtime.consoleAPICalled'&&['warning','error'].includes(data.params.type))bootDiagnostics.push(data.params.args.map(a=>a.value||a.description||'').join(' '));
    if(data.id&&pending.has(data.id)){
      const {resolve,reject}=pending.get(data.id);pending.delete(data.id);
      if(data.error)reject(Error(data.error.message));else resolve(data.result);
    }
  });
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));
  });
  await call('Runtime.enable');await call('Page.enable');
  await call('Page.bringToFront');
  await call('Emulation.setFocusEmulationEnabled',{enabled:true});
  const ev=async expression=>{
    const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
    return result.result.value;
  };
  const wait=(expression,label)=>until(()=>ev(expression),label);
  const check=async(expression,label)=>{assert.equal(await ev(expression),true,label);console.log('BROWSER_PASS '+label);};
  const click=selector=>ev('document.querySelector('+JSON.stringify(selector)+').click();true');
  const fill=(selector,value)=>ev('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');el.value='+JSON.stringify(value)+';el.dispatchEvent(new Event("input",{bubbles:true}));return true;})()');
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:origin+'/'});
  try {
    await wait('document.querySelector("#app-shell")&&!document.querySelector("#app-shell").classList.contains("hidden")&&document.querySelectorAll(".chat-item").length===2','desktop boot and chat list');
  } catch (error) {
    console.error('Desktop boot diagnostics',JSON.stringify({exceptions,bootDiagnostics,state:await ev('JSON.stringify({actor:window.__fixture?.actor,app:document.querySelector("#app-shell")?.className,auth:document.querySelector("#auth-view")?.className,chats:document.querySelectorAll(".chat-item").length,config:!!window.MESSENGER_B_CONFIG})').catch(()=>null)}));
    throw error;
  }
  await check('typeof window.supabase?.createClient==="function"','pinned Supabase SDK loads locally without external network');
  await wait('document.querySelector("#messages-list").textContent.includes("Тестовое сообщение")','desktop message history');
  await check('!document.querySelector("[data-section=alce],#section-alce")&&document.querySelector(".chat-item").tagName==="BUTTON"','desktop navigation without retired module');
  await ev('localStorage.setItem("mb_grades","[2]");localStorage.setItem("mb_quick_notes","legacy fixture");true');
  await click('.rail-btn[data-section=widgets]');
  await click('.grade-btn[data-grade="5"]');
  await fill('#quick-notes-area','Alice private fixture');
  await check('localStorage.getItem("mb_grades:synthetic-alice")==="[5]"&&localStorage.getItem("mb_quick_notes:synthetic-alice")==="Alice private fixture"&&document.querySelector("[data-rm-grade]").tagName==="BUTTON"','account-scoped widgets and accessible grade removal');
  await call('Page.navigate',{url:origin+'/?widgetAccount=bob'});
  await wait('window.__fixture?.actor==="synthetic-bob"&&document.querySelectorAll(".chat-item").length===2&&!document.querySelector("#app-shell").classList.contains("hidden")','second widget account boot');
  await click('.rail-btn[data-section=widgets]');
  await check('document.querySelector("#quick-notes-area").value===""&&document.querySelectorAll("[data-rm-grade]").length===0','second account cannot read first account or legacy widgets');
  await fill('#quick-notes-area','Bob private fixture');
  await click('.grade-btn[data-grade="4"]');
  await call('Page.navigate',{url:origin+'/'});
  await wait('window.__fixture?.actor==="synthetic-alice"&&document.querySelector("#messages-list").textContent.includes("Тестовое сообщение")&&!document.querySelector("#app-shell").classList.contains("hidden")','first widget account returns');
  await click('.rail-btn[data-section=widgets]');
  await check('document.querySelector("#quick-notes-area").value==="Alice private fixture"&&document.querySelector("[data-rm-grade]").textContent==="5"&&localStorage.getItem("mb_grades:synthetic-bob")==="[4]"&&localStorage.getItem("mb_quick_notes")==="legacy fixture"','widgets restored without touching legacy data');
  await click('[data-rm-grade="0"]');
  await check('document.activeElement.id==="grade-clear"&&localStorage.getItem("mb_grades:synthetic-alice")==="[]"','grade deletion preserves keyboard focus');
  await click('.rail-btn[data-section=chats]');
  await wait('document.querySelector("#messages-list").textContent.includes("Тестовое сообщение")','chat after widgets');
  await wait('window.__fixture.stats.after.length>0&&typeof window.__fixture.setRealtimeHealth==="function"','incremental polling initialized');
  await ev('window.__fixture.pollBaseline=window.__fixture.stats.after.length;true');
  await sleep(2200);
  await check('window.__fixture.stats.after.length-window.__fixture.pollBaseline<=1','healthy Realtime reduces incremental polling');
  await ev('window.__fixture.pollBaseline=window.__fixture.stats.after.length;window.__fixture.setRealtimeHealth(false);true');
  await until(()=>ev('window.__fixture.stats.after.length-window.__fixture.pollBaseline>=2'),'failed Realtime restores fast polling',3500);
  await ev('window.__fixture.setRealtimeHealth(true);true');
  // Use real CDP input and an active emulated tab, not a document-only
  // synthetic key event. Confirm ordinary focus works before shortcut testing.
  await ev('document.querySelector("#chat-search-input").focus();true');
  await wait('document.activeElement.id==="chat-search-input"','direct search focus');
  await ev('document.querySelector("#message-input").focus();true');
  await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'k',code:'KeyK',modifiers:2,windowsVirtualKeyCode:75,nativeVirtualKeyCode:75});
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'k',code:'KeyK',modifiers:2,windowsVirtualKeyCode:75,nativeVirtualKeyCode:75});
  try {
    await wait('document.activeElement.id==="chat-search-input"','keyboard chat search shortcut');
  } catch (error) {
    console.error('Shortcut diagnostics',await ev('JSON.stringify({active:document.activeElement.id,width:innerWidth,focused:document.hasFocus(),visibility:document.visibilityState,sidebar:getComputedStyle(document.querySelector("#chat-sidebar")).display,section:document.querySelector("#section-chats").className,app:document.querySelector("#app-shell").className})'));
    throw error;
  }
  await check('document.activeElement.id==="chat-search-input"','keyboard chat search shortcut');
  await fill('#chat-search-input','Борис');
  await check('document.querySelectorAll(".chat-item").length===1&&!document.querySelector("#chat-search-clear").classList.contains("hidden")','chat search filter');
  await click('#chat-search-clear');
  await check('document.querySelectorAll(".chat-item").length===2&&document.activeElement.id==="chat-search-input"','clear search');
  await fill('#message-input','Проверка отправки');
  await click('#btn-send-msg');
  await wait('document.querySelector("#messages-list").textContent.includes("Проверка отправки")&&document.querySelector("#message-input").value===""','optimistic send');
  await sleep(200);
  await check('JSON.parse(localStorage.getItem("mb_drafts:synthetic-alice")||"{}")["1"]===undefined','sent draft removed for account');
  await click('#btn-chat-search');await fill('#in-chat-search-input','Тестовое');await click('#in-chat-search-go');
  await wait('document.querySelector("#messages-list").textContent.includes("Тестовое сообщение")&&!document.querySelector("#messages-list").textContent.includes("Проверка отправки")','message search');
  await click('#in-chat-search-close');
  await wait('document.querySelector("#messages-list").textContent.includes("Проверка отправки")','restore message history');
  await click('#btn-new-chat');
  await wait('!document.querySelector("#modal-overlay").classList.contains("hidden")','open chat dialog');
  await check('document.querySelector("#modal-card").getAttribute("role")==="dialog"&&document.querySelector("#app-shell").inert&&document.activeElement.id==="modal-close"','dialog focus and isolation');
  await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,nativeVirtualKeyCode:27});
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,nativeVirtualKeyCode:27});
  await wait('document.querySelector("#modal-overlay").classList.contains("hidden")&&!document.querySelector("#app-shell").inert','escape closes dialog');
  await click('.rail-btn[data-section=homework]');
  await check('document.querySelector("#section-homework").classList.contains("active")&&document.querySelector("#homework-list").textContent.includes("Решить пример")','homework navigation');
  await click('.rail-btn[data-section=schedule]');
  await check('document.querySelector("#section-schedule").classList.contains("active")','schedule navigation');
  await click('.rail-btn[data-section=settings]');
  await fill('#prof-display-name','Несохранённое имя');
  await ev('window.__fixture.remoteSetting({showLastSeen:"nobody"});true');
  await click('#quick-theme-btn');
  await wait('document.documentElement.dataset.theme==="light"&&document.querySelector("#settings-save-status").textContent==="Настройки сохранены"','theme switch');
  await check('document.documentElement.dataset.theme==="light"','light theme');
  await check('JSON.stringify(window.__fixture.stats.settingPatches.at(-1))===JSON.stringify(["theme"])&&document.querySelector("#priv-last-seen").value==="nobody"','narrow settings PATCH preserves remote privacy preference');
  await check('document.querySelector("#prof-display-name").value==="Несохранённое имя"','settings acknowledgement preserves unsaved profile form');
  await click('[data-settings-tab=privacy]');
  await ev('window.__fixture.rejectSettingsOnce=true;true');
  await fill('#priv-pin-input','1234');
  await click('#btn-set-pin');
  await wait('document.querySelector("#settings-save-status").textContent==="Не удалось подтвердить сохранение"&&!document.querySelector("#btn-set-pin").disabled','PIN save rejected');
  await check('sessionStorage.getItem("mb_pin_unlocked")===null&&document.querySelector("#priv-pin-input").value==="1234"&&document.querySelector("#btn-remove-pin").classList.contains("hidden")','failed PIN save is not acknowledged');
  await click('#btn-set-pin');
  await wait('sessionStorage.getItem("mb_pin_unlocked")==="synthetic-alice"&&!document.querySelector("#btn-set-pin").disabled','PIN save confirmed');
  await check('document.querySelector("#priv-pin-input").value===""&&!document.querySelector("#btn-remove-pin").classList.contains("hidden")','confirmed PIN changes visible state');
  await click('#btn-remove-pin');
  await wait('sessionStorage.getItem("mb_pin_unlocked")===null&&document.querySelector("#btn-remove-pin").classList.contains("hidden")','PIN removal confirmed');
  const palette=await ev('(()=>{const root=document.documentElement,oldTheme=root.dataset.theme,oldAccent=root.dataset.accent,rows=[];for(const theme of ["dark","light"]){root.dataset.theme=theme;for(const accent of ["blue","emerald","violet","indigo","pink","coral","amber","teal"]){root.dataset.accent=accent;const css=getComputedStyle(root);rows.push({theme,accent,bg:css.getPropertyValue("--accent").trim(),fg:css.getPropertyValue("--on-accent").trim(),hoverBg:css.getPropertyValue("--accent-hover").trim(),hoverFg:css.getPropertyValue("--on-accent-hover").trim()});}}root.dataset.theme=oldTheme;root.dataset.accent=oldAccent;return rows;})()');
  function luminance(hex){let h=hex.slice(1);if(h.length===3)h=h.split('').map(c=>c+c).join('');assert.equal(h.length,6);const c=h.match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2];}
  function contrast(a,b){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
  let minRatio=Infinity;
  for(const p of palette)for(const ratio of [contrast(p.bg,p.fg),contrast(p.hoverBg,p.hoverFg)]){minRatio=Math.min(minRatio,ratio);assert.ok(ratio>=4.5,p.theme+' '+p.accent+' contrast '+ratio);}
  console.log('BROWSER_PASS primary accent contrast '+palette.length*2+' combinations; minimum '+minRatio.toFixed(2)+':1');
  const gradeColors=await ev('Array.from(document.querySelectorAll(".grade-btn"),el=>{const s=getComputedStyle(el);const hex=v=>"#"+v.match(/\\d+/g).slice(0,3).map(n=>Number(n).toString(16).padStart(2,"0")).join("");return {bg:hex(s.backgroundColor),fg:hex(s.color)};})');
  assert.equal(gradeColors.length,4);
  for(const p of gradeColors)assert.ok(contrast(p.bg,p.fg)>=4.5,'grade contrast '+p.bg);
  console.log('BROWSER_PASS grade button contrast');
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await call('Page.navigate',{url:origin+'/?mobile=1'});
  await wait('document.querySelectorAll(".chat-item").length===2&&!document.querySelector("#app-shell").classList.contains("hidden")','mobile boot');
  await check('getComputedStyle(document.querySelector(".mobile-nav")).display!=="none"&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1','mobile navigation fits viewport');
  await click('.chat-item[data-chat-id="1"]');
  await wait('document.querySelector("#app-shell").classList.contains("in-mobile-chat")&&document.querySelector("#messages-list").textContent.includes("Тестовое сообщение")','mobile chat open');
  await click('#mobile-back-btn');
  await wait('!document.querySelector("#app-shell").classList.contains("in-mobile-chat")','mobile back navigation');
  await ev('window.__pollCounts=[window.__fixture.stats.after.length,window.__fixture.stats.latest.length];true');
  await sleep(4200);
  await check('window.__fixture.stats.after.length===window.__pollCounts[0]&&window.__fixture.stats.latest.length===window.__pollCounts[1]','closed mobile conversation makes no incremental or latest-page history requests');
  await click('.chat-item[data-chat-id="1"]');
  await wait('window.__fixture.stats.latest.length>window.__pollCounts[1]','opening mobile chat resumes history fetch');
  await check('document.querySelector("#app-shell").classList.contains("in-mobile-chat")','mobile chat resumes after polling suspension');
  await call('Page.navigate',{url:origin+'/?pin=1'});
  await wait('document.querySelector("#pin-lock-screen")&&!document.querySelector("#pin-lock-screen").classList.contains("hidden")','PIN lock screen');
  await check('document.querySelector("#quick-notes-area").value===""&&document.querySelectorAll("[data-rm-grade]").length===0','locked page does not hydrate private widgets');
  await fill('#pin-unlock-input','1234');
  await click('#pin-unlock-form button[type=submit]');
  await wait('!document.querySelector("#app-shell").classList.contains("hidden")&&document.querySelectorAll(".chat-item").length===2','PIN unlock');
  await check('sessionStorage.getItem("mb_pin_unlocked")==="synthetic-alice"','PIN scoped to account');
  await check('document.querySelector("#quick-notes-area").value==="Alice private fixture"','unlock restores own private widget');
  // Real browser stress journey. The second participant and the network are simulated.
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:origin+'/?stress=1'});
  await wait('document.querySelectorAll(".msg-row").length===40','initial history page');
  await check('document.querySelector(".msg-row").dataset.msgId==="86"&&document.querySelector(".msg-row:last-child").dataset.msgId==="125"','initial 40 of 125 messages');
  await ev('window.__row125=document.querySelector("[data-msg-id=\\\"125\\\"]");true');
  await click('#btn-load-older');
  await wait('document.querySelectorAll(".msg-row").length>=80','older page');
  await check('document.querySelector(".msg-row").dataset.msgId==="46"&&window.__row125===document.querySelector("[data-msg-id=\\\"125\\\"]")','pagination preserves existing DOM node');
  await click('#btn-load-older');
  await wait('document.querySelectorAll(".msg-row").length>=120','second older page');
  await click('#btn-load-older');
  await wait('document.querySelectorAll(".msg-row").length===125','all history pages');
  await check('Array.from(document.querySelectorAll(".msg-row"),n=>Number(n.dataset.msgId)).every((id,i)=>id===i+1)','125 unique ordered history messages');
  await ev('document.querySelector("#messages-scroll").scrollTop=200;true');
  await sleep(100);
  await ev('window.__stableRow=document.querySelector("[data-msg-id=\\\"80\\\"]");window.__fixture.append(75);true');
  await wait('document.querySelectorAll(".msg-row").length===200','recover 75 messages after missed events');
  await check('Array.from(document.querySelectorAll(".msg-row"),n=>Number(n.dataset.msgId)).every((id,i)=>id===i+1)','75 missed messages recovered without gaps');
  await check('window.__stableRow===document.querySelector("[data-msg-id=\\\"80\\\"]")','unrelated row retained during burst');
  await check('document.querySelector("#messages-scroll").scrollTop<document.querySelector("#messages-scroll").scrollHeight-document.querySelector("#messages-scroll").clientHeight-140','burst does not jump to bottom while reading history');
  await check('document.querySelector("#new-below-badge").textContent==="75"&&!document.querySelector("#new-below-badge").classList.contains("hidden")','new message count while reading history');
  await click('#btn-scroll-bottom');
  await wait('document.querySelector("#new-below-badge").classList.contains("hidden")','new message count clears at bottom');
  await ev('window.__fixture.emit(126);window.__fixture.emit(200);true');
  await check('document.querySelectorAll(".msg-row").length===200','duplicate and late events do not duplicate rows');
  await ev('window.__fixture.plan({delay:450,emit:true},{delay:40,emit:true});true');
  await fill('#message-input','Два одинаковых');
  await click('#btn-send-msg');
  await fill('#message-input','Два одинаковых');
  await click('#btn-send-msg');
  await wait('document.querySelectorAll(".msg-row.pending").length===0&&Array.from(document.querySelectorAll(".msg-text")).filter(n=>n.textContent==="Два одинаковых").length===2','two identical sends with reversed acknowledgements');
  await check('document.querySelectorAll(".msg-row").length===202','exact acknowledgement of two identical messages');
  await click('[data-quick-reply="200"]');
  await check('!document.querySelector("#composer-context-bar").classList.contains("hidden")','reply context opens');
  await fill('#message-input','Ответ на сообщение');await click('#btn-send-msg');
  await wait('document.querySelector("[data-msg-id=\\"203\\"] .msg-reply-box")','reply persisted in server response');
  await check('document.querySelector("[data-msg-id=\\"203\\"] .msg-reply-text").textContent.includes("Пропущенное 75")','reply references correct original');
  await fill('#message-input','Черновик перед правкой');
  await click('[data-open-ctx="203"]');await click('[data-ctx-act="edit"]');
  await check('document.querySelector("#message-input").value==="Ответ на сообщение"','edit composer opens with original');
  await fill('#message-input','Исправленный ответ');await click('#btn-send-msg');
  await wait('document.querySelector("[data-msg-id=\\"203\\"] .msg-text").textContent==="Исправленный ответ"&&window.__fixture.stats.edits===1','edited message confirmed');
  await check('document.querySelector("#message-input").value==="Черновик перед правкой"','editing restores unrelated draft');
  await ev('window.__fixture.holdReaction();true');
  await click('[data-open-ctx="200"]');
  await ev('document.querySelector("[data-ctx-react]").click();true');
  await wait('document.querySelector("[data-react-msg=\\"200\\"]")','reaction appears');
  await ev('document.querySelector("[data-react-msg=\\"200\\"]").click();true');
  await check('window.__fixture.stats.reactions===1&&Boolean(document.querySelector("[data-react-msg=\\"200\\"]"))','rapid second reaction does not race first write');
  await ev('window.__fixture.releaseReaction();true');
  await sleep(100);
  await click('[data-react-msg="200"]');
  await wait('window.__fixture.stats.reactions===2&&!document.querySelector("[data-react-msg=\\"200\\"]")','reaction removed');
  await click('[data-open-ctx="203"]');await click('[data-ctx-act="delete"]');
  await wait('document.querySelector("[data-msg-id=\\"203\\"] .msg-bubble").classList.contains("deleted")&&window.__fixture.stats.deletes===1','delete reflected in history');
  await check('!document.querySelector("[data-msg-id=\\"203\\"] .msg-reply-box")','deleted message removes reply and content');
  await ev('window.__fixture.plan({delay:300,fail:true});true');
  await fill('#message-input','Неотправленный текст');
  await click('#btn-send-msg');
  await fill('#message-input','Новый черновик');
  await wait('document.querySelector("#message-input").value.includes("Неотправленный текст")&&document.querySelector("#message-input").value.includes("Новый черновик")','failed send restores text without overwriting newer draft');
  await check('document.querySelectorAll(".msg-row.pending").length===0','failed send leaves no ghost pending row');
  await ev('window.MESSENGER_B_CONFIG.IDEMPOTENT_TEXT_SEND=true;window.__fixture.plan({lostAck:true,emit:true});true');
  await fill('#message-input','Потерянное подтверждение');
  await click('#btn-send-msg');
  await wait('Boolean(document.querySelector("[data-retry-send]"))','uncertain operation can be retried');
  await fill('#message-input','Независимый черновик');
  await check('document.querySelectorAll(".send-unconfirmed").length===1&&document.querySelector("#message-input").value==="Независимый черновик"','uncertain send remains separate from composer draft');
  await click('.chat-item[data-chat-id="2"]');
  await click('.chat-item[data-chat-id="1"]');
  await wait('Boolean(document.querySelector("[data-retry-send]"))','retry survives chat switching');
  await click('[data-retry-send]');
  await wait('!document.querySelector(".send-unconfirmed")&&!document.querySelector(".msg-row.pending")','original operation confirmed on manual retry');
  await check('window.__fixture.stats.operationIds.at(-1)===window.__fixture.stats.operationIds.at(-2)&&Array.from(document.querySelectorAll(".msg-text")).filter(n=>n.textContent==="Потерянное подтверждение").length===1','manual retry uses same UUID and one server message');
  await check('document.querySelector("#message-input").value==="Независимый черновик"','successful retry preserves independent draft');
  await ev('window.MESSENGER_B_CONFIG.IDEMPOTENT_TEXT_SEND=false;window.__fixture.offline(true);window.__postsBefore=window.__fixture.stats.posts;true');
  await fill('#message-input','Офлайн черновик');
  await click('#btn-send-msg');
  await check('document.querySelector("#message-input").value==="Офлайн черновик"&&window.__fixture.stats.posts===window.__postsBefore','offline send preserves draft and makes no POST');
  await ev('window.__fixture.offline(false);true');
  await click('.chat-item[data-chat-id="2"]');
  await wait('document.querySelector("#active-chat-title").textContent==="Борис Тест"','switch to second chat');
  await fill('#message-input','Личный черновик');
  await click('.chat-item[data-chat-id="1"]');
  await wait('document.querySelector("#active-chat-title").textContent==="Общий чат"&&document.querySelector("#message-input").value==="Офлайн черновик"','first chat draft restored');
  await click('.chat-item[data-chat-id="2"]');
  await wait('document.querySelector("#message-input").value==="Личный черновик"','second chat draft restored');
  await check('JSON.parse(localStorage.getItem("mb_drafts:synthetic-alice"))["1"]==="Офлайн черновик"','drafts remain isolated by chat');
  await ev('window.__fixture.removeChat(2);true');
  await wait('document.querySelector("#chat-active-container").classList.contains("hidden")&&!document.querySelector(".chat-item[data-chat-id=\\\"2\\\"]")','revoked membership closes active chat');
  await check('document.querySelector("#messages-list").querySelectorAll(".msg-row").length===0&&document.querySelector("#message-input").value===""','revoked chat removed from visible history');
  for(const width of [320,360,390,430,768,820,1024,1440]){
    await call('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<=820});
    await sleep(60);
    await check('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1','no horizontal page overflow at '+width+'px');
  }
  // Media journey: actual File objects, file input change, and delayed local API.
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:origin+'/?media=1'});
  await wait('document.querySelector("#messages-list").textContent.includes("Тестовое сообщение")','media journey ready');
  await fill('#message-input','Подпись к файлам');
  await click('[data-quick-reply="1"]');
  await ev('document.querySelector("#media-upload-input").click=()=>{};window.__fixture.holdUpload();true');
  await click('#btn-attach-media');
  // Simulate file selection without exposing the runner filesystem.
  await ev('(()=>{const dt=new DataTransfer();dt.items.add(new File(["one"],"first.txt",{type:"text/plain"}));dt.items.add(new File(["two"],"second.txt",{type:"text/plain"}));const input=document.querySelector("#media-upload-input");input.files=dt.files;input.dispatchEvent(new Event("change",{bubbles:true}));return true;})()');
  await wait('window.__fixture.stats.uploads.length===1','first attachment upload held');
  await check('!document.querySelector("#attachment-status").classList.contains("hidden")&&document.querySelector("#attachment-status").textContent.includes("1 из 2")&&document.querySelector("#btn-attach-file").disabled','attachment progress and busy control');
  await click('.chat-item[data-chat-id="2"]');
  await fill('#message-input','Независимый черновик второго чата');
  await ev('window.__fixture.releaseUpload();true');
  await wait('window.__fixture.stats.attachments.length===2','both attachment posts completed');
  await check('window.__fixture.stats.attachments.every(x=>x.chatId===1)&&window.__fixture.stats.uploads.every(x=>x.chatId===1)','attachment batch retains original chat after navigation');
  await check('window.__fixture.stats.attachments[0].content==="Подпись к файлам"&&window.__fixture.stats.attachments[0].replyToId===1&&window.__fixture.stats.attachments[1].content===""&&window.__fixture.stats.attachments[1].replyToId===null','first attachment alone carries caption and reply');
  await check('document.querySelector("#message-input").value==="Независимый черновик второго чата"','attachment completion never clears other chat draft');
  await click('.chat-item[data-chat-id="1"]');
  await wait('document.querySelectorAll(".msg-file-card").length===2','attachment cards appear in source conversation');
  await check('document.querySelector("#attachment-status").classList.contains("hidden")&&document.querySelector("#message-input").value===""','attachment progress ends and consumed caption clears');
  await ev('(()=>{window.__downloadLink=null;const old=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download&&this.href.includes("fresh=1")){window.__downloadLink=this.href;return;}return old.call(this);};return true;})()');
  await click('.msg-file-card');
  await wait('window.__downloadLink!==null','attachment fresh URL requested');
  await check('window.__fixture.stats.downloads.length===1&&new URL(window.__downloadLink).searchParams.get("fresh")==="1"&&new URL(window.__downloadLink).searchParams.get("download")==="1"','download reauthorizes by message id and uses newly signed link');
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await sleep(100);
  await check('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1&&Array.from(document.querySelectorAll(".composer-row button:not(.hidden)")).filter(n=>n.getBoundingClientRect().height>0).every(n=>n.getBoundingClientRect().height>=44)','mobile composer controls retain 44px height without overflow');
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  // The actual browser runs the client, while permission/recorder are controlled
  // so cancellation races do not depend on host audio hardware.
  await ev('(()=>{window.__micStops=0;window.__micResolve=null;Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:()=>new Promise(r=>window.__micResolve=r)}});window.MediaRecorder=class{static isTypeSupported(){return true;}constructor(){window.__recorders=(window.__recorders||0)+1;this.state="inactive";}start(){this.state="recording";}stop(){this.state="inactive";this.onstop?.();}};return true;})()');
  await click('#btn-voice-record');
  await wait('typeof window.__micResolve==="function"','microphone permission pending');
  await click('.chat-item[data-chat-id="2"]');
  await ev('window.__micResolve({getTracks:()=>[{stop(){window.__micStops++;}}]});true');
  await wait('window.__micStops===1','late microphone stream released');
  await check('!window.__recorders&&document.querySelector("#voice-recording-bar").classList.contains("hidden")','late permission cannot start recording in another chat');
  await fill('#message-input','');
  await click('#btn-voice-record');
  await ev('window.__micResolve({getTracks:()=>[{stop(){window.__micStops++;}}]});true');
  await wait('window.__recorders===1&&!document.querySelector("#voice-recording-bar").classList.contains("hidden")','voice recorder starts on active chat');
  await click('.rail-btn[data-section=homework]');
  await wait('window.__micStops>=2&&document.querySelector("#voice-recording-bar").classList.contains("hidden")','navigation cancels microphone recording');
  await check('window.__fixture.stats.attachments.length===2','cancelled voice recording sends no attachment');
  // Two actual browser pages with distinct app accounts, a single local HTTP
  // backend, and a synthetic broadcast transport. No production credentials.
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:origin+'/?pair=alice'});
  await wait('document.querySelector("#messages-list").textContent.includes("Начало парной переписки")','pair Alice ready');
  const second=await call('Target.createTarget',{url:'about:blank'});
  const tab2=await until(async()=>(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.id===second.targetId),'pair Bob DevTools target');
  ws2=new WebSocket(tab2.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws2.addEventListener('open',resolve,{once:true});ws2.addEventListener('error',reject,{once:true});});
  let seq2=0;const pending2=new Map();
  ws2.addEventListener('message',event=>{
    const data=JSON.parse(event.data);
    if(data.method==='Runtime.exceptionThrown')exceptions.push('Bob: '+(data.params.exceptionDetails.exception?.description||data.params.exceptionDetails.text));
    if(data.id&&pending2.has(data.id)){const {resolve,reject}=pending2.get(data.id);pending2.delete(data.id);if(data.error)reject(Error(data.error.message));else resolve(data.result);}
  });
  const call2=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq2;pending2.set(id,{resolve,reject});ws2.send(JSON.stringify({id,method,params}));});
  const ev2=async expression=>{const result=await call2('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;};
  const wait2=(expression,label)=>until(()=>ev2(expression),label);
  const click2=selector=>ev2('document.querySelector('+JSON.stringify(selector)+').click();true');
  const fill2=(selector,value)=>ev2('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');el.value='+JSON.stringify(value)+';el.dispatchEvent(new Event("input",{bubbles:true}));return true;})()');
  await call2('Runtime.enable');await call2('Page.enable');
  await call2('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await call2('Page.bringToFront');
  await call2('Emulation.setFocusEmulationEnabled',{enabled:true});
  await call2('Page.navigate',{url:origin+'/?pair=bob'});
  await wait2('document.querySelector(".chat-item[data-chat-id=\\\"1\\\"]")','pair Bob ready');
  await click2('.chat-item[data-chat-id="1"]');
  await wait2('document.querySelector("#messages-list").textContent.includes("Начало парной переписки")','pair shared history');
  assert.equal(await ev('window.__fixture.actor'),'synthetic-alice');
  assert.equal(await ev2('window.__fixture.actor'),'synthetic-bob');
  console.log('BROWSER_PASS two independent desktop/mobile app accounts share HTTP history');
  await call('Page.bringToFront');
  await fill('#message-input','Алиса отправила Борису');await click('#btn-send-msg');
  await wait('document.querySelector(".msg-row[data-msg-id=\\\"2\\\"]")&&!document.querySelector(".msg-row.pending")','Alice server acknowledgement');
  await wait2('document.querySelector(".msg-row[data-msg-id=\\\"2\\\"] .msg-text")?.textContent==="Алиса отправила Борису"','Bob receives Alice message');
  assert.equal(await ev2('document.querySelector(".msg-row[data-msg-id=\\\"2\\\"]").classList.contains("in")'),true);
  console.log('BROWSER_PASS Alice to Bob delivery with correct incoming direction');
  await call2('Page.bringToFront');
  await click2('[data-quick-reply="2"]');await fill2('#message-input','Борис отвечает Алисе');await click2('#btn-send-msg');
  await wait2('document.querySelector(".msg-row[data-msg-id=\\\"3\\\"]")&&!document.querySelector(".msg-row.pending")','Bob server acknowledgement');
  await wait('document.querySelector(".msg-row[data-msg-id=\\\"3\\\"] .msg-text")?.textContent==="Борис отвечает Алисе"','Alice receives Bob reply');
  await check('document.querySelector(".msg-row[data-msg-id=\\\"3\\\"] .msg-reply-text").textContent==="Алиса отправила Борису"','Bob to Alice reply references shared server message');
  await ev2('window.__fixture.dropRealtime(true);true');
  await call('Page.bringToFront');
  await fill('#message-input','Восстановление без Realtime');await click('#btn-send-msg');
  await wait('document.querySelector(".msg-row[data-msg-id=\\\"4\\\"]")&&!document.querySelector(".msg-row.pending")','third shared server write');
  await call2('Page.bringToFront');
  await wait2('document.querySelector(".msg-row[data-msg-id=\\\"4\\\"] .msg-text")?.textContent==="Восстановление без Realtime"','Bob recovers message via HTTP poll');
  await until(()=>pairTrace.some(e=>e.actor==='bob'&&e.op==='after'&&e.ids?.includes(4)),'Bob incremental HTTP response actually includes message 4');
  assert.equal(await ev2('document.querySelectorAll(".msg-row").length===4&&new Set(Array.from(document.querySelectorAll(".msg-row"),m=>m.dataset.msgId)).size===4'),true);
  console.log('BROWSER_PASS second browser recovers dropped realtime through shared HTTP backend');
  await fill2('#message-input','Черновик только Бориса');
  await call('Page.bringToFront');
  await fill('#message-input','Черновик только Алисы');
  await check('JSON.parse(localStorage.getItem("mb_drafts:synthetic-alice"))["1"]==="Черновик только Алисы"&&JSON.parse(localStorage.getItem("mb_drafts:synthetic-bob"))["1"]==="Черновик только Бориса"','two real browser accounts isolate drafts even on shared origin');
  assert.deepEqual(pairTrace.filter(e=>e.op==='send').map(e=>[e.actor,e.id]),[['alice',2],['bob',3],['alice',4]]);
  assert.equal(pairMessages.length,4);
  console.log('BROWSER_PASS shared backend contains exactly three submitted messages and one seed');
  await call('Target.closeTarget',{targetId:second.targetId});ws2.close();ws2=null;
  assert.deepEqual(exceptions,[],'Unexpected browser JavaScript exceptions');
  console.log('BROWSER_SMOKE_RESULT=PASS');
}finally{
  ws2?.close();
  ws?.close();
  if(chrome&&!chrome.killed){chrome.kill();await sleep(300);}
  await new Promise(resolve=>server.close(resolve));
  await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
