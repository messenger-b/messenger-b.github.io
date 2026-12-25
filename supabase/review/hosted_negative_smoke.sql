-- Read-only hosted negative smoke, no real identity or token.
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.profiles WHERE id='ffffffff-ffff-4fff-bfff-ffffffffffff'::uuid) OR EXISTS(SELECT 1 FROM public.chats WHERE id=-1) THEN RAISE EXCEPTION 'fixture identity collision'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','ffffffff-ffff-4fff-bfff-ffffffffffff',true);
DO $$ BEGIN
 IF auth.uid() IS DISTINCT FROM 'ffffffff-ffff-4fff-bfff-ffffffffffff'::uuid THEN RAISE EXCEPTION 'test identity not established'; END IF;
 BEGIN PERFORM public.send_text_once(-1,'10000000-0000-4000-8000-000000000001','synthetic'); RAISE EXCEPTION 'unexpected send grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.send_poll_once(-1,'10000000-0000-4000-8000-000000000002','synthetic','["a","b"]'::jsonb,false,false); RAISE EXCEPTION 'unexpected poll grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.send_attachment_once(-1,'10000000-0000-4000-8000-000000000003','chat_-1/synthetic/file.txt','file.txt'); RAISE EXCEPTION 'unexpected attachment grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.mb_set_activity(-1,'typing'); RAISE EXCEPTION 'unexpected activity grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.claim_push_delivery_v2(-1,-1,auth.uid(),now()); RAISE EXCEPTION 'unexpected push grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'MB_HOSTED_NEGATIVE=PASS' AS result;
