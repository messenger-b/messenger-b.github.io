#!/usr/bin/env bash
# Static-only security checks. This script never runs the privileged workflow.
set -Eeuo pipefail

set -Eeuo pipefail
file=".github/workflows/alce-validation-trusted.yml"

# Parse YAML only; do not execute the trusted validation workflow.
ruby - "$file" <<'RUBY'
require "yaml"
require "open3"
require "json"
require "tmpdir"
path = ARGV.fetch(0)
workflow = YAML.load_file(path)
jobs = workflow.fetch("jobs")
run_blocks = jobs.values.flat_map { |job| job.fetch("steps") }.filter_map { |step| step["run"] }
abort "No run blocks found in trusted workflow" if run_blocks.empty?

run_blocks.each_with_index do |script, index|
  step = jobs.values.flat_map { |job| job.fetch("steps") }.select { |candidate| candidate["run"] }.fetch(index)
  shell_path = File.join(Dir.tmpdir, "alce-trusted-step-#{index}.sh")
  File.write(shell_path, script)
  unless system("bash", "-n", shell_path)
    abort "Bash syntax check failed for trusted workflow run block #{index + 1}"
  end

  # SC2154 is evaluated against each run block. Declare only GitHub runner
  # defaults and that step's explicit env keys so genuinely undeclared names
  # remain detectable.
  github_env = %w[GITHUB_ACTION GITHUB_ACTION_PATH GITHUB_ACTION_REPOSITORY GITHUB_API_URL GITHUB_ENV GITHUB_EVENT_NAME GITHUB_OUTPUT GITHUB_REF GITHUB_REPOSITORY GITHUB_RUN_ATTEMPT GITHUB_RUN_ID GITHUB_SHA GITHUB_STEP_SUMMARY GITHUB_WORKSPACE RUNNER_ARCH RUNNER_OS RUNNER_TEMP]
  known_env = (github_env + step.fetch("env", {}).keys).uniq
  declarations = known_env.map { |name| ': "${' + name + ':-}"' }.join("\n")
  File.write(shell_path, declarations + "\n" + script)
  stdout, stderr, status = Open3.capture3("shellcheck", "--format=json", "--shell=bash", shell_path)
  begin
    diagnostics = JSON.parse(stdout)
  rescue JSON::ParserError
    abort "ShellCheck did not return valid JSON for run block #{index + 1}: #{stderr}"
  end
  undefined = diagnostics.select { |diagnostic| diagnostic["code"] == 2154 }
  unless undefined.empty?
    undefined.each { |diagnostic| warn "SC2154 #{diagnostic["file"]}:#{diagnostic["line"]}: #{diagnostic["message"]}" }
    abort "Undefined shell variables detected in trusted workflow run block #{index + 1}"
  end
  useless_cat = diagnostics.select { |diagnostic| diagnostic["code"] == 2002 }
  unless useless_cat.empty?
    useless_cat.each { |diagnostic| warn "SC2002 #{diagnostic["file"]}:#{diagnostic["line"]}: #{diagnostic["message"]}" }
    abort "Useless cat detected in trusted workflow run block #{index + 1}"
  end

  script.scan(/<<'PY'\n(.*?)^PY[ \t]*$/m).flatten.each_with_index do |python, py_index|
    _stdout, stderr, status = Open3.capture3("python3", "-c", "import ast,sys; ast.parse(sys.stdin.read())", stdin_data: python)
    unless status.success?
      warn stderr
      abort "Python heredoc syntax check failed in trusted workflow run block #{index + 1}, block #{py_index + 1}"
    end
  end
end
puts "Trusted workflow YAML, Bash run blocks, and Python heredocs parsed successfully."
RUBY

test "$(grep -c '^  workflow_dispatch:' "$file")" -eq 1
if grep -Eq '^  (pull_request|pull_request_target|workflow_run|push):' "$file"; then
  echo "::error::Trusted workflow must remain manual-only."
  exit 1
fi

# Exactly one Environment-secret reference; never copy it to a job output.
test "$(grep -cF 'secrets.ALCE_SCHEMA_DUMP_DB_URL' "$file")" -eq 1
# Never use the Supabase CLI db dump pipeline here: v3.5.0 adds
# pg_dump --role postgres, which issues SET ROLE postgres.
test "$(grep -cF 'postgres:17.12-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73' "$file")" -ge 2
grep -qF 'pg_dump --schema-only --schema=public --quote-all-identifiers --no-password' "$file"
grep -qF "pg_dump (PostgreSQL) 17.12" "$file"
grep -qF "credential_profile" "$file"
grep -qF 'REDACTED_LONG_TOKEN' "$file"
grep -qF 'REDACTED_SIGNED_URL' "$file"
grep -qF 'Verify protected environment exists (read-only; never create)' "$file"
grep -qF 'deployment-branch-policies?per_page=100' "$file"
grep -qF 'secrets?per_page=100' "$file"
grep -qF 'needs.validate-target.outputs.environment_ready == '\''true'\''' "$file"
grep -qF 'and .prevent_self_review == true' "$file"
grep -qF 'and .can_admins_bypass == false' "$file"
grep -qF 'repository-level secret with the production URI name exists' "$file"
grep -qF '.total_count <= 100' "$file"
grep -qF 'all(.secrets[]; .name != "ALCE_SCHEMA_DUMP_DB_URL")' "$file"
grep -qF 'grep -Fxq db' "$file"
test "$(grep -cF 'enabled = false' "$file")" -eq 2
grep -qF 'actions/secrets?per_page=100' "$file"
grep -qF 'actions: read' "$file"
if grep -Eq 'curl[^[:cntrl:]]*(--request|-X)[[:space:]]+(POST|PUT|PATCH|DELETE)' "$file"; then
  echo "Trusted workflow must not perform GitHub API writes." >&2
  exit 1
fi
grep -qF "rolbypassrls" "$file"
grep -qF "pg_catalog.pg_auth_members" "$file"
grep -qF "dangerous_role_membership" "$file"
grep -qF "'pg_signal_backend'" "$file"
grep -qF "'pg_checkpoint'" "$file"
grep -qF "'pg_create_subscription'" "$file"
grep -qF "'pg_use_reserved_connections'" "$file"
grep -qF "'pg_stat_scan_tables'" "$file"
grep -qF "'pg_database_owner'" "$file"
grep -qF "pg_catalog.pg_has_role(r.oid, dangerous.oid, 'MEMBER')" "$file"
grep -qF "FROM pg_catalog.pg_roles dangerous" "$file"
grep -qF "pg_catalog.has_database_privilege(r.oid, current_database(), 'CREATE')" "$file"
grep -qF "pg_catalog.has_schema_privilege(r.oid, n.oid, 'CREATE')" "$file"
grep -qF "pg_catalog.has_table_privilege(r.oid, c.oid, 'INSERT')" "$file"
grep -qF "pg_catalog.has_table_privilege(r.oid, c.oid, 'UPDATE')" "$file"
grep -qF "pg_catalog.has_table_privilege(r.oid, c.oid, 'DELETE')" "$file"
grep -qF "pg_catalog.has_table_privilege(r.oid, c.oid, 'TRUNCATE')" "$file"
grep -qF "pg_catalog.has_table_privilege(r.oid, c.oid, 'REFERENCES')" "$file"
grep -qF "pg_catalog.has_table_privilege(r.oid, c.oid, 'TRIGGER')" "$file"
grep -qF "pg_catalog.has_sequence_privilege(r.oid, c.oid, 'USAGE')" "$file"
grep -qF "pg_catalog.has_sequence_privilege(r.oid, c.oid, 'UPDATE')" "$file"
grep -qF "CASE WHEN c.relkind='S'" "$file"
grep -qF "THEN pg_catalog.has_sequence_privilege(r.oid, c.oid, 'SELECT')" "$file"
grep -qF "THEN pg_catalog.has_sequence_privilege('public',c.oid,'SELECT')" "$file"
grep -qF "AND CASE WHEN c.relkind='S' THEN (" "$file"
grep -qF "THEN pg_catalog.has_sequence_privilege('public',c.oid,'SELECT')" "$file"
grep -qF "OR pg_catalog.has_sequence_privilege('public',c.oid,'UPDATE')" "$file"
grep -qF "n.nspname NOT LIKE 'pg_toast%'" "$file"
grep -qF "n.nspname NOT LIKE 'pg_temp_%'" "$file"
grep -qF "p.prosecdef" "$file"
grep -qF "pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE')" "$file"
grep -qF "schema_migrations" "$file"

grep -qF "c.relkind IN ('r','p','f','v','m')" "$file"
grep -qF "pg_catalog.has_database_privilege('public',current_database(),'TEMP')" "$file"
grep -qF "pg_catalog.has_any_column_privilege('public',c.oid,'SELECT')" "$file"
grep -qF "pg_catalog.has_any_column_privilege('public',c.oid,'INSERT')" "$file"
grep -qF "pg_catalog.has_any_column_privilege('public',c.oid,'UPDATE')" "$file"
grep -qF "pg_catalog.has_any_column_privilege('public',c.oid,'REFERENCES')" "$file"
grep -qF "pg_catalog.pg_has_role(current_user, r.oid, 'SET')" "$file"
grep -qF "pg_catalog.pg_has_role(session_user, r.oid, 'SET')" "$file"
grep -qF "r.rolname = session_user" "$file"
grep -qF "'is_session_user', r.is_session_user" "$file"
grep -qF "'session_user', jsonb_build_object" "$file"
grep -qF "'current_user', jsonb_build_object" "$file"
grep -qF "t.typtype IN ('b','d','e','r','m','c')" "$file"
grep -qF "pg_catalog.has_parameter_privilege(current_user,p.parname,'ALTER SYSTEM')" "$file"
grep -qF "pg_catalog.has_parameter_privilege('public',p.parname,'ALTER SYSTEM')" "$file"
grep -qF "pg_catalog.acldefault('L',lom.lomowner)" "$file"
grep -qF "'column_write', EXISTS" "$file"
grep -qF "SELECT 1 FROM principals r" "$file"
grep -qF "pg_catalog.has_any_column_privilege(r.oid, c.oid, 'UPDATE')" "$file"
grep -qF "pg_catalog.has_table_privilege(r.oid, c.oid, 'UPDATE')" "$file"
grep -qF "d.defaclrole IN (SELECT oid FROM principals)" "$file"


grep -qF "pg_catalog.has_any_column_privilege(r.oid, c.oid, 'SELECT')" "$file"
grep -qF "pg_catalog.has_any_column_privilege(r.oid, c.oid, 'INSERT')" "$file"
grep -qF "pg_catalog.has_any_column_privilege(r.oid, c.oid, 'UPDATE')" "$file"
grep -qF "pg_catalog.has_any_column_privilege(r.oid, c.oid, 'REFERENCES')" "$file"
grep -qF "pg_catalog.has_table_privilege(r.oid, c.oid, 'MAINTAIN')" "$file"
grep -qF "pg_catalog.pg_has_role(current_user, r.oid, 'SET')" "$file"
grep -qF "p.prokind IN ('f','p','a','w')" "$file"
grep -qF "pg_catalog.pg_parameter_acl" "$file"
grep -qF "pg_catalog.pg_largeobject_metadata" "$file"
grep -qF "pg_catalog.pg_default_acl" "$file"
grep -qF "pg_catalog.pg_subscription" "$file"
grep -qF "pg_catalog.pg_user_mappings" "$file"
grep -qF "pg_catalog.pg_opclass" "$file"
grep -qF "pg_catalog.pg_opfamily" "$file"
grep -qF "'future_objects_only'" "$file"
grep -qF "'acl_inventory_included'" "$file"
grep -qF "'database_temp'" "$file"
grep -qF "'pg_maintain_membership'" "$file"
grep -qF "'routine_owner'" "$file"
grep -qF "'type_owner'" "$file"
grep -qF "'other_object_owner'" "$file"

grep -qF "alce-readonly-credential-check.py" "$file"
grep -qF -- '--assert-marker "$credential_profile"' "$file"
if grep -qF 'least_privilege_no_user_table_select_pass' "$file"; then
  echo "::error::Classifier PASS marker must never be overwritten by workflow."
  exit 1
fi
# SC2002 is explicitly fatal; never suppress or ignore the useless-cat diagnostic.
grep -qF 'diagnostic["code"] == 2002' .github/scripts/alce-trusted-workflow-lint.sh
# Production credentials are not argv, host shell exports or Docker bind mounts.
grep -qF 'unset ALCE_SCHEMA_DUMP_DB_URL' "$file"
grep -qF -- '--env-file "$private_dir/production-connection.env"' "$file"
grep -qF "psql --version" "$file"
grep -qF 'docker run --rm --interactive' "$file"
grep -qF '< "$private_dir/public-schema-local.sql" > "$logs_dir/00-restore-public-schema.log" 2>&1' "$file"
if grep -qF 'cat "$private_dir/public-schema-local.sql" | docker run' "$file"; then
  echo "::error::Avoid SC2002; feed the restore client using shell input redirection."
  exit 1
fi
grep -qF 'psql --no-password "$@"' "$file"
grep -qF 'psql -X -v ON_ERROR_STOP=1 --no-password "$DB_URL" -f -' "$file"
grep -qF 'rm -f "$private_dir/production.pgpass" "$private_dir/production-connection.env"' "$file"
grep -qF 'rm -f "$private_dir/production.pgpass"' "$file"
grep -qF 'rm -f "$schema_dir/production-public-schema.sql" "$private_dir/public-schema-local.sql"' "$file"
if grep -Eq '^[[:space:]]+--volume.*(production[.]pgpass|production-connection[.]env|schema_dir|schema-filter|public-schema-local)' "$file"; then
  echo "::error::Production secret/dump/filter must never be supplied to Docker through bind mounts."
  exit 1
fi
if grep -qF 'source "$private_dir/production-connection.env"' "$file" || grep -qF 'export PGPASSWORD' "$file"; then
  echo "::error::Production password must not remain in the host shell environment for PR execution."
  exit 1
fi

parser=".github/scripts/alce-prepare-pgpass.py"
test -s "$parser"
python3 -c 'import ast,pathlib; ast.parse(pathlib.Path(".github/scripts/alce-prepare-pgpass.py").read_text())'
grep -qF 'passfile.chmod(0o600)' "$parser"
grep -qF 'envfile.chmod(0o600)' "$parser"
grep -qF '"PGPASSWORD": password' "$parser"
grep -qF 'PGCONNECT_TIMEOUT' "$parser"
grep -qF 'PGSSLMODE' "$parser"
grep -qF 'verify-full' "$parser"
grep -qF 'PGSSLROOTCERT' "$parser"
grep -qF '"system"' "$parser"
grep -qF 'aws-0-eu-west-1.pooler.supabase.com' "$parser"
if grep -qF 'sslmode=require' "$parser"; then
  echo "TLS 'require' does not verify the server certificate or hostname." >&2
  exit 1
fi
credential_checker=".github/scripts/alce-readonly-credential-check.py"
test -s "$credential_checker"
python3 -c 'import ast,pathlib; ast.parse(pathlib.Path("'"$credential_checker"'").read_text())'
python3 -c 'import ast,pathlib; ast.parse(pathlib.Path(".github/scripts/test-alce-readonly-credential-check.py").read_text())'
test -s .github/scripts/test-alce-privilege-inventory-sql.py
grep -qF "INSERT INTO public.inventory_probe VALUES (1, repeat('x', 10000))" .github/scripts/test-alce-privilege-inventory-sql.py
python3 -c 'import ast,pathlib; ast.parse(pathlib.Path(".github/scripts/test-alce-privilege-inventory-sql.py").read_text())'
python3 .github/scripts/test-alce-readonly-credential-check.py
grep -qF 'PASS_MARKER = "production_snapshot_credential_profile=READ_ONLY_PASS"' "$credential_checker"
grep -qF 'def validate_marker' "$credential_checker"
grep -qF 'def reject_duplicate_keys' "$credential_checker"
test -s ".github/scripts/test-alce-prepare-pgpass.py"
python3 -c 'import ast,pathlib; ast.parse(pathlib.Path(".github/scripts/test-alce-prepare-pgpass.py").read_text())'
python3 .github/scripts/test-alce-prepare-pgpass.py
grep -qF 'path: ${{ runner.temp }}/alce-validation/logs/**' "$file"
if grep -F 'path:' "$file" | grep -Eq 'alce-validation/(schema|private)'; then
  echo "::error::Schema dump and credential directory must never be uploaded as artifacts."
  exit 1
fi
grep -qF 'sanitized_log_scan=PASS' "$file"
if grep -Eq '^[[:space:]]+psql .*\$ALCE_SCHEMA_DUMP_DB_URL|^[[:space:]]+pg_dump .*\$ALCE_SCHEMA_DUMP_DB_URL|^[[:space:]]+--env ALCE_SCHEMA_DUMP_DB_URL' "$file"; then
  echo "::error::Production URI must not be passed through argv or Docker environment."
  exit 1
fi
grep -qF "current_setting('server_version_num')" "$file"
grep -qF 'project_id = "alcevalidation"' "$file"
grep -qF 'supabase start -x realtime,studio,imgproxy,mailpit,postgres-meta,edge-runtime,logflare,vector,supavisor' "$file"
grep -qF 'docker network create --driver bridge --internal "$stack_network"' "$file"
grep -qF 'docker network disconnect "$supabase_network" "$container"' "$file"
grep -qF 'docker network disconnect "$stack_network" "$db_container"' "$file"
grep -qF 'docker network connect --alias db "$sql_network" "$db_container"' "$file"
grep -qF 'docker network connect "${db_stack_connect_args[@]}" "$stack_network" "$db_container"' "$file"
grep -qF 'docker network inspect "$stack_network"' "$file"
if grep -Eq '^[[:space:]]+supabase db dump|^[[:space:]]+--role "postgres"' "$file"; then
  echo "::error::Schema dump must not invoke CLI SET ROLE postgres."
  exit 1
fi
if grep -Eq '^[[:space:]]+pg_dump .*--role' "$file"; then
  echo "::error::pg_dump must not elevate to another database role."
  exit 1
fi

if grep -Eq 'ALCE_SCHEMA_DUMP_DB_URL.*(GITHUB_ENV|GITHUB_OUTPUT)' "$file"; then
  echo "::error::Production URI must not be written to GitHub environment or outputs."
  exit 1
fi

# All external Actions must be pinned to immutable full commit SHAs.
awk '
  /^[[:space:]]*uses:/ {
    count++
    if ($2 !~ /^[^@]+@[0-9a-f]{40}$/) bad=1
  }
  END { if (bad || count != 4) exit 1 }
' "$file"

# Both trusted and PR-source checkouts must disable credential persistence.
test "$(grep -cF 'persist-credentials: false' "$file")" -eq 2

# The production dump uses a checked-in, auditable sed filter file;
# syntax-check the filter before any privileged run is possible.
filter=".github/scripts/alce-public-schema-filter.sed"
test -s "$filter"
sed -E -f "$filter" /dev/null >/dev/null

filter_input="$(mktemp)"
filter_output="$(mktemp)"
trap 'rm -f "$filter_input" "$filter_output"' EXIT
printf '%s\n' '\restrict test-token' '\unrestrict test-token' 'CREATE PUBLICATION "supabase_realtime" WITH (publish = ''insert'');' 'CREATE EVENT TRIGGER "test" ON ddl_command_start' '         WHEN TAG IN (''CREATE ROLE'')' '   EXECUTE FUNCTION "public"."noop"();' 'CREATE TABLE "public"."alce_applications" (id uuid);' > "$filter_input"
sed -E -f "$filter" "$filter_input" > "$filter_output"
test "$(grep -Fxc '\restrict test-token' "$filter_output")" -eq 1
test "$(grep -Fxc '\unrestrict test-token' "$filter_output")" -eq 1
if grep -Eq '^s/.*(un)?restrict' "$filter"; then
  echo "::error::Schema dump filter must never strip psql restricted-mode guards."
  exit 1
fi
if grep -Eq '^CREATE PUBLICATION "supabase_realtime|^CREATE EVENT TRIGGER |^         WHEN TAG IN |^   EXECUTE FUNCTION ' "$filter_output"; then
  echo "::error::Schema dump filter regression: a platform-managed statement remains active."
  exit 1
fi
grep -Fq 'CREATE TABLE "public"."alce_applications"' "$filter_output"

grep -qF 'sed -E -f "$GITHUB_WORKSPACE/.github/scripts/alce-public-schema-filter.sed"' "$file"
if grep -Eq '^[[:space:]]+--volume.*(schema_dir|schema-filter)' "$file"; then
  echo "::error::The production schema dump and filter must not be Docker bind mounts."
  exit 1
fi

# Production dump must use pinned pg_dump directly; the Supabase CLI
# db dump pipeline contains --role postgres / SET ROLE escalation.
test "$(grep -cF 'postgres:17.12-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73' "$file")" -ge 2
grep -qF 'pg_dump --schema-only --schema=public --quote-all-identifiers --no-password' "$file"
grep -qF "pg_dump (PostgreSQL) 17.12" "$file"
if grep -Eq '^[[:space:]]+supabase db dump|^[[:space:]]+--role "postgres"' "$file"; then
  echo "::error::Production schema dump must not invoke CLI SET ROLE postgres."
  exit 1
fi

# The production credential step must precede checkout of untrusted PR source.
dump_line="$(grep -nF 'secrets.ALCE_SCHEMA_DUMP_DB_URL' "$file" | cut -d: -f1)"
pr_checkout_line="$(grep -nF 'name: Check out exact PR source' "$file" | cut -d: -f1)"
test -n "$dump_line" && test -n "$pr_checkout_line"
test "$dump_line" -lt "$pr_checkout_line"

# Untrusted PR code must run in a filesystem-isolated container.
test "$(grep -cF 'node:22.16.0-bookworm-slim@sha256:048ed02c5fd52e86fda6fbd2f6a76cf0d4492fd6c6fee9e2c463ed5108da0e34' "$file")" -eq 1
grep -qF -- '--read-only' "$file"
grep -qF -- '--cap-drop=ALL' "$file"
grep -qF -- '--security-opt no-new-privileges' "$file"
grep -qF -- '--volume "$pr_source:/workspace:ro"' "$file"
awk '
  /# Run untrusted PR JavaScript/ { inside=1 }
  inside && /^[[:space:]]+--volume / {
    volume_count++
    if ($0 !~ /pr_source:\/workspace:ro/) bad=1
  }
  inside && /node scripts\/alce-storage-e2e.mjs/ { inside=0; found=1 }
  END { if (!found || bad || volume_count != 1) exit 1 }
' "$file"
grep -qF "mapfile -t supabase_networks" "$file"
grep -qF 'docker network create --driver bridge --internal "$e2e_network"' "$file"
grep -qF 'docker network connect --alias kong "$e2e_network" "$kong_container"' "$file"
grep -qF '.[0].Internal == true' "$file"
grep -qF 'select(.Name == $kong)' "$file"
grep -qF -- '--network "$e2e_network"' "$file"
grep -qF -- '--user 1000:1000' "$file"
grep -qF 'docker network rm "$e2e_network"' "$file"
test "$(grep -cF 'docker network connect --alias kong "$e2e_network" "$kong_container"' "$file")" -eq 1
cleanup_line="$(grep -nF 'trap cleanup_alce_validation EXIT' "$file" | cut -d: -f1)"
start_line="$(grep -nF 'if ! (cd "$local_project" && supabase start' "$file" | cut -d: -f1)"
test -n "$cleanup_line" && test -n "$start_line"
test "$cleanup_line" -lt "$start_line"
awk '
  /# Run untrusted PR JavaScript/ { inside=1 }
  inside && /--network host|--network "\$supabase_network"/ { bad=1 }
  inside && /node scripts\/alce-storage-e2e.mjs/ { inside=0; found=1 }
  END { if (!found || bad) exit 1 }
' "$file"
grep -qF 'e2e_api_url="http://kong:8000"' "$file"
awk '
  /# Run untrusted PR JavaScript/ { inside=1 }
  inside && /RUNNER_TEMP|\/alce-validation\/(schema|private|logs)/ { bad=1 }
  inside && /node scripts\/alce-storage-e2e.mjs/ { inside=0; found=1 }
  END { if (!found || bad) exit 1 }
' "$file"

echo "Trusted workflow YAML and static credential-boundary checks passed."

# Validate the helper that creates the short-lived libpq passfile.
helper=".github/scripts/alce-prepare-pgpass.py"
test -s "$helper"
python3 - "$helper" <<'PY'
import ast
import pathlib
import sys
ast.parse(pathlib.Path(sys.argv[1]).read_text())
PY
grep -qF 'passfile.chmod(0o600)' "$helper"
grep -qF 'envfile.chmod(0o600)' "$helper"
grep -qF 'PGCONNECT_TIMEOUT' "$helper"
test -s ".github/scripts/test-alce-prepare-pgpass.py"
python3 -c 'import ast,pathlib; ast.parse(pathlib.Path(".github/scripts/test-alce-prepare-pgpass.py").read_text())'
grep -qF 'sanitized_log_scan=PASS' "$file"
if grep -Eq 'print\((raw|password|uri)' "$helper"; then
  echo "Passfile helper must not print connection credentials." >&2
  exit 1
fi

# The separate linter workflow itself is unprivileged and pinned.
lint_workflow=".github/workflows/alce-trusted-workflow-lint.yml"
test -s "$lint_workflow"
grep -qF 'pull_request:' "$lint_workflow"
grep -qF '.github/scripts/test-alce-privilege-inventory-sql.py' "$lint_workflow"
grep -qF 'Execute privilege inventory SQL against isolated PostgreSQL 17 fixture' "$lint_workflow"
if grep -Eq 'pull_request_target|secrets\.' "$lint_workflow"; then
  echo "Security lint workflow must not use privileged PR triggers or secrets." >&2
  exit 1
fi
awk '
  /^[[:space:]]*uses:/ {
    count++
    if ($2 !~ /^[^@]+@[0-9a-f]{40}$/) bad=1
  }
  END { if (bad || count != 1) exit 1 }
' "$lint_workflow"

# The generic client validator must also use immutable action SHAs and no persisted checkout token.
client_workflow=".github/workflows/validate-client.yml"
test -s "$client_workflow"
test "$(grep -cF 'persist-credentials: false' "$client_workflow")" -eq 1
awk '
  /^[[:space:]]*uses:/ {
    count++
    if ($2 !~ /^[^@]+@[0-9a-f]{40}$/) bad=1
  }
  END { if (bad || count != 2) exit 1 }
' "$client_workflow"

# Validate ALCE test inventory when those PR files are present.
if [[ -f scripts/alce-storage-e2e.mjs ]]; then
  node --check scripts/alce-storage-e2e.mjs
  grep -qF 'expectedAssertionCount = 44' scripts/alce-storage-e2e.mjs
  grep -qF 'assertColumnPrivilegeDenied' scripts/alce-storage-e2e.mjs
  grep -qF 'public_message' scripts/alce-storage-e2e.mjs
  grep -qF 'assigned_reviewer_id' scripts/alce-storage-e2e.mjs
  grep -qF 'alce_process_application' scripts/alce-storage-e2e.mjs
  grep -qF 'REDACTED_SIGNED_URL' scripts/alce-storage-e2e.mjs
  grep -qF 'REDACTED_LONG_TOKEN' scripts/alce-storage-e2e.mjs
fi

python3 - <<'PY'
import pathlib, re
plans = {
    "supabase/tests/alce_access_behavior.sql": 41,
    "supabase/tests/alce_event_log_behavior.sql": 15,
    "supabase/tests/alce_reviewer_single_service_scope.sql": 8,
}
pattern = re.compile(r"(?:select|perform)\s+extensions\.(?:ok|is|isnt|like|unlike|throws_ok|lives_ok|cmp_ok|matches|has_table|has_function|has_column)\s*\(", re.I)
checked = 0
for filename, expected in plans.items():
    path = pathlib.Path(filename)
    if not path.exists():
        continue
    content = path.read_text()
    # main still has the legacy DO-block check; only validate its pgTAP replacement.
    if "create extension if not exists pgtap" not in content.lower():
        continue
    match = re.search(r"extensions\.plan\((\d+)\)", content)
    actual = len(pattern.findall(content))
    if not match or int(match.group(1)) != expected or actual != expected:
        raise SystemExit(f"{filename}: plan/assertion mismatch (plan={match.group(1) if match else 'missing'}, assertions={actual}, expected={expected})")
    checked += 1
if checked == len(plans):
    print("pgTAP static inventory: 41 + 15 + 8 = 64 assertions.")
else:
    print(f"pgTAP static inventory skipped: {checked}/{len(plans)} PR pgTAP files present.")
PY


# Required target files are verified via GitHub Contents API at target_pr_head_sha.
grep -qF 'required_target_paths=(' "$file"
grep -qF 'contents/$target_path?ref=$TARGET_PR_HEAD_SHA' "$file"
for target_path in \
  "supabase/migrations/20261201131228_alce_event_log_and_assignment_guard.sql" \
  "supabase/migrations/20261201190000_alce_reviewer_single_service_scope.sql" \
  "supabase/tests/support/alce_storage_insert_policy.sql" \
  "supabase/tests/alce_access_behavior.sql" \
  "supabase/tests/alce_event_log_behavior.sql" \
  "supabase/tests/alce_reviewer_single_service_scope.sql" \
  "scripts/alce-storage-e2e.mjs"; do
  grep -qF "$target_path" "$file"
done

echo "Trusted workflow, passfile helper, and ALCE test inventory static checks passed."

