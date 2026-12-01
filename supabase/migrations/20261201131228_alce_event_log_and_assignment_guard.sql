-- AL-001 TECH: independent audit events and a fail-closed reviewer assignment guard.
-- This migration does not grant application-wide read access to Alce administrators.

begin;

create or replace function public.alce_log_application_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_message text;
begin
  if tg_op = 'INSERT' then
    insert into public.alce_application_events (
      application_id, actor_id, event_type, from_status, to_status, message
    ) values (
      new.id, auth.uid(), 'submitted', null, new.status, 'Заявление отправлено'
    );

    return new;
  end if;

  if tg_op <> 'UPDATE' then
    return new;
  end if;

  -- Each workflow field is evaluated independently. A single UPDATE may
  -- legitimately produce several audit rows.
  if old.status is distinct from new.status then
    v_message := case new.status
      when 'in_review' then 'Заявление принято в работу'
      when 'needs_info' then 'Требуется дополнительная информация'
      when 'approved' then 'Заявление одобрено'
      when 'rejected' then 'Заявление отклонено'
      when 'withdrawn' then 'Заявление отозвано'
      else 'Статус заявления изменён'
    end;

    insert into public.alce_application_events (
      application_id, actor_id, event_type, from_status, to_status, message
    ) values (
      new.id, auth.uid(), 'status_changed', old.status, new.status, v_message
    );
  end if;

  if old.assigned_reviewer_id is distinct from new.assigned_reviewer_id then
    insert into public.alce_application_events (
      application_id, actor_id, event_type, from_status, to_status, message
    ) values (
      new.id,
      auth.uid(),
      case
        when new.assigned_reviewer_id is null then 'reviewer_unassigned'
        else 'reviewer_assigned'
      end,
      old.status,
      new.status,
      case
        when new.assigned_reviewer_id is null then 'Ответственный снят'
        else 'Назначен ответственный сотрудник'
      end
    );
  end if;

  -- The existing event_type constraint has no document_removed value.
  -- Log additions only; a removal-only array change must not be mislabeled
  -- as document_added.
  if old.attachment_paths is distinct from new.attachment_paths
     and exists (
       select 1
       from pg_catalog.unnest(coalesce(new.attachment_paths, '{}'::text[])) as new_path(path)
       where new_path.path is not null
         and new_path.path <> ''
         and not exists (
           select 1
           from pg_catalog.unnest(coalesce(old.attachment_paths, '{}'::text[])) as old_path(path)
           where old_path.path is not distinct from new_path.path
         )
     ) then
    insert into public.alce_application_events (
      application_id, actor_id, event_type, from_status, to_status, message
    ) values (
      new.id, auth.uid(), 'document_added', old.status, new.status,
      'К заявлению добавлен документ'
    );
  end if;

  if old.public_message is distinct from new.public_message then
    v_message := case
      when coalesce(new.public_message, '') = '' then 'Публичное сообщение очищено'
      else pg_catalog.left(new.public_message, 500)
    end;

    insert into public.alce_application_events (
      application_id, actor_id, event_type, from_status, to_status, message
    ) values (
      new.id, auth.uid(), 'message', old.status, new.status, v_message
    );
  end if;

  return new;
end;
$function$;

-- Keep the existing admin role limited to reviewer management. An admin may
-- explicitly assign another account, but cannot create a reviewer grant for
-- their own account through a direct REST insert or update.
drop policy if exists "alce admins manage reviewers" on public.alce_reviewers;
create policy "alce admins manage reviewers"
on public.alce_reviewers
for all
to authenticated
using (
  exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'admin'
  )
)
with check (
  user_id <> (select auth.uid())
  and exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'admin'
  )
);

commit;

notify pgrst, 'reload schema';
