-- Alce v1.3: audit additional documents attached after a request for information.
alter table public.alce_application_events
  drop constraint if exists alce_application_events_event_type_check;

alter table public.alce_application_events
  add constraint alce_application_events_event_type_check
  check (event_type in ('submitted','status_changed','reviewer_assigned','reviewer_unassigned','message','document_added'));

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
    elsif old.attachment_paths is distinct from new.attachment_paths then
      v_event_type := 'document_added';
      v_from := old.status;
      v_to := new.status;
      v_message := 'К заявлению добавлен документ';
    elsif old.public_message is distinct from new.public_message and new.public_message <> '' then
      v_event_type := 'message';
      v_from := old.status;
      v_to := new.status;
      v_message := left(new.public_message, 500);
    else
      return new;
    end if;
  end if;
  insert into public.alce_application_events(application_id, actor_id, event_type, from_status, to_status, message)
  values (new.id, auth.uid(), v_event_type, v_from, v_to, v_message);
  return new;
end;
$$;
revoke all on function public.alce_log_application_event() from public, anon, authenticated;