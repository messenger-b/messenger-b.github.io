import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const consent = readFileSync(new URL('../oauth/consent.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../oauth/consent.html', import.meta.url), 'utf8');

test('grant management uses the current Supabase OAuth Server SDK API', () => {
  assert.match(consent, /sb\.auth\.oauth\.listGrants\(\)/);
  assert.doesNotMatch(consent, /getUserGrants/);
  assert.match(consent, /grant\.client\?\.name/);
  assert.match(consent, /grant\.client\?\.id/);
  assert.match(consent, /revokeGrant\(\{clientId:grant\.client\?\.id\}\)/);
});

test('consent page cache-busts the corrected OAuth script', () => {
  assert.match(html, /\/oauth\/consent\.js\?v=20261227\.1/);
});

test('OAuth redirects accept HTTPS and HTTP loopback only, without credentials', () => {
  const start = consent.indexOf('function redirectSafely(');
  const end = consent.indexOf('async function loadAuthorization', start);
  assert.ok(start >= 0 && end > start);
  const targets = [];
  const context = { URL, location: { assign: url => targets.push(url) } };
  vm.runInNewContext(consent.slice(start, end), context);
  for (const url of ['https://example.invalid/callback', 'http://localhost:3000/callback', 'http://127.0.0.1:3000/callback', 'http://[::1]:3000/callback']) context.redirectSafely(url);
  assert.equal(targets.length, 4);
  for (const url of ['http://example.invalid/', 'ftp://localhost/file', 'https://user:pass@example.invalid/', 'javascript:alert(1)', 'http://localhost.example.invalid/']) {
    assert.throws(() => context.redirectSafely(url), /небезопасный/);
  }
  assert.equal(targets.length, 4);
});
test('both consent actions require a non-null authenticated service account', () => {
  for (const action of ['approveAuthorization', 'denyAuthorization']) {
    const index = consent.indexOf('sb.auth.oauth.' + action);
    const guard = consent.lastIndexOf('if(!await requireServiceAccount())throw', index);
    assert.ok(index > 0 && guard > index - 200);
  }
});
