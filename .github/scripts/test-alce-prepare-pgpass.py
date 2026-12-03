#!/usr/bin/env python3
"""Positive and negative tests for the trusted production URI parser."""
import os
import subprocess
import sys
import tempfile
from pathlib import Path

helper = Path(__file__).with_name("alce-prepare-pgpass.py")
project = "snpdhynodoetuknfvpob"


def run(uri: str, expected_password: str = "synthetic-password"):
    with tempfile.TemporaryDirectory(prefix="alce-pgpass-test-") as directory:
        env = os.environ.copy()
        env["ALCE_SCHEMA_DUMP_DB_URL"] = uri
        env["PRIVATE_DIR"] = directory
        result = subprocess.run([sys.executable, str(helper)], env=env, text=True, capture_output=True)
        assert uri not in result.stdout + result.stderr, "raw URI leaked"
        assert "synthetic-password" not in result.stdout + result.stderr, "password leaked"
        if result.returncode == 0:
            private = Path(directory)
            passfile = private / "production.pgpass"
            envfile = private / "production-connection.env"
            assert passfile.is_file() and envfile.is_file()
            assert passfile.stat().st_mode & 0o777 == 0o600
            assert envfile.stat().st_mode & 0o777 == 0o600
            assert uri not in envfile.read_text()
            values = {}
            for line in envfile.read_text().splitlines():
                key, value = line.split("=", 1)
                values[key] = value
            assert values["PGSSLMODE"] == "verify-full"
            assert values["PGSSLROOTCERT"] == "system"
            assert values["PGPORT"] == "5432"
            assert values["PGPASSWORD"] == expected_password
            assert "PGPASSFILE" not in values
            return result, passfile.read_text(), values
        assert not (Path(directory) / "production.pgpass").exists(), "rejected URI created passfile"
        return result, "", {}


direct = f"postgresql://readonly:synthetic-password@db.{project}.supabase.co:5432/postgres?sslmode=verify-full"
result, passfile, values = run(direct)
assert result.returncode == 0, result.stderr
assert passfile == f"db.{project}.supabase.co:5432:postgres:readonly:synthetic-password\n"
assert values["PGHOST"] == f"db.{project}.supabase.co"

pooler = f"postgresql://readonly.{project}:synthetic-password@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=verify-full"
result, passfile, values = run(pooler)
assert result.returncode == 0, result.stderr
assert values["PGHOST"] == "aws-0-eu-west-1.pooler.supabase.com"
assert values["PGUSER"] == f"readonly.{project}"

escaped = f"postgresql://read%3Aonly:synthetic%3Apass%5Cword@db.{project}.supabase.co:5432/postgres?sslmode=verify-full"
result, passfile, values = run(escaped, expected_password="synthetic:pass\\word")
assert result.returncode == 0, result.stderr
assert passfile == f"db.{project}.supabase.co:5432:postgres:read\\:only:synthetic\\:pass\\\\word\n"
assert values["PGUSER"] == "read:only"
assert values["PGPASSWORD"] == "synthetic:pass\\word"

bad_uris = [
    f"postgresql://readonly:synthetic-password@db.otherproject.supabase.co:5432/postgres?sslmode=verify-full",
    f"postgresql://readonly.{project}:synthetic-password@aws-1-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=verify-full",
    f"postgresql://readonly.otherproject:synthetic-password@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=verify-full",
    f"postgresql://readonly:synthetic-password@arbitrary.pooler.supabase.com:5432/postgres?sslmode=verify-full",
    f"postgresql://readonly:synthetic-password@db.{project}.supabase.co:6543/postgres?sslmode=verify-full",
    f"postgresql://readonly:synthetic-password@db.{project}.supabase.co:5432/otherdb?sslmode=verify-full",
    f"postgresql://readonly:synthetic-password@db.{project}.supabase.co:5432/postgres?sslmode=require",
    f"postgresql://readonly:synthetic-password@db.{project}.supabase.co:5432/postgres?sslmode=verify-ca",
    f"postgresql://readonly:synthetic-password@db.{project}.supabase.co:5432/postgres?sslmode=disable",
    f"postgresql://readonly:synthetic-password@db.{project}.supabase.co:5432/postgres?sslmode=verify-full&sslmode=require",
    f"postgresql://readonly:synthetic-password@db.{project}.supabase.co:5432/postgres?sslmode=verify-full&options=-c%20search_path%3Dpublic",
    f"postgresql://readonly:synthetic-password@db.{project}.supabase.co:5432/postgres",
    f"postgresql://readonly:synthetic-password@db.{project}.supabase.co:5432/postgres?sslmode=verify-full#fragment",
    f"postgresql://readonly:synthetic-password%0Ainjected@db.{project}.supabase.co:5432/postgres?sslmode=verify-full",
    f"postgresql://readonly:synthetic-password%0Dinjected@db.{project}.supabase.co:5432/postgres?sslmode=verify-full",
    f"postgresql://readonly%ZZ:synthetic-password@db.{project}.supabase.co:5432/postgres?sslmode=verify-full",
    f"postgresql://readonly%:synthetic-password@db.{project}.supabase.co:5432/postgres?sslmode=verify-full",
    f"postgresql://readonly%2:synthetic-password@db.{project}.supabase.co:5432/postgres?sslmode=verify-full",
]
for uri in bad_uris:
    result, _, _ = run(uri)
    assert result.returncode != 0, uri

print("Production URI parser tests: exact direct/pooler and percent-escaped credentials PASS; wrong host/region/project, port, database, TLS, duplicate/unsupported options, missing sslmode, fragment, malformed escapes and encoded CR/LF REJECTED.")
