import test from 'node:test';
import assert from 'node:assert/strict';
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
  assert.match(html, /\/oauth\/consent\.js\?v=20261201\.2/);
});
