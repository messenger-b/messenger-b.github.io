-- Remove an unused exposed helper RPC. Its callers are SECURITY DEFINER functions
-- owned by postgres; no RLS policy references it and the browser does not call it.
begin;
revoke execute on function public.can_view_last_seen(uuid) from public, anon, authenticated;
commit;
notify pgrst, 'reload schema';
