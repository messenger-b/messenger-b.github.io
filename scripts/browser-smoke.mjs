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
const staticFiles=new Set(['index.html','styles.css','icons.js','fcm-bridge.js','homework-date.js','message-grouping.js','app.js','sw.js','manifest.webmanifest','icons/icon.svg']);
const mime={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',svg:'image/svg+xml',webmanifest:'application/manifest+json'};
const fixture = [
  '(() => {',
  'const user={id:"synthetic-alice",email:"alice@example.invalid",username:"alice",displayName:"Алиса Тест",role:"student",classId:1,className:"7Б",avatarColor:"#2AABEE",isOnline:true};',
  'const peer={id:"synthetic-bob",username:"bob",displayName:"Борис Тест",role:"student",classId:1,className:"7Б",avatarColor:"#805ad5",isOnline:true,canSeeLastSeen:true};',
  'const classes=[{id:1,name:"7Б"}];',
  'let settings={theme:"dark",accent:"blue",wallpaper:"tg-dots",fontSize:15,bubbleRadius:18,bubbleStyle:"classic",animationsEnabled:false,largeEmojis:true,compactMode:false,sendOnEnter:true,soundEnabled:false,desktopNotifications:false,hideNotifPreview:true,showLastSeen:"all",showTyping:true,allowDm:"all",allowGroupAdd:"class_friends",allowFriendRequests:"all",showReadReceipts:true,hasAppLockPin:new URLSearchParams(location.search).has("pin")};',
  'let chats=[{id:1,title:"Общий чат",type:"class",classId:1,canPost:true,canPin:true,memberCount:2,avatarColor:"#2AABEE",unreadCount:0,updatedAt:Date.now(),lastMessage:{id:1,content:"Тестовое сообщение",senderId:peer.id,createdAt:Date.now()}},{id:2,title:"Борис Тест",type:"dm",canPost:true,canPin:true,memberCount:2,otherUser:peer,unreadCount:2,updatedAt:Date.now()-1000}];',
  'function message(id,content,sender=peer,chatId=1){return {id,chatId,senderId:sender.id,sender,content,msgType:"text",createdAt:Date.now(),reactions:[],isRead:false,deleted:false,pending:false};}',
  'let messages=[message(1,"Тестовое сообщение")], next=2;',
  'const native=window.fetch.bind(window);',
  'window.__cloudConnectRealtime=async(onEvent,onBanner)=>{onBanner(false);};',
  'window.__cloudDisconnectRealtime=async()=>{};',
  'window.__cloudSendActivity=()=>{};',
  'window.fetch=async (input,opts={})=>{',
  ' const url=new URL(typeof input==="string"?input:input.url,location.origin);',
  ' if(url.origin!==location.origin)throw Error("External network blocked by smoke fixture");',
  ' if(!url.pathname.startsWith("/api/"))return native(input,opts);',
  ' const path=url.pathname, method=opts.method||"GET", body=typeof opts.body==="string"?JSON.parse(opts.body):{};',
  ' const out=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});',
  ' if(path==="/api/config")return out({classes,defaultClass:"7Б",defaultClassId:1});',
  ' if(path==="/api/auth/me")return out({user,classes,defaultClass:"7Б",settings,blockedIds:[]});',
  ' if(path==="/api/chats")return out({chats});',
  ' if(path==="/api/users")return out({users:[user,peer]});',
  ' if(path==="/api/friends")return out({friends:[],incoming:[],outgoing:[]});',
  ' if(path==="/api/schedule")return out({items:[]});',
  ' if(path==="/api/homework")return out({items:[{id:1,subject:"Математика",title:"Решить пример",dueDate:"2027-01-10",completed:false,priority:"normal",description:"Синтетическое задание"}]});',
  ' if(path==="/api/settings/verify-pin")return out({valid:body.pin==="1234"});',
  ' if(path==="/api/settings"&&method==="PATCH"){settings={...settings,...body};return out({settings});}',
  ' if(/^\\/api\\/chats\\/\\d+\\/members$/.test(path))return out({members:[user,peer]});',
  ' if(/^\\/api\\/chats\\/\\d+\\/read$/.test(path))return out({ok:true});',
  ' if(/^\\/api\\/chats\\/\\d+\\/messages$/.test(path)){',
  '  const id=Number(path.split("/")[3]);',
  '  if(method==="POST"){const item=message(next++,body.content,user,id);messages.push(item);return out({message:item},201);}',
  '  let rows=messages.filter(m=>m.chatId===id);if(url.searchParams.has("after"))rows=rows.filter(m=>m.id>Number(url.searchParams.get("after")));',
  '  if(url.searchParams.has("q"))rows=rows.filter(m=>m.content.includes(url.searchParams.get("q")));',
  '  return out({messages:rows,hasMore:false});',
  ' }',
  ' if(path.startsWith("/api/push/"))return out({enabled:false,subscriptions:0});',
  ' return out({error:"Fixture route not implemented: "+path},404);',
  '};})();',
].join('\n');

const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://127.0.0.1');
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
let chrome,ws;
const exceptions=[];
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
  await wait('document.querySelector("#app-shell")&&!document.querySelector("#app-shell").classList.contains("hidden")&&document.querySelectorAll(".chat-item").length===2','desktop boot and chat list');
  await wait('document.querySelector("#messages-list").textContent.includes("Тестовое сообщение")','desktop message history');
  await check('!document.querySelector("[data-section=alce],#section-alce")&&document.querySelector(".chat-item").tagName==="BUTTON"','desktop navigation without retired module');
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
  await click('#quick-theme-btn');
  await wait('document.documentElement.dataset.theme==="light"','theme switch');
  await check('document.documentElement.dataset.theme==="light"','light theme');
  const palette=await ev('(()=>{const root=document.documentElement,oldTheme=root.dataset.theme,oldAccent=root.dataset.accent,rows=[];for(const theme of ["dark","light"]){root.dataset.theme=theme;for(const accent of ["blue","emerald","violet","indigo","pink","coral","amber","teal"]){root.dataset.accent=accent;const css=getComputedStyle(root);rows.push({theme,accent,bg:css.getPropertyValue("--accent").trim(),fg:css.getPropertyValue("--on-accent").trim(),hoverBg:css.getPropertyValue("--accent-hover").trim(),hoverFg:css.getPropertyValue("--on-accent-hover").trim()});}}root.dataset.theme=oldTheme;root.dataset.accent=oldAccent;return rows;})()');
  function luminance(hex){let h=hex.slice(1);if(h.length===3)h=h.split('').map(c=>c+c).join('');assert.equal(h.length,6);const c=h.match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2];}
  function contrast(a,b){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
  let minRatio=Infinity;
  for(const p of palette)for(const ratio of [contrast(p.bg,p.fg),contrast(p.hoverBg,p.hoverFg)]){minRatio=Math.min(minRatio,ratio);assert.ok(ratio>=4.5,p.theme+' '+p.accent+' contrast '+ratio);}
  console.log('BROWSER_PASS primary accent contrast '+palette.length*2+' combinations; minimum '+minRatio.toFixed(2)+':1');
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await call('Page.navigate',{url:origin+'/?mobile=1'});
  await wait('document.querySelectorAll(".chat-item").length===2&&!document.querySelector("#app-shell").classList.contains("hidden")','mobile boot');
  await check('getComputedStyle(document.querySelector(".mobile-nav")).display!=="none"&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1','mobile navigation fits viewport');
  await click('.chat-item[data-chat-id="1"]');
  await wait('document.querySelector("#app-shell").classList.contains("in-mobile-chat")&&document.querySelector("#messages-list").textContent.includes("Тестовое сообщение")','mobile chat open');
  await click('#mobile-back-btn');
  await wait('!document.querySelector("#app-shell").classList.contains("in-mobile-chat")','mobile back navigation');
  await call('Page.navigate',{url:origin+'/?pin=1'});
  await wait('document.querySelector("#pin-lock-screen")&&!document.querySelector("#pin-lock-screen").classList.contains("hidden")','PIN lock screen');
  await fill('#pin-unlock-input','1234');
  await click('#pin-unlock-form button[type=submit]');
  await wait('!document.querySelector("#app-shell").classList.contains("hidden")&&document.querySelectorAll(".chat-item").length===2','PIN unlock');
  await check('sessionStorage.getItem("mb_pin_unlocked")==="synthetic-alice"','PIN scoped to account');
  assert.deepEqual(exceptions,[],'Unexpected browser JavaScript exceptions');
  console.log('BROWSER_SMOKE_RESULT=PASS');
}finally{
  ws?.close();
  if(chrome&&!chrome.killed){chrome.kill();await sleep(300);}
  await new Promise(resolve=>server.close(resolve));
  await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
