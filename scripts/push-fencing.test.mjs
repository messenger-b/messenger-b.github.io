import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchFencedPush} from '../supabase/review/push-delivery-adapter.mjs';
const lease='10000000-0000-4000-8000-000000000001';
function fixture(responses,deliver=async()=>({ok:true})){
 const calls=[];let deliveries=0;
 const options={messageId:1,subscription:{id:5,user_id:'synthetic',updated_at:'2026-01-01'},rpc:async(name,args)=>{calls.push({name,args});const v=responses.shift();if(v instanceof Error)throw v;return v;},deliver:async()=>{deliveries++;return deliver();}};
 return{options,calls,get deliveries(){return deliveries;}};
}
test('fenced push skips an already claimed delivery',async()=>{const f=fixture([{data:null}]);assert.equal((await dispatchFencedPush(f.options)).status,'skipped');assert.equal(f.deliveries,0);});
test('failed claim cannot invoke provider',async()=>{const f=fixture([new Error('network')]);assert.equal((await dispatchFencedPush(f.options)).status,'claim_failed');assert.equal(f.deliveries,0);});
test('valid attempt completes using exact fence and recipient snapshot',async()=>{const f=fixture([{data:lease},{data:true}]);assert.equal((await dispatchFencedPush(f.options)).status,'sent');assert.equal(f.calls[1].args.p_lease_id,lease);assert.equal(f.calls[0].args.p_expected_user_id,'synthetic');assert.equal(f.deliveries,1);});
test('stale finish reports uncertainty without second provider send',async()=>{const f=fixture([{data:lease},{data:false}]);assert.deepEqual(await dispatchFencedPush(f.options),{status:'completion_unknown',providerAccepted:true});assert.equal(f.deliveries,1);});
test('transport exception records only a fixed error category',async()=>{const f=fixture([{data:lease},{data:true}],async()=>{throw Error('sensitive endpoint');});assert.equal((await dispatchFencedPush(f.options)).status,'failed');assert.equal(f.calls[1].args.p_error_code,'transport_unknown');assert.equal(JSON.stringify(f.calls).includes('sensitive endpoint'),false);});
test('invalid lease is rejected before contacting provider',async()=>{const f=fixture([{data:true}]);assert.equal((await dispatchFencedPush(f.options)).status,'claim_failed');assert.equal(f.deliveries,0);});
test('provider rejection and lost completion are not reported as success',async()=>{const f=fixture([{data:lease},new Error('lost')],async()=>({ok:false,invalidSubscription:true}));assert.deepEqual(await dispatchFencedPush(f.options),{status:'completion_unknown',providerAccepted:false});assert.equal(f.calls[1].args.p_error_code,'invalid_subscription');});
