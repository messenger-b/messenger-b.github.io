import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchPushSubscription} from '../supabase/review/push-delivery-runtime.mjs';
import {patchPushEdge,patches,expectedEdge} from '../supabase/review/push-edge-v17-patch.mjs';
const lease='10000000-0000-4000-8000-000000000001';
const sub={id:8,user_id:'synthetic-recipient',updated_at:'2026-01-01T00:00:00Z',endpoint:'https://example.invalid/push'};
function fixture(responses,deliver=async()=>({ok:true}),deletion={data:[{id:8}],error:null}){
 const rpc=[],filters=[],payloads=[];
 const q={eq(k,v){filters.push([k,v]);return this;},select:async()=>deletion};
 const admin={rpc:async(name,args)=>{rpc.push({name,args});const value=responses.shift();if(value instanceof Error)throw value;return value;},from(name){assert.equal(name,'push_subscriptions');return{delete:()=>q};}};
 const options={admin,messageId:2,subscription:{...sub},payload:{body:'synthetic',recipientId:'forged'},deliver:async p=>{payloads.push(p);return deliver(p);}};
 return {options,rpc,filters,payloads};
}
test('fenced integration binds recipient and finishes exact lease',async()=>{
 const f=fixture([{data:lease},{data:true}]);
 assert.deepEqual(await dispatchPushSubscription(f.options),{status:'sent',providerAccepted:true,removed:false});
 assert.equal(f.payloads[0].recipientId,sub.user_id);
 assert.equal(f.rpc[0].args.p_expected_updated_at,sub.updated_at);
 assert.equal(f.rpc[1].args.p_lease_id,lease);
});
test('deduplicated claim does not deliver or delete',async()=>{
 const f=fixture([{data:null}]);assert.equal((await dispatchPushSubscription(f.options)).status,'skipped');assert.equal(f.payloads.length,0);assert.equal(f.filters.length,0);
});
test('invalid provider subscription only removes the unchanged snapshot',async()=>{
 const f=fixture([{data:lease},{data:true}],async()=>({ok:false,invalidSubscription:true}));
 assert.deepEqual(await dispatchPushSubscription(f.options),{status:'failed',providerAccepted:false,removed:true});
 assert.deepEqual(f.filters,[['id',sub.id],['user_id',sub.user_id],['updated_at',sub.updated_at],['endpoint',sub.endpoint]]);
});
test('subscription changed during provider request is not counted as removed',async()=>{
 const f=fixture([{data:lease},{data:true}],async()=>({ok:false,invalidSubscription:true}),{data:[],error:null});
 assert.equal((await dispatchPushSubscription(f.options)).removed,false);
});
test('stale or lost completion never deletes subscription or resends',async()=>{
 for(const finish of [{data:false},new Error('lost')]){
  const f=fixture([{data:lease},finish],async()=>({ok:false,invalidSubscription:true}));
  assert.deepEqual(await dispatchPushSubscription(f.options),{status:'completion_unknown',providerAccepted:false,removed:false});
  assert.equal(f.payloads.length,1);assert.equal(f.filters.length,0);
 }
});
test('accepted provider with lost completion remains uncertain without retry',async()=>{
 const f=fixture([{data:lease},new Error('lost')]);
 assert.deepEqual(await dispatchPushSubscription(f.options),{status:'completion_unknown',providerAccepted:true,removed:false});assert.equal(f.payloads.length,1);
});
test('reaction or test uses recipient-bound single provider call, no message claim',async()=>{
 const f=fixture([]);f.options.messageId=null;
 assert.equal((await dispatchPushSubscription(f.options)).status,'sent');
 assert.equal(f.rpc.length,0);assert.equal(f.payloads[0].recipientId,sub.user_id);
});
test('invalid subscription snapshot fails before any network call',async()=>{
 const f=fixture([]);f.options.subscription.updated_at=null;
 assert.equal((await dispatchPushSubscription(f.options)).status,'claim_failed');assert.equal(f.rpc.length+f.payloads.length+f.filters.length,0);
});
test('raw provider and cleanup errors never appear in result',async()=>{
 const f=fixture([{data:lease},{data:true}],async()=>{throw Error('secret-like provider response')});
 const x=await dispatchPushSubscription(f.options);assert.equal(x.status,'failed');assert.equal(JSON.stringify(x).includes('secret'),false);assert.equal(f.rpc[1].args.p_error_code,'transport_unknown');
});
test('source edits require exact unique anchors and reverse without change',()=>{
 const fixtureSource=patches.map(x=>x.before).join('\n// fixture boundary\n');
 const upgraded=patchPushEdge(fixtureSource);
 assert.equal(patchPushEdge(upgraded,{reverse:true}),fixtureSource);
 assert.throws(()=>patchPushEdge(upgraded),/Unexpected/);
 assert.throws(()=>patchPushEdge(fixtureSource+'\n'+patches[0].before),/Unexpected/);
 assert.throws(()=>patchPushEdge('different version'),/Unexpected/);
 assert.equal(expectedEdge.verify_jwt,true);
 assert.equal(upgraded.split('dispatchPushSubscription({').length,3);
});
