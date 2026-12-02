#!/usr/bin/env python3
"""Static inventory checks for AL-001 SQL and HTTP E2E tests.

This verifies test declarations only; it does not execute SQL or HTTP requests.
"""
import pathlib
import re

plans = {
    "supabase/tests/alce_access_behavior.sql": 41,
    "supabase/tests/alce_event_log_behavior.sql": 15,
    "supabase/tests/alce_reviewer_single_service_scope.sql": 8,
}
assertion = re.compile(
    r"(?:select|perform)\s+extensions\."
    r"(?:ok|is|isnt|like|unlike|throws_ok|lives_ok|cmp_ok|matches|"
    r"has_table|has_function|has_column)\s*\(",
    re.I,
)
for filename, expected in plans.items():
    match = re.search(r"extensions\.plan\((\d+)\)", content)
    match = re.search(r"extensions\\.plan\\((\\d+)\\)", content)
    actual = len(assertion.findall(content))
    if not match or int(match.group(1)) != expected or actual != expected:
        raise SystemExit(
            f"{filename}: plan/assertion mismatch "
            f"(plan={match.group(1) if match else 'missing'}, assertions={actual}, expected={expected})"
        )

http_file = pathlib.Path("scripts/alce-storage-e2e.mjs")
http = http_file.read_text()
required = (
    "expectedAssertionCount = 44",
    "assertColumnPrivilegeDenied",
    "Applicant direct PATCH of ",
    "Reviewer direct PATCH of ",
    "Alce admin direct PATCH of ",
    "alce_process_application",
    "REDACTED_SIGNED_URL",
    "REDACTED_LONG_TOKEN",
)
missing = [needle for needle in required if needle not in http]
if missing:
    raise SystemExit("HTTP E2E harness is missing required coverage markers: " + ", ".join(missing))
if "const renewed = await signedUrl(reviewerB, path1, 300)" not in http:
    raise SystemExit("Renewed signed URL test window must remain 300 seconds.")
if "HTTP 403" not in http or "42501" not in http:
    raise SystemExit("Direct REST workflow-field denial must assert HTTP 403 / SQLSTATE 42501.")

print("AL-001 static inventory: pgTAP 41 + 15 + 8 = 64; HTTP E2E = 44.")
