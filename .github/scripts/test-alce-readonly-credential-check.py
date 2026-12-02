#!/usr/bin/env python3
"""Synthetic privilege-matrix tests for the production snapshot preflight."""
import copy
import importlib.util
from pathlib import Path

path = Path(__file__).with_name("alce-readonly-credential-check.py")
spec = importlib.util.spec_from_file_location("credential_check", path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

BASE = {
    "principals": [{
        "name": "synthetic_readonly",
        "is_current_user": True,
        "role_flags": {
            "rolsuper": False,
            "rolbypassrls": False,
            "rolcreatedb": False,
            "rolcreaterole": False,
            "rolreplication": False,
        },
        "dangerous_role_membership": False,
        "database_create": False,
        "database_owner": False,
        "schema_create": False,
        "schema_owner": False,
        "table_write": False,
        "table_owner": False,
        "unexpected_table_select": False,
        "sequence_write": False,
        "sequence_owner": False,
        "security_definer_execute": False,
        "security_definer_owner": False,
        "admin_option_membership": False,
    }],
    "migration_ledger": {"present": True, "schema_usage": True, "select": True, "write": False},
    "public_schema_usage": True,
}

assert module.evaluate(BASE) == [], "documented minimal read-only profile should pass"

for key in (
    "dangerous_role_membership", "database_create", "database_owner",
    "schema_create", "schema_owner", "table_write", "table_owner",
    "unexpected_table_select", "sequence_write", "sequence_owner",
    "security_definer_execute", "security_definer_owner", "admin_option_membership",
):
    fixture = copy.deepcopy(BASE)
    fixture["principals"][0][key] = True
    assert module.evaluate(fixture), f"must reject {key}"

for key in ("rolsuper", "rolbypassrls", "rolcreatedb", "rolcreaterole", "rolreplication"):
    fixture = copy.deepcopy(BASE)
    fixture["principals"][0]["role_flags"][key] = True
    assert module.evaluate(fixture), f"must reject role flag {key}"

inherited = copy.deepcopy(BASE)
member = copy.deepcopy(BASE["principals"][0])
member.update({"name": "synthetic_writer_role", "is_current_user": False, "table_write": True})
inherited["principals"].append(member)
assert module.evaluate(inherited), "must reject write-capable inherited/settable role"

for key, value in (("present", False), ("schema_usage", False), ("select", False), ("write", True)):
    fixture = copy.deepcopy(BASE)
    fixture["migration_ledger"][key] = value
    assert module.evaluate(fixture), f"must reject ledger {key}={value}"

bad = copy.deepcopy(BASE)
bad["public_schema_usage"] = False
assert module.evaluate(bad), "must require public schema USAGE for schema-only dump"

print("Production read-only credential synthetic matrix: PASS (minimal read-only accepted; write grants, ownership, schema/database CREATE, sequence writes, SECURITY DEFINER EXECUTE, role escalation and ledger violations rejected).")
