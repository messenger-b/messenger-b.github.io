-- Messenger B security hardening core, 2026-12-01
-- Narrow, additive policy/grant/function hardening. No user rows or Storage objects are deleted.
-- Rollback: restore prior policies/grants/function definitions from the pre-change
-- source snapshot chat://current-conversation/security-hardening-baseline-2026-12-01.
-- IMPORTANT: messenger-files remains a PUBLIC bucket until its visibility is switched
-- to PRIVATE in Supabase Dashboard. Public object URLs bypass object SELECT policies.

begin;

-- 1) Class isolation for schedule and homework.
drop policy if exists schedule_read on public.schedule_items;
create policy schedule_read
on public.schedule_items
for select to authenticated
using (
  exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and (
        p.role = 'admin'
        or (p.class_id is not null and p.class_id = schedule_items.class_id)
      )
  )
);

drop policy if exists hw_read on public.homework_items;
create policy hw_read
on public.homework_items
for select to authenticated
using (
  exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and (
        p.role = 'admin'
        or (p.class_id is not null and p.class_id = homework_items.class_id)
      )
  )
);

-- Storage policies are staged in a separate migration and must only be applied
-- after messenger-files is switched to PRIVATE through the supported Storage UI/API.

-- 3) Prevent direct client calls to internal membership synchronizers.
-- SECURITY DEFINER callers owned by postgres can continue invoking these functions.
revoke execute on function public.sync_user_chats(uuid) from public, anon, authenticated;
revoke execute on function public.ensure_class_chats(bigint) from public, anon, authenticated;

-- Trigger-only function must not be callable as a REST RPC.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- 4) Remove anonymous execution from SECURITY DEFINER RPCs that require a real user.
revoke execute on function public.get_message_reactions_detail(bigint) from public, anon;
grant execute on function public.get_message_reactions_detail(bigint) to authenticated;

revoke execute on function public.get_message_readers(bigint) from public, anon;
grant execute on function public.get_message_readers(bigint) to authenticated;

revoke execute on function public.mark_chat_read(bigint, bigint) from public, anon;
grant execute on function public.mark_chat_read(bigint, bigint) to authenticated;

revoke execute on function public.send_friend_request(uuid) from public, anon;
grant execute on function public.send_friend_request(uuid) to authenticated;

-- 5) Fix mutable search_path on all 12 advisor-identified SECURITY DEFINER functions.
alter function public.admin_add_class(text) set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.admin_change_user_class(uuid, bigint) set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.are_friends(uuid, uuid) set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.can_edit_class_academics(bigint) set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.create_or_get_dm(uuid) set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.ensure_class_chats(bigint) set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.ensure_my_profile() set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.handle_new_user() set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.is_chat_member(bigint) set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.manage_change_user_role(uuid, text) set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.search_user_by_username(text) set search_path = pg_catalog, public, extensions, pg_temp;
alter function public.sync_user_chats(uuid) set search_path = pg_catalog, public, extensions, pg_temp;

-- 6) Public signup must never bootstrap an administrator.
-- Existing profile roles are untouched. Administrative accounts remain as-is.
create or replace function public.ensure_my_profile()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_u record;
  v_class_id bigint;
  v_username text;
  v_display text;
begin
  if v_uid is null then return; end if;

  if exists (select 1 from public.profiles where id = v_uid) then
    perform public.sync_user_chats(v_uid);
    return;
  end if;

  select * into v_u from auth.users where id = v_uid;
  if not found then return; end if;

  v_username := lower(regexp_replace(
    coalesce(v_u.raw_user_meta_data->>'username', split_part(v_u.email, '@', 1)),
    '[^a-z0-9_]', '', 'g'
  ));
  if length(v_username) < 3 then
    v_username := 'user_' || substr(v_uid::text, 1, 6);
  end if;
  if exists (select 1 from public.profiles where username = v_username) then
    v_username := v_username || '_' || substr(v_uid::text, 1, 4);
  end if;

  v_display := coalesce(
    nullif(trim(v_u.raw_user_meta_data->>'display_name'), ''),
    v_username
  );
  select id into v_class_id from public.classes where name = '7Б' limit 1;

  insert into public.profiles (id, email, username, display_name, role, class_id)
  values (v_uid, v_u.email, v_username, v_display, 'student', v_class_id)
  on conflict (id) do nothing;

  perform public.sync_user_chats(v_uid);
end;
$function$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  v_username text;
  v_display text;
  v_class_id bigint;
begin
  perform pg_advisory_xact_lock(74829103);
  v_username := lower(regexp_replace(
    coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)),
    '[^a-z0-9_]', '', 'g'
  ));
  if length(v_username) < 3 then
    v_username := 'user_' || substr(new.id::text, 1, 6);
  end if;
  if exists (select 1 from public.profiles where username = v_username) then
    v_username := v_username || '_' || substr(new.id::text, 1, 4);
  end if;

  v_display := coalesce(
    nullif(trim(new.raw_user_meta_data->>'display_name'), ''),
    v_username
  );
  select id into v_class_id from public.classes where name = '7Б' limit 1;

  insert into public.profiles (id, email, username, display_name, role, class_id)
  values (new.id, new.email, v_username, v_display, 'student', v_class_id);

  perform public.sync_user_chats(new.id);
  return new;
end;
$function$;

commit;

notify pgrst, 'reload schema';
