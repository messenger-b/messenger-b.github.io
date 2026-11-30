-- Alce v1.2: allow applicants to attach requested corrections while status is needs_info.
-- Applicants still cannot change application data or processing status.
drop policy if exists "alce applicants attach files to submitted applications" on public.alce_applications;
create policy "alce applicants attach files while correction is allowed"
on public.alce_applications for update to authenticated
using (
  applicant_id = (select auth.uid())
  and status in ('submitted','needs_info')
)
with check (
  applicant_id = (select auth.uid())
  and status in ('submitted','needs_info')
);
notify pgrst, 'reload schema';