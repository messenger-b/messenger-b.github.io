DO $$ BEGIN
 IF has_function_privilege('anon','public.send_text_once(bigint,uuid,text,bigint,text)','EXECUTE') THEN RAISE EXCEPTION 'anonymous execute'; END IF;
 IF has_table_privilege('authenticated','messenger_private.text_send_operations','UPDATE') OR has_table_privilege('authenticated','messenger_private.text_send_operations','DELETE') THEN RAISE EXCEPTION 'operation mutable'; END IF;
 IF has_schema_privilege('anon','messenger_private','USAGE') THEN RAISE EXCEPTION 'anonymous ledger access'; END IF;
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='messages' AND column_name IN ('client_operation_id','client_operation_hash','request_hash')) THEN RAISE EXCEPTION 'ledger metadata leaked into messages'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
DO $$
DECLARE k uuid:='10000000-0000-4000-8000-000000000001'; a bigint; b bigint;
BEGIN
 a:=public.send_text_once(1,k,'same text',2);
 b:=public.send_text_once(1,k,'same text',2);
 IF a<>b OR (SELECT count(*) FROM messenger_private.text_send_operations WHERE operation_id=k)<>1 THEN RAISE EXCEPTION 'duplicate'; END IF;
 BEGIN PERFORM public.send_text_once(1,k,'different text',2); RAISE EXCEPTION 'mismatch accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 UPDATE public.messages SET content='edited',edited_at=now() WHERE id=a;
 IF public.send_text_once(1,k,'same text',2)<>a THEN RAISE EXCEPTION 'edit broke replay'; END IF;
 UPDATE public.messages SET content='',deleted_at=now() WHERE id=a;
 IF public.send_text_once(1,k,'same text',2)<>a THEN RAISE EXCEPTION 'delete broke replay'; END IF;
 BEGIN PERFORM public.send_text_once(1,k,'same text',1); RAISE EXCEPTION 'cross-chat reply'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.send_text_once(2,k,'same text'); RAISE EXCEPTION 'unauthorized chat'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.send_text_once(3,k,'same text'); RAISE EXCEPTION 'read-only chat'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.send_text_once(1,NULL,'same text'); RAISE EXCEPTION 'null key'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.send_text_once(1,k,'   '); RAISE EXCEPTION 'empty message'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM messenger_private.text_send_operations) THEN RAISE EXCEPTION 'other user operation visible'; END IF;
 PERFORM public.send_text_once(1,'10000000-0000-4000-8000-000000000001','another user');
 IF (SELECT count(*) FROM messenger_private.text_send_operations)<>1 THEN RAISE EXCEPTION 'own operation isolation broken'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM messenger_private.text_send_operations WHERE operation_id='10000000-0000-4000-8000-000000000001')<>2 THEN RAISE EXCEPTION 'user scope broken'; END IF;
END $$;
-- A hard-deleted message keeps its ledger entry; replay cannot create a new row.
DELETE FROM public.messages WHERE id=(SELECT message_id FROM messenger_private.text_send_operations WHERE sender_id='00000000-0000-4000-8000-000000000001' AND operation_id='10000000-0000-4000-8000-000000000001');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
DO $$ DECLARE old_id bigint; new_id bigint; BEGIN
 SELECT message_id INTO old_id FROM messenger_private.text_send_operations WHERE operation_id='10000000-0000-4000-8000-000000000001';
 new_id:=public.send_text_once(1,'10000000-0000-4000-8000-000000000001','same text',2);
 IF old_id<>new_id OR EXISTS(SELECT 1 FROM public.messages WHERE id=new_id) THEN RAISE EXCEPTION 'hard deletion replay recreated message'; END IF;
END $$;
RESET ROLE;
SELECT 'SQL_SEND_ONCE_RESULT=PASS' AS result;
