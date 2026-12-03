#!/usr/bin/env python3
"""Fail-closed static checks for the disabled production snapshot execution path."""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
trusted = (ROOT / ".github/workflows/alce-validation-trusted.yml").read_text()
lint = (ROOT / ".github/workflows/alce-trusted-workflow-lint.yml").read_text()
fixture = (ROOT / ".github/scripts/fixtures/alce-production-schema-canary.sql").read_text()
sql = (ROOT / ".github/scripts/alce-privilege-inventory.sql").read_text()
tokens = re.findall(r"ALCE_SYNTHETIC_SCHEMA_CANARY_[A-Za-z0-9]+", fixture)
assert len(tokens) == 3 and len(set(tokens)) == 1, "synthetic DDL canary fixture incomplete"
canary = tokens[0]
assert canary not in trusted and canary not in lint and canary not in sql, "canary leaked into workflow or inventory"
for token in ("secrets.", "ALCE_SCHEMA_DUMP_DB_URL", "pg_dump", "production-public-schema",
              "public-schema-local", "alce-public-schema-filter", "--network host",
              "actions/secrets", "deployment-branch-policies", "upload-artifact",
              "docker run", "actions/checkout", "run_pr_sql", "environment:"):
    assert token not in trusted, f"blocked privileged capability present: {token}"
for token in ("secrets.", "ALCE_SCHEMA_DUMP_DB_URL", "pg_dump", "upload-artifact", "environment:"):
    assert token not in lint, f"unprivileged lint contains forbidden capability: {token}"
assert "ALCE_PRODUCTION_SCHEMA_ACCESS=BLOCKED" in trusted
assert "ALCE_PRIVILEGED_VALIDATION=BLOCKED" in trusted
assert "IDENTITY_PREFLIGHT_ONLY" in trusted
assert "pg_catalog.pg_database" in sql and "current_database()" not in sql
print("Snapshot boundary: PASS (production snapshot and PR execution absent; synthetic DDL canary remains inert).")
