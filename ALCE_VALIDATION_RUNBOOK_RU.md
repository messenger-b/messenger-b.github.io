# AL-001 disposable validation runbook

Status: harness prepared; no pgTAP or Storage HTTP E2E result is claimed until the manual GitHub Actions workflow completes successfully.

## Safety model

- GitHub Actions starts a fresh local Supabase stack on an ephemeral runner.
- The only remote operation is a schema-only dump of the production `public` schema plus a read-only check of migration history.
- No production migration, INSERT, UPDATE, DELETE, Storage upload, Auth operation, Edge Function deployment, or project setting change is performed.
- The dump contains no table rows and is not uploaded as an artifact. Only test logs are retained.
- PR #16 remains open and unmerged. The two candidate migrations are applied only to the local disposable database.
- The workflow does not create a Supabase development branch or incur Supabase branch compute charges.

## One-time GitHub configuration required

Create a protected GitHub Environment named `alce-schema-readonly`:

1. Require approval by a repository owner before deployment to this environment.
2. Add environment secret `ALCE_SCHEMA_DUMP_DB_URL`.
3. The secret must be a direct/session-pooler PostgreSQL URI for a dedicated read-only database role. Do not use a transaction pooler.
4. The role needs read access to `supabase_migrations.schema_migrations` and schema/catalog metadata needed for a schema-only dump of `public`. It must not have write privileges.
5. Never add the URI as a repository variable, workflow output, artifact, or committed file.

Creating a dedicated production read-only role is a production security change and is not performed by this task. If no suitable read-only credential already exists, stop and obtain separate owner approval for that narrowly scoped role change. Do not substitute the postgres/service-role credential.

## Baseline verification

The workflow first verifies that production migration history is still at `20261130210534` and that neither target migration is applied:

- PR #16 event logger / assignment guard: `20261201131228`
- PR #15 reviewer service scope: `20261201190000`

If the migration history differs, the workflow stops. Do not update the expected version blindly; inspect the new migration and reconcile the baseline first.

Supabase CLI `db dump` is used with `--schema public`. The CLI excludes platform-managed schemas such as `auth` and `storage`; those services come from the disposable local stack. The public-only dump is schema-only and contains no production table data.

The custom Auth trigger on `auth.users` and the Alce Storage INSERT policy are restored from exact read-only catalog definitions captured from production on 2026-12-01. PR #15 supplies the target Alce Storage SELECT policy. The local `alce-private` bucket is created as private using the local Storage API.

## Local execution order

1. Start the disposable Supabase stack.
2. Restore the production public schema snapshot into the local database.
3. Restore the captured Auth trigger and Alce Storage INSERT policy.
4. Apply PR #16 migration `20261201131228...`.
5. Apply PR #15 migration `20261201190000...`.
6. Create a private local `alce-private` bucket.
7. Execute pgTAP files:
   - `alce_access_behavior.sql` — 41 assertions.
   - `alce_event_log_behavior.sql` — 15 assertions.
   - `alce_reviewer_single_service_scope.sql` — 8 assertions.
8. Execute `scripts/alce-storage-e2e.mjs` against local Auth, PostgREST and Storage HTTP APIs.
9. Upload SQL and HTTP logs as a GitHub Actions artifact; stop the local stack.

## Storage HTTP E2E coverage

The Node test creates only synthetic local users and records. It performs HTTP requests directly, without Messenger B UI:

- applicant uploads and reads their own document;
- applicant cannot read another applicant's document;
- two active same-direction reviewers can read an unassigned queue document;
- a cross-direction reviewer and unrelated user are denied;
- a short-lived signed URL works before expiry and fails after expiry;
- a new signed URL can be issued to an authorized reviewer after expiry;
- unauthorized applicant and cross-direction reviewer cannot obtain a signed URL;
- after assignment, the assigned reviewer retains access and the other reviewer loses direct and signed-URL access;
- direct PostgREST reads are scoped by RLS;
- direct SECURITY DEFINER processing RPC denies a cross-direction reviewer.

The workflow checks every assertion and fails on a failed check. Synthetic data remains only in the ephemeral local runner and is discarded when the job ends.

## Manual run

Open Actions → **AL-001 disposable SQL and Storage validation** → Run workflow on the PR #16 branch. Select the explicit confirmation input. The protected environment must approve access to the schema-only secret.

The artifact `alce-validation-logs-<run_id>` contains the production migration-baseline check, schema restore log, each migration log, each pgTAP log, and Storage HTTP E2E log.

## Acceptance

AL-001 remains OPEN until:
- all 64 pgTAP assertions pass;
- all Storage HTTP E2E assertions pass;
- SQL logs show the full plans (41 + 15 + 8) and no `not ok` lines;
- the workflow run is inspected and its artifact retained;
- any discovered defects are fixed in separate commits in the existing PR #16 branch and the complete workflow is rerun.

A successful static parser, client-validation workflow, schema restore, or PR status alone does not close AL-001.
