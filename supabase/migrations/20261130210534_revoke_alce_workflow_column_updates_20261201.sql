-- Production migration version 20261130210534.
-- After the browser client switched to public.alce_process_application,
-- remove direct client edits to application workflow fields.
-- Applicant attachment uploads remain separately permitted.
begin;

revoke update (status, assigned_reviewer_id, public_message)
  on table public.alce_applications
  from authenticated;

commit;
notify pgrst, 'reload schema';
