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
async function seed(table,body){const r=await req('/rest/v1/'+table,{method:'POST',body,headers:{Prefer:'return=minimal'}});assert.ok(r.ok,'seed '+table+' '+r.status);}
const a=await user('alice'),b=await user('bob'),c=await user('outsider');
await seed('profiles',[a,b,c].map(u=>({id:u.id,display_name:'Synthetic'})));
await seed('chat_members',[{chat_id:1,user_id:a.id},{chat_id:1,user_id:b.id},{chat_id:2,user_id:c.id},{chat_id:3,user_id:a.id,can_post:false}]);
await seed('user_settings',[a,b,c].map(u=>({user_id:u.id,show_typing:true})));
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
const object='chat_1/'+a.id+'/fixture.txt',storage='/storage/v1/object/',payload=new Blob(['synthetic fixture only'],{type:'text/plain'});
const upload=(u,path)=>req(storage+'messenger-files/'+path,as(u,{method:'POST',body:payload,headers:{'Content-Type':'text/plain','x-upsert':'false'}}));
result=await upload(a,object);check('member uploads own path',result.ok,result.status);
result=await upload(b,'chat_1/'+a.id+'/spoof.txt');check('other user folder denied',!result.ok,result.status);
result=await upload(c,'chat_1/'+c.id+'/outsider.txt');check('outsider upload denied',!result.ok,result.status);
result=await upload(a,'chat_3/'+a.id+'/readonly.txt');check('read-only upload denied',!result.ok,result.status);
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
