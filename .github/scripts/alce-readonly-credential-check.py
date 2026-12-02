#!/usr/bin/env python3
"""Fail-closed classifier for a PostgreSQL read-only credential inventory."""
import json
import sys

ROLE_FLAGS = ("rolsuper", "rolbypassrls", "rolcreatedb", "rolcreaterole", "rolreplication")
CAPABILITY_FLAGS = (
    "dangerous_role_membership",
    "database_create",
    "database_owner",
    "schema_create",
    "schema_owner",
    "table_write",
    "table_owner",
    "unexpected_table_select",
    "sequence_write",
    "sequence_owner",
    "security_definer_execute",
    "security_definer_owner",
    "admin_option_membership",
)


def evaluate(snapshot):
    failures = []
    principals = snapshot.get("principals")
    if not isinstance(principals, list) or not principals:
        return ["principal_inventory_missing"]
    current = [p for p in principals if p.get("is_current_user") is True]
    if len(current) != 1:
        failures.append("current_user_identity_missing_or_ambiguous")

    for principal in principals:
        prefix = "current_user" if principal.get("is_current_user") else "inherited_role"
        flags = principal.get("role_flags")
        if not isinstance(flags, dict):
            failures.append(f"{prefix}_role_flags_missing")
            flags = {}
        for flag in ROLE_FLAGS:
            if flags.get(flag) is not False:
                failures.append(f"{prefix}_{flag}_not_explicitly_false")
        for flag in CAPABILITY_FLAGS:
            if principal.get(flag) is not False:
                failures.append(f"{prefix}_{flag}_present_or_unverified")

    ledger = snapshot.get("migration_ledger")
    if not isinstance(ledger, dict):
        failures.append("migration_ledger_inventory_missing")
    else:
        for key in ("present", "schema_usage", "select"):
            if ledger.get(key) is not True:
                failures.append(f"migration_ledger_{key}_missing")
        if ledger.get("write") is not False:
            failures.append("migration_ledger_write_or_unverified")
    if snapshot.get("public_schema_usage") is not True:
        failures.append("public_schema_usage_missing")
    return failures


def main():
    try:
        snapshot = json.load(sys.stdin)
    except (json.JSONDecodeError, UnicodeDecodeError):
        print("credential_inventory_json_invalid", file=sys.stderr)
        return 2
    failures = evaluate(snapshot)
    if failures:
        print("production_snapshot_credential_profile=REJECT")
        for failure in sorted(set(failures)):
            print(failure)
        return 1
    print("production_snapshot_credential_profile=READ_ONLY_PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
