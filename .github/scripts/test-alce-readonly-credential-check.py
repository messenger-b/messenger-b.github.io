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
    "inventory_version": 2,
    "principals": [{
        "role_name": "synthetic_readonly", "is_current_user": True,
        "membership_modes": {"member": False, "inherited": False, "settable": False},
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

for mode in ("member", "inherited", "settable"):
    fixture = copy.deepcopy(BASE)
    role = copy.deepcopy(BASE["principals"][0])
    role.update({"role_name": f"synthetic_{mode}_role", "is_current_user": False})
    role["membership_modes"][mode] = True
    role["column_update"] = True
    fixture["principals"].append(role)
    must_fail(fixture, f"role_synthetic_{mode}_role_column_update", f"{mode} role write")

for key in ("column_insert", "column_update", "column_references"):
    fixture = copy.deepcopy(BASE)
    fixture["principals"][0][key] = True
    fixture["migration_ledger"]["column_write"] = True
    must_fail(fixture, key, f"ledger exception must not exempt {key}")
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
