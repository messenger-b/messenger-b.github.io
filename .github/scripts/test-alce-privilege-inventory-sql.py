#!/usr/bin/env python3
"""Execute the trusted privilege inventory SQL against an isolated PostgreSQL 17 fixture."""
from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import textwrap
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INVENTORY_SQL = ROOT / ".github/scripts/alce-privilege-inventory.sql"
CLASSIFIER = ROOT / ".github/scripts/alce-readonly-credential-check.py"
IMAGE = "postgres:17.12-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73"


def command(args: list[str], *, input_text: str | None = None, timeout: int = 60) -> str:
    result = subprocess.run(
        args, input=input_text, text=True, capture_output=True, timeout=timeout
    )
    if result.returncode:
        raise RuntimeError(
            f"command failed ({result.returncode}): {args!r}\n"
            f"stdout:\n{result.stdout[-3000:]}\nstderr:\n{result.stderr[-3000:]}"
        )
    return result.stdout


def load_classifier():
    spec = importlib.util.spec_from_file_location("alce_credential_classifier", CLASSIFIER)
    if spec is None or spec.loader is None:
        raise RuntimeError("could not load the credential classifier")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def extract_inventory_sql() -> str:
    sql = INVENTORY_SQL.read_text(encoding="utf-8").strip()
    if not sql.startswith("WITH principals AS") or not sql.endswith(");"):
        raise RuntimeError("standalone privilege inventory SQL is incomplete")
    if "current_database()" in sql:
        raise RuntimeError("inventory SQL must inspect every database")
    return sql


def main() -> None:
    classifier = load_classifier()
    inventory_sql = extract_inventory_sql()
    name = f"alce-inventory-fixture-{uuid.uuid4().hex[:10]}"
    started = False
    try:
        command([
            "docker", "run", "--detach", "--rm", "--name", name,
            "--network", "none",
            "--env", "POSTGRES_PASSWORD=synthetic-only",
            IMAGE,
        ])
        started = True
        ready_streak = 0
        for _ in range(90):
            # The official image briefly starts a bootstrap postmaster during
            # initialization. pg_isready can report that temporary server as
            # ready immediately before it is shut down. Require three stable
            # successful SQL probes against the final server instead.
            result = subprocess.run(
                [
                    "docker", "exec", "-u", "postgres", name,
                    "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres",
                    "-c", "SELECT 1",
                ],
                text=True, capture_output=True,
            )
            if result.returncode == 0 and result.stdout.strip() == "1":
                ready_streak += 1
                if ready_streak >= 3:
                    break
            else:
                ready_streak = 0
            time.sleep(1)
        if ready_streak < 3:
            raise RuntimeError("isolated PostgreSQL fixture did not reach stable SQL readiness")

        setup = """
        CREATE ROLE synthetic_readonly NOLOGIN;
        CREATE ROLE synthetic_effective NOLOGIN;
        CREATE ROLE synthetic_inherit NOLOGIN;
        CREATE ROLE synthetic_settable NOLOGIN;
        CREATE ROLE synthetic_member_only NOLOGIN;
        GRANT synthetic_effective TO synthetic_readonly WITH INHERIT TRUE, SET TRUE;
        GRANT synthetic_inherit TO synthetic_readonly WITH INHERIT TRUE, SET FALSE;
        GRANT synthetic_settable TO synthetic_readonly WITH INHERIT FALSE, SET TRUE;
        GRANT synthetic_member_only TO synthetic_readonly WITH INHERIT FALSE, SET FALSE;
        REVOKE TEMP ON DATABASE postgres, template0, template1 FROM PUBLIC;
        REVOKE CREATE ON SCHEMA public FROM PUBLIC;
        CREATE SCHEMA supabase_migrations;
        CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY);
        CREATE TABLE public.inventory_probe(id integer, value text);
        INSERT INTO public.inventory_probe VALUES (1, repeat('x', 10000));
        GRANT USAGE ON SCHEMA public, supabase_migrations TO synthetic_readonly, synthetic_effective;
        GRANT SELECT ON TABLE supabase_migrations.schema_migrations TO synthetic_readonly, synthetic_effective;
        """
        command([
            "docker", "exec", "-i", "-u", "postgres", name,
            "psql", "-X", "-q", "-U", "postgres", "-d", "postgres",
            "-v", "ON_ERROR_STOP=1", "-f", "-",
        ], input_text=setup)

        prefix = "SET SESSION AUTHORIZATION synthetic_readonly;\nSET ROLE synthetic_effective;\n"

        def run_inventory():
            output = command([
                "docker", "exec", "-i", "-u", "postgres", name,
                "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres",
                "-v", "ON_ERROR_STOP=1", "-f", "-",
            ], input_text=prefix + inventory_sql + "\n")
            rows = [line for line in output.splitlines() if line.strip()]
            if len(rows) != 1:
                raise AssertionError(f"inventory query should return exactly one JSON row, got {rows!r}")
            return json.loads(rows[0])

        def sql(statement: str) -> str:
            return command([
                "docker", "exec", "-i", "-u", "postgres", name,
                "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres",
                "-v", "ON_ERROR_STOP=1", "-f", "-",
            ], input_text=statement + "\n").strip()

        sql("CREATE DATABASE alce_synthetic_otherdb OWNER postgres;")
        sql("REVOKE TEMP ON DATABASE alce_synthetic_otherdb FROM PUBLIC;")

        def expect_reject(data, reason: str, label: str) -> None:
            failures = classifier.validate_inventory(data)
            if not any(reason in failure for failure in failures):
                raise AssertionError(f"{label}: expected failure containing {reason!r}; got {failures!r}")

        baseline = run_inventory()
        assert classifier.validate_inventory(baseline) == [], classifier.validate_inventory(baseline)
        assert baseline["database_inventory"]["catalog_present"] is True
        assert baseline["database_inventory"]["database_count"] >= 4
        assert baseline["database_inventory"]["principal_owner"] is False
        assert baseline["database_inventory"]["principal_create"] is False
        assert baseline["database_inventory"]["principal_temp"] is False
        roles = {entry["role_name"]: entry for entry in baseline["principals"]}
        assert roles["synthetic_readonly"]["is_session_user"] is True
        assert roles["synthetic_effective"]["is_current_user"] is True
        assert roles["synthetic_inherit"]["membership_modes"]["session_user"] == {
            "member": True, "inherited": True, "settable": False,
        }
        assert roles["synthetic_settable"]["membership_modes"]["session_user"] == {
            "member": True, "inherited": False, "settable": True,
        }
        assert roles["synthetic_member_only"]["membership_modes"]["session_user"] == {
            "member": True, "inherited": False, "settable": False,
        }

        # Probe remains connected to postgres while a separate database is inspected.
        sql("ALTER ROLE synthetic_readonly CREATEDB;")
        sql("ALTER DATABASE alce_synthetic_otherdb OWNER TO synthetic_readonly;")
        sql("ALTER ROLE synthetic_readonly NOCREATEDB;")
        owner_data = run_inventory()
        owner_roles = {entry["role_name"]: entry for entry in owner_data["principals"]}
        assert owner_roles["synthetic_readonly"]["database_owner"] is True
        assert owner_data["database_inventory"]["principal_owner"] is True
        expect_reject(owner_data, "database_owner", "owner of non-current database")
        sql("ALTER DATABASE alce_synthetic_otherdb OWNER TO postgres;")
        sql("REVOKE CREATE ON DATABASE alce_synthetic_otherdb FROM synthetic_readonly;")

        sql("GRANT CREATE ON DATABASE alce_synthetic_otherdb TO synthetic_readonly;")
        create_data = run_inventory()
        assert {entry["role_name"]: entry for entry in create_data["principals"]}["synthetic_readonly"]["database_create"] is True
        assert create_data["database_inventory"]["principal_create"] is True
        expect_reject(create_data, "database_create", "CREATE on non-current database")
        sql("REVOKE CREATE ON DATABASE alce_synthetic_otherdb FROM synthetic_readonly;")

        sql("GRANT TEMP ON DATABASE alce_synthetic_otherdb TO synthetic_effective;")
        temp_data = run_inventory()
        assert {entry["role_name"]: entry for entry in temp_data["principals"]}["synthetic_effective"]["database_temp"] is True
        assert temp_data["database_inventory"]["principal_temp"] is True
        expect_reject(temp_data, "database_temp", "TEMP via effective role on non-current database")
        sql("REVOKE TEMP ON DATABASE alce_synthetic_otherdb FROM synthetic_effective;")

        sql("GRANT CREATE ON DATABASE alce_synthetic_otherdb TO PUBLIC;")
        public_create = run_inventory()
        assert public_create["database_inventory"]["public_create"] is True
        expect_reject(public_create, "public_database_create", "PUBLIC CREATE on non-current database")
        sql("REVOKE CREATE ON DATABASE alce_synthetic_otherdb FROM PUBLIC;")

        sql("GRANT TEMP ON DATABASE alce_synthetic_otherdb TO PUBLIC;")
        public_temp = run_inventory()
        assert public_temp["database_inventory"]["public_temp"] is True
        expect_reject(public_temp, "public_database_temp", "PUBLIC TEMP on non-current database")
        sql("REVOKE TEMP ON DATABASE alce_synthetic_otherdb FROM PUBLIC;")

        # Column-only grants must be found on inherited, settable, and MEMBER-only roles.
        for role, grant, flag in (
            ("synthetic_inherit", "SELECT (id)", "column_select"),
            ("synthetic_settable", "INSERT (value)", "column_insert"),
            ("synthetic_member_only", "UPDATE (value)", "column_update"),
            ("synthetic_effective", "REFERENCES (id)", "column_references"),
        ):
            sql(f"GRANT {grant} ON TABLE public.inventory_probe TO {role};")
            data = run_inventory()
            role_row = {entry["role_name"]: entry for entry in data["principals"]}[role]
            assert role_row[flag] is True, f"{role} {grant} was not detected"
            reason = f"current_user_{flag}" if role == "synthetic_effective" else f"role_{role}_{flag}"
            expect_reject(data, reason, f"{role} {grant}")
            sql(f"REVOKE {grant} ON TABLE public.inventory_probe FROM {role};")

        # PUBLIC column grants and database TEMP are independent denial paths.
        sql("GRANT SELECT (value) ON TABLE public.inventory_probe TO PUBLIC;")
        public_data = run_inventory()
        assert public_data["public"]["column_select"] is True
        expect_reject(public_data, "public_column_select", "PUBLIC column SELECT")
        sql("REVOKE SELECT (value) ON TABLE public.inventory_probe FROM PUBLIC;")

        sql("GRANT TEMP ON DATABASE postgres TO PUBLIC;")
        temp_data = run_inventory()
        assert temp_data["public"]["database_temp"] is True
        expect_reject(temp_data, "public_database_temp", "PUBLIC TEMP")
        sql("REVOKE TEMP ON DATABASE postgres FROM PUBLIC;")

        # The migration-ledger SELECT exception must not exempt a session_user
        # column-level UPDATE when current_user is a different effective role.
        sql("GRANT UPDATE (version) ON TABLE supabase_migrations.schema_migrations TO synthetic_readonly;")
        ledger_data = run_inventory()
        assert ledger_data["migration_ledger"]["column_write"] is True
        expect_reject(ledger_data, "migration_ledger_write_or_column_write_present", "migration ledger column UPDATE")
        sql("REVOKE UPDATE (version) ON TABLE supabase_migrations.schema_migrations FROM synthetic_readonly;")

        # Default ACLs affect future objects only; inventory them without treating
        # them as grants on existing tables.
        sql("ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO synthetic_readonly;")
        future_acl_data = run_inventory()
        assert future_acl_data["default_acl"]["effective_role_entry_count"] > 0
        assert classifier.validate_inventory(future_acl_data) == [], classifier.validate_inventory(future_acl_data)

        # PostgreSQL 17 parameter ACL and large-object ACL catalogs must be queryable
        # by the synthetic read-only session and their dangerous grants detected.
        sql("GRANT SET ON PARAMETER work_mem TO synthetic_readonly;")
        parameter_data = run_inventory()
        assert {entry["role_name"]: entry for entry in parameter_data["principals"]}["synthetic_readonly"]["parameter_set"] is True
        expect_reject(parameter_data, "session_user_parameter_set", "parameter SET")
        sql("REVOKE SET ON PARAMETER work_mem FROM synthetic_readonly;")

        large_oid = sql("SELECT lo_create(0);")
        if not large_oid.isdigit():
            raise AssertionError(f"unexpected large object OID: {large_oid!r}")
        sql(f"GRANT SELECT ON LARGE OBJECT {large_oid} TO synthetic_readonly;")
        large_data = run_inventory()
        assert {entry["role_name"]: entry for entry in large_data["principals"]}["synthetic_readonly"]["large_object_read"] is True
        expect_reject(large_data, "session_user_large_object_read", "large object SELECT")
        sql(f"REVOKE SELECT ON LARGE OBJECT {large_oid} FROM synthetic_readonly;")

        # MAINTAIN and pg_maintain membership are separate effective capabilities.
        sql("GRANT pg_maintain TO synthetic_readonly;")
        maintain_role_data = run_inventory()
        assert {entry["role_name"]: entry for entry in maintain_role_data["principals"]}["synthetic_readonly"]["pg_maintain_membership"] is True
        expect_reject(maintain_role_data, "session_user_pg_maintain_membership", "pg_maintain membership")
        sql("REVOKE pg_maintain FROM synthetic_readonly;")

        for privileged_role in (
            "pg_signal_backend", "pg_checkpoint", "pg_create_subscription",
            "pg_use_reserved_connections", "pg_stat_scan_tables",
        ):
            sql(f"GRANT {privileged_role} TO synthetic_readonly;")
            privileged_role_data = run_inventory()
            role_row = {entry["role_name"]: entry for entry in privileged_role_data["principals"]}["synthetic_readonly"]
            assert role_row["dangerous_role_membership"] is True
            expect_reject(privileged_role_data, "session_user_dangerous_role_membership", privileged_role)
            sql(f"REVOKE {privileged_role} FROM synthetic_readonly;")

        sql("GRANT MAINTAIN ON TABLE public.inventory_probe TO synthetic_readonly;")
        maintain_data = run_inventory()
        assert {entry["role_name"]: entry for entry in maintain_data["principals"]}["synthetic_readonly"]["maintain"] is True
        expect_reject(maintain_data, "session_user_maintain", "MAINTAIN")
        sql("REVOKE MAINTAIN ON TABLE public.inventory_probe FROM synthetic_readonly;")

        sql("GRANT CREATE ON SCHEMA public TO synthetic_readonly;")
        sql("""
        CREATE FUNCTION public.inventory_secdef_probe() RETURNS integer
        LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$;
        REVOKE ALL ON FUNCTION public.inventory_secdef_probe() FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION public.inventory_secdef_probe() TO synthetic_readonly;
        """)
        secdef_data = run_inventory()
        assert {entry["role_name"]: entry for entry in secdef_data["principals"]}["synthetic_readonly"]["security_definer_execute"] is True
        expect_reject(secdef_data, "session_user_security_definer_execute", "SECURITY DEFINER EXECUTE")
        sql("REVOKE EXECUTE ON FUNCTION public.inventory_secdef_probe() FROM synthetic_readonly;")
        sql("ALTER FUNCTION public.inventory_secdef_probe() OWNER TO synthetic_readonly;")
        routine_owner_data = run_inventory()
        assert {entry["role_name"]: entry for entry in routine_owner_data["principals"]}["synthetic_readonly"]["routine_owner"] is True
        expect_reject(routine_owner_data, "session_user_routine_owner", "routine ownership")

        sql("""
        CREATE TYPE public.inventory_owner_enum AS ENUM ('a','b');
        ALTER TYPE public.inventory_owner_enum OWNER TO synthetic_readonly;
        """)
        type_data = run_inventory()
        assert {entry["role_name"]: entry for entry in type_data["principals"]}["synthetic_readonly"]["type_owner"] is True
        expect_reject(type_data, "session_user_type_owner", "type ownership")

        sql("""
        CREATE STATISTICS public.inventory_owner_stats ON id, value FROM public.inventory_probe;
        ALTER STATISTICS public.inventory_owner_stats OWNER TO synthetic_readonly;
        """)
        other_owner_data = run_inventory()
        assert {entry["role_name"]: entry for entry in other_owner_data["principals"]}["synthetic_readonly"]["other_object_owner"] is True
        expect_reject(other_owner_data, "session_user_other_object_owner", "other object ownership")

        print(
            "Privilege inventory SQL integration: PASS "
            "(PostgreSQL 17.12; all databases; non-current DB owner/CREATE/TEMP; MEMBER/INHERIT/SET; "
            "column SELECT/INSERT/UPDATE/REFERENCES; PUBLIC; ledger column-write; "
            "TEMP; default ACL scope; parameter ACL; large objects; MAINTAIN; "
            "SECURITY DEFINER EXECUTE; routine/type/other ownership)."
        )
    finally:
        if started:
            subprocess.run(
                ["docker", "rm", "-f", name], text=True, capture_output=True, timeout=30
            )


if __name__ == "__main__":
    main()
