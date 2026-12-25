BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
ALTER TABLE public.push_delivery_attempts ADD COLUMN lease_id uuid;
-- A worker may claim only the exact subscription snapshot it read. A new
-- attempt gets a unique fence. Completion is compare-and-set on that fence.
CREATE FUNCTION public.claim_push_delivery_v2(p_message_id bigint,p_subscription_id bigint,p_expected_user_id uuid,p_expected_updated_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE v_lease uuid:=pg_catalog.gen_random_uuid(); v_claimed uuid;
BEGIN
 IF p_message_id IS NULL OR p_subscription_id IS NULL OR p_expected_user_id IS NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(
   SELECT 1 FROM public.messages m
   JOIN public.chats c ON c.id=m.chat_id
   JOIN public.push_subscriptions s ON s.id=p_subscription_id AND s.user_id=p_expected_user_id
   JOIN public.chat_members actor ON actor.chat_id=m.chat_id AND actor.user_id=m.sender_id
   JOIN public.chat_members recipient ON recipient.chat_id=m.chat_id AND recipient.user_id=s.user_id
   WHERE m.id=p_message_id AND m.deleted_at IS NULL AND m.sender_id<>s.user_id
   AND s.updated_at IS NOT DISTINCT FROM p_expected_updated_at AND NOT coalesce(recipient.muted,false)
   AND NOT EXISTS(SELECT 1 FROM public.user_settings us WHERE us.user_id=s.user_id AND us.desktop_notifications=false)
   AND (c.type<>'dm' OR NOT EXISTS(
     SELECT 1 FROM public.blocked_users b WHERE (b.blocker_id=m.sender_id AND b.blocked_id=s.user_id)
       OR (b.blocker_id=s.user_id AND b.blocked_id=m.sender_id)))
 ) THEN RETURN NULL; END IF;
 INSERT INTO public.push_delivery_attempts(message_id,subscription_id,status,attempt_count,last_attempt_at,lease_id)
 VALUES(p_message_id,p_subscription_id,'sending',1,pg_catalog.clock_timestamp(),v_lease)
 ON CONFLICT(message_id,subscription_id) DO UPDATE SET
 status='sending',attempt_count=public.push_delivery_attempts.attempt_count+1,last_attempt_at=pg_catalog.clock_timestamp(),
 last_error=NULL,delivered_at=NULL,lease_id=v_lease
 WHERE (public.push_delivery_attempts.status='failed' AND public.push_delivery_attempts.last_attempt_at<pg_catalog.clock_timestamp()-interval '45 seconds')
 OR (public.push_delivery_attempts.status='sending' AND public.push_delivery_attempts.last_attempt_at<pg_catalog.clock_timestamp()-interval '3 minutes')
 RETURNING lease_id INTO v_claimed;
 RETURN v_claimed;
END $$;
CREATE FUNCTION public.finish_push_delivery_v2(p_message_id bigint,p_subscription_id bigint,p_lease_id uuid,p_success boolean,p_error_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE v_changed boolean;
BEGIN
 IF p_lease_id IS NULL OR p_success IS NULL THEN RETURN false; END IF;
 UPDATE public.push_delivery_attempts SET status=CASE WHEN p_success THEN 'sent' ELSE 'failed' END,
 delivered_at=CASE WHEN p_success THEN pg_catalog.clock_timestamp() ELSE NULL END,
 -- Do not persist provider response text, which may contain endpoint data.
 last_error=CASE WHEN p_success THEN NULL ELSE CASE WHEN p_error_code IN ('provider_rejected','transport_unknown','invalid_subscription','provider_unconfigured') THEN p_error_code ELSE 'delivery_failed' END END
 WHERE message_id=p_message_id AND subscription_id=p_subscription_id AND lease_id=p_lease_id AND status='sending'
 RETURNING true INTO v_changed;
 RETURN coalesce(v_changed,false);
END $$;
-- Compatibility: old workers can finish their own pre-v2 claims only. Once a
-- row is fenced, old workers cannot claim it or overwrite a v2 completion.
CREATE OR REPLACE FUNCTION public.claim_push_delivery(p_message_id bigint,p_subscription_id bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE v_claimed boolean;
BEGIN
 IF p_message_id IS NULL OR p_subscription_id IS NULL THEN RETURN false; END IF;
 INSERT INTO public.push_delivery_attempts(message_id,subscription_id,status,attempt_count,last_attempt_at)
 VALUES(p_message_id,p_subscription_id,'sending',1,pg_catalog.clock_timestamp())
 ON CONFLICT(message_id,subscription_id) DO UPDATE SET status='sending',
 attempt_count=public.push_delivery_attempts.attempt_count+1,last_attempt_at=pg_catalog.clock_timestamp(),last_error=NULL
 WHERE public.push_delivery_attempts.lease_id IS NULL AND (
 (public.push_delivery_attempts.status='failed' AND public.push_delivery_attempts.last_attempt_at<pg_catalog.clock_timestamp()-interval '45 seconds')
 OR (public.push_delivery_attempts.status='sending' AND public.push_delivery_attempts.last_attempt_at<pg_catalog.clock_timestamp()-interval '3 minutes'))
 RETURNING true INTO v_claimed;
 RETURN coalesce(v_claimed,false);
END $$;
CREATE OR REPLACE FUNCTION public.finish_push_delivery(p_message_id bigint,p_subscription_id bigint,p_success boolean,p_error text DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$
 UPDATE public.push_delivery_attempts SET status=CASE WHEN p_success THEN 'sent' ELSE 'failed' END,
 delivered_at=CASE WHEN p_success THEN pg_catalog.clock_timestamp() ELSE NULL END,
 last_error=CASE WHEN p_success THEN NULL ELSE 'delivery_failed' END
 WHERE message_id=p_message_id AND subscription_id=p_subscription_id AND lease_id IS NULL AND status='sending' AND p_success IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.claim_push_delivery_v2(bigint,bigint,uuid,timestamptz),public.finish_push_delivery_v2(bigint,bigint,uuid,boolean,text),public.claim_push_delivery(bigint,bigint),public.finish_push_delivery(bigint,bigint,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_push_delivery_v2(bigint,bigint,uuid,timestamptz),public.finish_push_delivery_v2(bigint,bigint,uuid,boolean,text),public.claim_push_delivery(bigint,bigint),public.finish_push_delivery(bigint,bigint,boolean,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
