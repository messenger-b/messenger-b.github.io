import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const {API_URL:base,ANON_KEY:anon,SERVICE_ROLE_KEY:service}=process.env;
if(process.env.MB_SYNTHETIC_ONLY!=='1'||!['http://127.0.0.1:54321','http://localhost:54321'].includes(base)||!anon||!service) throw Error('Disposable loopback only');
let count=0;
function check(name,condition,status){assert.ok(condition,name+(status===undefined?'':' (HTTP '+status+')'));console.log('HTTP_PASS '+(++count)+' '+name);}
async function req(path,{token=service,key=service,method='GET',body,headers={}}={}){
 const url=new URL(path,base);if(url.origin!==new URL(base).origin)throw Error('remote blocked');
 let res;try{res=await fetch(url,{method,redirect:'error',headers:{apikey:key,Authorization:'Bearer '+token,...(body===undefined||body instanceof Blob?{}:{'Content-Type':'application/json'}),...headers},body:body===undefined?undefined:body instanceof Blob?body:JSON.stringify(body)});}catch{throw Error('Local HTTP request failed');}
 const text=await res.text();let data;try{data=JSON.parse(text);}catch{data=text;}return{ok:res.ok,status:res.status,data,text};
}
const as=(u,opts={})=>({token:u.token,key:anon,...opts});
async function user(label){
 const email=label+'-'+randomUUID()+'@example.invalid',password='Synthetic-'+randomUUID()+'!';
 const c=await req('/auth/v1/admin/users',{method:'POST',body:{email,password,email_confirm:true}});
 check('create '+label,c.ok,c.status);const id=c.data.id||c.data.user?.id;
 const l=await req('/auth/v1/token?grant_type=password',{token:anon,key:anon,method:'POST',body:{email,password}});
 check('login '+label,l.ok&&!!l.data.access_token,l.status);return{id,token:l.data.access_token};
}
async function seed(table,body){const r=await req('/rest/v1/'+table,{method:'POST',body,headers:{Prefer:'return=minimal'}});assert.ok(r.ok,'seed '+table+' '+r.status+' '+String(r.data?.code||'unknown'));}
const a=await user('alice'),b=await user('bob'),c=await user('outsider');
await seed('profiles',[a,b,c].map(u=>({id:u.id,display_name:'Synthetic'})));
await seed('chat_members',[{chat_id:1,user_id:a.id,can_post:true},{chat_id:1,user_id:b.id,can_post:true},{chat_id:2,user_id:c.id,can_post:true},{chat_id:3,user_id:a.id,can_post:false}]);
await seed('user_settings',[a,b,c].map(u=>({user_id:u.id,show_typing:true})));
async function joinPrivate(user,topic){
 const url=new URL('/realtime/v1/websocket',base);url.protocol='ws:';url.searchParams.set('apikey',anon);url.searchParams.set('vsn','1.0.0');
 const ws=new WebSocket(url);
 try{
  return await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('private channel join timeout')),15000);
   const finish=v=>{clearTimeout(timer);resolve(v);};
   ws.addEventListener('open',()=>ws.send(JSON.stringify({topic:'realtime:'+topic,event:'phx_join',payload:{config:{private:true,broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[]},access_token:user.token},ref:'1',join_ref:'1'})),{once:true});
   ws.addEventListener('message',e=>{let frame;try{frame=JSON.parse(e.data);}catch{return;}if(frame.ref==='1'&&frame.event==='phx_reply')finish(frame.payload?.status==='ok');});
   ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('private channel socket error'));},{once:true});
  });
 }finally{ws.close();}
}
check('own private Realtime channel admission',await joinPrivate(a,'mb-data:'+a.id));
check('foreign private Realtime channel denied',!await joinPrivate(b,'mb-data:'+a.id));
const op=randomUUID();
const rpc=(u,name,body)=>req('/rest/v1/rpc/'+name,as(u,{method:'POST',body}));
const send=(u,patch={})=>rpc(u,'send_text_once',{p_chat_id:1,p_operation_id:op,p_content:'Synthetic text',...patch});
const first=await Promise.all([send(a),send(a),send(a)]);
check('three concurrent HTTP requests succeed',first.every(x=>x.ok),first[0].status);
const id=first[0].data;
check('same message id on all concurrent requests',Number.isSafeInteger(id)&&first.every(x=>x.data===id));
let result=await req('/rest/v1/messages?chat_id=eq.1&select=id,content',as(b));
check('recipient sees exactly one message',result.ok&&result.data.length===1&&result.data[0].id===id,result.status);
result=await send(a,{p_content:'different'});check('changed payload rejected',!result.ok,result.status);
result=await send(c);check('outsider cannot send to chat',!result.ok,result.status);
result=await send(a,{p_chat_id:3});check('read-only chat denies send',!result.ok,result.status);
result=await req('/rest/v1/messages?id=eq.'+id,as(c));check('outsider sees no row',result.ok&&result.data.length===0,result.status);
result=await send(b);check('same key independent per user',result.ok&&result.data!==id,result.status);
result=await req('/rest/v1/text_send_operations',as(b,{headers:{'Accept-Profile':'messenger_private'}}));check('private ledger not exposed by REST',!result.ok,result.status);
result=await rpc({token:anon},'send_text_once',{p_chat_id:1,p_operation_id:randomUUID(),p_content:'anon'});check('anonymous RPC denied',!result.ok,result.status);
result=await req('/rest/v1/messages?id=eq.'+id,as(a,{method:'PATCH',body:{content:'edited'},headers:{Prefer:'return=representation'}}));check('sender edit succeeds',result.ok&&result.data.length===1,result.status);
result=await send(a);check('retry after edit returns original id',result.ok&&result.data===id,result.status);
result=await rpc(a,'mb_set_activity',{p_chat_id:1,p_action:'typing'});check('authorized activity publish',result.ok,result.status);
result=await req('/rest/v1/mb_chat_activity?chat_id=eq.1',as(b));check('member sees authenticated sender activity',result.ok&&result.data.length===1&&result.data[0].user_id===a.id,result.status);
result=await req('/rest/v1/mb_chat_activity?chat_id=eq.1',as(c));check('outsider sees no activity',result.ok&&result.data.length===0,result.status);
result=await rpc(c,'mb_set_activity',{p_chat_id:1,p_action:'typing'});check('outsider cannot publish activity',!result.ok,result.status);
result=await req('/rest/v1/mb_chat_activity',as(b,{method:'POST',body:{chat_id:1,user_id:a.id,action:'voice'}}));check('identity spoof rejected',!result.ok,result.status);
result=await req('/rest/v1/mb_chat_activity?chat_id=eq.1&user_id=eq.'+a.id,as(a,{method:'PATCH',body:{expires_at:'2099-01-01T00:00:00Z'}}));check('client cannot extend expiry directly',!result.ok,result.status);
result=await req('/rest/v1/user_settings?user_id=eq.'+a.id,as(a,{method:'PATCH',body:{show_typing:false}}));check('privacy preference update',result.ok,result.status);
result=await rpc(a,'mb_set_activity',{p_chat_id:1,p_action:'typing'});check('disabled typing cannot publish',!result.ok,result.status);
result=await rpc(a,'mb_set_activity',{p_chat_id:1,p_action:'stop'});check('stop remains allowed after privacy toggle',result.ok,result.status);
const pollOp=randomUUID();
const pollArgs={p_chat_id:1,p_operation_id:pollOp,p_question:'Choose',p_options:['One','Two'],p_allow_multiple:false,p_is_anonymous:true};
const polls=await Promise.all([rpc(a,'send_poll_once',pollArgs),rpc(a,'send_poll_once',pollArgs)]);
check('concurrent poll retries return one ID',polls.every(x=>x.ok&&x.data===polls[0].data),polls[0].status);
result=await req('/rest/v1/polls?message_id=eq.'+polls[0].data,as(b));check('one actual poll record',result.ok&&result.data.length===1,result.status);
result=await rpc(a,'send_poll_once',{...pollArgs,p_question:'Different'});check('changed poll payload rejected',!result.ok,result.status);
result=await rpc(c,'send_poll_once',pollArgs);check('outsider poll denied',!result.ok,result.status);
result=await send(a,{p_operation_id:pollOp});check('key cannot be reused across message types',!result.ok,result.status);

// Private channel admission alone does not prove event delivery or row isolation.
// Subscribe with the same unfiltered table subscriptions as the actual bridge.
async function openPrivateStream(user){
 const url=new URL('/realtime/v1/websocket',base);url.protocol='ws:';url.searchParams.set('apikey',anon);url.searchParams.set('vsn','1.0.0');
 const ws=new WebSocket(url),events=[];
 let joined=false,ready=false,failed=false;
 const topic='realtime:mb-data:'+user.id;
 ws.addEventListener('open',()=>ws.send(JSON.stringify({topic,event:'phx_join',payload:{config:{private:true,broadcast:{ack:false,self:false},presence:{key:''},postgres_changes:[{event:'INSERT',schema:'public',table:'messages'},{event:'*',schema:'public',table:'mb_chat_activity'}]},access_token:user.token},ref:'1',join_ref:'1'})),{once:true});
 ws.addEventListener('message',e=>{
  let frame;try{frame=JSON.parse(e.data);}catch{return;}
  if(frame.topic!==topic)return;
  if(frame.ref==='1'&&frame.event==='phx_reply'){
   joined=frame.payload?.status==='ok';
   if(!joined)failed=true;
  }
  if(frame.event==='system'&&frame.payload?.extension==='postgres_changes'){
   if(frame.payload.status==='ok')ready=true;
   else if(frame.payload.status==='error')failed=true;
  }
  if(frame.event==='postgres_changes'&&frame.payload?.data)events.push(frame.payload.data);
 });
 ws.addEventListener('error',()=>{failed=true;});
 try{
  const until=Date.now()+15000;
  while(!(joined&&ready)){if(failed||Date.now()>until)throw Error('private data stream did not become ready');await new Promise(r=>setTimeout(r,25));}
  return{events,close:()=>ws.close()};
 }catch(error){ws.close();throw error;}
}
async function waitEvent(stream,predicate,label){
 const deadline=Date.now()+10000;
 while(!stream.events.some(predicate)){if(Date.now()>deadline)throw Error('Missing Realtime event: '+label);await new Promise(r=>setTimeout(r,40));}
}
async function verifyPrivateEvents(){
 const streams=[];
 try{
  const member=await openPrivateStream(b);streams.push(member);
  const outsider=await openPrivateStream(c);streams.push(outsider);
  check('both private data streams subscribed to postgres_changes',true);
  const one=await send(a,{p_operation_id:randomUUID(),p_content:'stream member fixture'});
  const other=await rpc(c,'send_text_once',{p_chat_id:2,p_operation_id:randomUUID(),p_content:'stream outsider control'});
  assert.ok(one.ok&&other.ok,'Realtime control messages created');
  const message=(id)=>e=>e.table==='messages'&&e.type==='INSERT'&&Number(e.record?.id)===Number(id);
  await Promise.all([waitEvent(member,message(one.data),'member message'),waitEvent(outsider,message(other.data),'outsider own control')]);
  check('member receives actual private-channel INSERT event',true);
  check('outsider receives own allowed event (positive control)',true);
  check('private streams do not expose other chat message events',!outsider.events.some(message(one.data))&&!member.events.some(message(other.data)));
  const preference=await req('/rest/v1/user_settings?user_id=eq.'+a.id,as(a,{method:'PATCH',body:{show_typing:true}}));assert.ok(preference.ok,'enable fixture typing');
  const activity=await rpc(a,'mb_set_activity',{p_chat_id:1,p_action:'voice'});assert.ok(activity.ok,'publish fixture activity');
  const voice=e=>e.table==='mb_chat_activity'&&e.record?.user_id===a.id&&e.record?.action==='voice';
  await waitEvent(member,voice,'authorized voice activity');
  check('member receives actual authenticated activity event',true);
  const stop=await rpc(a,'mb_set_activity',{p_chat_id:1,p_action:'stop'});assert.ok(stop.ok,'stop fixture activity');
  await waitEvent(member,e=>e.table==='mb_chat_activity'&&e.record?.user_id===a.id&&e.record?.action==='stop','activity stop');
  check('member receives actual stop event',true);
  // A second ordered control event confirms outsider stream is still live.
  const control=await rpc(c,'send_text_once',{p_chat_id:2,p_operation_id:randomUUID(),p_content:'stream control after activity'});
  assert.ok(control.ok);await waitEvent(outsider,message(control.data),'post-activity outsider control');
  check('outsider cannot observe private chat activity events',!outsider.events.some(voice)&&!outsider.events.some(e=>e.table==='mb_chat_activity'&&e.record?.user_id===a.id));
 }finally{for(const stream of streams)stream.close();}
}
await verifyPrivateEvents();

const object='chat_1/'+a.id+'/fixture.txt',storage='/storage/v1/object/',payload=new Blob(['synthetic fixture only'],{type:'text/plain'});
const upload=(u,path)=>req(storage+'messenger-files/'+path,as(u,{method:'POST',body:payload,headers:{'Content-Type':'text/plain','x-upsert':'false'}}));
result=await upload(a,object);check('member uploads own path',result.ok,result.status);
const mediaArgs={p_chat_id:1,p_operation_id:randomUUID(),p_path:object,p_name:'fixture.txt',p_content:'caption'};
const files=await Promise.all([rpc(a,'send_attachment_once',mediaArgs),rpc(a,'send_attachment_once',mediaArgs)]);
check('concurrent attachment retries return one ID',files.every(x=>x.ok&&x.data===files[0].data),files[0].status);
result=await req('/rest/v1/messages?id=eq.'+files[0].data,as(b));check('attachment metadata comes from real Storage',result.ok&&result.data.length===1&&result.data[0].attachment_size===payload.size&&result.data[0].attachment_mime==='text/plain',result.status);
result=await rpc(b,'send_attachment_once',{...mediaArgs,p_operation_id:randomUUID()});check('other member cannot claim upload ownership',!result.ok,result.status);
result=await rpc(a,'send_attachment_once',{...mediaArgs,p_name:'different.txt'});check('changed attachment payload rejected',!result.ok,result.status);
result=await rpc(a,'send_attachment_once',{...mediaArgs,p_operation_id:randomUUID(),p_path:'chat_1/'+a.id+'/missing.txt'});check('missing attachment object rejected',!result.ok,result.status);
result=await upload(b,'chat_1/'+a.id+'/spoof.txt');check('other user folder denied',!result.ok,result.status);
result=await upload(c,'chat_1/'+c.id+'/outsider.txt');check('outsider upload denied',!result.ok,result.status);
result=await upload(a,'chat_3/'+a.id+'/readonly.txt');check('read-only upload denied',!result.ok,result.status);
// Exercise the real legacy Data API route, not just the new RPCs.
const direct=(u,patch={})=>req('/rest/v1/messages',as(u,{method:'POST',headers:{Prefer:'return=representation'},body:{chat_id:1,sender_id:u.id,msg_type:'text',content:'legacy text',...patch}}));
result=await direct(a);check('legacy direct text insert remains compatible',result.ok&&result.data.length===1,result.status);
for(const [field,value] of [['id',99999],['created_at','2000-01-01T00:00:00Z'],['edited_at','2000-01-01T00:00:00Z'],['deleted_at','2000-01-01T00:00:00Z']]){
 result=await direct(a,{[field]:value});check('server-owned insert column denied: '+field,!result.ok,result.status);
}
result=await direct(a,{msg_type:'system'});check('direct system message rejected',!result.ok,result.status);
result=await direct(a,{msg_type:'poll'});check('direct poll without poll record rejected',!result.ok,result.status);
const foreign=await direct(c,{chat_id:2});check('outsider can send in own chat',foreign.ok,foreign.status);
result=await direct(a,{reply_to_id:foreign.data[0].id});check('cross-chat reply rejected on direct insert',!result.ok,result.status);
result=await direct(a,{reply_to_id:id});check('same-chat reply accepted on direct insert',result.ok,result.status);
result=await direct(a,{attachment_url:object});check('text cannot carry disguised attachment',!result.ok,result.status);
result=await direct(b,{msg_type:'file',attachment_url:object,attachment_name:'foreign.txt'});check('direct insert cannot claim another member upload',!result.ok,result.status);
result=await direct(a,{msg_type:'file',attachment_url:'chat_1/'+a.id+'/not-present.txt',attachment_name:'missing.txt'});check('direct insert cannot claim missing object',!result.ok,result.status);
result=await direct(a,{msg_type:'image',attachment_url:object,attachment_name:'fixture.txt',attachment_mime:'image/png',attachment_size:1});
check('direct attachment gets canonical Storage metadata and type',result.ok&&result.data.length===1&&result.data[0].attachment_size===payload.size&&result.data[0].attachment_mime==='text/plain'&&result.data[0].msg_type==='file',result.status);
const read=u=>req(storage+'authenticated/messenger-files/'+object,as(u));
result=await read(b);check('member downloads real bytes',result.ok&&result.text==='synthetic fixture only',result.status);
result=await read(c);check('outsider download denied',!result.ok,result.status);
result=await req(storage+'public/messenger-files/'+object,{token:anon,key:anon});check('public URL denied',!result.ok,result.status);
const sign=u=>req(storage+'sign/messenger-files/'+object,as(u,{method:'POST',body:{expiresIn:60}}));
result=await sign(b);check('member receives signed URL',result.ok&&!!(result.data.signedURL||result.data.signedUrl),result.status);
const prior=result.data.signedURL||result.data.signedUrl;
result=await sign(c);check('outsider cannot sign URL',!result.ok,result.status);
result=await req('/rest/v1/chat_members?chat_id=eq.1&user_id=eq.'+b.id,{method:'DELETE'});check('fixture membership revoked',result.ok,result.status);
result=await read(b);check('revoked user direct read denied',!result.ok,result.status);
result=await sign(b);check('revoked user cannot obtain new signed URL',!result.ok,result.status);
const normalized=prior.startsWith('/storage/v1/')?prior:'/storage/v1'+(prior.startsWith('/')?prior:'/'+prior);
const signed=new URL(prior.startsWith('http')?prior:normalized,base);
check('signed URL remains loopback',signed.origin===new URL(base).origin&&signed.pathname.startsWith('/storage/v1/object/sign/'));
const bearer=await fetch(signed,{redirect:'error'});check('existing bearer URL remains valid until TTL (documented limit)',bearer.ok&&await bearer.text()==='synthetic fixture only',bearer.status);
await new Promise(r=>setTimeout(r,5300));
result=await req('/rest/v1/mb_chat_activity?chat_id=eq.1',as(c));check('outsider still sees no activity',result.ok&&result.data.length===0,result.status);
console.log('MB_CORE_HTTP_ASSERTIONS='+count);
console.log('MB_CORE_HTTP_RESULT=PASS');
