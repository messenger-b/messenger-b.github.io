-- Enforce one Alce service direction per reviewer.
-- This migration is intentionally separate from production deployment.
-- It fails closed if legacy NULL rows exist; do not auto-map them to a direction.

begin;

-- Install a NOT VALID check first: new writes are constrained immediately,
-- while existing rows are validated explicitly before NOT NULL is set.
alter table public.alce_reviewers
  drop constraint if exists alce_reviewers_service_type_check;

alter table public.alce_reviewers
  add constraint alce_reviewers_service_type_check
  check (service_type is not null and service_type in (
    'passport',
    'legal_entity',
    'employment',
    'civil_status_recall'
  )) not valid;

alter table public.alce_reviewers
  validate constraint alce_reviewers_service_type_check;

alter table public.alce_reviewers
  alter column service_type set not null;

-- A person may hold only one reviewer assignment, and therefore one direction.
-- Current production table was inspected and contains zero reviewer rows.
alter table public.alce_reviewers
  add constraint alce_reviewers_user_id_unique unique (user_id);

-- Remove NULL-as-global-reviewer semantics from application and event reads.
drop policy if exists "alce applicants and assigned reviewers read applications"
  on public.alce_applications;
create policy "alce applicants and assigned reviewers read applications"
  on public.alce_applications
  for select to authenticated
  using (
    applicant_id = (select auth.uid())
    or exists (
      select 1
      from public.alce_reviewers r
      where r.user_id = (select auth.uid())
        and r.is_active
        and r.service_type = alce_applications.service_type
        and (
          alce_applications.assigned_reviewer_id is null
          or alce_applications.assigned_reviewer_id = (select auth.uid())
        )
    )
  );

drop policy if exists "alce applicants and assigned reviewers read events"
  on public.alce_application_events;
create policy "alce applicants and assigned reviewers read events"
  on public.alce_application_events
  for select to authenticated
  using (
    exists (
      select 1
      from public.alce_applications a
      where a.id = alce_application_events.application_id
        and (
          a.applicant_id = (select auth.uid())
          or exists (
            select 1
            from public.alce_reviewers r
            where r.user_id = (select auth.uid())
              and r.is_active
              and r.service_type = a.service_type
              and (
                a.assigned_reviewer_id is null
                or a.assigned_reviewer_id = (select auth.uid())
              )
          )
        )
    )
  );

drop policy if exists "alce assigned reviewers process applications"
  on public.alce_applications;
create policy "alce assigned reviewers process applications"
  on public.alce_applications
  for update to authenticated
  using (
    applicant_id <> (select auth.uid())
    and exists (
      select 1
      from public.alce_reviewers r
      where r.user_id = (select auth.uid())
        and r.is_active
        and r.service_type = alce_applications.service_type
        and (
          alce_applications.assigned_reviewer_id is null
          or alce_applications.assigned_reviewer_id = (select auth.uid())
        )
    )
  )
  with check (
    applicant_id <> (select auth.uid())
    and (
      assigned_reviewer_id is null
      or assigned_reviewer_id = (select auth.uid())
    )
    and exists (
      select 1
      from public.alce_reviewers r
      where r.user_id = (select auth.uid())
        and r.is_active
        and r.service_type = alce_applications.service_type
    )
  );

-- Keep private Alce file reads aligned with the same reviewer scope.
drop policy if exists "SELECT 1qpqz5v_0" on storage.objects;
create policy "SELECT 1qpqz5v_0"
  on storage.objects
  for select to authenticated
  using (
    bucket_id = 'alce-private'
    and (storage.foldername(name))[1] = 'applications'
    and exists (
      select 1
      from public.alce_applications a
      where a.id::text = (storage.foldername(objects.name))[2]
        and (
          a.applicant_id = (select auth.uid())
          or exists (
            select 1
            from public.alce_reviewers r
            where r.user_id = (select auth.uid())
              and r.is_active
              and r.service_type = a.service_type
              and (
                a.assigned_reviewer_id is null
                or a.assigned_reviewer_id = (select auth.uid())
              )
          )
        )
    )
  );

-- Remove the final NULL wildcard from the SECURITY DEFINER processing RPC.
create or replace function public.alce_process_application(
  p_application_id uuid,
  p_status text default null,
  p_public_message text default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_app record;
  v_next_status text;
  v_next_message text;
  v_result jsonb;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_application_id is null then
    raise exception 'Application ID is required' using errcode = '22023';
  end if;

  if p_status is null and p_public_message is null then
    raise exception 'No application changes were supplied' using errcode = '22023';
  end if;

  if p_status is not null and p_status not in (
    'in_review', 'needs_info', 'approved', 'rejected', 'withdrawn'
  ) then
    raise exception 'Unsupported reviewer status' using errcode = '22023';
  end if;

  if p_public_message is not null and length(trim(p_public_message)) > 1000 then
    raise exception 'Public message is too long' using errcode = '22023';
  end if;

  select
    a.id,
    a.applicant_id,
    a.service_type,
    a.status,
    a.assigned_reviewer_id,
    a.public_message
  into v_app
  from public.alce_applications a
  where a.id = p_application_id
  for update;

  if not found then
    raise exception 'Application not found' using errcode = 'P0002';
  end if;

  if v_app.applicant_id = v_actor then
    raise exception 'Applicants cannot process their own applications' using errcode = '42501';
  end if;

  if v_app.status not in ('submitted', 'in_review', 'needs_info') then
    raise exception 'Application is already closed for review' using errcode = '22023';
  end if;

  if v_app.assigned_reviewer_id is not null
     and v_app.assigned_reviewer_id <> v_actor then
    raise exception 'Application is assigned to another reviewer' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.alce_reviewers r
    where r.user_id = v_actor
      and r.is_active
      and r.service_type = v_app.service_type
  ) then
    raise exception 'No active reviewer assignment for this service' using errcode = '42501';
  end if;

  v_next_status := coalesce(p_status, v_app.status);
  v_next_message := coalesce(p_public_message, v_app.public_message);

  update public.alce_applications a
  set
    status = v_next_status,
    assigned_reviewer_id = v_actor,
    public_message = v_next_message
  where a.id = p_application_id
  returning jsonb_build_object(
    'id', a.id,
    'tracking_code', a.tracking_code,
    'status', a.status,
    'assigned_reviewer_id', a.assigned_reviewer_id,
    'public_message', a.public_message,
    'updated_at', a.updated_at
  ) into v_result;

  return v_result;
end;
$function$;

commit;
