-- Synthetic rows only; roles are local to the disposable container.
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE public.chats(id bigint PRIMARY KEY,type text NOT NULL);
CREATE TABLE public.messages(id bigint PRIMARY KEY,chat_id bigint NOT NULL REFERENCES public.chats(id),sender_id uuid,deleted_at timestamptz);
CREATE TABLE public.push_subscriptions(id bigint PRIMARY KEY,user_id uuid NOT NULL,updated_at timestamptz);
CREATE TABLE public.chat_members(chat_id bigint,user_id uuid,muted boolean DEFAULT false,PRIMARY KEY(chat_id,user_id));
CREATE TABLE public.user_settings(user_id uuid PRIMARY KEY,desktop_notifications boolean);
CREATE TABLE public.blocked_users(blocker_id uuid,blocked_id uuid,PRIMARY KEY(blocker_id,blocked_id));
GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;
INSERT INTO public.chats VALUES(1,'dm');
INSERT INTO public.messages VALUES(1,1,'00000000-0000-4000-8000-000000000001',NULL),(2,1,'00000000-0000-4000-8000-000000000001',NULL),(3,1,'00000000-0000-4000-8000-000000000001',NULL);
INSERT INTO public.push_subscriptions VALUES(1,'00000000-0000-4000-8000-000000000002','2026-01-01'),(2,'00000000-0000-4000-8000-000000000002','2026-01-01');
INSERT INTO public.chat_members VALUES(1,'00000000-0000-4000-8000-000000000001',false),(1,'00000000-0000-4000-8000-000000000002',false);
INSERT INTO public.user_settings VALUES('00000000-0000-4000-8000-000000000002',true);
