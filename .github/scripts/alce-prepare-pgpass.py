#!/usr/bin/env python3
"""Convert a protected Supabase PostgreSQL URI into a short-lived libpq passfile.

Only exact project-bound direct/session-pooler endpoints are accepted. PostgreSQL
17 system trust roots plus verify-full validate both CA chain and hostname.
"""
import os
import shlex
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

PROJECT_REF = "snpdhynodoetuknfvpob"
DIRECT_HOST = f"db.{PROJECT_REF}.supabase.co"
SESSION_POOLER_HOST = "aws-0-eu-west-1.pooler.supabase.com"
ALLOWED_HOSTS = {DIRECT_HOST, SESSION_POOLER_HOST}
POSTGRES_PORT = 5432

raw = os.environ.get("ALCE_SCHEMA_DUMP_DB_URL", "")
private_dir = os.environ.get("PRIVATE_DIR", "")
if not raw or not private_dir:
    raise SystemExit("Required protected connection input is missing.")
if any(ch in raw for ch in "\r\n\x00"):
    raise SystemExit("Connection URI contains a forbidden control character.")

try:
    uri = urlsplit(raw)
    host = (uri.hostname or "").lower()
    parsed_port = uri.port
except ValueError:
    raise SystemExit("Connection URI contains an invalid endpoint or port.") from None

if uri.scheme not in ("postgres", "postgresql") or uri.fragment:
    raise SystemExit("Unsupported PostgreSQL connection URI.")
if not host or not uri.username or uri.password is None:
    raise SystemExit("Connection URI must contain host, username and password.")
if host not in ALLOWED_HOSTS:
    raise SystemExit("Connection host is not an explicitly approved project endpoint.")
if parsed_port not in (None, POSTGRES_PORT):
    raise SystemExit("Only the PostgreSQL direct/session endpoint port 5432 is allowed.")

username = unquote(uri.username)
password = unquote(uri.password)
database = unquote(uri.path.lstrip("/"))
if not database or "/" in database or database != "postgres":
    raise SystemExit("Only the target Supabase project's postgres database is allowed.")
if host == SESSION_POOLER_HOST:
    suffix = f".{PROJECT_REF}"
    if not username.endswith(suffix) or not username[:-len(suffix)]:
        raise SystemExit("Session pooler username must be bound to the exact project ref.")

try:
    query = parse_qs(uri.query, keep_blank_values=True, strict_parsing=True) if uri.query else {}
except ValueError:
    raise SystemExit("Connection URI query string is malformed.") from None
if set(query) != {"sslmode"} or len(query["sslmode"]) != 1:
    raise SystemExit("Connection URI must contain exactly one sslmode option and no other options.")
if query["sslmode"][0] != "verify-full":
    raise SystemExit("Production database TLS must use sslmode=verify-full.")

port = str(parsed_port or POSTGRES_PORT)
fields = (host, port, database, username, password)
if any(any(ch in field for ch in "\r\n\x00") for field in fields):
    raise SystemExit("Connection fields contain a forbidden control character.")

private = Path(private_dir)
private.mkdir(mode=0o700, parents=True, exist_ok=True)
passfile = private / "production.pgpass"
envfile = private / "production-connection.env"


def pgpass_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace(":", "\\:").replace("*", "\\*")


passfile.write_text(":".join(pgpass_escape(value) for value in fields) + "\n")
passfile.chmod(0o600)

env = {
    "PGHOST": host,
    "PGPORT": port,
    "PGDATABASE": database,
    "PGUSER": username,
    "PGSSLMODE": "verify-full",
    "PGSSLROOTCERT": "system",
    "PGCONNECT_TIMEOUT": "10",
    "PGPASSFILE": str(passfile),
}
envfile.write_text("".join(f"{key}={shlex.quote(value)}\n" for key, value in env.items()))
envfile.chmod(0o600)
print("Production endpoint validated; PostgreSQL system CA and TLS hostname verification enabled; password stored only in a temporary mode-0600 libpq passfile.")
