-- The browser route calls this RPC, but the live database had no matching function.
-- Create the guarded RPC and remove direct pinned_message_id column updates.
-- A pin must reference a live message in the same chat and caller must have pin rights.

begin;
revoke update (pinned_message_id) on table public.chats from authenticated;

create or replace function public.set_chat_pinned_message(
  p_chat_id bigint,
  p_message_id bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not public.is_chat_member(p_chat_id) then
    raise exception 'Chat membership required' using errcode = '42501';
  end if;

  if not public.can_post_in_chat(p_chat_id) then
    raise exception 'Not allowed to pin messages in this chat' using errcode = '42501';
  end if;

  if p_message_id is not null and not exists (
    select 1
    from public.messages m
    where m.id = p_message_id
      and m.chat_id = p_chat_id
      and m.deleted_at is null
  ) then
    raise exception 'Message does not belong to this chat or is deleted' using errcode = '22023';
  end if;

  update public.chats
  set pinned_message_id = p_message_id
  where id = p_chat_id;

  if not found then
    raise exception 'Chat not found' using errcode = 'P0002';
  end if;
end;
$function$;

revoke execute on function public.set_chat_pinned_message(bigint, bigint) from public, anon;
grant execute on function public.set_chat_pinned_message(bigint, bigint) to authenticated;
commit;
notify pgrst, 'reload schema';
