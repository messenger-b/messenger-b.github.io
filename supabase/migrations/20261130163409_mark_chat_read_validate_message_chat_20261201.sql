-- A read cursor may only advance to a message that actually belongs to the chat.
-- Prevents a fabricated or cross-chat ID from marking unrelated messages read.
begin;
create or replace function public.mark_chat_read(p_chat_id bigint, p_message_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or p_chat_id is null or p_message_id is null or p_message_id <= 0 then
    return;
  end if;

  if not exists (
    select 1
    from public.messages m
    where m.id = p_message_id
      and m.chat_id = p_chat_id
  ) then
    return;
  end if;

  update public.chat_members cm
  set last_read_message_id = p_message_id,
      last_read_at = now()
  where cm.chat_id = p_chat_id
    and cm.user_id = auth.uid()
    and coalesce(cm.last_read_message_id, 0) < p_message_id;
end;
$function$;
commit;
notify pgrst, 'reload schema';
