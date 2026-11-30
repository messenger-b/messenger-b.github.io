-- Restore the four poll/activity RPCs already called by supabase-bridge.js.
-- Poll vote identities must never be readable directly, including anonymous polls.

begin;
revoke select, insert, update, delete on table public.poll_votes from authenticated;
revoke insert, update, delete on table public.polls from authenticated;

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
  if v_question is null or length(v_question) > 500 then
    raise exception 'Poll question must contain 1-500 characters' using errcode = '22023';
  end if;
  if p_options is null or jsonb_typeof(p_options) is distinct from 'array' then
    raise exception 'Poll options must be a JSON array' using errcode = '22023';
  end if;

  v_option_count := jsonb_array_length(p_options);
  if v_option_count < 2 or v_option_count > 10 then
    raise exception 'Poll must have 2-10 options' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_options) as opt(value)
    where jsonb_typeof(opt.value) is distinct from 'string'
       or length(trim(opt.value #>> '{}')) < 1
       or length(trim(opt.value #>> '{}')) > 120
  ) then
    raise exception 'Each poll option must contain 1-120 characters' using errcode = '22023';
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
  if p_forwarded_from_name is not null and length(trim(p_forwarded_from_name)) > 120 then
    raise exception 'Forwarded sender label is too long' using errcode = '22023';
  end if;

  insert into public.messages (chat_id, sender_id, content, msg_type, reply_to_id, forwarded_from_name)
  values (p_chat_id, auth.uid(), v_question, 'poll', p_reply_to_id, nullif(trim(p_forwarded_from_name), ''))
  returning id into v_message_id;

  insert into public.polls (message_id, question, options, allow_multiple, is_anonymous, closed)
  values (v_message_id, v_question, v_options, coalesce(p_allow_multiple,false), coalesce(p_is_anonymous,false), false);

  return v_message_id;
end;
$function$;

create or replace function public.toggle_poll_vote(p_poll_id bigint, p_option_index integer)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_poll record;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select p.id,p.options,p.allow_multiple,p.closed,m.chat_id,m.deleted_at
  into v_poll
  from public.polls p join public.messages m on m.id=p.message_id
  where p.id=p_poll_id
  for update of p;

  if not found then raise exception 'Poll not found' using errcode = 'P0002'; end if;
  if v_poll.deleted_at is not null then raise exception 'Poll message is deleted' using errcode = '22023'; end if;
  if not public.is_chat_member(v_poll.chat_id) then raise exception 'Chat membership required' using errcode = '42501'; end if;
  if v_poll.closed then raise exception 'Poll is closed' using errcode = '22023'; end if;
  if p_option_index is null or p_option_index < 0 or p_option_index >= jsonb_array_length(v_poll.options) then
    raise exception 'Invalid poll option' using errcode = '22023';
  end if;

  if exists (select 1 from public.poll_votes pv where pv.poll_id=p_poll_id and pv.user_id=auth.uid() and pv.option_index=p_option_index) then
    delete from public.poll_votes where poll_id=p_poll_id and user_id=auth.uid() and option_index=p_option_index;
    return;
  end if;
  if not v_poll.allow_multiple then
    delete from public.poll_votes where poll_id=p_poll_id and user_id=auth.uid();
  end if;
  insert into public.poll_votes (poll_id,user_id,option_index) values (p_poll_id,auth.uid(),p_option_index);
end;
$function$;

create or replace function public.get_poll_results(p_message_ids bigint[])
returns table (poll_id bigint, vote_counts integer[], my_votes integer[], total_voters bigint)
language sql
security definer
set search_path = ''
as $function$
  with requested as (
    select distinct unnest(coalesce(p_message_ids,array[]::bigint[])) as message_id
  )
  select
    p.id,
    array(
      select count(pv.user_id)::integer
      from generate_series(0,jsonb_array_length(p.options)-1) as opt(idx)
      left join public.poll_votes pv on pv.poll_id=p.id and pv.option_index=opt.idx
      group by opt.idx order by opt.idx
    ),
    coalesce(
      (select array_agg(pv.option_index order by pv.option_index) from public.poll_votes pv where pv.poll_id=p.id and pv.user_id=auth.uid()),
      array[]::integer[]
    ),
    (select count(distinct pv.user_id)::bigint from public.poll_votes pv where pv.poll_id=p.id)
  from requested r
  join public.messages m on m.id=r.message_id
  join public.polls p on p.message_id=m.id
  where auth.uid() is not null and m.deleted_at is null and public.is_chat_member(m.chat_id);
$function$;

create or replace function public.get_chat_activity(p_chat_ids bigint[])
returns table (
  chat_id bigint,last_message_id bigint,last_sender_id uuid,last_content text,
  last_msg_type text,last_deleted_at timestamptz,last_created_at timestamptz,unread_count bigint
)
language sql
security definer
set search_path = ''
as $function$
  with requested as (
    select distinct unnest(coalesce(p_chat_ids,array[]::bigint[])) as chat_id
  )
  select cm.chat_id,last_msg.id,last_msg.sender_id,last_msg.content,last_msg.msg_type,
         last_msg.deleted_at,last_msg.created_at,coalesce(unread.unread_count,0)::bigint
  from requested r
  join public.chat_members cm on cm.chat_id=r.chat_id and cm.user_id=auth.uid()
  left join lateral (
    select m.id,m.sender_id,m.content,m.msg_type,m.deleted_at,m.created_at
    from public.messages m where m.chat_id=cm.chat_id order by m.id desc limit 1
  ) last_msg on true
  left join lateral (
    select count(*)::bigint as unread_count
    from public.messages m
    where m.chat_id=cm.chat_id and m.id>coalesce(cm.last_read_message_id,0) and m.sender_id<>auth.uid()
  ) unread on true
  where auth.uid() is not null;
$function$;

revoke execute on function public.create_poll_message(bigint,text,jsonb,boolean,boolean,bigint,text) from public,anon;
grant execute on function public.create_poll_message(bigint,text,jsonb,boolean,boolean,bigint,text) to authenticated;
revoke execute on function public.toggle_poll_vote(bigint,integer) from public,anon;
grant execute on function public.toggle_poll_vote(bigint,integer) to authenticated;
revoke execute on function public.get_poll_results(bigint[]) from public,anon;
grant execute on function public.get_poll_results(bigint[]) to authenticated;
revoke execute on function public.get_chat_activity(bigint[]) from public,anon;
grant execute on function public.get_chat_activity(bigint[]) to authenticated;
commit;
notify pgrst, 'reload schema';
