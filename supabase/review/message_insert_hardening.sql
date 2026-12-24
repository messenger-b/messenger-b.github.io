-- REVIEW CANDIDATE. Disposable environment only; not a deployed migration.
-- Depends on the canonical Storage policies and existing membership helpers.
BEGIN;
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
COMMIT;
