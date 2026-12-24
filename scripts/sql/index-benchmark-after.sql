ANALYZE public.chat_members; ANALYZE public.friendships; ANALYZE public.schedule_items; ANALYZE public.homework_items; ANALYZE public.homework_progress;
SELECT pg_temp.run_bench('after');
DO $$ BEGIN
 IF (SELECT count(*) FROM mb_bench)<>10 THEN RAISE EXCEPTION 'incomplete plans'; END IF;
 IF EXISTS(SELECT 1 FROM mb_bench b JOIN mb_bench a USING(label) WHERE b.phase='before' AND a.phase='after' AND (b.index_seen OR NOT a.index_seen OR a.blocks>=b.blocks)) THEN RAISE EXCEPTION 'index plan did not reduce buffer accesses'; END IF;
END $$;
SELECT 'MB_BENCH '||jsonb_build_object('query',b.label,'before_blocks',b.blocks,'after_blocks',a.blocks,'before_ms',b.time_ms,'after_ms',a.time_ms)::text
FROM mb_bench b JOIN mb_bench a USING(label) WHERE b.phase='before' AND a.phase='after' ORDER BY b.label;
SELECT 'SQL_INDEX_BENCH_RESULT=PASS';
