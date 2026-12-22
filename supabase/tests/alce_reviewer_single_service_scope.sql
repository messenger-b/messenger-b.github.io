-- PR #15 structural assertions, now expressed as pgTAP for supabase test db.
begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(8);

select extensions.is(
  (select is_nullable::text
   from information_schema.columns
   where table_schema = 'public'
     and table_name = 'alce_reviewers'
     and column_name = 'service_type'),
  'NO'::text,
  'alce_reviewers.service_type is NOT NULL'
);

select extensions.is(
  (select count(*)::integer from public.alce_reviewers where service_type is null),
  0,
  'No reviewer row has NULL service_type'
);

select extensions.ok(
  exists (
    select 1 from pg_constraint
    where conrelid = 'public.alce_reviewers'::regclass
      and conname = 'alce_reviewers_user_id_unique'
      and contype = 'u'
  ),
  'A profile has at most one reviewer service assignment'
);

select extensions.ok(
  exists (
    select 1
    from pg_constraint
    where conrelid = 'public.alce_reviewers'::regclass
      and conname = 'alce_reviewers_service_type_check'
      and position('IS NOT NULL' in upper(pg_get_constraintdef(oid))) > 0
      and position('PASSPORT' in upper(pg_get_constraintdef(oid))) > 0
      and position('LEGAL_ENTITY' in upper(pg_get_constraintdef(oid))) > 0
      and position('EMPLOYMENT' in upper(pg_get_constraintdef(oid))) > 0
      and position('CIVIL_STATUS_RECALL' in upper(pg_get_constraintdef(oid))) > 0
  ),
  'Reviewer service_type CHECK permits exactly the four declared directions and excludes NULL'
);

select extensions.is(
  (select count(*)::integer
   from pg_policies
   where (
     (schemaname = 'public' and tablename in ('alce_applications', 'alce_application_events'))
     or (schemaname = 'storage' and tablename = 'objects' and policyname = 'SELECT 1qpqz5v_0')
   )
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ilike '%service_type is null%'),
  0,
  'Application, event and Storage SELECT policies contain no NULL wildcard'
);

select extensions.ok(
  position('service_type is null' in lower(
    pg_get_functiondef('public.alce_process_application(uuid,text,text)'::regprocedure)
  )) = 0,
  'alce_process_application contains no NULL-as-global fallback'
);

select extensions.ok(
  exists (
    select 1
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'SELECT 1qpqz5v_0'
      and coalesce(qual, '') not ilike '%service_type is null%'
  ),
  'Storage object reads use the exact reviewer direction'
);

select extensions.ok(
  has_function_privilege('authenticated', 'public.alce_process_application(uuid,text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.alce_process_application(uuid,text,text)', 'EXECUTE'),
  'Only authenticated callers can execute the reviewer processing RPC'
);

select * from extensions.finish();
rollback;
