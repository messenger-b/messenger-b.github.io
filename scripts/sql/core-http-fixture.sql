-- Invented local schema. No production schema dump, keys or records.
CREATE TABLE public.profiles(id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,display_name text NOT NULL DEFAULT '',last_seen timestamptz,avatar_url text);
CREATE TABLE public.chats(id bigint PRIMARY KEY);
CREATE TABLE public.chat_members(chat_id bigint REFERENCES public.chats(id) ON DELETE CASCADE,user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,can_post boolean NOT NULL DEFAULT true,last_read_at timestamptz,last_read_message_id bigint,muted boolean DEFAULT false,pinned_chat boolean DEFAULT false,PRIMARY KEY(chat_id,user_id));
CREATE TABLE public.user_settings(user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,show_typing boolean DEFAULT true);
CREATE FUNCTION public.is_chat_member(p_chat_id bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$SELECT EXISTS(SELECT 1 FROM public.chat_members WHERE chat_id=p_chat_id AND user_id=auth.uid())$$;
CREATE FUNCTION public.can_post_in_chat(p_chat_id bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$SELECT coalesce((SELECT can_post FROM public.chat_members WHERE chat_id=p_chat_id AND user_id=auth.uid()),false)$$;
CREATE FUNCTION public.can_view_profile(p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$SELECT auth.uid() IS NOT NULL AND p_user_id IS NOT NULL$$;
REVOKE ALL ON FUNCTION public.is_chat_member(bigint),public.can_post_in_chat(bigint),public.can_view_profile(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.is_chat_member(bigint),public.can_post_in_chat(bigint),public.can_view_profile(uuid) TO authenticated;
CREATE TABLE public.messages(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,chat_id bigint NOT NULL REFERENCES public.chats(id),sender_id uuid REFERENCES public.profiles(id),content text NOT NULL DEFAULT '',msg_type text NOT NULL DEFAULT 'text',reply_to_id bigint REFERENCES public.messages(id),forwarded_from_name text,attachment_url text,attachment_name text,attachment_mime text,attachment_size bigint,voice_duration double precision,edited_at timestamptz,deleted_at timestamptz,created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY profiles_read ON public.profiles FOR SELECT TO authenticated USING(true);
CREATE POLICY chats_read ON public.chats FOR SELECT TO authenticated USING(public.is_chat_member(id));
CREATE POLICY members_read ON public.chat_members FOR SELECT TO authenticated USING(public.is_chat_member(chat_id));
CREATE POLICY members_update ON public.chat_members FOR UPDATE TO authenticated USING(user_id=auth.uid()) WITH CHECK(user_id=auth.uid());
CREATE POLICY messages_read ON public.messages FOR SELECT TO authenticated USING(public.is_chat_member(chat_id));
CREATE POLICY messages_insert_allowed ON public.messages FOR INSERT TO authenticated WITH CHECK(sender_id=auth.uid() AND public.can_post_in_chat(chat_id));
CREATE POLICY messages_update ON public.messages FOR UPDATE TO authenticated USING(sender_id=auth.uid()) WITH CHECK(sender_id=auth.uid());
CREATE POLICY settings_own ON public.user_settings FOR ALL TO authenticated USING(user_id=auth.uid()) WITH CHECK(user_id=auth.uid());
REVOKE ALL ON public.profiles,public.chats,public.chat_members,public.messages,public.user_settings FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.profiles,public.chats,public.chat_members,public.messages,public.user_settings TO authenticated;
GRANT INSERT ON public.messages TO authenticated;
GRANT UPDATE(content,edited_at,deleted_at) ON public.messages TO authenticated;
GRANT UPDATE(muted,pinned_chat) ON public.chat_members TO authenticated;
GRANT UPDATE(show_typing) ON public.user_settings TO authenticated;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.profiles,public.chats,public.chat_members,public.messages,public.user_settings TO service_role;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role;
INSERT INTO public.chats VALUES(1),(2),(3);
INSERT INTO storage.buckets(id,name,public,file_size_limit) VALUES('messenger-files','messenger-files',false,26214400);

CREATE TABLE public.polls(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,message_id bigint NOT NULL UNIQUE REFERENCES public.messages(id),question text NOT NULL,options jsonb NOT NULL,allow_multiple boolean DEFAULT false,is_anonymous boolean DEFAULT false,closed boolean DEFAULT false);
ALTER TABLE public.polls ENABLE ROW LEVEL SECURITY;
CREATE POLICY poll_read ON public.polls FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.messages m WHERE m.id=message_id));
REVOKE ALL ON public.polls FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.polls TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.polls TO service_role;

-- Match deployed messages publication; activity publication comes from applied migration.
ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
