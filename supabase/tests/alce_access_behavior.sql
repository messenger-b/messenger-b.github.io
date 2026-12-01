-- AL-001: synthetic behavioral RLS/RPC tests. No production data is read or written.
-- Requires all migrations in the repository, including PR #15 and the AL-001 hardening migration.
begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(41);

-- All users are synthetic. auth.users creation invokes the normal profile trigger;
-- the outer transaction rolls back every fixture and side effect.
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
(
  'a1000000-0000-4000-8000-000000000011',
  'authenticated', 'authenticated', 'alce-matrix-applicant@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"alce_matrix_applicant","display_name":"Alce Matrix Applicant"}'::jsonb,
  now(), now()
),
(
  'a1000000-0000-4000-8000-000000000012',
  'authenticated', 'authenticated', 'alce-matrix-reviewer-passport@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"alce_matrix_passport","display_name":"Alce Matrix Passport Reviewer"}'::jsonb,
  now(), now()
),
(
  'a1000000-0000-4000-8000-000000000013',
  'authenticated', 'authenticated', 'alce-matrix-reviewer-assigned@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"alce_matrix_assigned","display_name":"Alce Matrix Assigned Reviewer"}'::jsonb,
  now(), now()
),
(
  'a1000000-0000-4000-8000-000000000014',
  'authenticated', 'authenticated', 'alce-matrix-reviewer-employment@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"alce_matrix_employment","display_name":"Alce Matrix Employment Reviewer"}'::jsonb,
  now(), now()
),
(
  'a1000000-0000-4000-8000-000000000015',
  'authenticated', 'authenticated', 'alce-matrix-reviewer-inactive@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"alce_matrix_inactive","display_name":"Alce Matrix Inactive Reviewer"}'::jsonb,
  now(), now()
),
(
  'a1000000-0000-4000-8000-000000000016',
  'authenticated', 'authenticated', 'alce-matrix-unrelated@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"alce_matrix_unrelated","display_name":"Alce Matrix Unrelated User"}'::jsonb,
  now(), now()
),
(
  'a1000000-0000-4000-8000-000000000017',
  'authenticated', 'authenticated', 'alce-matrix-admin@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"alce_matrix_admin","display_name":"Alce Matrix Admin"}'::jsonb,
  now(), now()
),
(
  'a1000000-0000-4000-8000-000000000018',
  'authenticated', 'authenticated', 'alce-matrix-reviewer-legal@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"alce_matrix_legal","display_name":"Alce Matrix Legal Reviewer"}'::jsonb,
  now(), now()
),
(
  'a1000000-0000-4000-8000-000000000019',
  'authenticated', 'authenticated', 'alce-matrix-reviewer-civil@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"alce_matrix_civil","display_name":"Alce Matrix Civil Reviewer"}'::jsonb,
  now(), now()
);

update public.profiles
set role = 'admin'
where id = 'a1000000-0000-4000-8000-000000000017';

insert into public.alce_reviewers (user_id, service_type, is_active) values
  ('a1000000-0000-4000-8000-000000000012', 'passport', true),
  ('a1000000-0000-4000-8000-000000000013', 'passport', true),
  ('a1000000-0000-4000-8000-000000000014', 'employment', true),
  ('a1000000-0000-4000-8000-000000000015', 'passport', false),
  ('a1000000-0000-4000-8000-000000000018', 'legal_entity', true),
  ('a1000000-0000-4000-8000-000000000019', 'civil_status_recall', true);

insert into public.alce_applications (
  id, applicant_id, service_type, form_data, status, assigned_reviewer_id
) values
  ('a2000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000011', 'passport', '{"synthetic":true,"case":"passport-unassigned"}', 'submitted', null),
  ('a2000000-0000-4000-8000-000000000012', 'a1000000-0000-4000-8000-000000000011', 'passport', '{"synthetic":true,"case":"passport-assigned"}', 'submitted', 'a1000000-0000-4000-8000-000000000013'),
  ('a2000000-0000-4000-8000-000000000013', 'a1000000-0000-4000-8000-000000000011', 'passport', '{"synthetic":true,"case":"passport-unassigned-cross-service"}', 'submitted', null),
  ('a2000000-0000-4000-8000-000000000014', 'a1000000-0000-4000-8000-000000000011', 'employment', '{"synthetic":true,"case":"employment-unassigned"}', 'submitted', null),
  ('a2000000-0000-4000-8000-000000000015', 'a1000000-0000-4000-8000-000000000011', 'legal_entity', '{"synthetic":true,"case":"legal-unassigned"}', 'submitted', null),
  ('a2000000-0000-4000-8000-000000000016', 'a1000000-0000-4000-8000-000000000011', 'civil_status_recall', '{"synthetic":true,"case":"civil-unassigned"}', 'submitted', null);

insert into public.alce_application_events (
  application_id, actor_id, event_type, from_status, to_status, message
) values
  ('a2000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000011', 'submitted', null, 'submitted', 'Synthetic event'),
  ('a2000000-0000-4000-8000-000000000012', 'a1000000-0000-4000-8000-000000000011', 'submitted', null, 'submitted', 'Synthetic event'),
  ('a2000000-0000-4000-8000-000000000013', 'a1000000-0000-4000-8000-000000000011', 'submitted', null, 'submitted', 'Synthetic event'),
  ('a2000000-0000-4000-8000-000000000014', 'a1000000-0000-4000-8000-000000000011', 'submitted', null, 'submitted', 'Synthetic event'),
  ('a2000000-0000-4000-8000-000000000015', 'a1000000-0000-4000-8000-000000000011', 'submitted', null, 'submitted', 'Synthetic event'),
  ('a2000000-0000-4000-8000-000000000016', 'a1000000-0000-4000-8000-000000000011', 'submitted', null, 'submitted', 'Synthetic event');

-- 1-4: applicant can read only their own rows and cannot process or edit workflow fields.
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000011';

select extensions.is((select count(*)::integer from public.alce_applications), 6, 'Applicant reads all and only their own six synthetic applications');
select extensions.is((select count(*)::integer from public.alce_application_events), 6, 'Applicant reads history for their own applications');
select extensions.throws_ok(
  $$select public.alce_process_application('a2000000-0000-4000-8000-000000000011', 'approved', null)$$,
  '42501',
  'Applicant cannot approve or process their own application'
);
select extensions.throws_ok(
  $$update public.alce_applications set status = 'approved' where id = 'a2000000-0000-4000-8000-000000000011'$$,
  '42501',
  'Applicant cannot bypass the reviewer RPC through direct REST column updates'
);

reset role;

-- 5-10: active passport reviewer sees the shared unassigned passport queue, claims one,
-- and cannot read or process an application already assigned to another same-service reviewer.
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000012';

select extensions.is((select count(*)::integer from public.alce_applications), 2, 'Active passport reviewer sees only the two unassigned passport applications');
select extensions.is((select count(*)::integer from public.alce_application_events), 2, 'Active passport reviewer sees history only for their unassigned queue');
select extensions.lives_ok(
  $$select public.alce_process_application('a2000000-0000-4000-8000-000000000011', 'in_review', null)$$,
  'Active same-direction reviewer can claim an unassigned application'
);
select extensions.is(
  (select assigned_reviewer_id from public.alce_applications where id = 'a2000000-0000-4000-8000-000000000011'),
  'a1000000-0000-4000-8000-000000000012'::uuid,
  'Successful processing assigns the application to the acting reviewer'
);
select extensions.is(
  (select count(*)::integer from public.alce_applications where id = 'a2000000-0000-4000-8000-000000000012'),
  0,
  'A different same-direction reviewer cannot read an application assigned to another reviewer'
);
select extensions.throws_ok(
  $$select public.alce_process_application('a2000000-0000-4000-8000-000000000012', 'in_review', null)$$,
  '42501',
  'A different same-direction reviewer cannot process an assigned application'
);

-- The assigned reviewer can see and process their own assigned application.
reset role;
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000013';

select extensions.is(
  (select count(*)::integer from public.alce_applications where id = 'a2000000-0000-4000-8000-000000000012'),
  1,
  'Assigned reviewer can read the application assigned to them'
);
select extensions.is(
  (select count(*)::integer from public.alce_application_events where application_id = 'a2000000-0000-4000-8000-000000000012'),
  1,
  'Assigned reviewer can read history for their assigned application'
);
select extensions.lives_ok(
  $$select public.alce_process_application('a2000000-0000-4000-8000-000000000012', 'in_review', null)$$,
  'Assigned reviewer can process their own assigned application'
);
select extensions.lives_ok(
  $$select public.alce_process_application('a2000000-0000-4000-8000-000000000012', null, 'Synthetic public message by assigned reviewer')$$,
  'Assigned reviewer can update public_message through the guarded RPC'
);
select extensions.is(
  (select public_message from public.alce_applications where id = 'a2000000-0000-4000-8000-000000000012'),
  'Synthetic public message by assigned reviewer',
  'The reviewer RPC persists the public message'
);
select extensions.is(
  (select count(*)::integer
   from public.alce_application_events
   where application_id = 'a2000000-0000-4000-8000-000000000012'
     and event_type = 'message'
     and message = 'Synthetic public message by assigned reviewer'),
  1,
  'The public-message RPC update creates one audit event'
);

-- 14: direct unassignment remains unavailable; only an approved workflow RPC may change assignment.
reset role;
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000012';

select extensions.throws_ok(
  $$update public.alce_applications set assigned_reviewer_id = null where id = 'a2000000-0000-4000-8000-000000000011'$$,
  '42501',
  'Reviewer cannot bypass the workflow RPC to unassign an application'
);
select extensions.throws_ok(
  $$update public.alce_applications set status = 'approved' where id = 'a2000000-0000-4000-8000-000000000011'$$,
  '42501',
  'Reviewer cannot bypass the workflow RPC to change status directly'
);
select extensions.throws_ok(
  $$update public.alce_applications set public_message = 'Direct REST message' where id = 'a2000000-0000-4000-8000-000000000011'$$,
  '42501',
  'Reviewer cannot bypass the workflow RPC to change public_message directly'
);

-- 15-16: an active reviewer of another direction sees their own queue but cannot process passport work.
reset role;
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000014';

select extensions.is((select count(*)::integer from public.alce_applications), 1, 'Employment reviewer sees only employment applications');
select extensions.throws_ok(
  $$select public.alce_process_application('a2000000-0000-4000-8000-000000000013', 'in_review', null)$$,
  '42501',
  'Employment reviewer cannot process a passport application'
);

-- 17-18: inactive reviewers have no queue or processing permission.
reset role;
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000015';

select extensions.is((select count(*)::integer from public.alce_applications), 0, 'Inactive reviewer sees no applications');
select extensions.throws_ok(
  $$select public.alce_process_application('a2000000-0000-4000-8000-000000000013', 'in_review', null)$$,
  '42501',
  'Inactive reviewer cannot process an application'
);

-- 19-21: unrelated user has no application, event, or processing access.
reset role;
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000016';

select extensions.is((select count(*)::integer from public.alce_applications), 0, 'Unrelated user sees no applications');
select extensions.is((select count(*)::integer from public.alce_application_events), 0, 'Unrelated user sees no event history');
select extensions.throws_ok(
  $$select public.alce_process_application('a2000000-0000-4000-8000-000000000013', 'in_review', null)$$,
  '42501',
  'Unrelated user cannot process an application'
);

-- 22-23: each other active direction is scoped independently.
reset role;
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000018';

select extensions.is(
  (select count(*)::integer from public.alce_applications where service_type = 'legal_entity'),
  1,
  'Legal-entity reviewer sees only the legal-entity queue'
);

reset role;
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000019';

select extensions.is(
  (select count(*)::integer from public.alce_applications where service_type = 'civil_status_recall'),
  1,
  'Civil-status reviewer sees only the civil-status queue'
);

-- 24-32: admin manages reviewer assignments but receives no global application access.
reset role;
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000017';

select extensions.is((select count(*)::integer from public.alce_applications), 0, 'Alce admin has no implicit global application read access');
select extensions.is((select count(*)::integer from public.alce_application_events), 0, 'Alce admin has no implicit global event-history read access');
select extensions.is((select count(*)::integer from public.alce_reviewers), 6, 'Alce admin can read reviewer assignment records');

select extensions.throws_ok(
  $$insert into public.alce_reviewers (user_id, service_type, is_active)
    values ('a1000000-0000-4000-8000-000000000017', 'passport', true)$$,
  '42501',
  'Admin cannot assign reviewer scope to their own account through direct REST'
);

select extensions.lives_ok(
  $$insert into public.alce_reviewers (user_id, service_type, is_active)
    values ('a1000000-0000-4000-8000-000000000016', 'employment', true)$$,
  'Admin can explicitly assign a different account as a reviewer'
);

select extensions.throws_ok(
  $$select public.alce_process_application('a2000000-0000-4000-8000-000000000013', 'in_review', null)$$,
  '42501',
  'Admin cannot process applications merely because their profile role is admin'
);

select extensions.throws_ok(
  $$insert into public.alce_reviewers (user_id, service_type, is_active)
    values ('a1000000-0000-4000-8000-000000000012', 'employment', true)$$,
  '23505',
  'One profile cannot receive a second reviewer direction'
);

select extensions.throws_ok(
  $$insert into public.alce_reviewers (user_id, service_type, is_active)
    values ('a1000000-0000-4000-8000-000000000011', 'not_a_service', true)$$,
  '23514',
  'Reviewer service_type rejects values outside the four directions'
);

select extensions.throws_ok(
  $$insert into public.alce_reviewers (user_id, service_type, is_active)
    values ('a1000000-0000-4000-8000-000000000011', null, true)$$,
  '23502',
  'Reviewer service_type cannot be NULL or act as a global scope'
);

reset role;

-- Storage policy and bucket assertions do not create or inspect real objects.
select extensions.ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'SELECT 1qpqz5v_0'
      and coalesce(qual, '') not ilike '%service_type is null%'
  ),
  'Storage SELECT policy has no NULL-as-global reviewer branch'
);

select extensions.is(
  (select public from storage.buckets where id = 'alce-private'),
  false,
  'Alce file bucket is private'
);

select extensions.is(
  (select is_nullable
   from information_schema.columns
   where table_schema = 'public'
     and table_name = 'alce_reviewers'
     and column_name = 'service_type'),
  'NO'::text,
  'Reviewer service_type is NOT NULL after the PR #15 migration'
);

select extensions.ok(
  exists (
    select 1 from pg_constraint
    where conrelid = 'public.alce_reviewers'::regclass
      and conname = 'alce_reviewers_user_id_unique'
      and contype = 'u'
  ),
  'The reviewer table enforces one direction per profile'
);

select * from extensions.finish();
rollback;
