-- READ ONLY. Fixed catalog checks; no production rows, credentials, names of
-- people or schema dump. A true result is a prerequisite, NOT release approval.
WITH checks(id,ok) AS (VALUES
 ('new_send_schema_absent',to_regnamespace('messenger_private') IS NULL),
 ('new_send_functions_absent',to_regprocedure('public.send_text_once(bigint,uuid,text,bigint,text)') IS NULL AND to_regprocedure('public.send_poll_once(bigint,uuid,text,jsonb,boolean,boolean,bigint,text)') IS NULL AND to_regprocedure('public.send_attachment_once(bigint,uuid,text,text,text,bigint,double precision)') IS NULL),
 ('send_helpers_available',to_regprocedure('public.can_post_in_chat(bigint)') IS NOT NULL AND to_regprocedure('public.is_chat_member(bigint)') IS NOT NULL AND to_regprocedure('public.create_poll_message(bigint,text,jsonb,boolean,boolean,bigint,text)') IS NOT NULL),
 ('message_insert_policy_present',(SELECT count(*)=1 FROM pg_policies WHERE schemaname='public' AND tablename='messages' AND policyname='messages_insert_allowed' AND cmd='INSERT')),
 ('one_permissive_message_insert_policy',(SELECT count(*)=1 FROM pg_policies WHERE schemaname='public' AND tablename='messages' AND cmd IN ('INSERT','ALL') AND permissive='PERMISSIVE')),
 ('no_table_level_member_update_grant',NOT has_table_privilege('authenticated','public.chat_members','UPDATE')),
 ('member_preferences_writable',has_column_privilege('authenticated','public.chat_members','muted','UPDATE') AND has_column_privilege('authenticated','public.chat_members','pinned_chat','UPDATE')),
 ('read_rpc_available',to_regprocedure('public.mark_chat_read(bigint,bigint)') IS NOT NULL),
 ('candidate_index_names_available',to_regclass('public.mb_chat_members_user_chat_idx') IS NULL AND to_regclass('public.mb_friendships_addressee_idx') IS NULL AND to_regclass('public.mb_schedule_class_day_lesson_idx') IS NULL AND to_regclass('public.mb_homework_class_due_idx') IS NULL AND to_regclass('public.mb_homework_progress_user_homework_idx') IS NULL),
 ('activity_table_absent',to_regclass('public.mb_chat_activity') IS NULL),
 ('realtime_publication_present',EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime')),
 ('no_existing_realtime_message_policies',NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='realtime' AND tablename='messages')),
 ('push_ledger_rls',EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('public.push_delivery_attempts') AND relrowsecurity)),
 ('push_ledger_private',NOT has_table_privilege('authenticated','public.push_delivery_attempts','SELECT') AND NOT has_table_privilege('anon','public.push_delivery_attempts','SELECT')),
 ('push_v1_server_only',has_function_privilege('service_role','public.claim_push_delivery(bigint,bigint)','EXECUTE') AND has_function_privilege('service_role','public.finish_push_delivery(bigint,bigint,boolean,text)','EXECUTE') AND NOT has_function_privilege('authenticated','public.claim_push_delivery(bigint,bigint)','EXECUTE') AND NOT has_function_privilege('anon','public.finish_push_delivery(bigint,bigint,boolean,text)','EXECUTE')),
 ('push_v2_absent',to_regprocedure('public.claim_push_delivery_v2(bigint,bigint,uuid,timestamptz)') IS NULL AND to_regprocedure('public.finish_push_delivery_v2(bigint,bigint,uuid,boolean,text)') IS NULL AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='push_delivery_attempts' AND column_name='lease_id')),
 ('push_invoker_permissions',has_table_privilege('service_role','public.push_delivery_attempts','INSERT') AND has_table_privilege('service_role','public.push_delivery_attempts','UPDATE') AND has_table_privilege('service_role','public.push_delivery_attempts','SELECT') AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['messages','chats','chat_members','push_subscriptions','blocked_users','user_settings']) AS t(name) WHERE NOT has_table_privilege('service_role','public.'||name,'SELECT')))
)
SELECT id,coalesce(ok,false) AS pass FROM checks ORDER BY id;
