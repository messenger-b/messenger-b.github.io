#!/usr/bin/env python3
"""Synthetic PostgreSQL 17 privilege inventory and marker-contract tests."""
import copy
import importlib.util
import subprocess
import sys
from pathlib import Path

path = Path(__file__).with_name("alce-readonly-credential-check.py")
spec = importlib.util.spec_from_file_location("credential_check", path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

BASE = {
    "inventory_version": 3,
    "database_inventory": {
        "catalog_present": True, "database_count": 3,
        "principal_owner": False, "principal_create": False, "principal_temp": False,
        "public_create": False, "public_temp": False,
    },
    "principals": [{
        "role_name": "synthetic_readonly", "is_current_user": True, "is_session_user": True,
        "membership_modes": {
            "current_user": {"member": False, "inherited": False, "settable": False},
            "session_user": {"member": False, "inherited": False, "settable": False},
        },
        "role_flags": {key: False for key in module.ROLE_FLAGS},
        **{key: False for key in module.CAPABILITY_FLAGS},
    }],
    "public": {key: False for key in module.PUBLIC_FLAGS},
    "migration_ledger": {
        "present": True, "schema_usage": True, "select": True,
        "column_select": False, "write": False, "column_write": False,
    },
    "public_schema_usage": True,
    "parameter_acl": {
        "catalog_present": True, "effective_set": False, "effective_alter_system": False,
        "public_set": False, "public_alter_system": False, "entry_count": 0,
    },
    "large_objects": {
        "catalog_present": True, "object_count": 0, "public_read": False, "public_write": False,
        "principal_read": False, "principal_write": False, "scope": "acl_inventory_included",
    },
    "default_acl": {
        "catalog_present": True, "scope": "future_objects_only", "affects_current_objects": False,
        "current_acl_checked_separately": True, "effective_role_entry_count": 0, "public_entry_count": 0,
    },
}


def must_fail(fixture, expected, label):
    failures = module.validate_inventory(fixture)
    assert any(expected in failure for failure in failures), f"{label}: expected {expected}, got {failures}"


assert module.validate_inventory(BASE) == [], "minimal read-only profile should pass"
for key in ("principal_owner", "principal_create", "principal_temp", "public_create", "public_temp"):
    fixture = copy.deepcopy(BASE)
    fixture["database_inventory"][key] = True
    must_fail(fixture, f"database_inventory_{key}", f"all-database inventory {key}")
empty_inventory = copy.deepcopy(BASE)
empty_inventory["database_inventory"]["database_count"] = 0
must_fail(empty_inventory, "database_inventory_missing_or_empty", "empty database catalog")
missing_inventory = copy.deepcopy(BASE)
missing_inventory.pop("database_inventory")
try:
    module.validate_inventory(missing_inventory)
except (module.InventoryError, TypeError):
    pass
else:
    raise AssertionError("missing database inventory must fail closed")
ledger_read = copy.deepcopy(BASE)
ledger_read["migration_ledger"]["column_select"] = True
assert module.validate_inventory(ledger_read) == [], "migration-ledger SELECT-only exception should pass"
future_acl = copy.deepcopy(BASE)
future_acl["default_acl"]["effective_role_entry_count"] = 2
future_acl["default_acl"]["public_entry_count"] = 1
assert module.validate_inventory(future_acl) == [], "future default ACL entries must not be mistaken for current object grants"
for key in module.CAPABILITY_FLAGS:
    fixture = copy.deepcopy(BASE)
    fixture["principals"][0][key] = True
    must_fail(fixture, key, f"principal capability {key}")
for key in module.ROLE_FLAGS:
    fixture = copy.deepcopy(BASE)
    fixture["principals"][0]["role_flags"][key] = True
    must_fail(fixture, key, f"role flag {key}")
for key in module.PUBLIC_FLAGS:
    fixture = copy.deepcopy(BASE)
    fixture["public"][key] = True
    must_fail(fixture, f"public_{key}", f"PUBLIC privilege {key}")

for principal_kind in ("current_user", "session_user"):
    for mode in ("member", "inherited", "settable"):
        role_name = f"synthetic_{principal_kind}_{mode}_role"
        positive = copy.deepcopy(BASE)
        role = copy.deepcopy(BASE["principals"][0])
        role.update({"role_name": role_name, "is_current_user": False, "is_session_user": False})
        role["membership_modes"][principal_kind][mode] = True
        positive["principals"].append(role)
        assert module.validate_inventory(positive) == [], f"membership-only role {role_name} should be inventoried but not rejected"
        for privilege in ("column_select", "column_insert", "column_update", "column_references"):
            fixture = copy.deepcopy(positive)
            fixture["principals"][-1][privilege] = True
            failures = module.validate_inventory(fixture)
            expected = f"role_{role_name}_{privilege}_present_or_unverified"
            assert expected in failures, f"{principal_kind}/{mode}/{privilege}: expected {expected}, got {failures}"

for key in ("column_insert", "column_update", "column_references"):
    fixture = copy.deepcopy(BASE)
    fixture["principals"][0][key] = True
    fixture["migration_ledger"]["column_write"] = True
    failures = module.validate_inventory(fixture)
    assert any(key in failure for failure in failures), f"ledger exception must not exempt {key}: {failures}"
    assert "migration_ledger_write_or_column_write_present" in failures, f"ledger column write must independently fail for {key}: {failures}"
fixture = copy.deepcopy(BASE)
fixture["migration_ledger"]["write"] = True
must_fail(fixture, "migration_ledger_write", "ledger table write")

for key in ("maintain", "pg_maintain_membership", "routine_owner", "type_owner",
            "other_object_owner", "security_definer_owner", "database_temp"):
    fixture = copy.deepcopy(BASE)
    fixture["principals"][0][key] = True
    must_fail(fixture, key, key)
for key in ("effective_set", "effective_alter_system", "public_set", "public_alter_system"):
    fixture = copy.deepcopy(BASE)
    fixture["parameter_acl"][key] = True
    must_fail(fixture, "parameter", key)
for key in ("public_read", "public_write", "principal_read", "principal_write"):
    fixture = copy.deepcopy(BASE)
    fixture["large_objects"][key] = True
    must_fail(fixture, "large_object", key)
fixture = copy.deepcopy(BASE)
fixture["default_acl"]["affects_current_objects"] = True
must_fail(fixture, "default_acl_scope", "default ACL scope")

for mutate in (
    lambda x: x.update({"unknown_category": False}),
    lambda x: x.pop("parameter_acl"),
    lambda x: x["public"].update({"unexpected": False}),
    lambda x: x["principals"][0].update({"column_update": None}),
    lambda x: x["principals"][0].pop("is_session_user"),
):
    fixture = copy.deepcopy(BASE)
    mutate(fixture)
    try:
        module.validate_inventory(fixture)
    except (module.InventoryError, TypeError):
        pass
    else:
        raise AssertionError("unknown/missing/null inventory fields must fail closed")

try:
    module.reject_duplicate_keys([("a", 1), ("a", 2)])
except module.InventoryError:
    pass
else:
    raise AssertionError("duplicate JSON keys must fail closed")

assert module.validate_marker(module.PASS_MARKER)
assert not module.validate_marker("production_snapshot_credential_profile=WRONG")
assert not module.validate_marker(module.PASS_MARKER + "\nextra")
good = subprocess.run([sys.executable, str(path), "--assert-marker", module.PASS_MARKER], text=True, capture_output=True)
bad = subprocess.run([sys.executable, str(path), "--assert-marker", "production_snapshot_credential_profile=WRONG"], text=True, capture_output=True)
assert good.returncode == 0 and good.stdout.strip() == module.PASS_MARKER
assert bad.returncode != 0 and "marker_mismatch" in bad.stderr

# Exercise the actual CLI JSON parser against duplicate, truncated, null, unknown
# and non-standard JSON values; every malformed stream must exit non-zero.
for malformed in (
    '{"inventory_version":2,"inventory_version":2}',
    '{"inventory_version":2',
    'null',
    '{"inventory_version":2,"unknown":true}',
    '{"inventory_version":NaN}',
):
    result = subprocess.run(
        [sys.executable, str(path)], input=malformed, text=True, capture_output=True
    )
    assert result.returncode != 0, f"malformed inventory was accepted: {malformed}"

print("PostgreSQL 17 credential matrix: PASS (column-level SELECT/INSERT/UPDATE/REFERENCES; PUBLIC; inherited/member/settable roles; MAINTAIN/pg_maintain; routine/type/other ownership; TEMP; parameter ACL; large objects; default ACL scope; malformed/unknown/duplicate inventory; exact marker contract).")
