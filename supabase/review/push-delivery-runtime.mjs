// Production integration candidate. All network dependencies are injected.
import {dispatchFencedPush} from './push-delivery-adapter.mjs';
export async function dispatchPushSubscription({admin,messageId,subscription,payload,deliver}){
  const failed={status:'claim_failed',providerAccepted:false,removed:false};
  if(!Number.isSafeInteger(subscription?.id)||subscription.id<=0||
     typeof subscription.user_id!=='string'||!subscription.user_id||
     typeof subscription.updated_at!=='string'||!Number.isFinite(Date.parse(subscription.updated_at))||
     typeof subscription.endpoint!=='string'||!subscription.endpoint||
     (messageId!==null&&(!Number.isSafeInteger(messageId)||messageId<=0)))return failed;
  const snapshot={id:subscription.id,user_id:subscription.user_id,updated_at:subscription.updated_at,endpoint:subscription.endpoint};
  const boundPayload={...payload,recipientId:snapshot.user_id};
  let invalid=false;
  const deliverOnce=async()=>{
    const result=await deliver(boundPayload);
    invalid=result?.ok===false&&result.invalidSubscription===true;
    return {ok:result?.ok===true,invalidSubscription:invalid};
  };
  let result;
  if(messageId!==null){
    result=await dispatchFencedPush({rpc:(name,args)=>admin.rpc(name,args),messageId,subscription:snapshot,deliver:deliverOnce});
  }else{
    // Tests/reactions retain the existing authorized path, without a message key.
    try{const response=await deliverOnce();result={status:response.ok?'sent':'failed',providerAccepted:response.ok};}
    catch{result={status:'failed',providerAccepted:false};}
  }
  let removed=false;
  if(result.status==='failed'&&invalid){
    try{
      const deletion=await admin.from('push_subscriptions').delete()
        .eq('id',snapshot.id).eq('user_id',snapshot.user_id)
        .eq('updated_at',snapshot.updated_at).eq('endpoint',snapshot.endpoint).select('id');
      removed=!deletion?.error&&Array.isArray(deletion.data)&&deletion.data.length===1&&String(deletion.data[0].id)===String(snapshot.id);
    }catch{/* cleanup failure must not change provider/ledger outcome */}
  }
  return {status:result.status,providerAccepted:result.providerAccepted===true,removed};
}
