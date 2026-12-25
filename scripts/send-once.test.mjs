import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../supabase-bridge.js',import.meta.url),'utf8');
const block=source.slice(source.indexOf('  function supportsIdempotentTextSend('),source.indexOf('  function requireCloudResult('));
const key='10000000-0000-4000-8000-000000000001';
function fixture(responses){
 const calls=[],c={window:{MESSENGER_B_CONFIG:{IDEMPOTENT_TEXT_SEND:true}},sessionEpoch:1,sessionIdentity:'alice',sb:{rpc:async(name,args)=>{calls.push({name,args});const v=responses.shift();if(v instanceof Error)throw v;return v;},from:()=>({select:()=>({eq(){return this;},maybeSingle:async()=>({data:{id:5},error:null})})})}};
 vm.runInNewContext(block,c);return{c,calls};
}
test('ambiguous transport retries the exact same operation key',async()=>{
 const {c,calls}=fixture([new Error('lost response'),{data:5,error:null,status:200}]);
 assert.equal((await c.insertTextWithOperation(1,{content:'hello',operationId:key},'alice')).data.id,5);
 assert.equal(calls.length,2);assert.equal(calls[0].args,calls[1].args);assert.equal(calls[1].args.p_operation_id,key);
});
test('definitive rejection never retries or falls back to legacy insert',async()=>{
 const {c,calls}=fixture([{data:null,error:{code:'42501'},status:403}]);
 assert.equal((await c.insertTextWithOperation(1,{content:'hello',operationId:key},'alice')).error.code,'42501');assert.equal(calls.length,1);
});
test('invalid or stale session does not call RPC',async()=>{
 const {c,calls}=fixture([]);
 assert.equal((await c.insertTextWithOperation(1,{content:'hello',operationId:'bad'},'alice')).error.code,'22023');
 c.sessionIdentity='bob';assert.equal((await c.insertTextWithOperation(1,{content:'hello',operationId:key},'alice')).error.code,'42501');assert.equal(calls.length,0);
});
test('missing RPC fails closed without unsafe fallback',async()=>{
 const {c,calls}=fixture([{data:null,error:{code:'PGRST202'},status:404}]);
 assert.equal((await c.insertTextWithOperation(1,{content:'hello',operationId:key},'alice')).error.code,'PGRST202');assert.equal(calls.length,1);
});
test('release candidate enables deployed text contract',()=>{
 const config=readFileSync(new URL('../config.js',import.meta.url),'utf8');
 assert.match(config,/IDEMPOTENT_TEXT_SEND:\s*true/);
});

test('enabled text contract is mandatory even when the caller forgot its operation key',async()=>{
 const {c,calls}=fixture([]);
 assert.equal((await c.insertTextWithOperation(1,{content:'hello'},'alice')).error.code,'22023');
 assert.equal(calls.length,0);
 assert.match(source,/else if \(msgType === 'text' && supportsIdempotentTextSend\(\)\)/);
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 assert.match(app,/forwardedFrom: msg\.sender\?\.displayName[^\n]+operationId:/);
});
test('session replacement during a retry prevents the second write',async()=>{
 const {c,calls}=fixture([]);
 c.sb.rpc=async(name,args)=>{calls.push({name,args});c.sessionEpoch++;c.sessionIdentity='bob';return{data:null,error:{message:'lost'},status:0};};
 assert.equal((await c.insertTextWithOperation(1,{content:'hello',operationId:key},'alice')).error.code,'42501');
 assert.equal(calls.length,1);
});

test('media RPC retries preserve the operation key and exact typed payload',async()=>{
 const {c,calls}=fixture([{data:null,error:{message:'gateway'},status:503},{data:5,error:null,status:200}]);
 const params={p_path:'chat_1/alice/file.txt',p_name:'file.txt',p_content:'caption'};
 const result=await c.insertMessageWithOperation('send_attachment_once',1,key,params,'alice');
 assert.equal(result.data.id,5);assert.equal(calls.length,2);
 assert.equal(calls[0].name,'send_attachment_once');assert.equal(calls[0].args,calls[1].args);
 assert.equal(calls[0].args.p_path,params.p_path);
});
test('release candidate enables deployed media contract',()=>{
 const config=readFileSync(new URL('../config.js',import.meta.url),'utf8');
 assert.match(config,/IDEMPOTENT_MEDIA_SEND:\s*true/);
});

test('session replacement while reading the committed message discards stale confirmation',async()=>{
 const {c}=fixture([{data:5,error:null,status:200}]);
 c.sb.from=()=>({select:()=>({eq(){return this;},maybeSingle:async()=>{c.sessionEpoch++;c.sessionIdentity='bob';return{data:{id:5},error:null};}})});
 const result=await c.insertTextWithOperation(1,{content:'hello',operationId:key},'alice');
 assert.equal(result.error.code,'42501');assert.equal(result.data,null);
});
