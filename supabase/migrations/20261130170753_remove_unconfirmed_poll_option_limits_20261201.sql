-- Follow-up: keep validation but do not impose an arbitrary maximum option count
-- or text length not specified by the current poll UI/product rules.
begin;
create or replace function public.create_poll_message(
  p_chat_id bigint,
  p_question text,
  p_options jsonb,
  p_allow_multiple boolean default false,
  p_is_anonymous boolean default false,
  p_reply_to_id bigint default null,
  p_forwarded_from_name text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_question text;
  v_options jsonb;
  v_message_id bigint;
  v_option_count integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_chat_id is null or not public.can_post_in_chat(p_chat_id) then
    raise exception 'Not allowed to create a poll in this chat' using errcode = '42501';
  end if;

  v_question := nullif(trim(p_question), '');
  if v_question is null then
    raise exception 'Poll question is required' using errcode = '22023';
  end if;
  if p_options is null or jsonb_typeof(p_options) is distinct from 'array' then
    raise exception 'Poll options must be a JSON array' using errcode = '22023';
  end if;
  v_option_count := jsonb_array_length(p_options);
  if v_option_count < 2 then
    raise exception 'Poll must have at least 2 options' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_options) as opt(value)
    where jsonb_typeof(opt.value) is distinct from 'string'
       or length(trim(opt.value #>> '{}')) < 1
  ) then
    raise exception 'Each poll option must be a non-empty string' using errcode = '22023';
  end if;
  if (
    select count(distinct lower(trim(opt.value #>> '{}')))
    from jsonb_array_elements(p_options) as opt(value)
  ) <> v_option_count then
    raise exception 'Poll options must be unique' using errcode = '22023';
  end if;

  select jsonb_agg(to_jsonb(trim(opt.value #>> '{}')) order by opt.ordinality)
  into v_options
  from jsonb_array_elements(p_options) with ordinality as opt(value, ordinality);

  if p_reply_to_id is not null and not exists (
    select 1 from public.messages m
    where m.id = p_reply_to_id and m.chat_id = p_chat_id and m.deleted_at is null
  ) then
    raise exception 'Reply target must be an active message in this chat' using errcode = '22023';
  end if;

  insert into public.messages (chat_id, sender_id, content, msg_type, reply_to_id, forwarded_from_name)
  values (p_chat_id, auth.uid(), v_question, 'poll', p_reply_to_id, nullif(trim(p_forwarded_from_name), ''))
  returning id into v_message_id;

  insert into public.polls (message_id, question, options, allow_multiple, is_anonymous, closed)
  values (v_message_id, v_question, v_options, coalesce(p_allow_multiple,false), coalesce(p_is_anonymous,false), false);

  return v_message_id;
end;
$function$;
commit;
notify pgrst, 'reload schema';
