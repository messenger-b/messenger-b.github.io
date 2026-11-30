-- Messenger B v21.5 — safe incremental repair for real message Push delivery.
-- This script only creates the app-owned delivery ledger and its server-only RPCs.
-- It deliberately leaves managed Supabase Storage metadata and existing user/chat data untouched.

begin;
create table if not exists public.push_delivery_attempts (
  message_id bigint not null references public.messages(id) on delete cascade,
  subscription_id bigint not null references public.push_subscriptions(id) on delete cascade,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  attempt_count integer not null default 1 check (attempt_count > 0),
  last_attempt_at timestamptz not null default now(),
  delivered_at timestamptz,
  last_error text,
  primary key (message_id, subscription_id)
);
alter table public.push_delivery_attempts enable row level security;
revoke all on table public.push_delivery_attempts from public, anon, authenticated;
grant select, insert, update, delete on table public.push_delivery_attempts to service_role;

create or replace function public.claim_push_delivery(p_message_id bigint, p_subscription_id bigint)
returns boolean language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_claimed boolean := false;
begin
  if p_message_id is null or p_subscription_id is null then return false; end if;
  insert into public.push_delivery_attempts(message_id, subscription_id, status, attempt_count, last_attempt_at)
  values (p_message_id, p_subscription_id, 'sending', 1, now())
  on conflict (message_id, subscription_id) do update
    set status = 'sending',
        attempt_count = public.push_delivery_attempts.attempt_count + 1,
        last_attempt_at = now(),
        last_error = null
    where (
      (public.push_delivery_attempts.status = 'failed' and public.push_delivery_attempts.last_attempt_at < now() - interval '45 seconds')
      or (public.push_delivery_attempts.status = 'sending' and public.push_delivery_attempts.last_attempt_at < now() - interval '3 minutes')
    )
  returning true into v_claimed;
  return coalesce(v_claimed, false);
end;
$$;

create or replace function public.finish_push_delivery(
  p_message_id bigint, p_subscription_id bigint, p_success boolean, p_error text default null
)
returns void language sql security definer set search_path = public, pg_temp
as $$
  update public.push_delivery_attempts
     set status = case when p_success then 'sent' else 'failed' end,
         delivered_at = case when p_success then now() else null end,
         last_error = case when p_success then null else left(coalesce(p_error, 'Delivery failed'), 240) end
   where message_id = p_message_id and subscription_id = p_subscription_id;
$$;

revoke all on function public.claim_push_delivery(bigint, bigint) from public, anon, authenticated;
revoke all on function public.finish_push_delivery(bigint, bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_push_delivery(bigint, bigint) to service_role;
grant execute on function public.finish_push_delivery(bigint, bigint, boolean, text) to service_role;
notify pgrst, 'reload schema';
commit;
