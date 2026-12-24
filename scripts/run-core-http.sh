#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ "$MB_SYNTHETIC_ONLY" == 1 && "$GITHUB_ACTIONS" == true ]] || { echo "Disposable CI only"; exit 1; }
repo="$(cd "$(dirname "$0")/.." && pwd)"
root="$(mktemp -d "$RUNNER_TEMP/mb-core.XXXXXX")"
project="$root/project"
mkdir -p "$project/supabase/migrations"
cat > "$project/supabase/config.toml" <<'TOML'
project_id = "mbcoresynthetic"
[db]
major_version = 17
[db.migrations]
enabled = false
[db.seed]
enabled = false
TOML
container=supabase_db_mbcoresynthetic
if docker inspect "$container" >/dev/null 2>&1; then echo "Conflicting stack"; exit 1; fi
cleanup() { (cd "$project" && supabase stop --no-backup >/dev/null 2>&1) || true; rm -rf "$root"; }
trap cleanup EXIT
supabase --version
if ! (cd "$project" && supabase start -x studio,imgproxy,mailpit,postgres-meta,edge-runtime,logflare,vector,supavisor) >"$root/start.log" 2>&1; then
 echo "::error::Disposable Supabase startup failed (credential-bearing output omitted)"; exit 1
fi
if grep -Eiq 'Applying migration|Seeding data' "$root/start.log"; then echo "::error::Unexpected migrations"; exit 1; fi
psql_local() { docker exec -i "$container" psql -U postgres -d postgres -X -w -v ON_ERROR_STOP=1 -qAt "$@"; }
psql_local -c "select current_setting('server_version')"
docker inspect --format 'synthetic_db_image={{.Image}}' "$container"
for file in scripts/sql/core-http-fixture.sql supabase/migrations/20261201000001_messenger_files_private_policies.sql supabase/review/idempotent_text_send.sql supabase/migrations/20261130170753_remove_unconfirmed_poll_option_limits_20261201.sql supabase/review/idempotent_media_send.sql supabase/review/authenticated_activity.sql supabase/review/message_insert_hardening.sql; do
 echo "Applying isolated $file"; psql_local -f - < "$repo/$file"
done
psql_local -c "revoke all on function public.create_poll_message(bigint,text,jsonb,boolean,boolean,bigint,text) from public,anon; grant execute on function public.create_poll_message(bigint,text,jsonb,boolean,boolean,bigint,text) to authenticated; notify pgrst,'reload schema'"
(cd "$project" && supabase status -o env) >"$root/local.env" 2>"$root/status.log"
python3 - "$root/local.env" "$repo/scripts/core-http-e2e.mjs" <<'PY' | tee "$root/http.log"
import os, shlex, subprocess, sys
from pathlib import Path
allowed={"API_URL","ANON_KEY","SERVICE_ROLE_KEY"}
values={}
for line in Path(sys.argv[1]).read_text().splitlines():
    key,sep,value=line.partition("=")
    if sep and key in allowed:
        parts=shlex.split(value)
        if key in values or len(parts)!=1 or not parts[0]: raise SystemExit("Invalid local status")
        values[key]=parts[0]
if set(values)!=allowed or values["API_URL"] not in ("http://127.0.0.1:54321","http://localhost:54321"): raise SystemExit("Non-loopback or incomplete configuration")
subprocess.run(["node",sys.argv[2]],env={"PATH":os.environ["PATH"],"MB_SYNTHETIC_ONLY":"1",**values},check=True)
PY
grep -qx 'MB_CORE_HTTP_RESULT=PASS' "$root/http.log"
