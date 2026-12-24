import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const block=app.slice(app.indexOf('  function textOperationAllowed('),app.indexOf('  async function sendCurrentMessage('));
const key='10000000-0000-4000-8000-000000000001';
function fixture({keyed=true,responses=[]}={}){
 let current=true;
 const row={id:'tmp_'+key,content:'old',pending:true};
 const body={content:'old',replyToId:12,operationId:key};
 const op={row,body,chatId:1,keyed,running:false,ambiguous:false,isCurrent:()=>current};
 const state={activeChatId:1,chats:[{id:1}],messages:[row],messageCache:new Map(),textOperations:new Map([[row.id,op]]),drafts:{},searchMode:false,editingMsg:null};
 const input={value:'new draft'},calls=[];
 const c={state,logoutPending:false,navigator:{onLine:true},$:()=>input,toast(){},renderMessages(){},renderChatList(){},sortChats(){},saveDrafts(){},autoResizeTextarea(){},toggleSendVoiceButton(){},loadChats:async()=>{},
 mergeMessageRows:(rows,fresh)=>[...new Map([...rows,...fresh].map(r=>[r.id,r])).values()],acknowledgeMessage:(rows,id,m)=>rows.filter(r=>r.id!==id&&r.id!==m.id).concat(m),
 api:async(url,options)=>{calls.push(options.body);const v=responses.shift();if(v instanceof Error)throw v;return await v;}};
 vm.runInNewContext(block,c);return{c,op,state,input,calls,revoke:()=>{current=false;}};
}
test('ambiguous keyed send can be retried without merging or losing draft',async()=>{
 const f=fixture({responses:[Error('lost'),{message:{id:99,content:'old'}}]});
 await f.c.submitTextOperation(f.op);
 assert.equal(f.op.row.sendUnconfirmed,true);assert.equal(f.op.row.sendRetryable,true);
 assert.equal(f.input.value,'new draft');assert.equal(f.state.textOperations.size,1);
 await f.c.submitTextOperation(f.op);
 assert.equal(f.calls[0],f.calls[1]);assert.equal(f.calls[1].replyToId,12);assert.equal(f.calls[1].operationId,key);
 assert.equal(f.state.textOperations.size,0);assert.equal(f.state.messages[0].id,99);assert.equal(f.input.value,'new draft');
});
test('simultaneous retry clicks execute one POST',async()=>{
 let release;const f=fixture({responses:[new Promise(r=>release=r)]});
 const a=f.c.submitTextOperation(f.op),b=f.c.submitTextOperation(f.op);await b;
 assert.equal(f.calls.length,1);release({message:{id:99}});await a;
});
test('late failed send after lost membership cannot restore data or drafts',async()=>{
 let release;const f=fixture({responses:[new Promise((_,reject)=>release=reject)]});
 const a=f.c.submitTextOperation(f.op);f.state.chats=[];f.state.textOperations.clear();
 release(Error('lost'));await a;
 assert.equal(f.input.value,'new draft');assert.equal(Object.keys(f.state.drafts).length,0);
});
test('session replacement blocks retry and late result',async()=>{
 let release;const f=fixture({responses:[new Promise(r=>release=r)]});
 const a=f.c.submitTextOperation(f.op);f.revoke();release({message:{id:99}});await a;
 await f.c.submitTextOperation(f.op);assert.equal(f.calls.length,1);assert.equal(f.state.messages[0].id,'tmp_'+key);
});
test('legacy rejection restores text but preserves editing input',async()=>{
 const f=fixture({keyed:false,responses:[Error('offline')]});f.state.editingMsg={id:2};f.state.drafts[1]='separate draft';
 await f.c.submitTextOperation(f.op);
 assert.equal(f.input.value,'new draft');assert.equal(f.state.drafts[1],'old\n\nseparate draft');assert.equal(f.state.textOperations.size,0);
});
test('dismiss is local only and does not issue DELETE or POST',async()=>{
 const f=fixture({responses:[Error('lost')]});await f.c.submitTextOperation(f.op);
 f.c.dismissTextOperation(f.op.row.id);assert.equal(f.calls.length,1);assert.equal(f.state.messages.length,0);assert.equal(f.state.textOperations.size,0);
});

test('network loss before first request leaves actionable keyed state, not ghost pending',async()=>{
 const f=fixture();f.c.navigator.onLine=false;await f.c.submitTextOperation(f.op);
 assert.equal(f.calls.length,0);assert.equal(f.op.row.sendRetryable,true);assert.equal(f.op.row.sendUnconfirmed,true);
});
test('network loss before legacy request restores draft without a POST',async()=>{
 const f=fixture({keyed:false});f.c.navigator.onLine=false;await f.c.submitTextOperation(f.op);
 assert.equal(f.calls.length,0);assert.equal(f.state.textOperations.size,0);assert.equal(f.input.value,'old\n\nnew draft');
});
