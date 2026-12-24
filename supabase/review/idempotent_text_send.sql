-- REVIEW CANDIDATE. Not a migration. Disposable PostgreSQL only.
BEGIN;
ALTER TABLE public.messages ADD COLUMN client_operation_id uuid;
ALTER TABLE public.messages ADD COLUMN client_operation_hash bytea;
ALTER TABLE public.messages ADD CONSTRAINT mb_operation_pair CHECK
 ((client_operation_id IS NULL AND client_operation_hash IS NULL) OR
  (client_operation_id IS NOT NULL AND client_operation_hash IS NOT NULL AND octet_length(client_operation_hash)=32));
CREATE UNIQUE INDEX mb_message_operation_unique ON public.messages(sender_id,chat_id,client_operation_id);
-- Existing table-level SELECT/INSERT grants cover these columns. No UPDATE grant.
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
 IF p_reply_to_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.messages WHERE id=p_reply_to_id AND chat_id=p_chat_id) THEN
  RAISE EXCEPTION 'invalid reply' USING ERRCODE='22023';
 END IF;
 v_hash:=pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_content,p_reply_to_id,p_forwarded_from_name)::text,'UTF8'));
 INSERT INTO public.messages(chat_id,sender_id,content,msg_type,reply_to_id,forwarded_from_name,client_operation_id,client_operation_hash)
 VALUES(p_chat_id,v_user,p_content,'text',p_reply_to_id,p_forwarded_from_name,p_operation_id,v_hash)
 ON CONFLICT(sender_id,chat_id,client_operation_id) DO NOTHING RETURNING id INTO v_id;
 IF v_id IS NOT NULL THEN RETURN v_id; END IF;
 -- READ COMMITTED: this statement sees the committed conflicting insert.
 SELECT id,client_operation_hash INTO v_id,v_existing FROM public.messages
 WHERE sender_id=v_user AND chat_id=p_chat_id AND client_operation_id=p_operation_id;
 IF v_id IS NULL OR v_existing IS DISTINCT FROM v_hash THEN
  RAISE EXCEPTION 'operation conflicts with original request' USING ERRCODE='22023';
 END IF;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.send_text_once(bigint,uuid,text,bigint,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.send_text_once(bigint,uuid,text,bigint,text) TO authenticated;
COMMIT;
