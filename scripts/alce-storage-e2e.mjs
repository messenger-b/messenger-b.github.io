import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = process.env.API_URL;
const anonKey = process.env.ANON_KEY;
const serviceKey = process.env.SERVICE_ROLE_KEY;
if (!base || !anonKey || !serviceKey) throw new Error('API_URL, ANON_KEY and SERVICE_ROLE_KEY are required');

const bucket = 'alce-private';
const password = 'Local-Alce-E2E-' + randomUUID() + '!';

async function request(path, { token = serviceKey, key = serviceKey, method = 'GET', body, headers = {}, raw = false } = {}) {
  const response = await fetch(new URL(path, base), {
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
  return { status: response.status, ok: response.ok, data, text, headers: response.headers };
}

function check(label, condition, detail = '') {
  assert.ok(condition, label + (detail ? ': ' + detail : ''));
  console.log('PASS ' + label);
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
  assert.equal(created.ok, true, 'create user ' + label + ' failed: ' + JSON.stringify(created.data));
  const id = created.data.user?.id || created.data.id;
  assert.ok(id, 'user id missing for ' + label);
  const login = await request('/auth/v1/token?grant_type=password', {
    token: anonKey, key: anonKey, method: 'POST', body: { email, password },
  });
  assert.equal(login.ok, true, 'login ' + label + ' failed: ' + JSON.stringify(login.data));
  assert.ok(login.data.access_token, 'access token missing for ' + label);
  return { id, token: login.data.access_token, email };
}

async function insertRows(table, rows) {
  const r = await request('/rest/v1/' + table, {
    method: 'POST', body: rows,
    headers: { Prefer: 'return=minimal' },
  });
  assert.equal(r.ok, true, 'insert ' + table + ' failed: ' + JSON.stringify(r.data));
}

async function updateRows(table, query, patch) {
  const r = await request('/rest/v1/' + table + '?' + query, {
    method: 'PATCH', body: patch,
    headers: { Prefer: 'return=minimal' },
  });
  assert.equal(r.ok, true, 'update ' + table + ' failed: ' + JSON.stringify(r.data));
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
    body: new Blob([Buffer.from('%PDF-1.4\\nSynthetic Alce E2E document\\n%%EOF')], { type: 'application/pdf' }),
    headers: { 'Content-Type': 'application/pdf', 'x-upsert': 'false' },
  });
}

async function signedFetch(result) {
  const signed = result.data?.signedURL || result.data?.signedUrl;
  assert.ok(result.ok && signed, 'signed URL not returned: ' + JSON.stringify(result.data));
  const normalized = signed.startsWith('/storage/v1/') ? signed : '/storage/v1' + (signed.startsWith('/') ? signed : '/' + signed);\n  const url = signed.startsWith('http') ? signed : new URL(normalized, base).toString();
  return fetch(url);
}

const applicant1 = await createUser('alce_applicant_one');
const applicant2 = await createUser('alce_applicant_two');
const reviewerA = await createUser('alce_reviewer_passport_a');
const reviewerB = await createUser('alce_reviewer_passport_b');
const reviewerCross = await createUser('alce_reviewer_employment');
const unrelated = await createUser('alce_unrelated');

await insertRows('alce_reviewers', [
  { user_id: reviewerA.id, service_type: 'passport', is_active: true },
  { user_id: reviewerB.id, service_type: 'passport', is_active: true },
  { user_id: reviewerCross.id, service_type: 'employment', is_active: true },
]);

const app1 = randomUUID();
const app2 = randomUUID();
await insertRows('alce_applications', [
  { id: app1, applicant_id: applicant1.id, service_type: 'passport', form_data: { synthetic: true }, status: 'submitted', attachment_paths: [] },
  { id: app2, applicant_id: applicant2.id, service_type: 'passport', form_data: { synthetic: true }, status: 'submitted', attachment_paths: [] },
]);

const path1 = 'applications/' + app1 + '/' + applicant1.id + '/synthetic-document.pdf';
const path2 = 'applications/' + app2 + '/' + applicant2.id + '/synthetic-document.pdf';
const upload1 = await upload(applicant1, path1);
check('Applicant can upload own synthetic document', upload1.ok, JSON.stringify(upload1.data));
const upload2 = await upload(applicant2, path2);
check('Second applicant can upload own synthetic document', upload2.ok, JSON.stringify(upload2.data));
await updateRows('alce_applications', 'id=eq.' + app1, { attachment_paths: [path1] });
await updateRows('alce_applications', 'id=eq.' + app2, { attachment_paths: [path2] });

check('Applicant reads own object', (await objectRead(applicant1, path1)).ok);
check('Applicant cannot read another applicant object', !(await objectRead(applicant1, path2)).ok);
check('Same-direction reviewer A reads unassigned application document', (await objectRead(reviewerA, path1)).ok);
check('Same-direction reviewer B reads unassigned application document', (await objectRead(reviewerB, path1)).ok);
check('Cross-direction reviewer cannot read passport document', !(await objectRead(reviewerCross, path1)).ok);
check('Unrelated user cannot read Alce document', !(await objectRead(unrelated, path1)).ok);

const expiring = await signedUrl(reviewerB, path1, 2);
const firstSignedFetch = await signedFetch(expiring);
check('Authorized reviewer can receive and use a signed URL', firstSignedFetch.ok);
await new Promise(resolve => setTimeout(resolve, 3000));
const expiredFetch = await signedFetch(expiring);
check('Signed URL expires after its TTL', !expiredFetch.ok, 'HTTP ' + expiredFetch.status);

const renewed = await signedUrl(reviewerB, path1, 60);
const renewedFetch = await signedFetch(renewed);
check('Authorized reviewer can obtain a fresh signed URL after expiry', renewedFetch.ok);

const deniedApplicant = await signedUrl(applicant2, path1, 60);
check('Unauthorized applicant is denied signed URL issuance', !deniedApplicant.ok, 'HTTP ' + deniedApplicant.status);
const deniedCross = await signedUrl(reviewerCross, path1, 60);
check('Cross-direction reviewer is denied signed URL issuance', !deniedCross.ok, 'HTTP ' + deniedCross.status);

await updateRows('alce_applications', 'id=eq.' + app1, { assigned_reviewer_id: reviewerA.id });\nconst previouslyIssuedUrl = await signedFetch(renewed);\ncheck('Previously issued signed URL remains a bearer link until its own expiry', previouslyIssuedUrl.ok);
check('Assigned reviewer retains object read access', (await objectRead(reviewerA, path1)).ok);
check('Other same-direction reviewer loses object read after assignment', !(await objectRead(reviewerB, path1)).ok);
const deniedAfterAssignment = await signedUrl(reviewerB, path1, 60);
check('Other same-direction reviewer cannot obtain signed URL after assignment', !deniedAfterAssignment.ok, 'HTTP ' + deniedAfterAssignment.status);
const assignedSigned = await signedUrl(reviewerA, path1, 60);
const assignedFetch = await signedFetch(assignedSigned);
check('Assigned reviewer can obtain a new signed URL', assignedFetch.ok);

// Direct PostgREST access is exercised independently of Messenger B UI.
const applicantRows = await request('/rest/v1/alce_applications?select=id', {
  token: applicant1.token, key: anonKey,
});
check('Direct REST applicant query returns only own application', applicantRows.ok && Array.isArray(applicantRows.data) && applicantRows.data.length === 1 && applicantRows.data[0].id === app1);
const crossRows = await request('/rest/v1/alce_applications?select=id', {
  token: reviewerCross.token, key: anonKey,
});
check('Direct REST reviewer query is scoped to own service queue', crossRows.ok && Array.isArray(crossRows.data) && crossRows.data.every(row => row.id !== app1));
const unrelatedRows = await request('/rest/v1/alce_applications?select=id', {
  token: unrelated.token, key: anonKey,
});
check('Direct REST unrelated user receives no applications', unrelatedRows.ok && Array.isArray(unrelatedRows.data) && unrelatedRows.data.length === 0);

const crossRpc = await request('/rest/v1/rpc/alce_process_application', {
  token: reviewerCross.token, key: anonKey, method: 'POST',
  body: { p_application_id: app1, p_status: 'in_review', p_public_message: null },
});
check('SECURITY DEFINER processing RPC denies cross-service reviewer', !crossRpc.ok, 'HTTP ' + crossRpc.status);

console.log('ALCE_STORAGE_E2E_RESULT=PASS');
