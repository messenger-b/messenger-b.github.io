#!/usr/bin/env python3
"""Fail-closed classifier for a PostgreSQL 17 read-only credential inventory."""
import json
import sys

INVENTORY_VERSION = 3
PASS_MARKER = "production_snapshot_credential_profile=READ_ONLY_PASS"
ROLE_FLAGS = ("rolsuper", "rolbypassrls", "rolcreatedb", "rolcreaterole", "rolreplication")
MEMBERSHIP_FLAGS = ("member", "inherited", "settable")
CAPABILITY_FLAGS = (
    "dangerous_role_membership", "database_create", "database_owner", "database_temp",
    "schema_create", "schema_owner", "table_write", "table_owner", "unexpected_table_select",
    "column_select", "column_insert", "column_update", "column_references",
    "sequence_read", "sequence_write", "sequence_owner", "maintain", "pg_maintain_membership",
    "security_definer_execute", "security_definer_owner", "routine_owner", "type_owner",
    "other_object_owner", "admin_option_membership", "large_object_read", "large_object_write",
    "large_object_owner", "parameter_set", "parameter_alter_system",
)
PUBLIC_FLAGS = (
    "database_create", "database_temp", "schema_create", "table_select", "table_write",
    "column_select", "column_insert", "column_update", "column_references",
    "sequence_read", "sequence_write", "maintain", "security_definer_execute",
    "parameter_set", "parameter_alter_system", "large_object_read", "large_object_write",
)
LEDGER_KEYS = ("present", "schema_usage", "select", "column_select", "write", "column_write")
PARAMETER_KEYS = ("catalog_present", "effective_set", "effective_alter_system",
                  "public_set", "public_alter_system", "entry_count")
LARGE_OBJECT_KEYS = ("catalog_present", "object_count", "public_read", "public_write",
                     "principal_read", "principal_write", "scope")
DEFAULT_ACL_KEYS = ("catalog_present", "scope", "affects_current_objects",
                    "current_acl_checked_separately", "effective_role_entry_count", "public_entry_count")


class InventoryError(ValueError):
    pass


def exact_keys(value, expected, label):
    if not isinstance(value, dict):
        raise InventoryError(f"{label}_not_object")
    missing, unknown = sorted(set(expected) - set(value)), sorted(set(value) - set(expected))
    if missing or unknown:
        raise InventoryError(f"{label}_keys_mismatch_missing={missing}_unknown={unknown}")


def bool_map(value, expected, label):
    exact_keys(value, expected, label)
    for key in expected:
        if type(value[key]) is not bool:
            raise InventoryError(f"{label}_{key}_not_boolean")


def nonnegative_int(value, label):
    if type(value) is not int or value < 0:
        raise InventoryError(f"{label}_not_nonnegative_integer")


def validate_inventory(data):
    exact_keys(data, (
        "inventory_version", "principals", "public", "database_inventory", "migration_ledger",
        "public_schema_usage", "parameter_acl", "large_objects", "default_acl"
    ), "inventory")
    if type(data["inventory_version"]) is not int or data["inventory_version"] != INVENTORY_VERSION:
        raise InventoryError("inventory_version_unknown_or_unsupported")
    principals = data["principals"]
    if not isinstance(principals, list) or not principals:
        raise InventoryError("principal_inventory_missing")
    names, current_count, session_count, failures = [], 0, 0, []
    for i, p in enumerate(principals):
        label = f"principal_{i}"
        exact_keys(p, ("role_name", "is_current_user", "is_session_user", "membership_modes", "role_flags", *CAPABILITY_FLAGS), label)
        if not isinstance(p["role_name"], str) or not p["role_name"]:
            raise InventoryError(f"{label}_role_name_invalid")
        if type(p["is_current_user"]) is not bool or type(p["is_session_user"]) is not bool:
            raise InventoryError(f"{label}_identity_not_boolean")
        names.append(p["role_name"])
        current_count += p["is_current_user"] is True
        session_count += p["is_session_user"] is True
        exact_keys(p["membership_modes"], ("current_user", "session_user"), f"{label}_membership_modes")
        bool_map(p["membership_modes"]["current_user"], MEMBERSHIP_FLAGS, f"{label}_current_membership_modes")
        bool_map(p["membership_modes"]["session_user"], MEMBERSHIP_FLAGS, f"{label}_session_membership_modes")
        bool_map(p["role_flags"], ROLE_FLAGS, f"{label}_role_flags")
        for key in CAPABILITY_FLAGS:
            if type(p[key]) is not bool:
                raise InventoryError(f"{label}_{key}_not_boolean")
        prefix = ("current_user" if p["is_current_user"] else
                  "session_user" if p["is_session_user"] else f"role_{p['role_name']}")
        for key, value in p["role_flags"].items():
            if value is not False:
                failures.append(f"{prefix}_{key}_not_false")
        for key in CAPABILITY_FLAGS:
            if p[key] is not False:
                failures.append(f"{prefix}_{key}_present_or_unverified")
    if len(names) != len(set(names)):
        raise InventoryError("principal_role_names_duplicate")
    if current_count != 1:
        raise InventoryError("current_user_identity_missing_or_ambiguous")
    if session_count != 1:
        raise InventoryError("session_user_identity_missing_or_ambiguous")

    database = data["database_inventory"]
    exact_keys(database, ("catalog_present", "database_count", "principal_owner",
                          "principal_create", "principal_temp", "public_create", "public_temp"),
               "database_inventory")
    for key in ("catalog_present", "principal_owner", "principal_create", "principal_temp",
                "public_create", "public_temp"):
        if type(database[key]) is not bool:
            raise InventoryError(f"database_inventory_{key}_not_boolean")
    nonnegative_int(database["database_count"], "database_inventory_database_count")
    if database["catalog_present"] is not True or database["database_count"] == 0:
        failures.append("database_inventory_missing_or_empty")
    for key in ("principal_owner", "principal_create", "principal_temp", "public_create", "public_temp"):
        if database[key] is not False:
            failures.append(f"database_inventory_{key}_present_or_unverified")

    bool_map(data["public"], PUBLIC_FLAGS, "public")
    for key, value in data["public"].items():
        if value is not False:
            failures.append(f"public_{key}_present_or_unverified")
    bool_map(data["migration_ledger"], LEDGER_KEYS, "migration_ledger")
    ledger = data["migration_ledger"]
    if ledger["present"] is not True:
        failures.append("migration_ledger_missing")
    if ledger["schema_usage"] is not True:
        failures.append("migration_ledger_schema_usage_missing")
    if ledger["select"] is not True:
        failures.append("migration_ledger_select_missing")
    if ledger["write"] is not False or ledger["column_write"] is not False:
        failures.append("migration_ledger_write_or_column_write_present")
    if type(data["public_schema_usage"]) is not bool:
        raise InventoryError("public_schema_usage_not_boolean")
    if data["public_schema_usage"] is not True:
        failures.append("public_schema_usage_missing")

    exact_keys(data["parameter_acl"], PARAMETER_KEYS, "parameter_acl")
    parameter = data["parameter_acl"]
    for key in PARAMETER_KEYS[:-1]:
        if type(parameter[key]) is not bool:
            raise InventoryError(f"parameter_acl_{key}_not_boolean")
    nonnegative_int(parameter["entry_count"], "parameter_acl_entry_count")
    if parameter["catalog_present"] is not True:
        failures.append("parameter_acl_catalog_missing")
    if parameter["effective_set"] is not False:
        failures.append("parameter_set_present_or_unverified")
    if parameter["effective_alter_system"] is not False:
        failures.append("parameter_alter_system_present_or_unverified")
    if parameter["public_set"] is not False or parameter["public_alter_system"] is not False:
        failures.append("public_parameter_privilege_present_or_unverified")

    exact_keys(data["large_objects"], LARGE_OBJECT_KEYS, "large_objects")
    large = data["large_objects"]
    for key in ("catalog_present", "public_read", "public_write", "principal_read", "principal_write"):
        if type(large[key]) is not bool:
            raise InventoryError(f"large_objects_{key}_not_boolean")
    nonnegative_int(large["object_count"], "large_objects_object_count")
    if large["scope"] != "acl_inventory_included":
        raise InventoryError("large_objects_scope_unknown")
    if large["catalog_present"] is not True:
        failures.append("large_object_catalog_missing")
    if large["public_read"] is not False or large["public_write"] is not False:
        failures.append("public_large_object_acl_present_or_unverified")
    if large["principal_read"] is not False or large["principal_write"] is not False:
        failures.append("principal_large_object_acl_present_or_unverified")

    exact_keys(data["default_acl"], DEFAULT_ACL_KEYS, "default_acl")
    defaults = data["default_acl"]
    for key in ("catalog_present", "affects_current_objects", "current_acl_checked_separately"):
        if type(defaults[key]) is not bool:
            raise InventoryError(f"default_acl_{key}_not_boolean")
    for key in ("effective_role_entry_count", "public_entry_count"):
        nonnegative_int(defaults[key], f"default_acl_{key}")
    if defaults["catalog_present"] is not True:
        failures.append("default_acl_catalog_missing")
    if defaults["scope"] != "future_objects_only" or defaults["affects_current_objects"] is not False:
        failures.append("default_acl_scope_not_future_only")
    if defaults["current_acl_checked_separately"] is not True:
        failures.append("default_acl_current_object_coverage_missing")
    return sorted(set(failures))


def reject_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InventoryError(f"duplicate_json_key_{key}")
        result[key] = value
    return result


def reject_constant(value):
    raise InventoryError(f"invalid_json_constant_{value}")


def validate_marker(value):
    return isinstance(value, str) and value == PASS_MARKER


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--assert-marker":
        if validate_marker(sys.argv[2]):
            print(PASS_MARKER)
            return 0
        print("credential_profile_marker_mismatch", file=sys.stderr)
        return 1
    if len(sys.argv) != 1:
        print("unsupported_classifier_arguments", file=sys.stderr)
        return 2
    try:
        data = json.load(sys.stdin, object_pairs_hook=reject_duplicate_keys, parse_constant=reject_constant)
        failures = validate_inventory(data)
    except (json.JSONDecodeError, UnicodeDecodeError, InventoryError, TypeError) as error:
        print("production_snapshot_credential_profile=REJECT")
        print(f"credential_inventory_invalid:{error}", file=sys.stderr)
        return 2
    if failures:
        print("production_snapshot_credential_profile=REJECT")
        for failure in failures:
            print(failure, file=sys.stderr)
        return 1
    print(PASS_MARKER)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
