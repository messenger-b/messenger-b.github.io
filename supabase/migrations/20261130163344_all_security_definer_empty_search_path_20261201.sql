-- Pin every SECURITY DEFINER function in public to an empty search_path.
-- Function bodies use schema-qualified references. This prevents object shadowing
-- through writable schemas and covers functions that already had a fixed public path.
begin;
do $hardening$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
  loop
    execute format('alter function %s set search_path = %L', f.signature, '');
  end loop;
end
$hardening$;
commit;
notify pgrst, 'reload schema';
