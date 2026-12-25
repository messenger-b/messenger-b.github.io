BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';

CREATE SCHEMA messenger_private;
REVOKE ALL ON SCHEMA messenger_private FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA messenger_private TO authenticated;
CREATE TABLE messenger_private.text_send_operations(
 sender_id uuid NOT NULL,
 chat_id bigint NOT NULL,
 operation_id uuid NOT NULL,
 request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 message_id bigint NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(sender_id,chat_id,operation_id)
);
ALTER TABLE messenger_private.text_send_operations ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_operation_read ON messenger_private.text_send_operations FOR SELECT TO authenticated USING(sender_id=(SELECT auth.uid()));
CREATE POLICY own_operation_insert ON messenger_private.text_send_operations FOR INSERT TO authenticated WITH CHECK(sender_id=(SELECT auth.uid()));
REVOKE ALL ON TABLE messenger_private.text_send_operations FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON TABLE messenger_private.text_send_operations TO authenticated;
-- Do not expose messenger_private in the PostgREST schema allowlist.
CREATE FUNCTION public.send_text_once(p_chat_id bigint,p_operation_id uuid,p_content text,p_reply_to_id bigint DEFAULT NULL,p_forwarded_from_name text DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE v_user uuid:=auth.uid(); v_id bigint; v_existing bytea; v_hash bytea;
BEGIN
 IF v_user IS NULL OR NOT coalesce(public.can_post_in_chat(p_chat_id),false) THEN
  RAISE EXCEPTION 'posting not allowed' USING ERRCODE='42501';
 END IF;
 IF p_operation_id IS NULL OR p_chat_id IS NULL OR p_content IS NULL OR char_length(btrim(p_content))=0 OR char_length(p_content)>16000 OR char_length(coalesce(p_forwarded_from_name,''))>256 THEN
  RAISE EXCEPTION 'invalid message' USING ERRCODE='22023';
 END IF;
 v_hash:=pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_content,p_reply_to_id,p_forwarded_from_name)::text,'UTF8'));
 -- Serialize only identical operation scopes. Hash collisions may delay unrelated
 -- operations but cannot alias them: the full tuple is the ledger primary key.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text||':'||p_chat_id::text||':'||p_operation_id::text,0));
 SELECT message_id,request_hash INTO v_id,v_existing FROM messenger_private.text_send_operations
 WHERE sender_id=v_user AND chat_id=p_chat_id AND operation_id=p_operation_id;
 IF FOUND THEN
  IF v_existing IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'operation conflicts with original request' USING ERRCODE='22023'; END IF;
  RETURN v_id;
 END IF;
 IF p_reply_to_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.messages WHERE id=p_reply_to_id AND chat_id=p_chat_id) THEN
  RAISE EXCEPTION 'invalid reply' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.messages(chat_id,sender_id,content,msg_type,reply_to_id,forwarded_from_name)
 VALUES(p_chat_id,v_user,p_content,'text',p_reply_to_id,p_forwarded_from_name) RETURNING id INTO v_id;
 INSERT INTO messenger_private.text_send_operations(sender_id,chat_id,operation_id,request_hash,message_id)
 VALUES(v_user,p_chat_id,p_operation_id,v_hash,v_id);
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.send_text_once(bigint,uuid,text,bigint,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.send_text_once(bigint,uuid,text,bigint,text) TO authenticated;


CREATE FUNCTION public.send_poll_once(p_chat_id bigint,p_operation_id uuid,p_question text,p_options jsonb,p_allow_multiple boolean,p_is_anonymous boolean,p_reply_to_id bigint DEFAULT NULL,p_forwarded_from_name text DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE v_user uuid:=auth.uid(); v_id bigint; v_existing bytea; v_hash bytea;
BEGIN
 IF v_user IS NULL OR NOT coalesce(public.can_post_in_chat(p_chat_id),false) THEN RAISE EXCEPTION 'posting not allowed' USING ERRCODE='42501'; END IF;
 IF p_operation_id IS NULL THEN RAISE EXCEPTION 'invalid operation' USING ERRCODE='22023'; END IF;
 v_hash:=pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array('poll',p_question,p_options,p_allow_multiple,p_is_anonymous,p_reply_to_id,p_forwarded_from_name)::text,'UTF8'));
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text||':'||p_chat_id::text||':'||p_operation_id::text,0));
 SELECT message_id,request_hash INTO v_id,v_existing FROM messenger_private.text_send_operations WHERE sender_id=v_user AND chat_id=p_chat_id AND operation_id=p_operation_id;
 IF FOUND THEN
  IF v_existing IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'operation conflicts with original request' USING ERRCODE='22023'; END IF;
  RETURN v_id;
 END IF;
 v_id:=public.create_poll_message(p_chat_id,p_question,p_options,p_allow_multiple,p_is_anonymous,p_reply_to_id,p_forwarded_from_name);
 INSERT INTO messenger_private.text_send_operations(sender_id,chat_id,operation_id,request_hash,message_id) VALUES(v_user,p_chat_id,p_operation_id,v_hash,v_id);
 RETURN v_id;
END $$;
CREATE FUNCTION public.send_attachment_once(p_chat_id bigint,p_operation_id uuid,p_path text,p_name text,p_content text DEFAULT '',p_reply_to_id bigint DEFAULT NULL,p_voice_duration double precision DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE v_user uuid:=auth.uid(); v_id bigint; v_existing bytea; v_hash bytea; v_metadata jsonb; v_size bigint; v_mime text; v_type text; v_prefix text;
BEGIN
 IF v_user IS NULL OR NOT coalesce(public.can_post_in_chat(p_chat_id),false) THEN RAISE EXCEPTION 'posting not allowed' USING ERRCODE='42501'; END IF;
 v_prefix:='chat_'||p_chat_id::text||'/'||v_user::text||'/';
 IF p_operation_id IS NULL OR p_path IS NULL OR left(p_path,length(v_prefix))<>v_prefix OR substring(p_path from length(v_prefix)+1) !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9]{1,10}$'
 OR p_name IS NULL OR char_length(btrim(p_name))=0 OR char_length(p_name)>255 OR p_name ~ '[[:cntrl:]]'
 OR p_content IS NULL OR char_length(p_content)>16000
 OR (p_voice_duration IS NOT NULL AND NOT(p_voice_duration BETWEEN 0 AND 3600)) THEN RAISE EXCEPTION 'invalid attachment request' USING ERRCODE='22023'; END IF;
 v_hash:=pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array('attachment',p_path,p_name,p_content,p_reply_to_id,p_voice_duration)::text,'UTF8'));
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text||':'||p_chat_id::text||':'||p_operation_id::text,0));
 SELECT message_id,request_hash INTO v_id,v_existing FROM messenger_private.text_send_operations WHERE sender_id=v_user AND chat_id=p_chat_id AND operation_id=p_operation_id;
 IF FOUND THEN
  IF v_existing IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'operation conflicts with original request' USING ERRCODE='22023'; END IF;
  RETURN v_id;
 END IF;
 IF p_reply_to_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.messages WHERE id=p_reply_to_id AND chat_id=p_chat_id AND deleted_at IS NULL) THEN RAISE EXCEPTION 'invalid reply' USING ERRCODE='22023'; END IF;
 SELECT metadata INTO v_metadata FROM storage.objects WHERE bucket_id='messenger-files' AND name=p_path AND owner_id=v_user::text;
 IF NOT FOUND OR coalesce(v_metadata->>'size','') !~ '^[0-9]{1,10}$' THEN RAISE EXCEPTION 'object unavailable' USING ERRCODE='42501'; END IF;
 v_size:=(v_metadata->>'size')::bigint;
 IF v_size NOT BETWEEN 1 AND 26214400 THEN RAISE EXCEPTION 'invalid size' USING ERRCODE='22023'; END IF;
 v_mime:=coalesce(nullif(v_metadata->>'mimetype',''),'application/octet-stream');
 v_type:=CASE WHEN v_mime LIKE 'audio/%' THEN 'voice' WHEN v_mime LIKE 'image/%' THEN 'image' ELSE 'file' END;
 INSERT INTO public.messages(chat_id,sender_id,content,msg_type,reply_to_id,attachment_url,attachment_name,attachment_mime,attachment_size,voice_duration)
 VALUES(p_chat_id,v_user,p_content,v_type,p_reply_to_id,p_path,p_name,v_mime,v_size,CASE WHEN v_type='voice' THEN p_voice_duration ELSE NULL END) RETURNING id INTO v_id;
 INSERT INTO messenger_private.text_send_operations(sender_id,chat_id,operation_id,request_hash,message_id) VALUES(v_user,p_chat_id,p_operation_id,v_hash,v_id);
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.send_poll_once(bigint,uuid,text,jsonb,boolean,boolean,bigint,text),public.send_attachment_once(bigint,uuid,text,text,text,bigint,double precision) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.send_poll_once(bigint,uuid,text,jsonb,boolean,boolean,bigint,text),public.send_attachment_once(bigint,uuid,text,text,text,bigint,double precision) TO authenticated;


-- Explicitly remove both table and any column grants on server-owned fields.
REVOKE INSERT ON TABLE public.messages FROM authenticated;
REVOKE INSERT(id,created_at,edited_at,deleted_at) ON public.messages FROM authenticated;
GRANT INSERT(chat_id,sender_id,content,msg_type,reply_to_id,forwarded_from_name,
 attachment_url,attachment_name,attachment_mime,attachment_size,voice_duration)
 ON public.messages TO authenticated;
ALTER POLICY messages_insert_allowed ON public.messages TO authenticated
 WITH CHECK(sender_id=(SELECT auth.uid()) AND public.can_post_in_chat(chat_id)
   AND msg_type IN ('text','image','voice','file'));
CREATE FUNCTION public.mb_validate_direct_message_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE v_user uuid:=auth.uid(); v_prefix text; v_metadata jsonb; v_mime text; v_size bigint;
BEGIN
 -- Trusted backend routines (including the existing transactional poll RPC)
 -- retain their own authorization contract. Direct Data API writes run as
 -- authenticated; this trigger does not grant any additional privileges.
 IF current_user<>'authenticated' THEN RETURN NEW; END IF;
 IF v_user IS NULL OR NEW.sender_id IS DISTINCT FROM v_user OR NOT coalesce(public.can_post_in_chat(NEW.chat_id),false) THEN
  RAISE EXCEPTION 'posting not allowed' USING ERRCODE='42501';
 END IF;
 IF NEW.reply_to_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.messages m WHERE m.id=NEW.reply_to_id AND m.chat_id=NEW.chat_id AND m.deleted_at IS NULL) THEN
  RAISE EXCEPTION 'invalid reply target' USING ERRCODE='22023';
 END IF;
 IF NEW.msg_type='text' THEN
  IF NEW.attachment_url IS NOT NULL OR NEW.attachment_name IS NOT NULL OR NEW.attachment_mime IS NOT NULL OR NEW.attachment_size IS NOT NULL OR NEW.voice_duration IS NOT NULL THEN
   RAISE EXCEPTION 'unexpected attachment fields' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
 END IF;
 IF NEW.msg_type NOT IN ('image','voice','file') THEN
  RAISE EXCEPTION 'direct message type not allowed' USING ERRCODE='42501';
 END IF;
 v_prefix:='chat_'||NEW.chat_id::text||'/'||v_user::text||'/';
 IF NEW.attachment_url IS NULL OR left(NEW.attachment_url,length(v_prefix))<>v_prefix OR
    substring(NEW.attachment_url from length(v_prefix)+1) !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9]{1,10}$' OR
    NEW.attachment_name IS NULL OR char_length(btrim(NEW.attachment_name))=0 OR char_length(NEW.attachment_name)>255 OR NEW.attachment_name~'[[:cntrl:]]' THEN
  RAISE EXCEPTION 'invalid attachment path or name' USING ERRCODE='22023';
 END IF;
 SELECT metadata INTO v_metadata FROM storage.objects
 WHERE bucket_id='messenger-files' AND name=NEW.attachment_url AND owner_id=v_user::text;
 IF NOT FOUND OR coalesce(v_metadata->>'size','') !~ '^[0-9]{1,10}$' THEN RAISE EXCEPTION 'object unavailable' USING ERRCODE='42501'; END IF;
 v_size:=(v_metadata->>'size')::bigint;
 IF v_size NOT BETWEEN 1 AND 26214400 THEN RAISE EXCEPTION 'invalid object size' USING ERRCODE='22023'; END IF;
 v_mime:=coalesce(nullif(v_metadata->>'mimetype',''),'application/octet-stream');
 NEW.attachment_size:=v_size;
 NEW.attachment_mime:=v_mime;
 NEW.msg_type:=CASE WHEN v_mime LIKE 'audio/%' THEN 'voice' WHEN v_mime LIKE 'image/%' THEN 'image' ELSE 'file' END;
 IF NEW.msg_type<>'voice' THEN NEW.voice_duration:=NULL;
 ELSIF NEW.voice_duration IS NOT NULL AND NOT(NEW.voice_duration BETWEEN 0 AND 3600) THEN
  RAISE EXCEPTION 'invalid voice duration' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.mb_validate_direct_message_insert() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER mb_validate_direct_message_insert BEFORE INSERT ON public.messages
 FOR EACH ROW EXECUTE FUNCTION public.mb_validate_direct_message_insert();

NOTIFY pgrst, 'reload schema';
COMMIT;
