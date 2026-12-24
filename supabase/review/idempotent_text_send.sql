-- REVIEW CANDIDATE. Not a migration. Disposable PostgreSQL only.
BEGIN;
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
COMMIT;
