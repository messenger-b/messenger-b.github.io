import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const app = read('../app.js');
const bridge = read('../supabase-bridge.js');
const html = read('../index.html');
const sw = read('../sw.js');

test('Supabase bridge records recovery before dispatching its event', () => {
  const flag = bridge.indexOf('window.__MB_PASSWORD_RECOVERY_PENDING__ = true;');
  const event = bridge.indexOf("document.dispatchEvent(new CustomEvent('messenger-b:password-recovery'));");
  assert.ok(flag >= 0 && event > flag, 'recovery flag must be set before the UI event');
});

test('startup keeps a recovery session on the update screen', () => {
  assert.match(app, /Boolean\(window\.__MB_PASSWORD_RECOVERY_PENDING__\)/);
  assert.match(app, /if \(passwordRecoveryPending\) activatePasswordRecovery\(\);/);
  const authMe = app.indexOf("const me = await api('/api/auth/me');");
  const guard = app.indexOf('if (passwordRecoveryPending) return;', authMe);
  const autoEnter = app.indexOf('await enterApp(me);', authMe);
  assert.ok(authMe >= 0 && guard > authMe && autoEnter > guard, 'boot must stop before automatic app entry');
  assert.match(app, /if \(passwordRecoveryPending && options\.allowRecovery !== true\) return;/);
});

test('saving a password offers a separate explicit continue action', () => {
  const updateStart = app.indexOf("recoveryForms.update.addEventListener('submit'");
  const continueStart = app.indexOf("$('#recovery-continue-btn').addEventListener('click'");
  assert.ok(updateStart >= 0 && continueStart > updateStart);
  const updateHandler = app.slice(updateStart, continueStart);
  assert.doesNotMatch(updateHandler, /\/api\/auth\/recovery\/finish/);
  assert.match(updateHandler, /recovery-continue-btn'\)\.classList\.remove\('hidden'\)/);
  const continueEnd = app.indexOf("$('#login-form').addEventListener('submit'", continueStart);
  const continueHandler = app.slice(continueStart, continueEnd);
  assert.match(continueHandler, /enterApp[\s\S]*passwordRecoveryPending = false;[\s\S]*window\.__MB_PASSWORD_RECOVERY_PENDING__ = false;/);
});

test('all app-shell assets and the worker use the same release version', () => {
  const versions = [...html.matchAll(/\?v=([0-9.]+)/g)].map((match) => match[1]);
  assert.equal(versions.length, 8);
  const version = versions[0];
  assert.ok(versions.every((item) => item === version));
  assert.ok(sw.includes("const ASSET_VERSION = '" + version + "';"));
  assert.ok(sw.includes("const CACHE_NAME = 'messenger-b-shell-" + version.replace('.', '-') + "';"));
});
