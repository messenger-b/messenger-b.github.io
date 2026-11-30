-- Restrict moderation of other users' messages to the chat's actual authority.
-- Senders may still edit/delete their own messages.
-- Global admins moderate official class/school channels only.
-- Teachers moderate only their own class channels.
-- User-created groups are moderated by that group's owner/admin membership.

begin;
drop policy if exists messages_update_allowed on public.messages;
create policy messages_update_allowed
on public.messages
for update to authenticated
using (
  sender_id = (select auth.uid())
  or exists (
    select 1
    from public.profiles p
    join public.chats c on c.id = messages.chat_id
    where p.id = (select auth.uid())
      and p.role = 'admin'
      and c.type in ('class', 'announcements', 'school_announcements')
  )
  or exists (
    select 1
    from public.profiles p
    join public.chats c on c.id = messages.chat_id
    where p.id = (select auth.uid())
      and p.role = 'teacher'
      and c.type in ('class', 'announcements')
      and p.class_id = c.class_id
  )
  or exists (
    select 1
    from public.chat_members cm
    join public.chats c on c.id = cm.chat_id
    where cm.chat_id = messages.chat_id
      and cm.user_id = (select auth.uid())
      and c.type = 'group'
      and cm.role in ('owner', 'admin')
  )
)
with check (
  sender_id = (select auth.uid())
  or exists (
    select 1
    from public.profiles p
    join public.chats c on c.id = messages.chat_id
    where p.id = (select auth.uid())
      and p.role = 'admin'
      and c.type in ('class', 'announcements', 'school_announcements')
  )
  or exists (
    select 1
    from public.profiles p
    join public.chats c on c.id = messages.chat_id
    where p.id = (select auth.uid())
      and p.role = 'teacher'
      and c.type in ('class', 'announcements')
      and p.class_id = c.class_id
  )
  or exists (
    select 1
    from public.chat_members cm
    join public.chats c on c.id = cm.chat_id
    where cm.chat_id = messages.chat_id
      and cm.user_id = (select auth.uid())
      and c.type = 'group'
      and cm.role in ('owner', 'admin')
  )
);
commit;
notify pgrst, 'reload schema';
