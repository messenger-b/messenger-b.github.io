#!/usr/bin/env bash
# Static checks for the fail-closed identity-only workflow and synthetic tests.
set -Eeuo pipefail
for file in \
  .github/workflows/alce-validation-trusted.yml \
  .github/workflows/alce-trusted-workflow-lint.yml \
  .github/scripts/alce-readonly-credential-check.py \
  .github/scripts/test-alce-readonly-credential-check.py \
  .github/scripts/test-alce-privilege-inventory-sql.py \
  .github/scripts/alce-privilege-inventory.sql \
  .github/scripts/test-alce-snapshot-boundary.py; do
  test -s "$file"
done
ruby - .github/workflows/alce-validation-trusted.yml .github/workflows/alce-trusted-workflow-lint.yml <<'RUBY'
require "yaml"
trusted_path, lint_path = ARGV
trusted = YAML.load_file(trusted_path)
trigger = trusted["on"] || trusted[true]
abort "trusted workflow must be workflow_dispatch only" unless trigger.is_a?(Hash) && trigger.keys == ["workflow_dispatch"]
abort "trusted workflow permissions too broad" unless trusted.fetch("permissions") == {"contents"=>"read","pull-requests"=>"read"}
abort "trusted workflow must contain one identity-only job" unless trusted.fetch("jobs").keys == ["validate-target"]
steps = trusted.fetch("jobs").fetch("validate-target").fetch("steps")
abort "trusted workflow must contain one inline run step" unless steps.length == 1 && steps[0].key?("run") && !steps[0].key?("uses")
source = File.read(trusted_path)
[/secrets\./,/ALCE_SCHEMA_DUMP_DB_URL/,/pg_dump/,/production-public-schema/,/alce-public-schema-filter/,/--network host/,%r{actions/secrets},/deployment-branch-policies/,/upload-artifact/,/docker run/,%r{actions/checkout},/run_pr_sql/,/^\s*environment:/].each do |pattern|
  abort "blocked capability remains in trusted workflow: #{pattern}" if source.match?(pattern)
end
%w[ALCE_PRODUCTION_SCHEMA_ACCESS=BLOCKED ALCE_PRIVILEGED_VALIDATION=BLOCKED IDENTITY_PREFLIGHT_ONLY].each do |marker|
  abort "missing fail-closed marker #{marker}" unless source.include?(marker)
end
lint = YAML.load_file(lint_path)
lint_trigger = lint["on"] || lint[true]
abort "lint must run only on pull_request" unless lint_trigger.is_a?(Hash) && lint_trigger.keys == ["pull_request"]
abort "lint permissions must be contents:read only" unless lint.fetch("permissions") == {"contents"=>"read"}
puts "Workflow YAML and privilege boundary: PASS"
RUBY
python3 - <<'PY'
import ast
from pathlib import Path
for path in (
 ".github/scripts/alce-readonly-credential-check.py",
 ".github/scripts/test-alce-readonly-credential-check.py",
 ".github/scripts/test-alce-privilege-inventory-sql.py",
 ".github/scripts/test-alce-snapshot-boundary.py",
):
 ast.parse(Path(path).read_text(encoding="utf-8"), filename=path)
print("Python syntax: PASS")
PY
bash -n .github/scripts/alce-trusted-workflow-lint.sh
shellcheck .github/scripts/alce-trusted-workflow-lint.sh
python3 .github/scripts/test-alce-readonly-credential-check.py
python3 .github/scripts/test-alce-snapshot-boundary.py
echo "ALCE static security lint: PASS"
