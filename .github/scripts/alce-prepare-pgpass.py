#!/usr/bin/env python3
"""Convert a protected PostgreSQL URI into a short-lived libpq passfile.

The URI is read only from the current workflow step environment. It is never
printed, written to disk, passed in argv, or copied into another process env.
"""
import os
import shlex
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

raw = os.environ.get("ALCE_SCHEMA_DUMP_DB_URL", "")
private_dir = os.environ.get("PRIVATE_DIR", "")
if not raw or not private_dir:
    raise SystemExit("Required protected connection input is missing.")

uri = urlsplit(raw)
if uri.scheme not in ("postgres", "postgresql") or uri.fragment:
    raise SystemExit("Unsupported PostgreSQL connection URI.")
if not uri.hostname or not uri.username or uri.password is None:
    raise SystemExit("Connection URI must contain host, username and password.")
if any(ch in raw for ch in "\r\n\x00"):
    raise SystemExit("Connection URI contains a forbidden control character.")

database = unquote(uri.path.lstrip("/"))
if not database or "/" in database:
    raise SystemExit("Connection URI must identify one database.")

query = parse_qs(uri.query, keep_blank_values=True)
if set(query) - {"sslmode"} or any(len(values) != 1 for values in query.values()):
    raise SystemExit("Only one sslmode connection option is supported.")
sslmode = query.get("sslmode", ["require"])[0] or "require"
if sslmode not in {"require", "verify-ca", "verify-full"}:
    raise SystemExit("Production database TLS mode must be require or stronger.")

host = uri.hostname
parsed_port = uri.port
if parsed_port == 0:
    raise SystemExit("PostgreSQL port must be between 1 and 65535.")
port = str(parsed_port or 5432)
username = unquote(uri.username)
password = unquote(uri.password)

project_ref = "snpdhynodoetuknfvpob"
direct_host = f"db.{project_ref}.supabase.co"
is_project_pooler = host.endswith(".pooler.supabase.com") and username.endswith(f".{project_ref}")
if host != direct_host and not is_project_pooler:
    raise SystemExit("Connection host is not an approved endpoint for the target Supabase project.")
if database != "postgres":
    raise SystemExit("Only the target Supabase project's postgres database is allowed.")

fields = (host, port, database, username, password)
if any(any(ch in field for ch in "\r\n\x00") for field in fields):
    raise SystemExit("Connection fields contain a forbidden control character.")

def pgpass_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace(":", "\\:").replace("*", "\\*")

private = Path(private_dir)
private.mkdir(mode=0o700, parents=True, exist_ok=True)
passfile = private / "production.pgpass"
passfile.write_text(":".join(pgpass_escape(value) for value in fields) + "\n")
passfile.chmod(0o600)

env = {
    "PGHOST": host,
    "PGPORT": port,
    "PGDATABASE": database,
    "PGUSER": username,
    "PGSSLMODE": sslmode,
    "PGCONNECT_TIMEOUT": "10",
    "PGPASSFILE": str(passfile),
}
envfile = private / "production-connection.env"
envfile.write_text("".join(f"{key}={shlex.quote(value)}\n" for key, value in env.items()))
envfile.chmod(0o600)

print("Production connection parsed; password stored only in a temporary mode-0600 libpq passfile.")
