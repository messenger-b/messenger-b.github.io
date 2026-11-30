-- Alce v1.1: application audit history and least-privilege reviewer visibility.

create table if not exists public.alce_application_events (
  id bigint generated always as identity primary key,
  application_id uuid not null references public.alce_applications(id) on delete cascade,
  actor_id uuid null references public.profiles(id) on delete set null,
  event_type text not null check (event_type in ('submitted','status_changed','reviewer_assigned','reviewer_unassigned','message')),
  from_status text null,
  to_status text null,
  message text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists alce_application_events_application_idx
  on public.alce_application_events (application_id, created_at desc);

alter table public.alce_application_events enable row level security;
revoke all on public.alce_application_events from anon, authenticated;
grant select on public.alce_application_events to authenticated;

drop policy if exists "alce applicants and assigned reviewers read events" on public.alce_application_events;
create policy "alce applicants and assigned reviewers read events"
on public.alce_application_events for select to authenticated
using (
  exists (
    select 1
    from public.alce_applications a
    where a.id = alce_application_events.application_id
      and (
        a.applicant_id = (select auth.uid())
        or exists (
          select 1 from public.alce_reviewers r
          where r.user_id = (select auth.uid())
            and r.is_active
            and (r.service_type is null or r.service_type = a.service_type)
            and (a.assigned_reviewer_id is null or a.assigned_reviewer_id = (select auth.uid()))
        )
      )
  )
);

create or replace function public.alce_log_application_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_type text;
  v_from text;
  v_to text;
  v_message text;
begin
  if tg_op = 'INSERT' then
    v_event_type := 'submitted';
    v_from := null;
    v_to := new.status;
    v_message := 'Заявление отправлено';
  else
    if old.status is distinct from new.status then
      v_event_type := 'status_changed';
      v_from := old.status;
      v_to := new.status;
      v_message := case new.status
        when 'in_review' then 'Заявление принято в работу'
        when 'needs_info' then 'Требуется дополнительная информация'
        when 'approved' then 'Заявление одобрено'
        when 'rejected' then 'Заявление отклонено'
        when 'withdrawn' then 'Заявление отозвано'
        else 'Статус заявления изменён'
      end;
    elsif old.assigned_reviewer_id is distinct from new.assigned_reviewer_id then
      v_event_type := case when new.assigned_reviewer_id is null then 'reviewer_unassigned' else 'reviewer_assigned' end;
      v_from := old.status;
      v_to := new.status;
      v_message := case when new.assigned_reviewer_id is null then 'Ответственный снят' else 'Назначен ответственный сотрудник' end;
    elsif old.public_message is distinct from new.public_message and new.public_message <> '' then
      v_event_type := 'message';
      v_from := old.status;
      v_to := new.status;
      v_message := left(new.public_message, 500);
    else
      return new;
    end if;
  end if;

  insert into public.alce_application_events (
    application_id, actor_id, event_type, from_status, to_status, message
  ) values (
    new.id, auth.uid(), v_event_type, v_from, v_to, v_message
  );

  return new;
end;
$$;

drop trigger if exists alce_applications_audit on public.alce_applications;
create trigger alce_applications_audit
after insert or update on public.alce_applications
for each row execute function public.alce_log_application_event();

revoke all on function public.alce_log_application_event() from public, anon, authenticated;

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
      and (alce_applications.assigned_reviewer_id is null or alce_applications.assigned_reviewer_id = (select auth.uid()))
  )
);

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
      and (alce_applications.assigned_reviewer_id is null or alce_applications.assigned_reviewer_id = (select auth.uid()))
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

notify pgrst, 'reload schema';