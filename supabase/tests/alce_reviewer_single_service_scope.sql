-- Post-migration assertions for Alce single-service reviewer scope.
-- Run only against a database where the migration has been applied.

do $$
declare
  v_nullable text;
  v_null_rows bigint;
  v_unique boolean;
  v_check text;
  v_policy_count integer;
  v_rpc text;
begin
  select is_nullable into v_nullable
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'alce_reviewers'
    and column_name = 'service_type';

  if v_nullable is distinct from 'NO' then
    raise exception 'alce_reviewers.service_type must be NOT NULL (got %)', v_nullable;
  end if;

  select count(*) into v_null_rows
  from public.alce_reviewers
  where service_type is null;

  if v_null_rows <> 0 then
    raise exception 'Found % reviewer rows with NULL service_type', v_null_rows;
  end if;

  select exists (
    select 1
    from pg_constraint
    where conrelid = 'public.alce_reviewers'::regclass
      and conname = 'alce_reviewers_user_id_unique'
      and contype = 'u'
  ) into v_unique;

  if not v_unique then
    raise exception 'Expected unique reviewer assignment per user';
  end if;

  select pg_get_constraintdef(oid) into v_check
  from pg_constraint
  where conrelid = 'public.alce_reviewers'::regclass
    and conname = 'alce_reviewers_service_type_check';

  if v_check is null or position('IS NOT NULL' in upper(v_check)) = 0 or position('IS NULL' in upper(v_check)) > 0 then
    raise exception 'Reviewer service_type check still permits NULL: %', v_check;
  end if;

  select count(*) into v_policy_count
  from pg_policies
  where (
    (schemaname = 'public' and tablename in ('alce_applications', 'alce_application_events'))
    or (schemaname = 'storage' and tablename = 'objects' and policyname = 'SELECT 1qpqz5v_0')
  )
    and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ilike '%service_type is null%';

  if v_policy_count <> 0 then
    raise exception 'A reviewer RLS/Storage policy still contains NULL wildcard semantics';
  end if;

  select pg_get_functiondef('public.alce_process_application(uuid,text,text)'::regprocedure)
    into v_rpc;

  if position('service_type is null' in lower(v_rpc)) > 0 then
    raise exception 'alce_process_application still contains NULL wildcard semantics';
  end if;
end;
$$;

-- Expected allowed values:
select unnest(array[
  'passport',
  'legal_entity',
  'employment',
  'civil_status_recall'
]) as allowed_service_type;
