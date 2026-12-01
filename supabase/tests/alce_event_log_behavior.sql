-- AL-001: trigger behavior tests. Synthetic fixtures only; the transaction is rolled back.
begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(15);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values (
  'a1000000-0000-4000-8000-000000000001',
  'authenticated', 'authenticated', 'alce-event-actor@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"alce_event_actor","display_name":"Alce Event Actor"}'::jsonb,
  now(), now()
);

set local "request.jwt.claim.sub" = 'a1000000-0000-4000-8000-000000000001';

create temporary table alce_event_mask_cases (
  change_mask integer primary key,
  application_id uuid not null
) on commit drop;

do $$
declare
  v_mask integer;
  v_application_id uuid;
begin
  for v_mask in 1..15 loop
    insert into public.alce_applications (
      applicant_id, service_type, form_data
    ) values (
      'a1000000-0000-4000-8000-000000000001',
      'passport',
      jsonb_build_object('synthetic_case', v_mask)
    )
    returning id into v_application_id;

    insert into pg_temp.alce_event_mask_cases (change_mask, application_id)
    values (v_mask, v_application_id);

    update public.alce_applications
    set
      status = case when (v_mask & 1) <> 0 then 'in_review' else 'submitted' end,
      assigned_reviewer_id = case
        when (v_mask & 2) <> 0 then 'a1000000-0000-4000-8000-000000000001'::uuid
        else null
      end,
      attachment_paths = case
        when (v_mask & 4) <> 0 then array['synthetic/' || v_application_id::text || '/document.pdf']::text[]
        else '{}'::text[]
      end,
      public_message = case
        when (v_mask & 8) <> 0 then 'Synthetic reviewer message'
        else ''
      end
    where id = v_application_id;
  end loop;
end;
$$;

with event_bits(bit_value, expected_type) as (
  values
    (1, 'status_changed'::text),
    (2, 'reviewer_assigned'::text),
    (4, 'document_added'::text),
    (8, 'message'::text)
),
expected as (
  select c.application_id, b.expected_type
  from pg_temp.alce_event_mask_cases c
  cross join event_bits b
  where (c.change_mask & b.bit_value) <> 0
),
actual as (
  select e.application_id, e.event_type, count(*)::integer as event_count
  from public.alce_application_events e
  join pg_temp.alce_event_mask_cases c on c.application_id = e.application_id
  where e.event_type <> 'submitted'
  group by e.application_id, e.event_type
)
select extensions.ok(
  not exists (
    select 1
    from expected e
    left join actual a
      on a.application_id = e.application_id
     and a.event_type = e.expected_type
    where a.event_count is distinct from 1
  )
  and not exists (
    select 1
    from actual a
    left join expected e
      on e.application_id = a.application_id
     and e.expected_type = a.event_type
    where e.application_id is null
  ),
  'All 15 combinations of the four changed fields create exactly the expected events'
);

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events e
   join pg_temp.alce_event_mask_cases c on c.application_id = e.application_id
   where e.event_type <> 'submitted'),
  32,
  'The 15 combinations produce 32 update events (eight per changed field)'
);

select extensions.ok(
  not exists (
    select 1
    from public.alce_application_events e
    join pg_temp.alce_event_mask_cases c on c.application_id = e.application_id
    group by e.application_id, e.event_type
    having count(*) > 1
  ),
  'No duplicate event of the same type is written for one application update'
);

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events e
   join pg_temp.alce_event_mask_cases c on c.application_id = e.application_id
   where e.actor_id is distinct from 'a1000000-0000-4000-8000-000000000001'::uuid),
  0,
  'Every event preserves the authenticated actor_id'
);

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events e
   where e.application_id in (
     select application_id from pg_temp.alce_event_mask_cases
   )),
  47,
  'Every event retains its application_id (15 submitted plus 32 update events)'
);

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events e
   join pg_temp.alce_event_mask_cases c on c.application_id = e.application_id
   where e.event_type = 'submitted'),
  15,
  'Each synthetic INSERT still creates exactly one submitted event'
);

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events e
   join pg_temp.alce_event_mask_cases c on c.application_id = e.application_id
   where e.event_type = 'status_changed'
     and e.from_status = 'submitted'
     and e.to_status = 'in_review'),
  8,
  'Status events preserve from_status and to_status'
);

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events e
   join pg_temp.alce_event_mask_cases c on c.application_id = e.application_id
   where e.event_type = 'reviewer_assigned'),
  8,
  'Reviewer assignment changes are logged independently'
);

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events e
   join pg_temp.alce_event_mask_cases c on c.application_id = e.application_id
   where e.event_type = 'document_added'),
  8,
  'Document additions are logged independently'
);

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events e
   join pg_temp.alce_event_mask_cases c on c.application_id = e.application_id
   where e.event_type = 'message'),
  8,
  'Public message changes are logged independently'
);

insert into public.alce_applications (
  id, applicant_id, service_type, form_data
) values (
  'a3000000-0000-4000-8000-000000000001',
  'a1000000-0000-4000-8000-000000000001',
  'passport',
  '{"synthetic_case":"noop"}'::jsonb
);

update public.alce_applications
set status = 'submitted',
    assigned_reviewer_id = null,
    attachment_paths = '{}'::text[],
    public_message = ''
where id = 'a3000000-0000-4000-8000-000000000001';

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events
   where application_id = 'a3000000-0000-4000-8000-000000000001'
     and event_type <> 'submitted'),
  0,
  'An UPDATE with unchanged values does not create false events'
);

insert into public.alce_applications (
  id, applicant_id, service_type, form_data, assigned_reviewer_id
) values (
  'a3000000-0000-4000-8000-000000000002',
  'a1000000-0000-4000-8000-000000000001',
  'passport',
  '{"synthetic_case":"unassign"}'::jsonb,
  'a1000000-0000-4000-8000-000000000001'
);

update public.alce_applications
set assigned_reviewer_id = null
where id = 'a3000000-0000-4000-8000-000000000002';

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events
   where application_id = 'a3000000-0000-4000-8000-000000000002'
     and event_type = 'reviewer_unassigned'),
  1,
  'A NULL assignment transition creates reviewer_unassigned'
);

insert into public.alce_applications (
  id, applicant_id, service_type, form_data, public_message
) values (
  'a3000000-0000-4000-8000-000000000003',
  'a1000000-0000-4000-8000-000000000001',
  'passport',
  '{"synthetic_case":"clear-message"}'::jsonb,
  'Synthetic message before clear'
);

update public.alce_applications
set public_message = ''
where id = 'a3000000-0000-4000-8000-000000000003';

select extensions.is(
  (select message
   from public.alce_application_events
   where application_id = 'a3000000-0000-4000-8000-000000000003'
     and event_type = 'message'),
  'Публичное сообщение очищено',
  'Clearing a public message is recorded instead of being silently omitted'
);

insert into public.alce_applications (
  id, applicant_id, service_type, form_data, attachment_paths
) values (
  'a3000000-0000-4000-8000-000000000004',
  'a1000000-0000-4000-8000-000000000001',
  'passport',
  '{"synthetic_case":"document-removal"}'::jsonb,
  array['synthetic/previous-document.pdf']::text[]
);

update public.alce_applications
set attachment_paths = '{}'::text[]
where id = 'a3000000-0000-4000-8000-000000000004';

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events
   where application_id = 'a3000000-0000-4000-8000-000000000004'
     and event_type = 'document_added'),
  0,
  'Removing a document is not falsely labelled as document_added'
);

insert into public.alce_applications (
  id, applicant_id, service_type, form_data, attachment_paths
) values (
  'a3000000-0000-4000-8000-000000000005',
  'a1000000-0000-4000-8000-000000000001',
  'passport',
  '{"synthetic_case":"null-and-empty-paths"}'::jsonb,
  '{}'::text[]
);

update public.alce_applications
set attachment_paths = array[null::text, '']::text[]
where id = 'a3000000-0000-4000-8000-000000000005';

select extensions.is(
  (select count(*)::integer
   from public.alce_application_events
   where application_id = 'a3000000-0000-4000-8000-000000000005'
     and event_type = 'document_added'),
  0,
  'NULL and empty attachment entries do not create false document_added events'
);

select * from extensions.finish();
rollback;
