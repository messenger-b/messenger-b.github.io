-- Separate, invented schema, no production data.
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE TABLE public.chat_members(chat_id bigint,user_id uuid,can_post boolean,PRIMARY KEY(chat_id,user_id));
INSERT INTO public.chat_members VALUES (1,'00000000-0000-4000-8000-000000000001',true),(1,'00000000-0000-4000-8000-000000000002',true),(2,'00000000-0000-4000-8000-000000000002',true),(3,'00000000-0000-4000-8000-000000000001',false);
CREATE FUNCTION public.can_post_in_chat(p_chat_id bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$SELECT coalesce((SELECT can_post FROM public.chat_members WHERE chat_id=p_chat_id AND user_id=auth.uid()),false)$$;
CREATE FUNCTION public.is_chat_member(p_chat_id bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$SELECT EXISTS(SELECT 1 FROM public.chat_members WHERE chat_id=p_chat_id AND user_id=auth.uid())$$;
CREATE TABLE public.messages(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,chat_id bigint NOT NULL,sender_id uuid,content text NOT NULL DEFAULT '',msg_type text NOT NULL DEFAULT 'text',reply_to_id bigint REFERENCES public.messages(id),forwarded_from_name text,edited_at timestamptz,deleted_at timestamptz);
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY msg_read ON public.messages FOR SELECT TO authenticated USING(public.is_chat_member(chat_id));
CREATE POLICY msg_insert ON public.messages FOR INSERT TO authenticated WITH CHECK(sender_id=auth.uid() AND public.can_post_in_chat(chat_id));
CREATE POLICY msg_edit ON public.messages FOR UPDATE TO authenticated USING(sender_id=auth.uid()) WITH CHECK(sender_id=auth.uid());
GRANT SELECT,INSERT ON public.messages TO authenticated;
GRANT UPDATE(content,edited_at,deleted_at) ON public.messages TO authenticated;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO authenticated;
INSERT INTO public.messages(chat_id,sender_id,content) VALUES (2,'00000000-0000-4000-8000-000000000002','other chat'),(1,'00000000-0000-4000-8000-000000000002','reply');
