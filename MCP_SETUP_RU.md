# Messenger B Control — защищённый MCP

## Endpoint
`https://snpdhynodoetuknfvpob.supabase.co/functions/v1/mcp-secure`

Старый `/functions/v1/mcp` остаётся отдельным публичным read-only health/diagnostic MCP.

## Production implementation
- `mcp-secure` Edge Function deployed and ACTIVE (version 1).
- Supabase OAuth middleware: `withOAuthProtectedResource()` and `withSupabase({ auth: "user" })`.
- Project uses asymmetric ES256 JWT signing key.
- Private schema `project_internal` is not directly exposed to client roles.
- Read-only database RPC `public.mcp_project_read` checks `auth.uid()` against `project_internal.mcp_access_allowlist`.
- The allowlist contains only `chatgpt_depcifry`; Messenger B role remains `student`. No admin role elevation.
- 12 MCP tools; no arbitrary SQL, writes, admin controls, message/file access, or deployment tool.

## MCP tool inventory
`get_project_snapshot`, `get_recent_project_changes`, `get_agent_instructions`, `get_canonical_task_registry`, `search_project_memory`, `list_project_memory`, `list_project_source_documents`, `get_project_source_document`, `get_database_catalog`, `get_project_counts`, `triage_incident`, `prepare_release_gate`.

## Required Supabase Dashboard configuration
1. Authentication → OAuth Server → enable OAuth 2.1 Server.
2. Authorization Path: `/oauth/consent.html`.
3. Enable Dynamic Client Registration if the ChatGPT MCP client uses automatic registration.
4. Authentication → URL Configuration → Site URL: `https://messenger-b.github.io`.
5. Check discovery at `https://snpdhynodoetuknfvpob.supabase.co/.well-known/oauth-authorization-server/auth/v1`.

DCR allows clients to register. Inspect app name and redirect URI and never approve an unknown OAuth client. Once discovery works, set Messenger B Control's endpoint to the secure URL above.

## Consent and access revocation
- Consent page: `https://messenger-b.github.io/oauth/consent.html`.
- Separate storage key: `messenger-b-mcp-session-v1`; does not overwrite Messenger B's usual session.
- The page verifies `profiles.username = chatgpt_depcifry` before showing approval.
- It displays OAuth client, redirect URI and scopes.
- Without `authorization_id`, it lists existing grants and supports revocation.

## Verification
- Secure endpoint health: OK.
- Protected Resource Metadata: OK, issuer is Supabase Auth.
- Allowlisted service account can read private project memory through the RPC.
- A different authenticated account is denied.
- OAuth server discovery currently returns 404; therefore OAuth authorization and MCP `initialize/tools/list` remain unverified until OAuth 2.1 is enabled in the Dashboard.
- No passwords, service-role keys, or refresh tokens are stored in GitHub or MCP configuration.
