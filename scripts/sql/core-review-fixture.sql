-- Synthetic schema, not a production dump. All identities and rows invented.
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE TABLE public.chat_members(chat_id bigint,user_id uuid,last_read_at timestamptz,last_read_message_id bigint,muted boolean DEFAULT false,pinned_chat boolean DEFAULT false,PRIMARY KEY(chat_id,user_id));
CREATE TABLE public.messages(id bigint PRIMARY KEY,chat_id bigint NOT NULL);
CREATE TABLE public.friendships(id bigint PRIMARY KEY,requester_id uuid,addressee_id uuid,UNIQUE(requester_id,addressee_id));
CREATE TABLE public.schedule_items(id bigint PRIMARY KEY,class_id bigint,day_of_week integer,lesson_number integer);
CREATE TABLE public.homework_items(id bigint PRIMARY KEY,class_id bigint,due_date date);
CREATE TABLE public.homework_progress(homework_id bigint,user_id uuid,completed boolean,PRIMARY KEY(homework_id,user_id));
ALTER TABLE public.chat_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_member_select ON public.chat_members FOR SELECT TO authenticated USING(user_id=auth.uid());
CREATE POLICY own_member_update ON public.chat_members FOR UPDATE TO authenticated USING(user_id=auth.uid()) WITH CHECK(user_id=auth.uid());
GRANT SELECT ON public.chat_members TO authenticated;
GRANT UPDATE(last_read_at,last_read_message_id,muted,pinned_chat) ON public.chat_members TO authenticated;
CREATE FUNCTION public.mark_chat_read(p_chat_id bigint,p_message_id bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$ BEGIN
 IF auth.uid() IS NULL OR p_chat_id IS NULL OR p_message_id IS NULL OR p_message_id<=0 THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.messages m WHERE m.id=p_message_id AND m.chat_id=p_chat_id) THEN RETURN; END IF;
 UPDATE public.chat_members cm SET last_read_message_id=p_message_id,last_read_at=now()
 WHERE cm.chat_id=p_chat_id AND cm.user_id=auth.uid() AND coalesce(cm.last_read_message_id,0)<p_message_id;
END $$;
REVOKE ALL ON FUNCTION public.mark_chat_read(bigint,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_chat_read(bigint,bigint) TO authenticated;
INSERT INTO public.chat_members(chat_id,user_id,last_read_message_id) VALUES
(1,'00000000-0000-4000-8000-000000000001',0),(1,'00000000-0000-4000-8000-000000000002',0),(2,'00000000-0000-4000-8000-000000000002',0);
INSERT INTO public.messages VALUES (10,1),(11,1),(20,2);
