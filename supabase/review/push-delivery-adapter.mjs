// Review-only provider adapter. No secrets, network or production dependencies.
// Caller must authenticate, authorize, build a privacy-filtered payload and
// select a current subscription snapshot. Never expose RPC results to clients.
export async function dispatchFencedPush({rpc,messageId,subscription,deliver}){
  let claim;
  try{claim=await rpc('claim_push_delivery_v2',{p_message_id:messageId,p_subscription_id:subscription.id,p_expected_user_id:subscription.user_id,p_expected_updated_at:subscription.updated_at??null});}
  catch{return{status:'claim_failed'};}
  if(claim?.error)return{status:'claim_failed'};
  const lease=claim?.data;
  if(lease===null)return{status:'skipped'};
  if(typeof lease!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lease))return{status:'claim_failed'};
  let success=false,code='provider_rejected';
  try{const response=await deliver();success=response?.ok===true; if(response?.invalidSubscription)code='invalid_subscription';}
  catch{code='transport_unknown';}
  let finish;
  try{finish=await rpc('finish_push_delivery_v2',{p_message_id:messageId,p_subscription_id:subscription.id,p_lease_id:lease,p_success:success,p_error_code:success?null:code});}
  catch{return{status:'completion_unknown',providerAccepted:success};}
  if(finish?.error||finish?.data!==true)return{status:'completion_unknown',providerAccepted:success};
  return{status:success?'sent':'failed',providerAccepted:success};
}
