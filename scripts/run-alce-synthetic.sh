#!/usr/bin/env bash
# Independent, disposable Alce application tests. No production metadata or keys.
set -Eeuo pipefail
umask 077
[[ "$ALCE_SYNTHETIC_ONLY" == 1 && "$GITHUB_ACTIONS" == true ]] || {
  echo "This runner requires isolated GitHub Actions and ALCE_SYNTHETIC_ONLY=1." >&2; exit 1;
}
repo="$(cd "$(dirname "$0")/.." && pwd)"
root="$(mktemp -d "$RUNNER_TEMP/alce-synthetic.XXXXXX")"
project="$root/project"
mkdir -p "$project/supabase/migrations"
cat > "$project/supabase/config.toml" <<'TOML'
project_id = "alcesynthetic"

[db]
major_version = 17

[db.migrations]
enabled = false

[db.seed]
enabled = false
TOML
db_container=supabase_db_alcesynthetic
if docker inspect "$db_container" >/dev/null 2>&1; then
  echo "A conflicting local stack already exists; refusing to reuse it." >&2
  exit 1
fi
cleanup() {
  (cd "$project" && supabase stop --no-backup >/dev/null 2>&1) || true
  rm -rf "$root"
}
trap cleanup EXIT
echo "ALCE_EXECUTION_MODE=SYNTHETIC_ONLY"
echo "ALCE_PRODUCTION_SCHEMA_ACCESS=BLOCKED"
echo "ALCE_PRIVILEGED_VALIDATION=BLOCKED"
supabase --version
# Run only from a new scratch project with no link or project migrations.
if ! (cd "$project" && supabase start -x realtime,studio,imgproxy,mailpit,postgres-meta,edge-runtime,logflare,vector,supavisor) >"$root/start.log" 2>&1; then
  echo "::error::Disposable Supabase startup failed; raw credential-bearing output is not published."
  exit 1
fi
if grep -Eiq 'Applying migration|Seeding data' "$root/start.log"; then
  echo "::error::Unexpected migration or seed execution during startup."
  exit 1
fi
docker inspect "$db_container" >/dev/null
# DB commands target only the scratch container, never a network DB URL.
psql_local() {
  docker exec -i "$db_container" psql -U postgres -d postgres -X -w -v ON_ERROR_STOP=1 -qAt -P pager=off "$@"
}
psql_local -c "select current_setting('server_version')"
docker inspect --format 'synthetic_db_image={{.Image}}' "$db_container"
apply_file() {
  echo "Applying synthetic fixture/migration: $1"
  psql_local -f - < "$repo/$1"
}
apply_file supabase/tests/support/alce_synthetic_profiles.sql
for version in \
  20261130115748_alce_application_registry_v1 \
  20261130115827_alce_application_audit_v1_1 \
  20261130121359_alce_applicant_corrections_v1_2 \
  20261130121459_alce_document_events_v1_3; do
  apply_file "supabase/migrations/$version.sql"
done
# The historical RPC file in Git is missing one SQL statement delimiter.
# Repair only the disposable copy; leave the applied migration history intact.
rpc="$repo/supabase/migrations/20261130204602_alce_reviewer_processing_rpc_20261201.sql"
python3 - "$rpc" "$root/rpc.sql" <<'PY'
from pathlib import Path
import sys
src, dst = map(Path, sys.argv[1:])
value = src.read_text()
needle = "\n$function$\n"
if value.count(needle) != 1:
    raise SystemExit("Unexpected historical RPC delimiter; review scratch normalization")
dst.write_text(value.replace(needle, "\n$function$;\n"))
PY
psql_local -f - < "$root/rpc.sql"
apply_file supabase/migrations/20261130210534_revoke_alce_workflow_column_updates_20261201.sql
apply_file supabase/migrations/20261201131228_alce_event_log_and_assignment_guard.sql
apply_file supabase/migrations/20261201190000_alce_reviewer_single_service_scope.sql
apply_file supabase/tests/support/alce_storage_insert_policy.sql
# Service role is used solely for disposable fixture creation by the HTTP harness.
# Never add grants to the tested anon/authenticated Alce application roles.
psql_local <<'SQL'
insert into storage.buckets(id, name, public, file_size_limit)
values ('alce-private', 'alce-private', false, 10485760);
grant select, insert, update, delete on
  public.alce_applications, public.alce_application_events, public.alce_reviewers
  to service_role;
create extension if not exists pgtap with schema extensions;
notify pgrst, 'reload schema';
SQL
run_tap() {
  local file="$1" expected="$2" log="$root/tap-$2.log"
  echo "Running $file (plan $expected)"
  # Test files include transaction rollback; no shared fixture rows persist.
  { printf 'SET search_path TO public, extensions;\n'; cat "$repo/$file"; } | psql_local -f - | tee "$log"
  python3 - "$log" "$expected" <<'PY'
import re, sys
from pathlib import Path
log = Path(sys.argv[1]).read_text()
expected = int(sys.argv[2])
plans = [int(x) for x in re.findall(r"^1\.\.(\d+)\s*$", log, re.M)]
checks = re.findall(r"^(not ok|ok)\s+(\d+)(?:\s|$)", log, re.M)
if plans != [expected] or checks != [("ok", str(i)) for i in range(1, expected+1)]:
    raise SystemExit(f"TAP FAIL: plan={plans}, observed={len(checks)}, expected={expected}")
print(f"TAP_PASS={expected}")
PY
}
run_tap supabase/tests/alce_access_behavior.sql 41
run_tap supabase/tests/alce_event_log_behavior.sql 15
run_tap supabase/tests/alce_reviewer_single_service_scope.sql 8
echo "ALCE_SYNTHETIC_PGTAP_ASSERTIONS=64"
# Status comes from the unlinked scratch CLI only. Parse only the local API and
# disposable keys, do not evaluate the file as shell code or publish raw values.
(cd "$project" && supabase status -o env) >"$root/local.env" 2>"$root/status.log"
python3 - "$root/local.env" "$repo/scripts/alce-storage-e2e.mjs" <<'PY' | tee "$root/http.log"
import os, shlex, subprocess, sys
from pathlib import Path
allowed = {"API_URL", "ANON_KEY", "SERVICE_ROLE_KEY"}
values = {}
for line in Path(sys.argv[1]).read_text().splitlines():
    key, sep, value = line.partition("=")
    if sep and key in allowed:
        parts = shlex.split(value)
        if key in values or len(parts) != 1 or not parts[0]:
            raise SystemExit("Invalid disposable stack status")
        values[key] = parts[0]
if set(values) != allowed or values["API_URL"] not in (
    "http://127.0.0.1:54321", "http://localhost:54321"
):
    raise SystemExit("Missing or non-loopback local stack configuration")
env = {"PATH": os.environ["PATH"], "ALCE_SYNTHETIC_ONLY": "1", **values}
subprocess.run(["node", sys.argv[2]], env=env, check=True)
PY
grep -qx 'ALCE_HTTP_ASSERTIONS=44' "$root/http.log"
grep -qx 'ALCE_STORAGE_E2E_RESULT=PASS' "$root/http.log"
[[ "$(grep -c '^PASS [0-9]\+ — ' "$root/http.log")" == 44 ]]
echo "ALCE_SYNTHETIC_RESULT=PASS"
echo "Production equivalence and F-006 acceptance are NOT established."
