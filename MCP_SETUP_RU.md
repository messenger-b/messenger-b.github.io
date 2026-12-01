# Messenger B Control — защищённый MCP

## Endpoint
`https://snpdhynodoetuknfvpob.supabase.co/functions/v1/mcp-secure`

Старый `/functions/v1/mcp` остаётся отдельным публичным read-only health/diagnostic MCP.

## Production implementation
- `mcp-secure` Edge Function deployed and ACTIVE (version 1; перепроверить перед эксплуатационными изменениями).
- Supabase OAuth middleware: `withOAuthProtectedResource()` and `withSupabase({ auth: "user" })`.
- Project uses asymmetric JWT signing.
- Private schema `project_internal` is not directly exposed to client roles.
- Read-only database RPC `public.mcp_project_read` checks `auth.uid()` against `project_internal.mcp_access_allowlist`.
- Allowlist is intended for `chatgpt_depcifry`; Messenger B role remains `student`. OAuth consent does not elevate application roles.
- MCP tools expose project memory, task registry, technical source documents, schema catalog and aggregate counts. No arbitrary SQL, chat/file access, role management or deployment tools.

## MCP tool inventory
`get_project_snapshot`, `get_recent_project_changes`, `get_agent_instructions`, `get_canonical_task_registry`, `search_project_memory`, `list_project_memory`, `list_project_source_documents`, `get_project_source_document`, `get_database_catalog`, `get_project_counts`, `triage_incident`, `prepare_release_gate`.

## OAuth discovery — live verification 2026-12-01
The following public discovery endpoints currently return OAuth/OIDC metadata (HTTP fetch succeeded):
- `https://snpdhynodoetuknfvpob.supabase.co/.well-known/oauth-authorization-server/auth/v1`
- `https://snpdhynodoetuknfvpob.supabase.co/auth/v1/.well-known/oauth-authorization-server`
- `https://snpdhynodoetuknfvpob.supabase.co/auth/v1/.well-known/openid-configuration`

The metadata advertises authorization code + refresh token grants, PKCE methods `S256` and `plain`, and DCR endpoint `/auth/v1/oauth/clients/register`. This confirms public discovery only; it does not prove that a ChatGPT client has registered, completed consent, or authenticated to MCP.

## Supabase Dashboard configuration
1. Authentication → OAuth Server: verify OAuth 2.1 Server is enabled.
2. Authorization Path: `/oauth/consent.html`.
3. Dynamic Client Registration: enable only if the connecting MCP client requires automatic registration.
4. Authentication → URL Configuration: verify Site URL is `https://messenger-b.github.io`.
5. Do not change production Auth settings or redirect allowlists without owner approval.

DCR may register clients. Before approving, inspect the exact client name, redirect URI and requested scopes on the live consent screen. Reject unknown or unexpected clients.

## Consent page and SDK API
- Consent page: `https://messenger-b.github.io/oauth/consent.html`.
- Separate storage key: `messenger-b-mcp-session-v1`; it does not overwrite Messenger B's usual session.
- The page verifies `profiles.username = chatgpt_depcifry` before showing approval.
- With `authorization_id`, it calls `supabase.auth.oauth.getAuthorizationDetails(id)`, displays client, redirect URI and scopes, then offers explicit approve/deny.
- Without `authorization_id`, it lists existing grants with `supabase.auth.oauth.listGrants()` and revokes a selected grant with `revokeGrant({ clientId })`.
- The current JavaScript SDK OAuth Server API uses `listGrants()`; do not use the older/mismatched `getUserGrants()` call.
- Grant objects expose `client.id`, `client.name`, `scopes` and `granted_at`.

## Verification state
- Public OAuth/OIDC discovery metadata: confirmed reachable on 2026-12-01.
- Secure MCP endpoint health and protected-resource metadata: previously verified; recheck current deployment before claiming current runtime health.
- Consent-page login and grant-list UI: previously failed with `sb.auth.oauth.getUserGrants is not a function`; fix is proposed in a separate PR and is not production until merged/deployed.
- OAuth authorization approval and authenticated MCP `initialize/tools/list`: still unverified until the owner initiates the connection and explicitly reviews the exact client, redirect URI and scopes.
- Never store passwords, service-role keys, OAuth client secrets, access/refresh tokens or cookies in GitHub or project memory.
