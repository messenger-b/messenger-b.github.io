#!/usr/bin/env python3
"""Unit tests for the trusted production-URI-to-libpq-passfile helper."""
import os
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

helper = Path(__file__).with_name("alce-prepare-pgpass.py")
raw_uri = "postgresql://test%3Auser:p%3Ass%5C%2A%25word@db.snpdhynodoetuknfvpob.supabase.co:5432/postgres?sslmode=require"

with tempfile.TemporaryDirectory(prefix="alce-pgpass-test-") as directory:
    env = os.environ.copy()
    env["ALCE_SCHEMA_DUMP_DB_URL"] = raw_uri
    env["PRIVATE_DIR"] = directory
    result = subprocess.run(
        [sys.executable, str(helper)],
        env=env,
        text=True,
        capture_output=True,
        check=True,
    )
    assert raw_uri not in result.stdout + result.stderr
    assert "p:ss" not in result.stdout + result.stderr

    private = Path(directory)
    passfile = private / "production.pgpass"
    envfile = private / "production-connection.env"
    assert passfile.is_file() and envfile.is_file()
    assert passfile.stat().st_mode & 0o777 == 0o600
    assert envfile.stat().st_mode & 0o777 == 0o600
    assert passfile.read_text() == r"db.snpdhynodoetuknfvpob.supabase.co:5432:postgres:test\:user:p\:ss\\\*%word" + "\n"

    assignments = {}
    for line in envfile.read_text().splitlines():
        key, value = line.split("=", 1)
        assignments[key] = shlex.split(value)[0]
    assert assignments["PGHOST"] == "db.snpdhynodoetuknfvpob.supabase.co"
    assert assignments["PGPORT"] == "5432"
    assert assignments["PGDATABASE"] == "postgres"
    assert assignments["PGUSER"] == "test:user"
    assert assignments["PGSSLMODE"] == "require"
    assert assignments["PGPASSFILE"] == str(passfile)
    assert raw_uri not in envfile.read_text()
    assert "p:ss" not in envfile.read_text()

for bad_query in ("sslmode=disable", "options=-c%20search_path%3Dpublic"):
    with tempfile.TemporaryDirectory(prefix="alce-pgpass-reject-") as directory:
        env = os.environ.copy()
        env["ALCE_SCHEMA_DUMP_DB_URL"] = raw_uri.split("?")[0] + "?" + bad_query
        env["PRIVATE_DIR"] = directory
        result = subprocess.run(
            [sys.executable, str(helper)],
            env=env,
            text=True,
            capture_output=True,
        )
        assert result.returncode != 0
        assert env["ALCE_SCHEMA_DUMP_DB_URL"] not in result.stdout + result.stderr
        assert not (Path(directory) / "production.pgpass").exists()

print("Production URI parser unit checks: PASS")

for bad_uri in (
    "postgresql://test:password@db.otherproject.supabase.co:5432/postgres?sslmode=require",
    "postgresql://test:password@db.snpdhynodoetuknfvpob.supabase.co:5432/otherdb?sslmode=require",
):
    with tempfile.TemporaryDirectory(prefix="alce-pgpass-project-reject-") as directory:
        env = os.environ.copy()
        env["ALCE_SCHEMA_DUMP_DB_URL"] = bad_uri
        env["PRIVATE_DIR"] = directory
        result = subprocess.run(
            [sys.executable, str(helper)],
            env=env,
            text=True,
            capture_output=True,
        )
        assert result.returncode != 0
        assert bad_uri not in result.stdout + result.stderr
        assert not (Path(directory) / "production.pgpass").exists()
