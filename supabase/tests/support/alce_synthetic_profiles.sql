-- SYNTHETIC FIXTURE ONLY. Never apply this to an existing project.
-- Implements only the profile contract needed by Alce; intentionally not a
-- production schema snapshot, not a reconstruction of Messenger B.
begin;
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text not null,
  role text not null default 'student'
    check (role in ('student','leader','teacher','admin'))
);
alter table public.profiles enable row level security;
revoke all on public.profiles from public, anon, authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.profiles to service_role;
create policy synthetic_profile_self_read on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $fixture$
begin
  insert into public.profiles(id, username, display_name)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'username', ''), new.id::text),
    coalesce(nullif(new.raw_user_meta_data->>'display_name', ''), 'Synthetic user')
  );
  return new;
end;
$fixture$;
revoke all on function public.handle_new_user() from public, anon, authenticated;
commit;
