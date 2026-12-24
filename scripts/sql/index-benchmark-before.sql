-- Representative synthetic cardinalities, not a production workload.
INSERT INTO public.chat_members(chat_id,user_id) SELECT g+100,md5((g%40000)::text)::uuid FROM generate_series(1,80000) g;
INSERT INTO public.friendships(id,requester_id,addressee_id) SELECT g,md5(('r'||g)::text)::uuid,md5((g%40000)::text)::uuid FROM generate_series(1,80000) g;
INSERT INTO public.schedule_items SELECT g,g%2000,(g%7)+1,(g%8)+1 FROM generate_series(1,80000) g;
INSERT INTO public.homework_items SELECT g,g%2000,date '2026-01-01'+(g%365) FROM generate_series(1,80000) g;
INSERT INTO public.homework_progress SELECT g,md5((g%40000)::text)::uuid,false FROM generate_series(1,80000) g;
ANALYZE public.chat_members; ANALYZE public.friendships; ANALYZE public.schedule_items; ANALYZE public.homework_items; ANALYZE public.homework_progress;
CREATE TEMP TABLE mb_bench(label text,phase text,blocks bigint,time_ms numeric,index_seen boolean);
CREATE FUNCTION pg_temp.capture_plan(p_label text,p_phase text,p_query text,p_index text) RETURNS void LANGUAGE plpgsql
AS $$
DECLARE v_plan jsonb; v_root jsonb;
BEGIN
 EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '||p_query INTO v_plan;
 v_root:=v_plan->0->'Plan';
 INSERT INTO mb_bench VALUES(p_label,p_phase,coalesce((v_root->>'Shared Hit Blocks')::bigint,0)+coalesce((v_root->>'Shared Read Blocks')::bigint,0),(v_plan->0->>'Execution Time')::numeric,position(p_index in v_plan::text)>0);
END $$;
CREATE FUNCTION pg_temp.run_bench(p_phase text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_temp.capture_plan('membership',p_phase,'SELECT chat_id FROM public.chat_members WHERE user_id=md5(''1234'')::uuid','mb_chat_members_user_chat_idx');
 PERFORM pg_temp.capture_plan('friendships',p_phase,'SELECT * FROM public.friendships WHERE addressee_id=md5(''1234'')::uuid','mb_friendships_addressee_idx');
 PERFORM pg_temp.capture_plan('schedule',p_phase,'SELECT * FROM public.schedule_items WHERE class_id=1234 ORDER BY day_of_week,lesson_number','mb_schedule_class_day_lesson_idx');
 PERFORM pg_temp.capture_plan('homework',p_phase,'SELECT * FROM public.homework_items WHERE class_id=1234 ORDER BY due_date','mb_homework_class_due_idx');
 PERFORM pg_temp.capture_plan('progress',p_phase,'SELECT * FROM public.homework_progress WHERE user_id=md5(''1234'')::uuid','mb_homework_progress_user_homework_idx');
END $$;
SELECT pg_temp.run_bench('before');
