BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
CREATE TABLE public.mb_chat_activity(
 chat_id bigint NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 action text NOT NULL CHECK(action IN ('typing','voice','stop')),
 expires_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(chat_id,user_id)
);
ALTER TABLE public.mb_chat_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mb_chat_activity FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT(chat_id,user_id,action),UPDATE(action) ON public.mb_chat_activity TO authenticated;
CREATE POLICY mb_activity_select ON public.mb_chat_activity FOR SELECT TO authenticated
 USING(public.is_chat_member(chat_id) AND (user_id=(SELECT auth.uid()) OR expires_at>now()));
CREATE POLICY mb_activity_insert ON public.mb_chat_activity FOR INSERT TO authenticated
 WITH CHECK(user_id=(SELECT auth.uid()) AND public.can_post_in_chat(chat_id)
   AND coalesce((SELECT s.show_typing FROM public.user_settings s WHERE s.user_id=(SELECT auth.uid())),true));
CREATE POLICY mb_activity_update ON public.mb_chat_activity FOR UPDATE TO authenticated
 USING(user_id=(SELECT auth.uid()) AND public.can_post_in_chat(chat_id))
 WITH CHECK(user_id=(SELECT auth.uid()) AND public.can_post_in_chat(chat_id)
   AND (action='stop' OR coalesce((SELECT s.show_typing FROM public.user_settings s WHERE s.user_id=(SELECT auth.uid())),true)));
CREATE FUNCTION public.mb_activity_stamp() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$ BEGIN NEW.expires_at:=pg_catalog.clock_timestamp()+interval '5 seconds'; RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.mb_activity_stamp() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER mb_activity_stamp BEFORE INSERT OR UPDATE ON public.mb_chat_activity FOR EACH ROW EXECUTE FUNCTION public.mb_activity_stamp();
CREATE FUNCTION public.mb_set_activity(p_chat_id bigint,p_action text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$ BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.can_post_in_chat(p_chat_id),false) THEN RAISE EXCEPTION 'not allowed' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('typing','voice','stop') THEN RAISE EXCEPTION 'invalid activity' USING ERRCODE='22023'; END IF;
 IF p_action='stop' THEN UPDATE public.mb_chat_activity SET action='stop' WHERE chat_id=p_chat_id AND user_id=auth.uid(); RETURN; END IF;
 INSERT INTO public.mb_chat_activity(chat_id,user_id,action) VALUES(p_chat_id,auth.uid(),p_action)
 ON CONFLICT(chat_id,user_id) DO UPDATE SET action=EXCLUDED.action;
END $$;
REVOKE ALL ON FUNCTION public.mb_set_activity(bigint,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.mb_set_activity(bigint,text) TO authenticated;
ALTER PUBLICATION supabase_realtime ADD TABLE public.mb_chat_activity;
-- Authenticated read-only personal data-channel admission. No client broadcast
-- or presence write policies. Postgres changes still enforce each table's RLS.
CREATE POLICY mb_personal_data_receive ON realtime.messages FOR SELECT TO authenticated
 USING(extension='broadcast' AND realtime.topic()='mb-data:'||(SELECT auth.uid())::text);
NOTIFY pgrst, 'reload schema';
COMMIT;
