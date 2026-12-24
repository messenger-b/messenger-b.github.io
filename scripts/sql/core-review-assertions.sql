-- All checks execute in an isolated PostgreSQL instance; fail on any mismatch.
DO $$ BEGIN
 IF has_column_privilege('authenticated','public.chat_members','last_read_at','UPDATE') THEN RAISE EXCEPTION 'read timestamp writable'; END IF;
 IF has_column_privilege('authenticated','public.chat_members','last_read_message_id','UPDATE') THEN RAISE EXCEPTION 'read cursor writable'; END IF;
 IF NOT has_column_privilege('authenticated','public.chat_members','muted','UPDATE') OR NOT has_column_privilege('authenticated','public.chat_members','pinned_chat','UPDATE') THEN RAISE EXCEPTION 'preferences broken'; END IF;
 IF has_function_privilege('anon','public.mark_chat_read(bigint,bigint)','EXECUTE') THEN RAISE EXCEPTION 'anonymous RPC access'; END IF;
 IF (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN ('mb_chat_members_user_chat_idx','mb_friendships_addressee_idx','mb_schedule_class_day_lesson_idx','mb_homework_class_due_idx','mb_homework_progress_user_homework_idx'))<>5 THEN RAISE EXCEPTION 'missing candidate indexes'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
DO $$ BEGIN
 BEGIN
  UPDATE public.chat_members SET last_read_message_id=999 WHERE chat_id=1;
  RAISE EXCEPTION 'direct cursor update succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.chat_members SET muted=true,pinned_chat=true WHERE chat_id=1;
 IF NOT EXISTS(SELECT 1 FROM public.chat_members WHERE chat_id=1 AND muted AND pinned_chat) THEN RAISE EXCEPTION 'preference update failed'; END IF;
 PERFORM public.mark_chat_read(1,10);
 IF NOT EXISTS(SELECT 1 FROM public.chat_members WHERE chat_id=1 AND last_read_message_id=10) THEN RAISE EXCEPTION 'valid RPC failed'; END IF;
 PERFORM public.mark_chat_read(1,20);
 PERFORM public.mark_chat_read(1,999);
 PERFORM public.mark_chat_read(2,20);
 PERFORM public.mark_chat_read(1,11);
 PERFORM public.mark_chat_read(1,10);
 IF NOT EXISTS(SELECT 1 FROM public.chat_members WHERE chat_id=1 AND last_read_message_id=11) THEN RAISE EXCEPTION 'cursor validation failed'; END IF;
 IF EXISTS(SELECT 1 FROM public.chat_members WHERE chat_id=2) THEN RAISE EXCEPTION 'cross membership read'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.chat_members WHERE user_id='00000000-0000-4000-8000-000000000002' AND last_read_message_id<>0) THEN RAISE EXCEPTION 'other member changed'; END IF;
END $$;
SELECT 'SQL_CORE_REVIEW_RESULT=PASS' AS result;
