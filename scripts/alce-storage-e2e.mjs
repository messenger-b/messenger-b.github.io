import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = process.env.API_URL;
const anonKey = process.env.ANON_KEY;
const serviceKey = process.env.SERVICE_ROLE_KEY;
if (!base || !anonKey || !serviceKey) {
  throw new Error('API_URL, ANON_KEY and SERVICE_ROLE_KEY are required; values are never logged');
}

// This harness creates users, rows and objects. Refuse remote endpoints before
// any request, even if a production service-role key was mistakenly supplied.
if (process.env.ALCE_SYNTHETIC_ONLY !== '1' ||
    !['http://127.0.0.1:54321', 'http://localhost:54321'].includes(base)) {
  throw new Error('ALCE_SYNTHETIC_ONLY=1 and a disposable loopback Supabase API are required');
}

const bucket = 'alce-private';
const password = 'Local-Alce-E2E-' + randomUUID() + '!';
let assertionCount = 0;

function safeBody(result) {
  let data = result?.data;
  if (data === undefined && typeof result?.text === 'string') {
    try { data = result.text ? JSON.parse(result.text) : null; }
    catch { return '[non-JSON body omitted]'; }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return data == null ? null : '[non-JSON body omitted]';
  }
  const allowed = {};
  for (const key of ['code', 'statusCode', 'status', 'error', 'message', 'details', 'hint']) {
    if (typeof data[key] === 'string') allowed[key] = data[key]
      .replace(/Bearer\s+[^\s]+/gi, 'Bearer [REDACTED]')
      .replace(/(?:https?:\/\/[^/\s"'<>]+)?\/(?:storage\/v1\/)?object\/sign\/[^\s"'<>]+/g, '[REDACTED_SIGNED_URL]')
      .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[REDACTED_POSTGRES_URI]')
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
      .replace(/[A-Za-z0-9+/_-]{120,}={0,2}/g, '[REDACTED_LONG_TOKEN]')
      .replace(/(token|signature|apikey|password)=([^&\s]+)/gi, '$1=[REDACTED]')
      .replace(/https?:\/\/[^\s"'<>]+/g, '[REDACTED_URL]');
  }
  return Object.keys(allowed).length ? allowed : '[response body omitted]';
}

function summary(result) {
  return { status: result.status, body: safeBody(result) };
}

function check(label, condition, detail = '') {
  assertionCount += 1;
  assert.ok(condition, `HTTP assertion ${assertionCount} — ${label}${detail ? ': ' + detail : ''}`);
  console.log(`PASS ${assertionCount} — ${label}`);
}

function checkHttp(label, result, predicate, expected) {
  const actual = summary(result);
  assertionCount += 1;
  assert.ok(
    predicate(result),
    `HTTP assertion ${assertionCount} — ${label}; expected ${expected}; actual ${JSON.stringify(actual)}`,
  );
  console.log(`PASS ${assertionCount} — ${label}; actual ${JSON.stringify(actual)}`);
}

async function request(path, { token = serviceKey, key = serviceKey, method = 'GET', body, headers = {} } = {}) {
  const url = new URL(path, base);
  if (url.origin !== new URL(base).origin) throw new Error('Non-local request blocked');
  const response = await fetch(url, {
    redirect: 'error',
    method,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + token,
      ...(body !== undefined && !(body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : (body instanceof Blob ? body : JSON.stringify(body)),
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: response.status, ok: response.ok, data, text };
}

async function createUser(label) {
  const email = label + '-' + randomUUID().slice(0, 8) + '@example.invalid';
  const created = await request('/auth/v1/admin/users', {
    method: 'POST',
    body: {
      email, password, email_confirm: true,
      user_metadata: { username: label + '_' + randomUUID().slice(0, 8), display_name: 'Synthetic ' + label },
    },
  });
  assert.equal(created.ok, true, 'create synthetic user failed: ' + JSON.stringify(summary(created)));
  const id = created.data.user?.id || created.data.id;
  assert.ok(id, 'synthetic user id missing');
  const login = await request('/auth/v1/token?grant_type=password', {
    token: anonKey, key: anonKey, method: 'POST', body: { email, password },
  });
  assert.equal(login.ok, true, 'login synthetic user failed: ' + JSON.stringify(summary(login)));
  assert.ok(login.data.access_token, 'synthetic access token missing');
  return { id, token: login.data.access_token };
}

async function insertRows(table, rows) {
  const result = await request('/rest/v1/' + table, {
    method: 'POST', body: rows,
    headers: { Prefer: 'return=minimal' },
  });
  assert.equal(result.ok, true, 'fixture insert failed for ' + table + ': ' + JSON.stringify(summary(result)));
}

async function servicePatch(table, query, patch) {
  const result = await request('/rest/v1/' + table + '?' + query, {
    method: 'PATCH', body: patch,
    headers: { Prefer: 'return=minimal' },
  });
  assert.equal(result.ok, true, 'local fixture update failed for ' + table + ': ' + JSON.stringify(summary(result)));
  return result;
}

async function userPatch(user, table, query, patch) {
  return request('/rest/v1/' + table + '?' + query, {
    token: user.token,
    key: anonKey,
    method: 'PATCH',
    body: patch,
    headers: { Prefer: 'return=representation' },
  });
}

async function patchWorkflowField(user, applicationId, field, value) {
  return userPatch(user, 'alce_applications', 'id=eq.' + applicationId, { [field]: value });
}

function assertColumnPrivilegeDenied(label, result) {
  checkHttp(
    label,
    result,
    (r) => r.status === 403 && r.data?.code === '42501'
      && /permission denied/i.test(String(r.data?.message || '')),
    'HTTP 403 with PostgreSQL SQLSTATE 42501 and permission-denied body',
  );
}

function assertStorageDenied(label, result) {
  checkHttp(
    label,
    result,
    (r) => !r.ok && [400, 403, 404].includes(r.status)
      && r.data && typeof r.data === 'object'
      && ['code', 'statusCode', 'error', 'message'].some(key => typeof r.data[key] === 'string' && r.data[key].length > 0)
      && !r.data.signedURL && !r.data.signedUrl,
    'HTTP 400/403/404 and no object data or signed URL',
  );
}

async function objectRead(user, path) {
  return request('/storage/v1/object/authenticated/' + bucket + '/' + path, {
    token: user.token, key: anonKey,
  });
}

async function signedUrl(user, path, expiresIn = 60) {
  return request('/storage/v1/object/sign/' + bucket + '/' + path, {
    token: user.token, key: anonKey, method: 'POST', body: { expiresIn },
  });
}

async function upload(user, path) {
  return request('/storage/v1/object/' + bucket + '/' + path, {
    token: user.token, key: anonKey, method: 'POST',
    body: new Blob([Buffer.from('%PDF-1.4\nSynthetic Alce E2E document\n%%EOF')], { type: 'application/pdf' }),
    headers: { 'Content-Type': 'application/pdf', 'x-upsert': 'false' },
  });
}

async function signedFetch(result) {
  const signed = result.data?.signedURL || result.data?.signedUrl;
  assert.ok(result.ok && signed, 'signed URL not returned: ' + JSON.stringify(summary(result)));
  const baseUrl = new URL(base);
  const normalized = signed.startsWith('/storage/v1/') ? signed : '/storage/v1' + (signed.startsWith('/') ? signed : '/' + signed);
  const url = new URL(signed.startsWith('http') ? signed : normalized, baseUrl);
  assert.equal(url.origin, baseUrl.origin, 'Signed URL must remain on the disposable local Supabase origin');
  assert.ok(url.pathname.startsWith('/storage/v1/object/sign/'), 'Unexpected signed URL path');

  let response;
  try {
    response = await fetch(url, { redirect: 'error' });
  } catch {
    throw new Error('Signed URL download request failed; request URL redacted');
  }
  let text = '';
  try {
    text = await response.text();
  } catch {
    throw new Error('Signed URL response body could not be read; request URL redacted');
  }
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: response.status, ok: response.ok, data, text };
}

function assertDocumentRead(label, result) {
  checkHttp(
    label,
    result,
    (r) => r.status === 200
      && typeof r.text === 'string'
      && r.text.startsWith('%PDF-1.4\n')
      && r.text.includes('Synthetic Alce E2E document'),
    'HTTP 200 and expected synthetic PDF payload',
  );
}

const applicant1 = await createUser('alce_applicant_one');
const applicant2 = await createUser('alce_applicant_two');
const reviewerA = await createUser('alce_reviewer_passport_a');
const reviewerB = await createUser('alce_reviewer_passport_b');
const reviewerCross = await createUser('alce_reviewer_employment');
const unrelated = await createUser('alce_unrelated');
const alceAdmin = await createUser('alce_admin');

// Synthetic admin identity: set only in the disposable local database using its local service key.
await servicePatch('profiles', 'id=eq.' + alceAdmin.id, { role: 'admin' });

await insertRows('alce_reviewers', [
  { user_id: reviewerA.id, service_type: 'passport', is_active: true },
  { user_id: reviewerB.id, service_type: 'passport', is_active: true },
  { user_id: reviewerCross.id, service_type: 'employment', is_active: true },
]);

const app1 = randomUUID();
const app2 = randomUUID();
const app3 = randomUUID();
await insertRows('alce_applications', [
  { id: app1, applicant_id: applicant1.id, service_type: 'passport', form_data: { synthetic: true }, status: 'submitted', attachment_paths: [] },
  { id: app2, applicant_id: applicant2.id, service_type: 'passport', form_data: { synthetic: true }, status: 'submitted', attachment_paths: [] },
  { id: app3, applicant_id: applicant2.id, service_type: 'employment', form_data: { synthetic: true }, status: 'submitted', attachment_paths: [] },
]);

const path1 = 'applications/' + app1 + '/' + applicant1.id + '/synthetic-document.pdf';
const path2 = 'applications/' + app2 + '/' + applicant2.id + '/synthetic-document.pdf';
const path3 = 'applications/' + app3 + '/' + applicant2.id + '/synthetic-employment-document.pdf';
const upload1 = await upload(applicant1, path1);
checkHttp('Applicant uploads own synthetic document', upload1, (r) => r.status === 200, 'HTTP 200');
const upload2 = await upload(applicant2, path2);
checkHttp('Second applicant uploads own synthetic passport document', upload2, (r) => r.status === 200, 'HTTP 200');
const upload3 = await upload(applicant2, path3);
checkHttp('Second applicant uploads own synthetic employment document', upload3, (r) => r.status === 200, 'HTTP 200');

// The attachment-path update uses each applicant JWT, not the local service role.
const attach1 = await userPatch(applicant1, 'alce_applications', 'id=eq.' + app1, { attachment_paths: [path1] });
checkHttp('Applicant attaches own uploaded file through direct PostgREST', attach1, (r) => r.status === 200 && Array.isArray(r.data) && r.data.length === 1, 'HTTP 200 with one updated row');
const attach2 = await userPatch(applicant2, 'alce_applications', 'id=eq.' + app2, { attachment_paths: [path2] });
checkHttp('Second applicant attaches own passport file through direct PostgREST', attach2, (r) => r.status === 200 && Array.isArray(r.data) && r.data.length === 1, 'HTTP 200 with one updated row');
const attach3 = await userPatch(applicant2, 'alce_applications', 'id=eq.' + app3, { attachment_paths: [path3] });
checkHttp('Second applicant attaches own employment file through direct PostgREST', attach3, (r) => r.status === 200 && Array.isArray(r.data) && r.data.length === 1, 'HTTP 200 with one updated row');

assertDocumentRead('Applicant reads own object and receives the expected PDF', await objectRead(applicant1, path1));
assertStorageDenied('Applicant cannot read another applicant object', await objectRead(applicant1, path2));
assertDocumentRead('Same-direction reviewer A reads unassigned queue document', await objectRead(reviewerA, path1));
assertDocumentRead('Same-direction reviewer B reads unassigned queue document', await objectRead(reviewerB, path1));
assertStorageDenied('Cross-direction reviewer cannot read passport document', await objectRead(reviewerCross, path1));
assertDocumentRead('Employment reviewer reads their own-direction queue document', await objectRead(reviewerCross, path3));
assertStorageDenied('Passport reviewer cannot read an employment document', await objectRead(reviewerA, path3));
assertStorageDenied('Unrelated user cannot read Alce document', await objectRead(unrelated, path1));

const expiring = await signedUrl(reviewerB, path1, 2);
const firstSignedFetch = await signedFetch(expiring);
assertDocumentRead('Authorized same-direction reviewer receives and downloads through signed URL', firstSignedFetch);
await new Promise(resolve => setTimeout(resolve, 3000));
const expiredFetch = await signedFetch(expiring);
checkHttp('Signed URL expires after its TTL', expiredFetch, (r) => !r.ok && [400, 403, 404].includes(r.status) && typeof r.text === 'string' && r.text.length > 0, 'HTTP 400/403/404 with a non-empty error body after expiry');

const renewed = await signedUrl(reviewerB, path1, 300);
checkHttp('Authorized reviewer obtains a renewed signed URL', renewed, (r) => r.status === 200 && Boolean(r.data?.signedURL || r.data?.signedUrl), 'HTTP 200; response URL is redacted');
const renewedFetch = await signedFetch(renewed);
assertDocumentRead('Renewed signed URL downloads the expected synthetic PDF', renewedFetch);

assertStorageDenied('Unauthorized applicant is denied signed URL issuance', await signedUrl(applicant2, path1, 60));
assertStorageDenied('Cross-direction reviewer is denied signed URL issuance', await signedUrl(reviewerCross, path1, 60));

// Direct workflow-field writes must fail for applicants, reviewers and Alce admins.
const beforeDeniedPatches = await request(
  '/rest/v1/alce_applications?select=id,status,assigned_reviewer_id,public_message&id=eq.' + app1,
  { token: applicant1.token, key: anonKey },
);
checkHttp(
  'Applicant can read the original workflow state before direct PATCH probes',
  beforeDeniedPatches,
  (r) => r.status === 200 && Array.isArray(r.data) && r.data.length === 1
    && r.data[0].status === 'submitted' && r.data[0].assigned_reviewer_id === null,
  'HTTP 200 with submitted, unassigned synthetic application',
);
const originalWorkflow = beforeDeniedPatches.data[0];

for (const [field, value] of [
  ['status', 'approved'],
  ['assigned_reviewer_id', reviewerB.id],
  ['public_message', 'Unauthorized applicant direct REST write'],
]) {
  assertColumnPrivilegeDenied('Applicant direct PATCH of ' + field + ' is denied', await patchWorkflowField(applicant1, app1, field, value));
}

for (const [field, value] of [
  ['status', 'approved'],
  ['assigned_reviewer_id', reviewerB.id],
  ['public_message', 'Unauthorized reviewer direct REST write'],
]) {
  assertColumnPrivilegeDenied('Reviewer direct PATCH of ' + field + ' bypassing RPC is denied', await patchWorkflowField(reviewerA, app1, field, value));
}

for (const [field, value] of [
  ['status', 'approved'],
  ['assigned_reviewer_id', alceAdmin.id],
  ['public_message', 'Unauthorized Alce admin direct REST write'],
]) {
  assertColumnPrivilegeDenied('Alce admin direct PATCH of ' + field + ' is denied', await patchWorkflowField(alceAdmin, app1, field, value));
}

const afterDeniedPatches = await request(
  '/rest/v1/alce_applications?select=id,status,assigned_reviewer_id,public_message&id=eq.' + app1,
  { token: applicant1.token, key: anonKey },
);
checkHttp(
  'All denied applicant, reviewer and admin PATCH probes leave workflow fields unchanged',
  afterDeniedPatches,
  (r) => r.status === 200 && Array.isArray(r.data) && r.data.length === 1
    && r.data[0].status === originalWorkflow.status
    && r.data[0].assigned_reviewer_id === originalWorkflow.assigned_reviewer_id
    && r.data[0].public_message === originalWorkflow.public_message,
  'HTTP 200; status, reviewer assignment and public message match the pre-probe state',
);

// A valid workflow mutation succeeds only through the caller-scoped RPC.
const authorizedRpc = await request('/rest/v1/rpc/alce_process_application', {
  token: reviewerA.token, key: anonKey, method: 'POST',
  body: {
    p_application_id: app1,
    p_status: 'in_review',
    p_public_message: 'Authorized synthetic reviewer message',
  },
});
checkHttp(
  'Active same-direction reviewer changes status, assignment and message through RPC',
  authorizedRpc,
  (r) => r.status === 200
    && r.data?.id === app1
    && r.data?.status === 'in_review'
    && r.data?.assigned_reviewer_id === reviewerA.id
    && r.data?.public_message === 'Authorized synthetic reviewer message',
  'HTTP 200 and JSON reflects the authorized workflow state',
);

const eventRows = await request(
  '/rest/v1/alce_application_events?select=event_type&application_id=eq.' + app1,
  { token: reviewerA.token, key: anonKey },
);
checkHttp(
  'Authorized RPC produces independent status, assignment and message audit events',
  eventRows,
  (r) => r.status === 200 && ['status_changed', 'reviewer_assigned', 'message'].every(
    eventType => Array.isArray(r.data) && r.data.some(event => event.event_type === eventType),
  ),
  'HTTP 200 with status_changed, reviewer_assigned and message events',
);

const previouslyIssuedUrl = await signedFetch(renewed);
checkHttp(
  'Previously issued signed URL remains a bearer link until its own expiry',
  previouslyIssuedUrl,
  (r) => r.status === 200,
  'HTTP 200 while original TTL is still valid; URL is never logged',
);
assertDocumentRead('Assigned reviewer retains object read access and receives the expected PDF', await objectRead(reviewerA, path1));
assertStorageDenied('Other same-direction reviewer loses object read after assignment', await objectRead(reviewerB, path1));
assertStorageDenied('Other same-direction reviewer cannot obtain a new signed URL after assignment', await signedUrl(reviewerB, path1, 60));
const assignedSigned = await signedUrl(reviewerA, path1, 60);
checkHttp('Assigned reviewer can obtain a new signed URL', assignedSigned, (r) => r.status === 200, 'HTTP 200; response URL is redacted');
const assignedFetch = await signedFetch(assignedSigned);
assertDocumentRead('Assigned reviewer downloads the expected PDF with the new signed URL', assignedFetch);

// Direct PostgREST SELECT access is checked independently of Messenger B UI.
const applicantRows = await request('/rest/v1/alce_applications?select=id', {
  token: applicant1.token, key: anonKey,
});
checkHttp(
  'Direct REST applicant query returns only own application',
  applicantRows,
  (r) => r.status === 200 && Array.isArray(r.data) && r.data.length === 1 && r.data[0].id === app1,
  'HTTP 200 with exactly the applicant-owned row',
);
const crossRows = await request('/rest/v1/alce_applications?select=id', {
  token: reviewerCross.token, key: anonKey,
});
checkHttp(
  'Direct REST employment reviewer sees only their own-direction shared queue',
  crossRows,
  (r) => r.status === 200 && Array.isArray(r.data) && r.data.length === 1 && r.data[0].id === app3,
  'HTTP 200 with exactly the synthetic employment application',
);
const unrelatedRows = await request('/rest/v1/alce_applications?select=id', {
  token: unrelated.token, key: anonKey,
});
checkHttp(
  'Direct REST unrelated user receives no applications',
  unrelatedRows,
  (r) => r.status === 200 && Array.isArray(r.data) && unrelatedRows.data.length === 0,
  'HTTP 200 with an empty RLS-filtered result',
);
const adminRows = await request('/rest/v1/alce_applications?select=id', {
  token: alceAdmin.token, key: anonKey,
});
checkHttp(
  'Alce admin has no implicit global application read access',
  adminRows,
  (r) => r.status === 200 && Array.isArray(r.data) && r.data.length === 0,
  'HTTP 200 with an empty RLS-filtered result',
);

const crossRpc = await request('/rest/v1/rpc/alce_process_application', {
  token: reviewerCross.token, key: anonKey, method: 'POST',
  body: { p_application_id: app2, p_status: 'in_review', p_public_message: null },
});
checkHttp(
  'SECURITY DEFINER processing RPC denies cross-service reviewer',
  crossRpc,
  (r) => r.status === 403 && r.data?.code === '42501',
  'HTTP 403 with SQLSTATE 42501',
);

const expectedAssertionCount = 44;
if (assertionCount !== expectedAssertionCount) {
  throw new Error(`HTTP assertion count mismatch: expected ${expectedAssertionCount}, got ${assertionCount}`);
}
console.log(`ALCE_HTTP_ASSERTIONS=${assertionCount}`);
console.log('ALCE_STORAGE_E2E_RESULT=PASS');
