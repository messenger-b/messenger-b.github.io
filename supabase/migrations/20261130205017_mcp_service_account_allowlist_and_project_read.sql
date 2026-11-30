-- Production migration version: 20261130205017
begin;
create table if not exists project_internal.mcp_access_allowlist (
  user_id uuid primary key references auth.users(id) on delete cascade,
  access_level text not null default 'read' check (access_level = 'read'),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table project_internal.mcp_access_allowlist enable row level security;
revoke all on table project_internal.mcp_access_allowlist from public, anon, authenticated, service_role;
insert into project_internal.mcp_access_allowlist(user_id,access_level,is_active)
select p.id,'read',true from public.profiles p where p.username='chatgpt_depcifry'
on conflict (user_id) do update set access_level='read',is_active=true;
CREATE OR REPLACE FUNCTION public.mcp_project_read(p_action text, p_query text DEFAULT NULL::text, p_source_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_category text DEFAULT NULL::text, p_status text DEFAULT 'current'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_result jsonb;
  v_query text := nullif(trim(p_query), '');
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_offset integer := greatest(0, least(coalesce(p_offset, 0), 500));
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from project_internal.mcp_access_allowlist a
    where a.user_id = auth.uid()
      and a.is_active
      and a.access_level = 'read'
  ) then
    raise exception 'This account is not authorized for Messenger B project memory'
      using errcode = '42501';
  end if;

  if p_action not in (
    'agent_instructions',
    'task_registry',
    'memory_search',
    'memory_list',
    'source_list',
    'source_get',
    'database_catalog',
    'project_counts'
  ) then
    raise exception 'Unsupported MCP project-read action' using errcode = '22023';
  end if;

  if p_action in ('memory_search','memory_list') then
    if p_status not in ('current','all','active','open','resolved','superseded') then
      raise exception 'Unsupported memory status filter' using errcode = '22023';
    end if;
    if v_query is not null and length(v_query) > 250 then
      raise exception 'Memory query is too long' using errcode = '22023';
    end if;

    select coalesce(jsonb_agg(to_jsonb(m) order by m.updated_at desc, m.title), '[]'::jsonb)
      into v_result
      from (
        select id, category, title, content, status, confidence, tags,
               source_uri, source_message_range, valid_from, valid_until,
               created_at, updated_at
        from project_internal.memory_entries
        where
          (p_action = 'memory_list' or v_query is null
            or position(lower(v_query) in lower(coalesce(title,'') || ' ' || coalesce(content,''))) > 0)
          and (p_category is null or category = p_category)
          and (
            p_status = 'all'
            or (p_status = 'current' and status in ('active','open'))
            or status = p_status
          )
        order by updated_at desc, title
        limit v_limit offset v_offset
      ) m;
    return v_result;
  end if;

  if p_action = 'agent_instructions' then
    select to_jsonb(d)
      into v_result
      from project_internal.agent_documents d
     where d.slug = 'Agents.md'
       and d.status = 'active'
     order by d.version desc
     limit 1;
    return coalesce(v_result, 'null'::jsonb);
  end if;

  if p_action = 'task_registry' then
    select jsonb_build_object(
      'id', d.id,
      'title', d.title,
      'source_uri', d.source_uri,
      'ingested_at', d.ingested_at,
      'metadata', d.metadata,
      'content', d.content
    )
      into v_result
      from project_internal.source_documents d
     where d.metadata ->> 'canonical' = 'true'
       and d.source_uri like '%/task-registry/%'
     order by d.ingested_at desc
     limit 1;
    return coalesce(v_result, 'null'::jsonb);
  end if;

  if p_action = 'source_list' then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.ingested_at desc), '[]'::jsonb)
      into v_result
      from (
        select id, source_type, title, source_uri, source_created_at,
               ingested_at, content_format, classification,
               length(content) as content_chars, metadata
        from project_internal.source_documents
        order by ingested_at desc
        limit v_limit offset v_offset
      ) s;
    return v_result;
  end if;

  if p_action = 'source_get' then
    if p_source_id is null then
      raise exception 'Source document ID is required' using errcode = '22023';
    end if;
    select to_jsonb(d)
      into v_result
      from project_internal.source_documents d
     where d.id = p_source_id;
    if v_result is null then
      raise exception 'Source document not found' using errcode = 'P0002';
    end if;
    return v_result;
  end if;

  if p_action = 'database_catalog' then
    select jsonb_build_object(
      'tables', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'schema', n.nspname,
            'name', c.relname,
            'kind', c.relkind,
            'rls_enabled', c.relrowsecurity,
            'columns', (
              select coalesce(jsonb_agg(
                jsonb_build_object(
                  'name', col.column_name,
                  'type', col.data_type,
                  'udt', col.udt_name,
                  'nullable', col.is_nullable = 'YES',
                  'default', col.column_default,
                  'ordinal', col.ordinal_position
                ) order by col.ordinal_position
              ), '[]'::jsonb)
              from information_schema.columns col
              where col.table_schema = n.nspname
                and col.table_name = c.relname
            )
          ) order by n.nspname, c.relname
        ), '[]'::jsonb)
        from pg_catalog.pg_class c
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public','project_internal','storage')
          and c.relkind in ('r','p','v','m')
      ),
      'policies', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'schema', schemaname,
            'table', tablename,
            'name', policyname,
            'command', cmd,
            'roles', roles,
            'using', qual,
            'with_check', with_check
          ) order by schemaname, tablename, policyname
        ), '[]'::jsonb)
        from pg_catalog.pg_policies
        where schemaname in ('public','project_internal','storage')
      ),
      'functions', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'schema', n.nspname,
            'name', p.proname,
            'arguments', pg_catalog.pg_get_function_identity_arguments(p.oid),
            'returns', pg_catalog.pg_get_function_result(p.oid),
            'security_definer', p.prosecdef,
            'volatility', p.provolatile,
            'config', p.proconfig
          ) order by n.nspname, p.proname
        ), '[]'::jsonb)
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public','project_internal')
          and p.prokind = 'f'
      ),
      'storage_buckets', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'name', b.name,
            'public', b.public,
            'object_count', (
              select count(*) from storage.objects o where o.bucket_id = b.id
            )
          ) order by b.name
        ), '[]'::jsonb)
        from storage.buckets b
      ),
      'migrations', (
        select coalesce(jsonb_agg(
          jsonb_build_object('version', sm.version, 'name', sm.name)
          order by sm.version
        ), '[]'::jsonb)
        from supabase_migrations.schema_migrations sm
      )
    ) into v_result;
    return v_result;
  end if;

  if p_action = 'project_counts' then
    select jsonb_build_object(
      'profiles', (select count(*) from public.profiles),
      'chats', (select count(*) from public.chats),
      'chat_memberships', (select count(*) from public.chat_members),
      'messages', (select count(*) from public.messages),
      'push_subscriptions', (select count(*) from public.push_subscriptions),
      'push_delivery', (
        select coalesce(jsonb_object_agg(d.status, d.count), '{}'::jsonb)
        from (
          select status, count(*) as count
          from public.push_delivery_attempts
          group by status
        ) d
      ),
      'alce', jsonb_build_object(
        'applications', (select count(*) from public.alce_applications),
        'reviewers', (select count(*) from public.alce_reviewers),
        'events', (select count(*) from public.alce_application_events)
      ),
      'storage', (
        select coalesce(jsonb_agg(
          jsonb_build_object('bucket', b.name, 'public', b.public, 'objects',
            (select count(*) from storage.objects o where o.bucket_id=b.id)
          ) order by b.name
        ), '[]'::jsonb)
        from storage.buckets b
      )
    ) into v_result;
    return v_result;
  end if;

  return 'null'::jsonb;
end;
$function$

revoke all on function public.mcp_project_read(text,text,uuid,integer,integer,text,text) from public, anon;
grant execute on function public.mcp_project_read(text,text,uuid,integer,integer,text,text) to authenticated;
commit;
notify pgrst, 'reload schema';
