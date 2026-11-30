-- The browser leave/remove route calls this RPC, but the live DB/repository lacked it.
-- Restore it with group-scoped authority and conservative owner-leave behavior.
begin;
create or replace function public.remove_group_member(
  p_chat_id bigint,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_actor_role text;
  v_target_role text;
  v_chat_type text;
begin
  if v_actor is null or p_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select c.type into v_chat_type from public.chats c where c.id = p_chat_id;
  if v_chat_type is distinct from 'group' then
    raise exception 'Only user-created groups are supported' using errcode = '22023';
  end if;

  select cm.role into v_actor_role
  from public.chat_members cm
  where cm.chat_id = p_chat_id and cm.user_id = v_actor;
  if v_actor_role is null then
    raise exception 'Chat membership required' using errcode = '42501';
  end if;

  select cm.role into v_target_role
  from public.chat_members cm
  where cm.chat_id = p_chat_id and cm.user_id = p_user_id;
  if v_target_role is null then
    raise exception 'Target is not a group member' using errcode = 'P0002';
  end if;

  if p_user_id = v_actor then
    if v_actor_role = 'owner' then
      raise exception 'Group owner must transfer ownership before leaving' using errcode = '42501';
    end if;
    delete from public.chat_members where chat_id = p_chat_id and user_id = v_actor;
    return;
  end if;

  if v_actor_role not in ('owner', 'admin') then
    raise exception 'Only group owner/admin can remove another member' using errcode = '42501';
  end if;
  if v_target_role = 'owner' then
    raise exception 'Group owner cannot be removed' using errcode = '42501';
  end if;
  if v_actor_role = 'admin' and v_target_role <> 'member' then
    raise exception 'Group admin can remove regular members only' using errcode = '42501';
  end if;

  delete from public.chat_members where chat_id = p_chat_id and user_id = p_user_id;
end;
$function$;
revoke execute on function public.remove_group_member(bigint, uuid) from public, anon;
grant execute on function public.remove_group_member(bigint, uuid) to authenticated;
commit;
notify pgrst, 'reload schema';
