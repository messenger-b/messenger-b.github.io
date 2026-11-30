# Messenger B / Alce security hardening — 2026-12-01

## Scope and status

This branch contains the first production-applied security migration plus a separate Storage-policy migration staged for after the existing `messenger-files` bucket is switched to Private in Supabase Dashboard.

- Supabase project: `snpdhynodoetuknfvpob`
- GitHub branch: `security/hardening-20261201`
- Base: `main`
- Baseline snapshot: `project_internal.source_documents`, source URI `chat://current-conversation/security-hardening-baseline-2026-12-01`
- No user rows, messages, profiles, chats, Storage objects or Alce records were deleted.
- No production message/file content was read for this audit.

## Applied to Supabase

Migration name: `security_hardening_core_20261201`

Recorded database migration version: `20261130162632`

GitHub migration file: `supabase/migrations/20261130162632_security_hardening_core_20261201.sql`

Changes:
1. `schedule_items` SELECT is limited to the caller's own class; admin retains cross-class read.
2. `homework_items` SELECT is limited to the caller's own class; admin retains cross-class read.
3. Direct EXECUTE for `sync_user_chats(uuid)` and `ensure_class_chats(bigint)` is revoked from PUBLIC, anon and authenticated. Trusted SECURITY DEFINER callers owned by postgres remain able to call them.
4. Trigger function `handle_new_user()` is no longer callable through the exposed RPC surface.
5. Anonymous EXECUTE is revoked from `get_message_reactions_detail`, `get_message_readers`, `mark_chat_read` and `send_friend_request`; authenticated EXECUTE is retained for existing application calls.
6. All 12 SECURITY DEFINER functions previously flagged for mutable search_path now use an empty search_path. Function bodies use schema-qualified object references.
7. New public registrations created through `handle_new_user` or `ensure_my_profile` always receive `student`; the existing default class assignment to 7Б is preserved. Existing admin/teacher/leader assignments were not changed.

## Verified database tests

All tests below were executed against the live database. Where a function could write, it was called inside a transaction and rolled back.

- Student in class 1: sees 37 schedule rows and 20 homework rows.
- Student in class 2: sees 0 schedule rows and 0 homework rows (class 1 data is isolated).
- Teacher in class 1: sees 37 schedule rows and 20 homework rows.
- Leader in class 1: sees 37 schedule rows and 20 homework rows.
- Admin: sees all currently existing rows (37 schedule, 20 homework).
- `ensure_my_profile()` called as authenticated and completed, exercising its internal call to `sync_user_chats`; transaction rolled back.
- `admin_change_user_class(..., 1)` called as admin and completed, exercising its internal call to `sync_user_chats`; transaction rolled back.
- `manage_change_user_role(..., 'student')` called as admin and completed, exercising its internal call to `sync_user_chats`; transaction rolled back.
- Post-migration catalog check: authenticated and anon cannot EXECUTE `sync_user_chats` or `ensure_class_chats`; authenticated and anon cannot directly execute trigger function `handle_new_user`.
- Post-migration catalog check: anon cannot execute the four RPCs listed above; authenticated retains EXECUTE.
- Post-migration catalog check: zero SECURITY DEFINER functions in public remain without an explicit search_path setting.
- Existing profile role counts remain 2 admin, 1 leader, 1 teacher and 6 student after the transactional tests.

These are database-level checks. No registration was performed with a real or fake user; no message, chat, file or Alce application was created.

## Storage — staged, not yet applied

The current bucket remains `messenger-files` with `public = true`. Public object URLs bypass Storage SELECT policies. Therefore the bucket is NOT yet private and this finding remains open.

Existing object path inventory (metadata only):
- 4 legacy avatar objects use `avatars/{profile_uuid}_{timestamp}.{ext}`.
- Chat objects include both nested `chat_{id}/{user_uuid}/...` paths and older flat `chat_{id}/...` paths.
- Total objects: 15 (4 avatars, 11 chat files). No file contents were opened.

The current client already uses `createSignedUrls` for messenger-files and uses nested paths for new avatar/chat uploads. The staged migration `supabase/migrations/20261201000001_messenger_files_private_policies.sql`:
- removes public read and broad upload policies;
- grants authenticated SELECT only for visible profile avatars or chat membership;
- grants INSERT only to the caller's avatar folder or the caller's own subfolder in a chat where `can_post_in_chat` allows posting;
- keeps legacy avatar and legacy chat paths readable to their authorized viewers.

**Do not apply the staged Storage migration until the existing bucket is switched to Private through the supported Supabase Dashboard / Storage API.** Do not update `storage.buckets` directly with SQL. After the bucket is private, apply the migration, then test signed URL creation and actual download for member, non-member, anonymous, avatar owner, another authenticated user, and a member who cannot post. Verify expiry and old messages. No Storage policy migration has been applied yet.

## Additional reviewed areas

- Push logout code unsubscribes the local Web Push subscription, removes its current endpoint (and local FCM token) from the current user's rows, clears signed URL cache and signs out with local scope. This is source inspection only, not a live device test.
- Service Worker explicitly bypasses same-origin `/api/` and `/auth/` requests; it caches the app shell/static assets only. It forwards Push to a visible page and suppresses duplicate OS notifications while the page is visible. This is intentional behavior, not a missing-delivery proof.
- `send-web-push` Edge Function is ACTIVE v17 with JWT verification enabled. It validates the caller token, validates sender membership and message ownership for message notifications, checks the actor and recipient membership for reactions, filters muted recipients and direct-message blocks, and reads service credentials only from Edge Function environment variables. No Edge Function code or secrets were changed.
- Current client bundle exposes only the Supabase publishable/anon key; no service-role key was found in the inspected browser config.
- Current `index.html` has no CSP meta policy. CSP has not been added because CDN, Supabase, FCM and inline-resource dependencies need a tested policy.
- App-lock PIN uses bcrypt in the current DB implementation and tracks failed attempts with a five-failure / five-minute lock. Legacy plaintext compatibility remains. This PIN is a local UI lock, not server-side authentication.
- No E2EE was found in the message content path. Messages are not end-to-end encrypted.
- Alce application tables are empty in production at audit time. No fake production applications or reviewer assignments were inserted. Existing policy design lets an appointed active reviewer see the unassigned queue for their assigned service type, and only the assigned reviewer see an already-claimed application. This matches the current `ALCE_WORKFLOW_RU.md` description. The responsible administrative identity still needs confirmation because two Messenger B profiles currently have the admin role; no Alce role policy was changed.
- Leaked-password protection remains disabled; it requires Supabase Auth Dashboard access and has not been changed.

## Not yet completed

1. Switch `messenger-files` to Private in Dashboard; then apply the staged Storage policy migration and run role/signed-URL tests.
2. Confirm which of the two current Messenger B admin accounts is the Alce responsible chair; do not infer this from role alone.
3. Use Supabase Auth Dashboard to enable leaked-password protection after reviewing the current auth policy.
4. Complete full per-function review of all 28 authenticated-executable SECURITY DEFINER functions and test REST/RPC under separate test accounts. The 12 mutable search_path warnings and 4 anon execution warnings were addressed, but this is not a blanket certification of all functions.
5. Test real registration with an approved test account, full chat send/edit/delete/member management, actual push delivery on desktop/Android, and live signed Storage URLs.
6. Review CSP compatibility and add a restrictive policy only after dependency inventory and browser tests.
7. Complete full Alce role tests once an isolated staging environment/test accounts are available.

## Rollback notes

- Restore the prior `schedule_read` and `hw_read` definitions from the pre-change snapshot if class visibility is incorrect.
- Restore prior function EXECUTE grants only if a verified internal/client call path requires them; do not reopen `sync_user_chats` or `ensure_class_chats` to authenticated clients.
- Restore prior SECURITY DEFINER function definitions and settings from the pre-change snapshot if a tested workflow breaks.
- Storage rollback, if ever required, must be performed as a controlled Dashboard/API change. Reopening public access is an explicit acceptance of public file exposure, not a routine rollback.


## Follow-up hardening applied — 2026-12-01

Additional production migrations:
- `20261130163132_revoke_unused_last_seen_helper_rpc_20261201`: revoked direct authenticated/anon/PUBLIC EXECUTE on `can_view_last_seen(uuid)`. It remains callable from its SECURITY DEFINER callers; it is not used by an RLS policy or directly by the browser.
- `20261130163344_all_security_definer_empty_search_path_20261201`: set empty search_path on all 32 SECURITY DEFINER functions in public, not only the 12 originally flagged.
- `20261130163409_mark_chat_read_validate_message_chat_20261201`: `mark_chat_read` now advances a read cursor only when the supplied message ID exists and belongs to the supplied chat.

Follow-up checks:
- Catalog reports 32/32 SECURITY DEFINER functions with empty search_path and zero missing settings.
- Supabase Security Advisor no longer reports mutable search_path or anon-executable SECURITY DEFINER warnings. It still reports 24 authenticated-executable SECURITY DEFINER functions; these are the intentionally exposed RPCs and RLS helpers that need their own authorization review, not an instruction to revoke them all.
- `can_view_last_seen(uuid)` is no longer directly executable by authenticated or anon.
- `mark_chat_read` was called as an authenticated test user with a fabricated future message ID inside a rolled-back transaction; the read cursor remained at zero and did not advance.

Chat membership privacy metadata (IDs omitted): of the two admin profiles, one is a member of 8 direct chats and 1 user-created group; the other is a member of 1 direct chat and no user-created groups. Both are members of the 3 announcement chats and 2 class groups. RLS does not grant global message SELECT to admins, but membership itself grants access. The owner must decide whether the first account's 8 direct-chat memberships are intentional; do not remove members automatically.

The published page's head was rechecked after the initial parser discrepancy: it references `/styles.css?v=20261130.12` and `/manifest.webmanifest`, matching the current repository naming. `/style.css` returns 404 but is not referenced. No confirmed stale-deployment mismatch remains from this check; exact byte-for-byte comparison of every deployed JS asset has not been completed.


## Pull request

- Draft PR: https://github.com/messenger-b/messenger-b.github.io/pull/4
- Branch: security/hardening-20261201
- Base: main
- Head at report update: 5b34efb5d3bfdcca9684cf8284f6832f7a3ad815
- PR changed files: 8. No GitHub Actions workflow runs were associated with the PR head at the time of check; no CI result is claimed.
- PR is open, draft, and GitHub reports it mergeable. It has no review submissions yet. Do not merge until the staged Storage work and outstanding access-model questions are resolved.


## Message moderation scope hardening — 2026-12-01

Additional production migration: `scope_message_moderation_to_chat_authority_20261201` (database version `20261130164339`), GitHub file `supabase/migrations/20261130164339_scope_message_moderation_to_chat_authority_20261201.sql`.

The previous messages UPDATE policy let any global admin or class teacher modify another user's message in any chat where the moderator happened to be a member. This was especially relevant because one admin profile is a participant in 8 direct chats. The policy now scopes moderation:
- sender can edit/delete their own messages;
- global admin can moderate official class/school announcement channels only;
- teacher can moderate class/announcement channels only for their own class;
- user-created groups are moderated by that group's owner/admin membership;
- global admin/teacher role alone does not permit editing another user's DM or a user-group message where they are only a member.

A synthetic SQL predicate test (no messages read, inserted or updated) ran as authenticated admin: other user's message in an admin-member DM = denied; own message in that DM = allowed; other user's message in official class channel = allowed. The production RLS policy was applied; no real messages were used for tests.


## Table grants and PIN hash hardening — 2026-12-01

Additional production migration: `revoke_nonclient_table_grants_and_protect_pin_hash_20261201` (database version `20261130164626`), GitHub file `supabase/migrations/20261130164626_revoke_nonclient_table_grants_and_protect_pin_hash_20261201.sql`.

Changes:
- Revoked TRUNCATE, REFERENCES, TRIGGER and MAINTAIN from anon/authenticated on all tables in public. These privileges are not used by the browser and TRUNCATE is not protected by row-level security.
- Removed table-level SELECT/INSERT/UPDATE on user_settings from authenticated and re-granted only the explicit client settings allowlist used by SETTINGS_COLUMNS.
- app_lock_pin is no longer directly selectable, insertable or updatable through PostgREST. The PIN hash is handled by set_my_app_lock_pin / verify_my_app_lock_pin / has_my_app_lock_pin SECURITY DEFINER RPCs.
- The user_settings own-row RLS policy remains unchanged.

Checks:
- Catalog reports zero anon/authenticated TRUNCATE, REFERENCES, TRIGGER or MAINTAIN table grants in public.
- authenticated has no table-level SELECT/INSERT/UPDATE on user_settings; app_lock_pin column SELECT and UPDATE are false; safe theme SELECT/UPDATE are true.
- The current client SETTINGS_COLUMNS query returned the caller's own settings row under authenticated role, and a no-op UPDATE of the caller's own theme column succeeded inside a rolled-back transaction.
- A direct set/verify PIN runtime test was not performed; function source and SECURITY DEFINER ownership were reviewed, but do not claim a post-migration PIN RPC end-to-end test.


Additional PIN-state check: aggregate-only query found 0 configured app-lock PINs in user_settings, 0 bcrypt hashes and 0 legacy non-bcrypt values. No PIN values were retrieved. The legacy plaintext compatibility branch therefore has no current configured PIN records to migrate at this snapshot.


## Homework progress class boundary — 2026-12-01

Additional production migration: `scope_homework_progress_to_own_class_20261201` (database version `20261130165046`), GitHub file `supabase/migrations/20261130165046_scope_homework_progress_to_own_class_20261201.sql`.

The previous `homework_progress` policy restricted rows to `user_id = auth.uid()` but did not require the referenced homework item to belong to the caller's class. The policy now requires the matching homework row to be visible to the caller's class (or admin). A synthetic read-only predicate check under authenticated student class 1 returned own-class allowed=true and foreign class allowed=false. No progress rows were inserted or changed.


PR #4 follow-up after the latest migrations:
- Current branch head: `99e2360efdac3e59105bbf1dab7dddab4dc1f066`.
- PR #4 remains open, draft, unmerged, and GitHub reports mergeable=true at this check.
- Changed files: 11. No GitHub Actions workflow runs were associated with the checked PR head.
- Production migrations now also include `20261130165046_scope_homework_progress_to_own_class_20261201`.


## Pinned-message RPC restored and secured — 2026-12-01

Additional production migration: `secure_chat_pinned_message_rpc_20261201` (database version `20261130165333`), GitHub file `supabase/migrations/20261130165333_secure_chat_pinned_message_rpc_20261201.sql`.

Source review found that the current bridge route called `set_chat_pinned_message`, but no function with that name existed in the live public schema or repository SQL. The UI pin/unpin route therefore had no valid database RPC. The migration creates the missing SECURITY DEFINER RPC with an empty search_path, requires current chat membership and can_post_in_chat permission, and rejects deleted/cross-chat message IDs. Direct authenticated UPDATE of chats.pinned_message_id is revoked; authenticated can execute the guarded RPC, anon cannot.

Executed checks: function exists and is SECURITY DEFINER with empty search_path; authenticated EXECUTE=true; anon EXECUTE=false; direct column UPDATE=false. A negative call for a nonexistent chat under authenticated role was caught as insufficient privilege inside a rolled-back transaction. A successful pin/unpin against a real message was deliberately not tested to avoid using real user messages as test data; verify the UI manually with a designated test chat/message.


## Final advisor/catalog inventory after all applied migrations

- Current public SECURITY DEFINER count: 33; empty search_path: 33; missing search_path: 0; anon EXECUTE: 0; authenticated EXECUTE: 25. The 25 remaining authenticated-executable functions are the application RPCs and RLS helper predicates; they were individually inspected for caller identity/role/member checks and actual browser/RLS call sites. Do not bulk-revoke them.
- Security Advisor currently reports 25 authenticated-executable SECURITY DEFINER warnings and one Auth warning for disabled leaked-password protection. The previous count of 24 predates creation of the guarded set_chat_pinned_message RPC.
- Current Storage buckets: alce-private is private with 0 objects; messenger-files remains public with 15 objects.
- Aggregate PIN state: 0 configured app-lock PINs, 0 bcrypt hashes, 0 legacy plaintext values.


## Final PR snapshot

- PR: https://github.com/messenger-b/messenger-b.github.io/pull/4
- Current branch head at final snapshot: `2344089bbb72d1ae1950acda3142f95083044804`.
- PR #4: open, draft, unmerged, mergeable=true; 12 changed files; no CI workflow run was present for the checked head.
- Production main was not changed by this branch. GitHub Pages therefore does not yet include branch documentation/migrations; applied Supabase migrations are already live.


## Group leave/remove RPC restored and secured — 2026-12-01

Additional production migration: `secure_remove_group_member_rpc_20261201` (database version `20261130165845`), GitHub file `supabase/migrations/20261130165845_secure_remove_group_member_rpc_20261201.sql`.

The bridge's DELETE /api/chats/{id}/members/{userId} route called `remove_group_member`, but no matching function existed in the live public schema or repository SQL. The migration restores it with conservative authority rules:
- regular member may leave their own user-created group;
- owner may remove admins/members; group admin may remove regular members only;
- no one may remove the owner;
- owner cannot self-leave until an explicit ownership-transfer flow is defined (no transfer RPC/UI existed, and no new owner is invented).

Executed in rolled-back transactions against the existing group membership metadata (no message/file content used): owner removes regular member = success; regular member self-leave = success; regular member removing another = denied; owner self-leave = denied. No membership changes persisted.


## Final update after group leave/remove RPC

- Production migration `secure_remove_group_member_rpc_20261201` applied at version `20261130165845`; matching migration file is in this branch.
- SECURITY DEFINER inventory is now 34 total, 34 empty search_path, 0 missing, anon EXECUTE=0, authenticated EXECUTE=26.
- PR #4 latest branch head at this update: `a9bb9c518eef0d96373d22772a88295252f1fa07`; open/draft/unmerged, mergeable=true, 13 changed files; no Actions run.
- Group owner cannot leave until a transfer-ownership workflow is explicitly defined; do not auto-assign a new owner.


## Poll privacy and missing poll/activity RPCs — 2026-12-01

Two production migrations applied:
- `secure_poll_rpcs_and_aggregate_anonymous_votes_20261201` (version `20261130170520`), GitHub file `supabase/migrations/20261130170520_secure_poll_rpcs_and_aggregate_anonymous_votes_20261201.sql`.
- `remove_unconfirmed_poll_option_limits_20261201` (version `20261130170753`), GitHub file `supabase/migrations/20261130170753_remove_unconfirmed_poll_option_limits_20261201.sql`.

Findings and fixes:
- The bridge called create_poll_message, toggle_poll_vote, get_poll_results and get_chat_activity, but none existed in the live public schema. All four RPCs are now implemented with empty search_path and authenticated-only EXECUTE.
- Previous poll_votes SELECT policy exposed raw user_id rows to any chat member, including for anonymous polls. Direct SELECT/INSERT/UPDATE/DELETE on poll_votes is now revoked from authenticated. Vote identities are never returned by the browser API; get_poll_results returns only per-option totals, the caller's own option indices, and total voter count.
- Direct INSERT/UPDATE/DELETE on polls is revoked; metadata SELECT remains for chat members. Poll creation now occurs atomically through create_poll_message after checking can_post_in_chat, same-chat reply target, nonempty unique options and valid JSON.
- toggle_poll_vote verifies chat membership, non-deleted/open poll, valid option index, and enforces single-choice vs multiple-choice behavior under a row lock.
- get_chat_activity returns last-message summary/unread count only for chat memberships supplied by the caller; non-members receive no rows. This replaces the bridge's N+1 fallback queries when the RPC exists.
- The follow-up removed arbitrary maximum option count/text length because the current poll UI does not specify those limits. Minimum two options, nonempty strings and uniqueness remain.

Executed synthetic tests in rolled-back transactions (no real user messages/files used and no test rows persisted):
- Anonymous single-choice poll: two members voted different options; each caller received only their own my_votes, vote_counts [1,1], total_voters 2.
- Anonymous multiple-choice poll: one member voted two options; counts [1,1], my_votes [0,1], total_voters 1; toggling one option off updated to [0,1] and my_votes [1].
- 11 options accepted; duplicate options rejected.
- get_chat_activity returned 1 row for a member and 0 rows for a non-member (only counts were selected; no real message content was output).
- Catalog confirms authenticated cannot SELECT/INSERT/DELETE poll_votes; authenticated can SELECT polls but cannot INSERT/UPDATE polls. All four RPCs are authenticated-only; anon EXECUTE=false.


## Final poll-hardening branch snapshot

- Current branch head: `b78583c881c08107cd2aa829c53dd1ed604d9de3`.
- PR #4 remains open, draft, unmerged, mergeable=true; 15 changed files; no GitHub Actions run for the checked head.
- Applied migrations now extend through `20261130170753`; current public SECURITY DEFINER inventory is 38 total, 38 empty search_path, missing=0, anon EXECUTE=0, authenticated EXECUTE=30.
- messenger-files is still public=true; the Storage policy migration remains staged only.
