-- Disposable CI baseline: INSERT policy reconstructed from production pg_policies (same predicate semantics)
-- on 2026-12-01. The policy is copied verbatim in intent; no production write.
-- PR #15 replaces only the SELECT policy. This INSERT policy remains part of the
-- pre-PR15 Storage baseline and is required to exercise applicant HTTP uploads.

drop policy if exists "INSERT 1qpqz5v_0" on storage.objects;

create policy "INSERT 1qpqz5v_0"
on storage.objects
for insert to authenticated
with check (
  bucket_id = 'alce-private'
  and (storage.foldername(name))[1] = 'applications'
  and (storage.foldername(name))[3] = (select auth.uid())::text
  and exists (
    select 1
    from public.alce_applications a
    where a.id::text = (storage.foldername(objects.name))[2]
      and a.applicant_id = (select auth.uid())
      and a.status = any (array['submitted'::text, 'needs_info'::text])
  )
);

-- The auth.users trigger lives in a Supabase-managed schema and is therefore
-- intentionally excluded from the public-only schema dump. Recreate the exact
-- production trigger that invokes the captured public.handle_new_user() function.
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();
