-- Initial private project-memory schema, production migration version 20261130131730.
-- Creates only app-owned objects in project_internal.
-- No message contents, profile rows, credentials, or personal documents are seeded.
begin;

create schema if not exists project_internal;
revoke all on schema project_internal from public, anon, authenticated, service_role;

create table if not exists project_internal.source_documents (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (
    source_type in (
      'chat_export',
      'database_inspection',
      'repository_inspection',
      'manual_note',
      'release_note',
      'external_document'
    )
  ),
  title text not null,
  source_uri text,
  source_created_at timestamptz,
  ingested_at timestamptz not null default now(),
  content text not null,
  content_format text not null default 'markdown' check (
    content_format in ('markdown','text','json')
  ),
  classification text not null default 'internal' check (
    classification in ('public','internal','confidential','restricted')
  ),
  metadata jsonb not null default '{}'::jsonb
);

create table if not exists project_internal.agent_documents (
  slug text primary key,
  title text not null,
  content text not null,
  version integer not null default 1 check (version > 0),
  status text not null default 'active' check (
    status in ('draft','active','archived')
  ),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists project_internal.memory_entries (
  id uuid primary key default gen_random_uuid(),
  category text not null check (
    category in (
      'project_overview','architecture','requirement','decision','task','bug',
      'security','integration','release','historical_fact','operational_note',
      'open_question','constraint'
    )
  ),
  title text not null,
  content text not null,
  status text not null default 'active' check (
    status in ('active','open','resolved','superseded','archived')
  ),
  confidence text not null default 'reported' check (
    confidence in ('confirmed','reported','inferred','unverified')
  ),
  source_document_id uuid references project_internal.source_documents(id) on delete set null,
  source_uri text,
  source_message_range text,
  tags text[] not null default '{}'::text[],
  metadata jsonb not null default '{}'::jsonb,
  valid_from date,
  valid_until date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists source_documents_search_idx
  on project_internal.source_documents
  using gin (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(content,'')));

create index if not exists memory_entries_category_status_idx
  on project_internal.memory_entries(category,status,confidence);

create index if not exists memory_entries_search_idx
  on project_internal.memory_entries
  using gin (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(content,'')));

create index if not exists memory_entries_tags_idx
  on project_internal.memory_entries using gin(tags);

alter table project_internal.source_documents enable row level security;
alter table project_internal.agent_documents enable row level security;
alter table project_internal.memory_entries enable row level security;

-- No client-facing RLS policies are created. The default is deny.
-- Project owners/admin tooling write memory; MCP reads only through a narrow
-- allowlist-checked SECURITY DEFINER RPC added in a later migration.
revoke all on all tables in schema project_internal from public, anon, authenticated, service_role;
revoke all on all sequences in schema project_internal from public, anon, authenticated, service_role;

commit;
