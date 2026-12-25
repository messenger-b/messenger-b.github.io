// Explicit reversible edits for inspected hosted Edge version 17 only.
export const expectedEdge=Object.freeze({version:17,verify_jwt:true,bundleSha:"61d2aa05d1cad8f363922bb630cc926008c5ada191b915af261f35ce0520d66b"});
export const patches=[
  {
    "before": "import webpush from \"npm:web-push@3.6.7\";",
    "after": "import webpush from \"npm:web-push@3.6.7\";\nimport { dispatchPushSubscription } from \"./push-delivery-runtime.mjs\";"
  },
  {
    "before": "type Subscription = {\n  id: number;\n  user_id: string;",
    "after": "type Subscription = {\n  id: number;\n  user_id: string;\n  updated_at: string;"
  },
  {
    "before": "admin.from(\"push_subscriptions\").select(\"id, user_id, endpoint, p256dh, auth\")",
    "after": "admin.from(\"push_subscriptions\").select(\"id, user_id, endpoint, p256dh, auth, updated_at\")"
  },
  {
    "before": "    let deduplicated = 0;",
    "after": "    let deduplicated = 0;\n    let completionUnknown = 0;"
  },
  {
    "before": "        await Promise.all(webSubs.map(async (sub) => {\n          const settings = settingsByUser.get(sub.user_id);\n          const finalPayload = { ...payload };\n          if (!isTest && settings?.hide_notif_preview === true) finalPayload.body = \"Новое сообщение\";\n          let claimed = false;\n          if (deliveryMessageId) {\n            const claim = await admin.rpc(\"claim_push_delivery\", { p_message_id: deliveryMessageId, p_subscription_id: sub.id });\n            if (claim.error) {\n              failedWeb++;\n              failures.push({ channel: \"webPush\", subscriptionId: sub.id, message: cleanText(claim.error.message, 180) });\n              return;\n            }\n            claimed = claim.data === true;\n            if (!claimed) { deduplicated++; return; }\n          }\n          try {\n            await webpush.sendNotification({\n              endpoint: sub.endpoint,\n              keys: { p256dh: sub.p256dh, auth: sub.auth },\n            }, JSON.stringify({ ...finalPayload, tag, renotify: true }), { TTL: 60, urgency: \"high\" });\n            sentWeb++;\n            if (claimed && deliveryMessageId) {\n              await admin.rpc(\"finish_push_delivery\", { p_message_id: deliveryMessageId, p_subscription_id: sub.id, p_success: true, p_error: null });\n            }\n          } catch (error: unknown) {\n            const statusCode = Number((error as { statusCode?: number })?.statusCode || 0);\n            const message = cleanText(error instanceof Error ? error.message : \"Web Push delivery failed\", 180);\n            failures.push({ channel: \"webPush\", subscriptionId: sub.id, status: statusCode || undefined, message });\n            if (claimed && deliveryMessageId) {\n              await admin.rpc(\"finish_push_delivery\", { p_message_id: deliveryMessageId, p_subscription_id: sub.id, p_success: false, p_error: message });\n            }\n            if (statusCode === 404 || statusCode === 410) {\n              const { error: deleteError } = await admin.from(\"push_subscriptions\").delete().eq(\"id\", sub.id);\n              if (!deleteError) removed++;\n            }\n            failedWeb++;\n          }\n        }));",
    "after": "        await Promise.all(webSubs.map(async (sub) => {\n          const settings = settingsByUser.get(sub.user_id);\n          const finalPayload = { ...payload };\n          if (!isTest && settings?.hide_notif_preview === true) finalPayload.body = \"Новое сообщение\";\n          const result = await dispatchPushSubscription({\n            admin, messageId:deliveryMessageId, subscription:sub, payload:finalPayload,\n            deliver: async (boundPayload: Json) => {\n              try {\n                await webpush.sendNotification({\n                  endpoint: sub.endpoint,\n                  keys: { p256dh: sub.p256dh, auth: sub.auth },\n                }, JSON.stringify({ ...boundPayload, tag, renotify: true }), { TTL: 60, urgency: \"high\" });\n                return {ok:true};\n              } catch (error: unknown) {\n                const code=Number((error as {statusCode?:number})?.statusCode||0);\n                if (!code) throw new Error(\"transport_unknown\");\n                return {ok:false,invalidSubscription:code===404||code===410};\n              }\n            },\n          });\n          if (result.status === \"skipped\") { deduplicated++; return; }\n          if (result.providerAccepted) sentWeb++;\n          else failedWeb++;\n          if (result.status === \"completion_unknown\") completionUnknown++;\n          if (result.removed) removed++;\n          if (result.status !== \"sent\") failures.push({channel:\"webPush\",subscriptionId:sub.id,message:result.status});\n        }));"
  },
  {
    "before": "        await Promise.all(fcmSubs.map(async (sub) => {\n          const settings = settingsByUser.get(sub.user_id);\n          const finalPayload = { ...payload };\n          if (!isTest && settings?.hide_notif_preview === true) finalPayload.body = \"Новое сообщение\";\n          let claimed = false;\n          if (deliveryMessageId) {\n            const claim = await admin.rpc(\"claim_push_delivery\", { p_message_id: deliveryMessageId, p_subscription_id: sub.id });\n            if (claim.error) {\n              failedFcm++;\n              failures.push({ channel: \"fcm\", subscriptionId: sub.id, message: cleanText(claim.error.message, 180) });\n              return;\n            }\n            claimed = claim.data === true;\n            if (!claimed) { deduplicated++; return; }\n          }\n          try {\n            const result = await sendFcm(sub.endpoint.slice(\"fcm://\".length), token, projectId, finalPayload, tag);\n            if (result.ok) {\n              sentFcm++;\n              if (claimed && deliveryMessageId) {\n                await admin.rpc(\"finish_push_delivery\", { p_message_id: deliveryMessageId, p_subscription_id: sub.id, p_success: true, p_error: null });\n              }\n            } else {\n              failedFcm++;\n              failures.push({ channel: \"fcm\", subscriptionId: sub.id, message: result.error || \"FCM delivery failed\" });\n              if (claimed && deliveryMessageId) {\n                await admin.rpc(\"finish_push_delivery\", { p_message_id: deliveryMessageId, p_subscription_id: sub.id, p_success: false, p_error: result.error || \"FCM delivery failed\" });\n              }\n              if (result.invalidToken) {\n                const { error: deleteError } = await admin.from(\"push_subscriptions\").delete().eq(\"id\", sub.id);\n                if (!deleteError) removed++;\n              }\n            }\n          } catch (error) {\n            failedFcm++;\n            const message = cleanText(error instanceof Error ? error.message : \"FCM delivery failed\", 180);\n            failures.push({ channel: \"fcm\", subscriptionId: sub.id, message });\n            if (claimed && deliveryMessageId) {\n              await admin.rpc(\"finish_push_delivery\", { p_message_id: deliveryMessageId, p_subscription_id: sub.id, p_success: false, p_error: message });\n            }\n          }\n        }));",
    "after": "        await Promise.all(fcmSubs.map(async (sub) => {\n          const settings = settingsByUser.get(sub.user_id);\n          const finalPayload = { ...payload };\n          if (!isTest && settings?.hide_notif_preview === true) finalPayload.body = \"Новое сообщение\";\n          const result = await dispatchPushSubscription({\n            admin, messageId:deliveryMessageId, subscription:sub, payload:finalPayload,\n            deliver: async (boundPayload: Json) => {\n              const result=await sendFcm(sub.endpoint.slice(\"fcm://\".length), token, projectId, boundPayload, tag);\n              return {ok:result.ok,invalidSubscription:result.invalidToken};\n            },\n          });\n          if (result.status === \"skipped\") { deduplicated++; return; }\n          if (result.providerAccepted) sentFcm++;\n          else failedFcm++;\n          if (result.status === \"completion_unknown\") completionUnknown++;\n          if (result.removed) removed++;\n          if (result.status !== \"sent\") failures.push({channel:\"fcm\",subscriptionId:sub.id,message:result.status});\n        }));"
  },
  {
    "before": "const message = cleanText(error instanceof Error ? error.message : \"Invalid VAPID configuration\", 180);",
    "after": "const message = \"provider_unconfigured\"; // Web Push"
  },
  {
    "before": "const message = cleanText(error instanceof Error ? error.message : \"FCM configuration error\", 180);",
    "after": "const message = \"provider_unconfigured\"; // FCM"
  },
  {
    "before": "ok: failed === 0,\n      sent,",
    "after": "ok: failed === 0 && completionUnknown === 0,\n      completionUnknown,\n      sent,"
  },
  {
    "before": "failures: failures.slice(0, 20),",
    "after": "failures: failures.slice(0,20).map(({channel,status,message})=>({channel,status,message})),"
  },
  {
    "before": "    console.error(\"[send-web-push]\", error);\n    return json({ error: error instanceof Error ? error.message : \"Push delivery failed\" }, 500);",
    "after": "    console.error(\"[send-web-push] request failed\");\n    return json({ error: \"Push delivery failed\" }, 500);"
  }
];
export function patchPushEdge(source,{reverse=false}={}){
 if(typeof source!=='string')throw Error('Missing source');
 const edits=reverse?[...patches].reverse():patches;
 let next=source;
 for(const edit of edits){const before=reverse?edit.after:edit.before,after=reverse?edit.before:edit.after;if(next.split(before).length!==2)throw Error('Unexpected or ambiguous source; abort');next=next.replace(before,()=>after);}
 if(!reverse&&(/\badmin\.rpc\("(claim|finish)_push_delivery"/.test(next)||next.split('dispatchPushSubscription({').length!==3))throw Error('Incomplete v2 integration');
 return next;
}
