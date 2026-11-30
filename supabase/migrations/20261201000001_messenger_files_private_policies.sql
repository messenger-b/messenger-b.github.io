-- Messenger B private Storage policies, 2026-12-01
-- PREREQUISITE: switch the existing messenger-files bucket to PRIVATE through
-- Supabase Dashboard / supported Storage API before applying this migration.
-- Public bucket URLs bypass object SELECT policies.
-- No objects are moved, renamed, overwritten or deleted.

begin;

drop policy if exists files_read_all on storage.objects;
drop policy if exists files_upload_auth on storage.objects;
drop policy if exists messenger_files_read_authorized on storage.objects;
drop policy if exists messenger_files_upload_own_path on storage.objects;

create policy messenger_files_read_authorized
on storage.objects
for select to authenticated
using (
  bucket_id = 'messenger-files'
  and (
    -- Current avatar layout: avatars/{profile_uuid}/{filename}
    (
      (storage.foldername(name))[1] = 'avatars'
      and (
        case
          when (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then public.can_view_profile(((storage.foldername(name))[2])::uuid)
          else false
        end
      )
    )
    or
    -- Legacy avatar layout: avatars/{profile_uuid}_{timestamp}.{ext}
    (
      (storage.foldername(name))[1] = 'avatars'
      and split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_'
      and public.can_view_profile(
        substring(split_part(name, '/', 2) from '^([0-9a-f-]{36})_')::uuid
      )
    )
    or
    -- Chat attachments: current nested and legacy flat paths are readable
    -- only by authenticated members of the chat encoded in chat_{id}/...
    (
      split_part(name, '/', 1) ~ '^chat_[0-9]+$'
      and exists (
        select 1
        from public.chat_members cm
        where cm.chat_id = substring(name from '^chat_([0-9]+)/')::bigint
          and cm.user_id = (select auth.uid())
      )
    )
  )
);

create policy messenger_files_upload_own_path
on storage.objects
for insert to authenticated
with check (
  bucket_id = 'messenger-files'
  and (
    -- Avatar upload is limited to the caller's own folder.
    (
      (storage.foldername(name))[1] = 'avatars'
      and (storage.foldername(name))[2] = (select auth.uid())::text
    )
    or
    -- Chat upload requires chat_{id}/{caller}/... and server-side post permission.
    (
      split_part(name, '/', 1) ~ '^chat_[0-9]+$'
      and (storage.foldername(name))[2] = (select auth.uid())::text
      and public.can_post_in_chat(
        substring(name from '^chat_([0-9]+)/')::bigint
      )
    )
  )
);

commit;
