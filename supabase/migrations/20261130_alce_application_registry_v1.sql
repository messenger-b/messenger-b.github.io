-- Alce v1: secure application registry. No existing Messenger B tables or Storage system tables are modified.

create table if not exists public.alce_reviewers (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  service_type text null check (
    service_type is null or service_type in ('passport','legal_entity','employment','civil_status_recall')
  ),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists alce_reviewers_user_service_uidx
  on public.alce_reviewers (user_id, coalesce(service_type, '*'));

create table if not exists public.alce_applications (
  id uuid primary key default gen_random_uuid(),
  tracking_code text not null unique default (
    'ALCE-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
  ),
  applicant_id uuid not null references public.profiles(id) on delete restrict,
  service_type text not null check (
    service_type in ('passport','legal_entity','employment','civil_status_recall')
  ),
  form_data jsonb not null check (
    jsonb_typeof(form_data) = 'object' and pg_column_size(form_data) <= 65536
  ),
  attachment_paths text[] not null default '{}'::text[],
  status text not null default 'submitted' check (
    status in ('submitted','in_review','needs_info','approved','rejected','withdrawn')
  ),
  assigned_reviewer_id uuid null references public.profiles(id) on delete set null,
  public_message text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists alce_applications_applicant_created_idx
  on public.alce_applications (applicant_id, created_at desc);
create index if not exists alce_applications_service_status_idx
  on public.alce_applications (service_type, status, created_at desc);

create or replace function public.alce_set_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists alce_applications_set_updated_at on public.alce_applications;
create trigger alce_applications_set_updated_at
before update on public.alce_applications
for each row execute function public.alce_set_updated_at();

alter table public.alce_reviewers enable row level security;
alter table public.alce_applications enable row level security;

revoke all on public.alce_reviewers from anon, authenticated;
revoke all on public.alce_applications from anon, authenticated;

grant select, insert, update, delete on public.alce_reviewers to authenticated;
grant select on public.alce_applications to authenticated;
grant insert (applicant_id, service_type, form_data, attachment_paths)
  on public.alce_applications to authenticated;
grant update (attachment_paths)
  on public.alce_applications to authenticated;
grant update (status, assigned_reviewer_id, public_message)
  on public.alce_applications to authenticated;

drop policy if exists "alce reviewers read self or admin" on public.alce_reviewers;
create policy "alce reviewers read self or admin"
on public.alce_reviewers for select to authenticated
using (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);

drop policy if exists "alce admins manage reviewers" on public.alce_reviewers;
create policy "alce admins manage reviewers"
on public.alce_reviewers for all to authenticated
using (
  exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
)
with check (
  exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);

drop policy if exists "alce applicants and assigned reviewers read applications" on public.alce_applications;
create policy "alce applicants and assigned reviewers read applications"
on public.alce_applications for select to authenticated
using (
  applicant_id = (select auth.uid())
  or exists (
    select 1 from public.alce_reviewers r
    where r.user_id = (select auth.uid())
      and r.is_active
      and (r.service_type is null or r.service_type = alce_applications.service_type)
  )
);

drop policy if exists "alce applicants submit own applications" on public.alce_applications;
create policy "alce applicants submit own applications"
on public.alce_applications for insert to authenticated
with check (
  applicant_id = (select auth.uid())
  and status = 'submitted'
  and assigned_reviewer_id is null
  and public_message = ''
);

drop policy if exists "alce applicants attach files to submitted applications" on public.alce_applications;
create policy "alce applicants attach files to submitted applications"
on public.alce_applications for update to authenticated
using (applicant_id = (select auth.uid()) and status = 'submitted')
with check (applicant_id = (select auth.uid()) and status = 'submitted');

drop policy if exists "alce assigned reviewers process applications" on public.alce_applications;
create policy "alce assigned reviewers process applications"
on public.alce_applications for update to authenticated
using (
  applicant_id <> (select auth.uid())
  and exists (
    select 1 from public.alce_reviewers r
    where r.user_id = (select auth.uid())
      and r.is_active
      and (r.service_type is null or r.service_type = alce_applications.service_type)
  )
)
with check (
  applicant_id <> (select auth.uid())
  and (assigned_reviewer_id is null or assigned_reviewer_id = (select auth.uid()))
  and exists (
    select 1 from public.alce_reviewers r
    where r.user_id = (select auth.uid())
      and r.is_active
      and (r.service_type is null or r.service_type = alce_applications.service_type)
  )
);

revoke all on function public.alce_set_updated_at() from public, anon, authenticated;
notify pgrst, 'reload schema';