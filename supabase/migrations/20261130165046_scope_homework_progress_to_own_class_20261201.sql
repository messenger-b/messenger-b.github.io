-- Homework progress is personal, but it must reference homework visible to the caller's class.
-- This prevents using the progress table to create/observe cross-class homework references.

begin;
drop policy if exists hw_prog_own on public.homework_progress;
create policy hw_prog_own
on public.homework_progress
for all to authenticated
using (
  user_id = (select auth.uid())
  and exists (
    select 1
    from public.profiles p
    join public.homework_items h on h.id = homework_progress.homework_id
    where p.id = (select auth.uid())
      and (
        p.role = 'admin'
        or (p.class_id is not null and p.class_id = h.class_id)
      )
  )
)
with check (
  user_id = (select auth.uid())
  and exists (
    select 1
    from public.profiles p
    join public.homework_items h on h.id = homework_progress.homework_id
    where p.id = (select auth.uid())
      and (
        p.role = 'admin'
        or (p.class_id is not null and p.class_id = h.class_id)
      )
  )
);
commit;
notify pgrst, 'reload schema';
