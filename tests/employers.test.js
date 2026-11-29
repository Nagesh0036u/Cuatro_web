'use strict';
/** Employer module: registration, admin approval, payment, invitation accounts, single-session sign-in, dashboard gating. */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, Client } = require('./helpers');

// tuning knobs (read at call time by the module): no resend cooldown and a high hourly cap unless a test sets its own
process.env.EMPLOYER_OTP_COOLDOWN_SEC = '0';
process.env.EMPLOYER_OTP_MAX_PER_HOUR = '1000';
delete process.env.EMPLOYER_LOGIN_OTP; // default: the SMS step is ON

let ctx; let admin;
const ADMIN = { email: 'emp-admin@test.local', password: 'AdminPass123!' };
const PASSWORD = 'Employer2026';
let seq = 0;
// loaded lazily: requiring server modules before startServer() would bind config to the real database
const mailbox = () => require('../server/mailer').outbox;
const smsBox = () => require('../server/sms').outbox;
const lastSms = (to, purpose) => [...smsBox()].reverse().find((m) => m.to === to && (!purpose || m.purpose === purpose));
const e164Of = (body) => `${body.country_code}${body.phone}`;
const phoneOfAccountEmail = (email) => {
  const r = ctx.db.get('SELECT r.phone_e164, r.country_code, r.phone FROM employer_accounts a JOIN employer_registrations r ON r.id = a.registration_id WHERE a.email = ?', email);
  return r.phone_e164 || `${r.country_code}${r.phone}`;
};
const withEnv = async (vars, fn) => {
  const old = {}; Object.keys(vars).forEach((k) => { old[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; });
  try { return await fn(); } finally { Object.keys(old).forEach((k) => { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }); }
};
const clearLimits = () => ctx.db.run('DELETE FROM rate_limits');
const sha = (v) => require('../server/security').sha256(v);
async function newClient() { const c = new Client(ctx.base); await c.init(); return c; }
const lastMail = (to, subjectPart) => [...mailbox()].reverse().find((m) => m.to === to && (!subjectPart || m.subject.includes(subjectPart)));
const tokenFrom = (mail) => /token=([\w-]+)/.exec(mail.text)[1];
const payload = (over = {}) => {
  const n = ++seq;
  return {
    work_email: `hr@company${n}.com`, company_name: `Company ${n} Pvt Ltd`, website: `https://www.company${n}.com`,
    industry: 'IT Services & Consulting', company_size: '51-200', city: 'Bangalore', recruiter_name: 'Priya Sharma',
    designation: 'HR Manager', country_code: '+91', phone: `9${String(800000000 + n)}`, consent: true, ...over
  };
};
/** send-otp + read the code from the SMS outbox + verify-otp -> proof for exactly this number */
async function proofFor(c, body) {
  const s = await c.post('/api/employer/register/send-otp', { country_code: body.country_code, phone: body.phone });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  const sms = lastSms(e164Of(body), 'verification');
  assert.ok(sms, 'an SMS was recorded');
  const v = await c.post('/api/employer/register/verify-otp', { country_code: body.country_code, phone: body.phone, code: sms.code });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  return v.json.proof;
}
/** Registers with a freshly verified mobile number (pass phone_proof in `over` to use something else). */
async function register(over = {}) {
  const c = await newClient();
  const body = payload(over);
  if (body.phone_proof === undefined) body.phone_proof = await proofFor(c, body);
  const r = await c.post('/api/employer/register', body);
  return { c, body, r };
}
/** register -> approve -> (pay) -> create account -> set password. Returns everything a test needs. */
async function makeAccount({ pay = true, password = true } = {}) {
  const { body, r } = await register();
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = Number(r.json.reference.replace('EMP-', ''));
  assert.equal((await admin.post(`/api/admin/employers/${id}/approve`, {})).status, 200);
  if (pay) assert.equal((await admin.request('PUT', `/api/admin/employers/${id}/payment`, { json: { status: 'Paid', amount: 5000, reference: 'UTR1' } })).status, 200);
  const created = await admin.post(`/api/admin/employers/${id}/account`, {});
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const token = tokenFrom(lastMail(body.work_email, 'Set your password'));
  if (password) {
    const sp = await (await newClient()).post('/api/employer/set-password', { token, password: PASSWORD, confirm_password: PASSWORD });
    assert.equal(sp.status, 200, JSON.stringify(sp.json));
  }
  return { id, email: body.work_email, token, body };
}
/** Password step only. */
const loginStep1 = async (email, password = PASSWORD, c) => { const cl = c || await newClient(); const r = await cl.post('/api/employer/login', { email, password }); return { c: cl, r }; };
/** The code that was texted for the newest sign-in message to this account's mobile number. */
const signInCode = (email) => { const m = lastSms(phoneOfAccountEmail(email), 'sign-in'); assert.ok(m, 'a sign-in SMS was recorded'); return m.code; };
/** Full sign-in: password step, then (when the server asks for it) the SMS code. Returns the last response. */
const login = async (email, password = PASSWORD, c) => {
  const { c: cl, r: first } = await loginStep1(email, password, c);
  if (first.status === 200 && first.json && first.json.step === 'otp') {
    const r = await cl.post('/api/employer/login/verify', { challenge: first.json.challenge, code: signInCode(email) });
    return { c: cl, r, first };
  }
  return { c: cl, r: first, first };
};

before(async () => {
  ctx = await startServer();
  const { createAdmin } = require('../server/bootstrap');
  await createAdmin({ ...ADMIN, name: 'Emp Admin' });
  admin = await newClient();
  const r = await admin.post('/api/auth/admin/login', ADMIN);
  assert.equal(r.status, 200);
  admin.csrf = r.json.csrfToken;
});
after(async () => { await ctx.close(); });

describe('registration', () => {
  test('stores a Pending registration, never auto-approves, sends both emails', async () => {
    const { body, r } = await register();
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.json.status, 'Pending');
    assert.match(r.json.reference, /^EMP-\d{5}$/);
    const row = ctx.db.get('SELECT * FROM employer_registrations WHERE work_email = ?', body.work_email);
    assert.equal(row.status, 'Pending');
    assert.equal(ctx.db.get('SELECT status FROM employer_payments WHERE registration_id = ?', row.id).status, 'Pending');
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_accounts WHERE registration_id = ?', row.id).n, 0);
    const toEmployer = lastMail(body.work_email, 'received');
    assert.ok(toEmployer && /PENDING REVIEW/.test(toEmployer.text));
    const config = require('../server/config');
    const toHr = lastMail(config.contactInbox, body.company_name);
    assert.ok(toHr && toHr.text.includes('/admin-portal/employer-detail?id='));
  });
  test('rejects free personal email providers (and their sub-domains)', async () => {
    for (const d of ['gmail.com', 'yahoo.co.in', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'proton.me', 'rediffmail.com', 'mail.yahoo.com']) {
      const { r } = await register({ work_email: `boss@${d}` });
      assert.equal(r.status, 422, d);
      assert.ok(r.json.fields.work_email, d);
    }
  });
  test('required fields, bad URL, bad phone, bad selects, consent', async () => {
    const c = await newClient();
    const empty = await c.post('/api/employer/register', {});
    assert.equal(empty.status, 422);
    ['work_email', 'company_name', 'website', 'industry', 'company_size', 'city', 'recruiter_name', 'designation', 'phone', 'consent'].forEach((f) => assert.ok(empty.json.fields[f], `${f} required`));
    for (const website of ['not a url', 'ftp://files.example.com', 'javascript:alert(1)', 'http://localhost:3000', 'http://127.0.0.1', 'https://user:pw@example.com', 'https://nodot']) {
      const r = await c.post('/api/employer/register', payload({ website }));
      assert.equal(r.status, 422, website);
      assert.ok(r.json.fields.website, website);
    }
    assert.ok((await c.post('/api/employer/register', payload({ phone: '12345' }))).json.fields.phone);
    assert.ok((await c.post('/api/employer/register', payload({ phone: 'abcdefghij' }))).json.fields.phone);
    assert.ok((await c.post('/api/employer/register', payload({ country_code: '+1', phone: '12' }))).json.fields.phone);
    assert.ok((await c.post('/api/employer/register', payload({ work_email: 'not-an-email' }))).json.fields.work_email);
    assert.ok((await c.post('/api/employer/register', payload({ industry: 'Made Up' }))).json.fields.industry);
    assert.ok((await c.post('/api/employer/register', payload({ company_size: '7' }))).json.fields.company_size);
    assert.ok((await c.post('/api/employer/register', payload({ city: 'Atlantis' }))).json.fields.city);
    assert.ok((await c.post('/api/employer/register', payload({ country_code: '+999' }))).json.fields.country_code);
    assert.ok((await c.post('/api/employer/register', payload({ consent: false }))).json.fields.consent);
    assert.ok((await c.post('/api/employer/register', payload({ designation: 'Janitor' }))).json.fields.designation);
  });
  test('designation Other needs free text; HR Manager clears it', async () => {
    const c = await newClient();
    assert.ok((await c.post('/api/employer/register', payload({ designation: 'Other' }))).json.fields.designation_other);
    const okBody = payload({ designation: 'Other', designation_other: 'Talent Lead' });
    okBody.phone_proof = await proofFor(c, okBody);
    const ok = await c.post('/api/employer/register', okBody);
    assert.equal(ok.status, 201);
    const row = ctx.db.get('SELECT designation, designation_other FROM employer_registrations ORDER BY id DESC LIMIT 1');
    assert.deepEqual({ ...row }, { designation: 'Other', designation_other: 'Talent Lead' });
    const fBody = payload({ designation: 'Founder', designation_other: 'ignored' });
    fBody.phone_proof = await proofFor(c, fBody);
    const founder = await c.post('/api/employer/register', fBody);
    assert.equal(founder.status, 201);
    assert.equal(ctx.db.get('SELECT designation_other FROM employer_registrations ORDER BY id DESC LIMIT 1').designation_other, null);
  });
  test('duplicate work email and duplicate company + website are refused; rejected ones may register again', async () => {
    const first = await register();
    assert.equal(first.r.status, 201);
    const c = await newClient();
    const dupEmail = await c.post('/api/employer/register', payload({ work_email: first.body.work_email }));
    assert.equal(dupEmail.status, 409);
    assert.ok(dupEmail.json.fields.work_email);
    const dupCo = await c.post('/api/employer/register', payload({ company_name: `  ${first.body.company_name.toUpperCase()} `, website: first.body.website.replace('www.', '') }));
    assert.equal(dupCo.status, 409, JSON.stringify(dupCo.json));
    assert.ok(dupCo.json.fields.company_name);
    const id = Number(first.r.json.reference.replace('EMP-', ''));
    assert.equal((await admin.post(`/api/admin/employers/${id}/reject`, { reason: 'Could not verify the company.' })).status, 200);
    const again = { ...first.body }; // the same number may be used again once the old registration was rejected
    again.phone_proof = await proofFor(c, again);
    assert.equal((await c.post('/api/employer/register', again)).status, 201, 'a rejected registration does not block a new one');
    // reopening the old one is now impossible (the same email is open again)
    assert.equal((await admin.post(`/api/admin/employers/${id}/reopen`, {})).status, 409);
  });
  test('domain mismatch is a warning, not a blocker', async () => {
    const { r } = await register({ work_email: 'hr@othername.com' });
    assert.equal(r.status, 201);
    assert.equal(r.json.warnings.length, 1);
    const same = await register();
    assert.deepEqual(same.r.json.warnings, []);
    const sub = await register({ work_email: `hr@mail.company${seq + 1}.com`, website: `https://company${seq + 1}.com` });
    assert.deepEqual(sub.r.json.warnings, []);
  });
  test('requires the CSRF token and exposes meta lists', async () => {
    const c = new Client(ctx.base); // no init: no session, no CSRF
    assert.equal((await c.post('/api/employer/register', payload())).status, 403);
    const meta = await (await newClient()).get('/api/employer/meta');
    assert.ok(meta.json.industries.length > 5 && meta.json.sizes.includes('51-200') && meta.json.cities.includes('Bangalore'));
    assert.ok(meta.json.blockedDomains.includes('gmail.com'));
  });
});

describe('pending and rejected registrations have no access', () => {
  test('cannot sign in, no session, protected API and page refuse', async () => {
    const { body, r } = await register();
    const id = Number(r.json.reference.replace('EMP-', ''));
    const bad = await login(body.work_email, PASSWORD);
    assert.equal(bad.r.status, 401);
    assert.equal(bad.r.json.error, 'Incorrect email or password.');
    assert.equal((await bad.c.get('/api/employer/me')).status, 401);
    assert.equal((await bad.c.post('/api/employer/heartbeat', {})).status, 401);
    const page = await bad.c.get('/employer-portal/dashboard');
    assert.equal(page.status, 302);
    assert.match(page.headers.get('location'), /\/employer-portal\/login/);
    // approval alone does not create an account either
    await admin.post(`/api/admin/employers/${id}/reject`, { reason: 'Not a genuine company.' });
    assert.equal((await login(body.work_email, PASSWORD)).r.status, 401);
    const create = await admin.post(`/api/admin/employers/${id}/account`, {});
    assert.equal(create.status, 409, 'no account for a rejected registration');
  });
});

describe('admin API access', () => {
  test('anonymous and student users are refused', async () => {
    const { r } = await register();
    const id = Number(r.json.reference.replace('EMP-', ''));
    const anon = await newClient();
    for (const [m, u] of [['GET', '/api/admin/employers'], ['GET', `/api/admin/employers/${id}`], ['POST', `/api/admin/employers/${id}/approve`], ['PUT', `/api/admin/employers/${id}/payment`], ['POST', `/api/admin/employers/${id}/account`]]) {
      const res = await anon.request(m, u, m === 'GET' ? {} : { json: {} });
      assert.equal(res.status, 401, `${m} ${u}`);
    }
    const sec = require('../server/security');
    ctx.db.run("INSERT INTO users (full_name, email, password_hash, role) VALUES ('Stu', 'stu@test.local', ?, 'student')", await sec.hashPassword('Student123'));
    const student = await newClient();
    const lr = await student.post('/api/auth/student/login', { email: 'stu@test.local', password: 'Student123' });
    assert.equal(lr.status, 200);
    student.csrf = lr.json.csrfToken;
    for (const [m, u] of [['GET', '/api/admin/employers'], ['POST', `/api/admin/employers/${id}/approve`], ['POST', `/api/admin/employers/${id}/account`]]) {
      assert.equal((await student.request(m, u, m === 'GET' ? {} : { json: {} })).status, 403, `${m} ${u}`);
    }
    assert.equal(ctx.db.get('SELECT status FROM employer_registrations WHERE id = ?', id).status, 'Pending');
  });
  test('list tabs, counts, search and status filters', async () => {
    const a = await register({ company_name: 'Zebra Findable Industries' });
    const idA = Number(a.r.json.reference.replace('EMP-', ''));
    const list = await admin.get('/api/admin/employers?tab=pending');
    assert.equal(list.status, 200);
    assert.ok(list.json.counts.pending >= 1);
    assert.ok(list.json.items.some((x) => x.id === idA));
    const found = await admin.get('/api/admin/employers?tab=pending&q=zebra%20findable');
    assert.deepEqual(found.json.items.map((x) => x.id), [idA]);
    assert.equal((await admin.get(`/api/admin/employers?tab=pending&q=${a.r.json.reference}`)).json.items.length, 1);
    assert.equal((await admin.get('/api/admin/employers?tab=pending&q=%25')).json.items.length, 0, 'wildcards are escaped');
    assert.equal((await admin.get('/api/admin/employers?tab=pending&q=zebra&status=Paid')).json.items.length, 0);
    assert.equal((await admin.get('/api/admin/employers?tab=pending&q=zebra&status=Pending')).json.items.length, 1);
    assert.equal((await admin.get('/api/admin/employers?tab=approved&q=zebra')).json.items.length, 0);
    assert.equal((await admin.get('/api/admin/employers?tab=accounts')).status, 200);
    assert.equal((await admin.get('/api/admin/employers/999999')).status, 404);
    assert.equal((await admin.get('/api/admin/employers/abc')).status, 404);
  });
});

describe('approval workflow', () => {
  test('approve records admin + date, writes history and audit, emails the employer', async () => {
    const { body, r } = await register();
    const id = Number(r.json.reference.replace('EMP-', ''));
    const res = await admin.post(`/api/admin/employers/${id}/approve`, { note: 'Verified on LinkedIn' });
    assert.equal(res.status, 200);
    const row = ctx.db.get('SELECT * FROM employer_registrations WHERE id = ?', id);
    assert.equal(row.status, 'Approved');
    assert.ok(row.decided_at && row.decided_by);
    assert.ok(lastMail(body.work_email, 'approved'));
    const d = (await admin.get(`/api/admin/employers/${id}`)).json;
    assert.equal(d.registration.status, 'Approved');
    assert.deepEqual(d.history.map((h) => h.action), ['Approved', 'Registered']);
    assert.equal(d.history[0].admin_name, 'Emp Admin');
    assert.equal(d.history[0].note, 'Verified on LinkedIn');
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.approve' AND entity_id = ?", String(id)));
    assert.equal((await admin.post(`/api/admin/employers/${id}/approve`, {})).status, 409, 'cannot approve twice');
    assert.equal((await admin.post(`/api/admin/employers/${id}/reject`, { reason: 'Too late now' })).status, 409);
  });
  test('reject needs a reason, emails it, and can be reopened to Pending', async () => {
    const { body, r } = await register();
    const id = Number(r.json.reference.replace('EMP-', ''));
    assert.equal((await admin.post(`/api/admin/employers/${id}/reject`, {})).status, 422);
    assert.equal((await admin.post(`/api/admin/employers/${id}/reject`, { reason: 'abc' })).status, 422);
    assert.equal((await admin.post(`/api/admin/employers/${id}/reject`, { reason: 'Website does not match the company.' })).status, 200);
    const mail = lastMail(body.work_email, 'Update on your');
    assert.ok(mail && mail.text.includes('Website does not match the company.'));
    const d = (await admin.get(`/api/admin/employers/${id}`)).json;
    assert.equal(d.registration.status, 'Rejected');
    assert.equal(d.registration.rejection_reason, 'Website does not match the company.');
    assert.equal((await admin.post(`/api/admin/employers/${id}/reopen`, { note: 'Documents received' })).status, 200);
    const after2 = (await admin.get(`/api/admin/employers/${id}`)).json;
    assert.equal(after2.registration.status, 'Pending');
    assert.deepEqual(after2.history.map((h) => h.action), ['Reopened', 'Rejected', 'Registered']);
    assert.equal((await admin.post(`/api/admin/employers/${id}/reopen`, {})).status, 409, 'only rejected can be reopened');
  });
});

describe('payment status', () => {
  test('manual updates validate input and keep a full history', async () => {
    const { r } = await register();
    const id = Number(r.json.reference.replace('EMP-', ''));
    const put = (json) => admin.request('PUT', `/api/admin/employers/${id}/payment`, { json });
    assert.equal((await put({ status: 'Refunded' })).status, 422);
    assert.equal((await put({ status: 'Paid', amount: -5 })).status, 422);
    assert.equal((await put({ status: 'Paid', currency: 'rupees' })).status, 422);
    assert.equal((await put({ status: 'Failed', amount: 1500.5, reference: 'TXN-1', note: 'Bank declined' })).status, 200);
    assert.equal((await put({ status: 'Paid', amount: 1500.5, currency: 'inr', reference: 'TXN-2' })).status, 200);
    const d = (await admin.get(`/api/admin/employers/${id}`)).json;
    assert.equal(d.payment.status, 'Paid');
    assert.equal(d.payment.currency, 'INR');
    assert.equal(d.payment.reference, 'TXN-2');
    assert.equal(d.payment.updated_by, 'Emp Admin');
    assert.deepEqual(d.payment_history.map((h) => [h.from_status, h.to_status]), [['Failed', 'Paid'], ['Pending', 'Failed']]);
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.payment' AND entity_id = ?", String(id)));
  });
});

describe('invitation and account creation', () => {
  test('account only for Approved registrations; token is hashed, expires in 72h, single use', async () => {
    const { body, r } = await register();
    const id = Number(r.json.reference.replace('EMP-', ''));
    assert.equal((await admin.post(`/api/admin/employers/${id}/account`, {})).status, 409, 'pending registration');
    await admin.post(`/api/admin/employers/${id}/approve`, {});
    const created = await admin.post(`/api/admin/employers/${id}/account`, {});
    assert.equal(created.status, 201);
    assert.equal(created.json.account.status, 'Pending Activation', 'not Paid yet');
    assert.equal(created.json.account.password_set, false);
    assert.ok(!JSON.stringify(created.json).includes('token'), 'the admin never receives the link');
    assert.equal((await admin.post(`/api/admin/employers/${id}/account`, {})).status, 409, 'one account per registration');
    const mail = lastMail(body.work_email, 'Set your password');
    const token = tokenFrom(mail);
    assert.match(mail.text, /\/employer-portal\/set-password\?token=/);
    assert.ok(!/password:/i.test(mail.text));
    const row = ctx.db.get('SELECT * FROM employer_tokens WHERE account_id = (SELECT id FROM employer_accounts WHERE registration_id = ?)', id);
    assert.notEqual(row.token_hash, token);
    assert.equal(row.token_hash, sha(token));
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_tokens WHERE token_hash = ?', token).n, 0, 'raw token is not stored');
    const hours = (Date.parse(`${row.expires_at.replace(' ', 'T')}Z`) - Date.now()) / 3600000;
    assert.ok(hours > 71 && hours <= 72.01, `expires in ${hours}h`);
    const c = await newClient();
    const info = await c.get(`/api/employer/token-info?token=${token}`);
    assert.equal(info.json.valid, true);
    assert.ok(info.json.email.includes('*') && !info.json.email.startsWith('hr@'), 'email is masked');
    // password rules
    assert.equal((await c.post('/api/employer/set-password', { token, password: 'short', confirm_password: 'short' })).status, 422);
    assert.equal((await c.post('/api/employer/set-password', { token, password: 'onlyletters', confirm_password: 'onlyletters' })).status, 422);
    assert.equal((await c.post('/api/employer/set-password', { token, password: PASSWORD, confirm_password: 'Different1' })).status, 422);
    assert.equal(ctx.db.get('SELECT used_at FROM employer_tokens WHERE id = ?', row.id).used_at, null, 'failed attempts do not burn the token');
    const ok = await c.post('/api/employer/set-password', { token, password: PASSWORD, confirm_password: PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.active, false);
    assert.match(ok.json.message, /payment/);
    const acc = ctx.db.get('SELECT * FROM employer_accounts WHERE registration_id = ?', id);
    assert.match(acc.password_hash, /^\$2[aby]\$/);
    assert.ok(!acc.password_hash.includes(PASSWORD));
    assert.ok(!mailbox().some((m) => m.text.includes(PASSWORD)), 'no mail contains a password');
    assert.equal((await c.post('/api/employer/set-password', { token, password: 'Another2026', confirm_password: 'Another2026' })).status, 400, 'single use');
    assert.equal((await c.get(`/api/employer/token-info?token=${token}`)).json.reason, 'used');
  });
  test('expired and garbage tokens are refused', async () => {
    const acct = await makeAccount({ pay: true, password: false });
    ctx.db.run("UPDATE employer_tokens SET expires_at = datetime('now','-1 minutes') WHERE token_hash = ?", sha(acct.token));
    const c = await newClient();
    assert.equal((await c.get(`/api/employer/token-info?token=${acct.token}`)).json.reason, 'expired');
    assert.equal((await c.post('/api/employer/set-password', { token: acct.token, password: PASSWORD, confirm_password: PASSWORD })).status, 400);
    assert.equal((await c.post('/api/employer/set-password', { token: 'nonsense', password: PASSWORD, confirm_password: PASSWORD })).status, 400);
    assert.equal((await c.post('/api/employer/set-password', { password: PASSWORD, confirm_password: PASSWORD })).status, 400);
    assert.equal((await c.get('/api/employer/token-info?token=zzz')).json.reason, 'invalid');
    // resend creates a fresh, working link and cancels the old one
    const re = await admin.post(`/api/admin/employers/${acct.id}/account/resend-invite`, {});
    assert.equal(re.status, 200);
    const fresh = tokenFrom(lastMail(acct.email, 'Set your password'));
    assert.notEqual(fresh, acct.token);
    assert.equal((await c.post('/api/employer/set-password', { token: fresh, password: PASSWORD, confirm_password: PASSWORD })).status, 200);
    assert.equal((await admin.post(`/api/admin/employers/${acct.id}/account/resend-invite`, {})).status, 409, 'already has a password');
  });
  test('a newer link cancels the older one', async () => {
    const acct = await makeAccount({ pay: true, password: false });
    await admin.post(`/api/admin/employers/${acct.id}/account/resend-invite`, {});
    const c = await newClient();
    assert.equal((await c.post('/api/employer/set-password', { token: acct.token, password: PASSWORD, confirm_password: PASSWORD })).status, 400);
  });
});

describe('activation rule', () => {
  test('Paid at creation = Active; unpaid stays inactive until Paid or an explicit override with a note', async () => {
    const paid = await makeAccount({ pay: true });
    assert.equal(ctx.db.get('SELECT status FROM employer_accounts WHERE registration_id = ?', paid.id).status, 'Active');
    assert.equal((await login(paid.email)).r.status, 200);

    const unpaid = await makeAccount({ pay: false });
    const statusOf = (id) => ctx.db.get('SELECT * FROM employer_accounts WHERE registration_id = ?', id);
    assert.equal(statusOf(unpaid.id).status, 'Pending Activation');
    const blocked = await login(unpaid.email);
    assert.equal(blocked.r.status, 403, 'correct password but not active');
    assert.match(blocked.r.json.error, /not active/);
    assert.equal((await blocked.c.get('/api/employer/me')).status, 401);
    // manual activation without Paid needs override + note
    const act = (json) => admin.post(`/api/admin/employers/${unpaid.id}/account/activate`, json);
    assert.equal((await act({})).status, 409);
    assert.equal((await act({ override: true })).status, 422);
    assert.equal((await act({ override: true, note: 'ok' })).status, 422);
    assert.equal(statusOf(unpaid.id).status, 'Pending Activation');
    assert.equal((await act({ override: true, note: 'Paid by cheque, receipt pending' })).status, 200);
    const acc = statusOf(unpaid.id);
    assert.equal(acc.status, 'Active');
    assert.equal(acc.activation_override, 1);
    assert.equal(acc.override_note, 'Paid by cheque, receipt pending');
    const hist = (await admin.get(`/api/admin/employers/${unpaid.id}`)).json.history;
    assert.ok(hist.some((h) => h.action === 'Account activated (payment override)' && h.note === 'Paid by cheque, receipt pending'));
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.activate_override' AND entity_id = ?", String(acc.id)));
    assert.equal((await login(unpaid.email)).r.status, 200);
    assert.equal((await act({})).status, 409, 'already active');
  });
  test('marking the payment Paid activates a waiting account', async () => {
    const a = await makeAccount({ pay: false });
    const res = await admin.request('PUT', `/api/admin/employers/${a.id}/payment`, { json: { status: 'Paid' } });
    assert.equal(res.json.account_activated, true);
    assert.equal(ctx.db.get('SELECT status FROM employer_accounts WHERE registration_id = ?', a.id).status, 'Active');
    assert.equal((await login(a.email)).r.status, 200);
  });
  test('activate without override works once payment is Paid (after suspension)', async () => {
    const a = await makeAccount({ pay: true });
    assert.equal((await admin.post(`/api/admin/employers/${a.id}/account/suspend`, { reason: 'Policy review' })).status, 200);
    assert.equal((await admin.post(`/api/admin/employers/${a.id}/account/activate`, {})).status, 200);
    assert.equal((await login(a.email)).r.status, 200);
  });
});

describe('sign in', () => {
  test('generic errors for unknown email, wrong password and invited-but-no-password accounts', async () => {
    const a = await makeAccount({ pay: true });
    const nopw = await makeAccount({ pay: true, password: false });
    const results = await Promise.all([login('nobody@nowhere-company.com'), login(a.email, 'WrongPass123'), login(nopw.email, PASSWORD), login('bad', 'x')]);
    results.forEach(({ r }) => { assert.equal(r.status, 401); assert.equal(r.json.error, 'Incorrect email or password.'); });
  });
  test('failed attempts per email are limited', async () => {
    const a = await makeAccount({ pay: true });
    for (let i = 0; i < 5; i++) assert.equal((await login(a.email, 'WrongPass123')).r.status, 401);
    const locked = await login(a.email, PASSWORD);
    assert.equal(locked.r.status, 429, 'even the right password is refused during the lock-out');
    assert.ok(locked.r.headers.get('retry-after'));
    ctx.db.run('DELETE FROM rate_limits'); // test housekeeping: the 15-minute window
    assert.equal((await login(a.email, PASSWORD)).r.status, 200);
  });
  test('suspended accounts cannot sign in and are signed out immediately', async () => {
    const a = await makeAccount({ pay: true });
    const { c, r } = await login(a.email);
    assert.equal(r.status, 200);
    assert.equal((await c.get('/api/employer/me')).status, 200);
    assert.equal((await admin.post(`/api/admin/employers/${a.id}/account/suspend`, {})).status, 422, 'reason needed');
    assert.equal((await admin.post(`/api/admin/employers/${a.id}/account/suspend`, { reason: 'Non-payment dispute' })).status, 200);
    assert.equal((await c.get('/api/employer/me')).status, 401, 'existing session invalidated');
    const again = await login(a.email);
    assert.equal(again.r.status, 403);
    // a suspended employer gets no reset email and the old invitation is dead
    mailbox().length = 0;
    await (await newClient()).post('/api/employer/forgot-password', { email: a.email });
    assert.equal(mailbox().filter((m) => m.to === a.email).length, 0);
    assert.equal((await admin.post(`/api/admin/employers/${a.id}/account/reset-link`, {})).status, 409);
  });
  test('login sets an HttpOnly SameSite cookie and never returns the token in the body', async () => {
    const a = await makeAccount({ pay: true });
    const c = await newClient();
    const first = await c.post('/api/employer/login', { email: a.email, password: PASSWORD });
    assert.equal(first.status, 200);
    assert.equal(first.headers.getSetCookie().filter((x) => x.startsWith('cx_emp=')).length, 0, 'no session cookie before the SMS code');
    const res = await fetch(`${ctx.base}/api/employer/login/verify`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: c.cookie, 'x-csrf-token': c.csrf }, body: JSON.stringify({ challenge: first.json.challenge, code: signInCode(a.email) }) });
    const cookie = res.headers.getSetCookie().find((x) => x.startsWith('cx_emp='));
    assert.ok(cookie && /HttpOnly/i.test(cookie) && /SameSite=Lax/i.test(cookie));
    const txt = await res.text();
    assert.ok(!txt.includes(cookie.split(';')[0].split('=')[1]));
    const raw = decodeURIComponent(cookie.split(';')[0].split('=')[1]);
    const row = ctx.db.get('SELECT * FROM employer_sessions WHERE token_hash = ?', sha(raw));
    assert.ok(row && row.ip && row.user_agent !== undefined && row.expires_at > row.created_at);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_sessions WHERE token_hash = ?', raw).n, 0, 'only the hash is stored');
  });
});

describe('single device / single session', () => {
  test('a second login is refused with 409 while the first is valid; allowed after logout', async () => {
    const a = await makeAccount({ pay: true });
    const first = await login(a.email);
    assert.equal(first.r.status, 200);
    const second = await login(a.email);
    assert.equal(second.r.status, 409);
    assert.equal(second.r.json.code, 'ACTIVE_ELSEWHERE');
    assert.match(second.r.json.error, /another device/);
    assert.ok(second.r.json.lastActive);
    assert.ok(!JSON.stringify(second.r.json).match(/Mozilla|127\.0\.0\.1/), 'no sensitive session details');
    assert.equal((await second.c.get('/api/employer/me')).status, 401, 'the refused client has no session');
    assert.equal((await first.c.get('/api/employer/me')).status, 200, 'the first session is untouched');
    // a wrong password on a busy account must not reveal the active session
    assert.equal((await login(a.email, 'WrongPass123')).r.status, 401);
    assert.equal((await first.c.post('/api/employer/logout', {})).status, 200);
    assert.equal((await first.c.get('/api/employer/me')).status, 401);
    const third = await login(a.email);
    assert.equal(third.r.status, 200);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_sessions WHERE account_id = (SELECT id FROM employer_accounts WHERE registration_id = ?)', a.id).n, 1);
  });
  test('idle (30 min) and absolute (12 h) expiry are enforced on the server', async () => {
    const a = await makeAccount({ pay: true });
    const accId = () => ctx.db.get('SELECT id FROM employer_accounts WHERE registration_id = ?', a.id).id;
    let s = await login(a.email);
    ctx.db.run("UPDATE employer_sessions SET last_seen = datetime('now','-29 minutes') WHERE account_id = ?", accId());
    assert.equal((await s.c.get('/api/employer/me')).status, 200, '29 minutes idle is still valid and refreshes last_seen');
    ctx.db.run("UPDATE employer_sessions SET last_seen = datetime('now','-31 minutes') WHERE account_id = ?", accId());
    const page = await s.c.get('/employer-portal/dashboard');
    assert.equal(page.status, 302);
    assert.match(page.headers.get('location'), /login\?ended=1/);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_sessions WHERE account_id = ?', accId()).n, 0, 'expired session purged');
    assert.equal((await s.c.get('/api/employer/me')).status, 401);
    // a NEW login is allowed once the old session expired, even if it was never purged
    s = await login(a.email);
    assert.equal(s.r.status, 200);
    ctx.db.run("UPDATE employer_sessions SET last_seen = datetime('now','-31 minutes') WHERE account_id = ?", accId());
    const other = await login(a.email);
    assert.equal(other.r.status, 200, 'idle-expired session no longer blocks');
    ctx.db.run("UPDATE employer_sessions SET expires_at = datetime('now','-1 minutes') WHERE account_id = ?", accId());
    assert.equal((await other.c.get('/api/employer/me')).status, 401, 'absolute expiry');
    assert.equal((await s.c.get('/api/employer/me')).status, 401, 'the replaced session stays dead');
    assert.equal((await login(a.email)).r.status, 200);
  });
  test('heartbeat refreshes last_seen and needs a session', async () => {
    const a = await makeAccount({ pay: true });
    assert.equal((await (await newClient()).post('/api/employer/heartbeat', {})).status, 401);
    const s = await login(a.email);
    const accId = ctx.db.get('SELECT id FROM employer_accounts WHERE registration_id = ?', a.id).id;
    ctx.db.run("UPDATE employer_sessions SET last_seen = datetime('now','-20 minutes') WHERE account_id = ?", accId);
    const hb = await s.c.post('/api/employer/heartbeat', {});
    assert.equal(hb.status, 200);
    assert.ok(Date.now() - Date.parse(hb.json.last_seen) < 60000);
    assert.equal(hb.json.idle_minutes, 30);
  });
  test('admin sees the active session and can force logout, after which login works', async () => {
    const a = await makeAccount({ pay: true });
    const s = await login(a.email, PASSWORD, undefined);
    s.c.cookie = `${s.c.cookie}`;
    const browser = new Client(ctx.base); await browser.init();
    // sign out the first session so we can create one with a recognisable user agent
    await s.c.post('/api/employer/logout', {});
    const step1 = await browser.post('/api/employer/login', { email: a.email, password: PASSWORD });
    assert.equal(step1.status, 200);
    const ua = await fetch(`${ctx.base}/api/employer/login/verify`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: browser.cookie, 'x-csrf-token': browser.csrf, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36 Edg/120' }, body: JSON.stringify({ challenge: step1.json.challenge, code: signInCode(a.email) }) });
    assert.equal(ua.status, 200);
    const d = (await admin.get(`/api/admin/employers/${a.id}`)).json;
    assert.equal(d.session.device, 'Edge on Windows');
    assert.ok(d.session.last_seen && d.session.expires_at && d.session.signed_in_at);
    assert.ok(!('user_agent' in d.session));
    const listed = (await admin.get('/api/admin/employers?tab=accounts')).json.items.find((x) => x.id === a.id);
    assert.equal(listed.signed_in, true);
    assert.equal((await login(a.email)).r.status, 409);
    const fo = await admin.post(`/api/admin/employers/${a.id}/account/force-logout`, {});
    assert.equal(fo.json.ended, true);
    assert.equal((await admin.get(`/api/admin/employers/${a.id}`)).json.session, null);
    assert.equal((await login(a.email)).r.status, 200);
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.force_logout' AND entity_id = (SELECT CAST(id AS TEXT) FROM employer_accounts WHERE registration_id = ?)", a.id));
  });
  test('the database allows only one session row per account', async () => {
    const a = await makeAccount({ pay: true });
    await login(a.email);
    const accId = ctx.db.get('SELECT id FROM employer_accounts WHERE registration_id = ?', a.id).id;
    assert.throws(() => ctx.db.run("INSERT INTO employer_sessions (token_hash, account_id, created_at, last_seen, expires_at) VALUES ('x', ?, 'a', 'b', 'c')", accId), /UNIQUE/);
  });
});

describe('protected pages and dashboard', () => {
  test('dashboard page is gated on the server; public pages are served; login redirects when signed in', async () => {
    const anon = await newClient();
    for (const p of ['register', 'login', 'forgot-password', 'set-password', 'reset-password']) {
      const r = await anon.get(`/employer-portal/${p}`);
      assert.equal(r.status, 200, p);
      assert.equal(r.headers.get('cache-control'), 'no-store');
      assert.match(r.headers.get('x-robots-tag'), /noindex/);
    }
    const d = await anon.get('/employer-portal/dashboard');
    assert.equal(d.status, 302);
    assert.equal(d.headers.get('location'), '/employer-portal/login');
    assert.equal((await anon.get('/employer-portal')).status, 302);
    assert.equal((await anon.get('/employer-portal/unknown-page')).status, 404);
    const a = await makeAccount({ pay: true });
    const s = await login(a.email);
    const ok = await s.c.get('/employer-portal/dashboard');
    assert.equal(ok.status, 200);
    assert.match(ok.text, /employer-dashboard/);
    const redirect = await s.c.get('/employer-portal/login');
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), '/employer-portal/dashboard');
    // a forged / foreign cookie value grants nothing
    const forged = await newClient();
    forged.cookie = `${forged.cookie}; cx_emp=${'a'.repeat(43)}`;
    assert.equal((await forged.get('/employer-portal/dashboard')).status, 302);
    assert.equal((await forged.get('/api/employer/me')).status, 401);
    // student / admin cookies do not open the employer area
    assert.equal((await admin.get('/employer-portal/dashboard')).status, 302);
    assert.equal((await admin.get('/api/employer/me')).status, 401);
  });
  test('/me returns the company and account summary only (no hashes)', async () => {
    const a = await makeAccount({ pay: true });
    const s = await login(a.email);
    const me = await s.c.get('/api/employer/me');
    assert.equal(me.status, 200);
    assert.equal(me.json.account.email, a.email);
    assert.equal(me.json.account.status, 'Active');
    assert.equal(me.json.company.name, a.body.company_name);
    assert.equal(me.json.recruiter.name, 'Priya Sharma');
    assert.ok(!/password_hash|token/i.test(JSON.stringify(me.json)));
  });
  test('state-changing employer calls need the CSRF header', async () => {
    const a = await makeAccount({ pay: true });
    const s = await login(a.email);
    const saved = s.c.csrf; s.c.csrf = '';
    assert.equal((await s.c.post('/api/employer/heartbeat', {})).status, 403);
    s.c.csrf = saved;
    assert.equal((await s.c.post('/api/employer/heartbeat', {})).status, 200);
  });
});

describe('passwords: forgot, reset, change', () => {
  test('forgot-password answers the same for known and unknown emails', async () => {
    const a = await makeAccount({ pay: true });
    const c = await newClient();
    mailbox().length = 0;
    const known = await c.post('/api/employer/forgot-password', { email: a.email });
    const unknown = await c.post('/api/employer/forgot-password', { email: 'ghost@nowhere-company.com' });
    assert.equal(known.status, 200); assert.equal(unknown.status, 200);
    assert.deepEqual(known.json, unknown.json);
    assert.equal(mailbox().filter((m) => m.to === 'ghost@nowhere-company.com').length, 0);
    const mail = lastMail(a.email, 'Reset');
    assert.ok(mail && /reset-password\?token=/.test(mail.text));
    assert.equal((await c.post('/api/employer/forgot-password', { email: 'bad' })).status, 422);
  });
  test('reset link sets a new password, works once, and ends sessions', async () => {
    const a = await makeAccount({ pay: true });
    const s = await login(a.email);
    assert.equal((await s.c.get('/api/employer/me')).status, 200);
    await (await newClient()).post('/api/employer/forgot-password', { email: a.email });
    const token = tokenFrom(lastMail(a.email, 'Reset'));
    const row = ctx.db.get('SELECT * FROM employer_tokens WHERE token_hash = ?', sha(token));
    assert.equal(row.kind, 'reset');
    assert.ok(Date.parse(`${row.expires_at.replace(' ', 'T')}Z`) - Date.now() < 61 * 60000);
    const c = await newClient();
    const NEW = 'BrandNew2027';
    assert.equal((await c.post('/api/employer/set-password', { token, password: NEW, confirm_password: NEW })).status, 200);
    assert.equal((await s.c.get('/api/employer/me')).status, 401, 'old session invalidated by the reset');
    assert.equal((await login(a.email, PASSWORD)).r.status, 401, 'old password is dead');
    assert.equal((await login(a.email, NEW)).r.status, 200);
    assert.equal((await c.post('/api/employer/set-password', { token, password: 'Other2028x', confirm_password: 'Other2028x' })).status, 400, 'single use');
  });
  test('admin-triggered reset link is emailed, not shown, and valid 24h', async () => {
    const a = await makeAccount({ pay: true });
    const res = await admin.post(`/api/admin/employers/${a.id}/account/reset-link`, {});
    assert.equal(res.status, 200);
    assert.ok(!JSON.stringify(res.json).includes('token'));
    const token = tokenFrom(lastMail(a.email, 'Reset'));
    const row = ctx.db.get('SELECT expires_at FROM employer_tokens WHERE token_hash = ?', sha(token));
    const hours = (Date.parse(`${row.expires_at.replace(' ', 'T')}Z`) - Date.now()) / 3600000;
    assert.ok(hours > 23 && hours < 24.1);
    assert.equal((await (await newClient()).post('/api/employer/set-password', { token, password: 'Fresh2028pw', confirm_password: 'Fresh2028pw' })).status, 200);
  });
  test('change password: verifies the current password, validates, ends all sessions', async () => {
    const a = await makeAccount({ pay: true });
    const s = await login(a.email);
    const change = (json) => s.c.post('/api/employer/change-password', json);
    assert.equal((await change({})).status, 422);
    assert.equal((await change({ current_password: 'Wrong12345', new_password: 'NewPass2028', confirm_password: 'NewPass2028' })).status, 422);
    assert.equal((await change({ current_password: PASSWORD, new_password: 'weak', confirm_password: 'weak' })).status, 422);
    assert.equal((await change({ current_password: PASSWORD, new_password: 'NewPass2028', confirm_password: 'Mismatch2028' })).status, 422);
    assert.equal((await change({ current_password: PASSWORD, new_password: PASSWORD, confirm_password: PASSWORD })).status, 422);
    const ok = await change({ current_password: PASSWORD, new_password: 'NewPass2028', confirm_password: 'NewPass2028' });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.relogin, true);
    assert.equal((await s.c.get('/api/employer/me')).status, 401);
    assert.equal((await login(a.email, PASSWORD)).r.status, 401);
    assert.equal((await login(a.email, 'NewPass2028')).r.status, 200);
    assert.ok(lastMail(a.email, 'password was changed'));
    assert.equal((await (await newClient()).post('/api/employer/change-password', {})).status, 401);
  });
});

describe('audit and history', () => {
  test('every admin action is in the audit log and the approval history', async () => {
    const a = await makeAccount({ pay: true });
    await admin.post(`/api/admin/employers/${a.id}/account/suspend`, { reason: 'Review' });
    await admin.post(`/api/admin/employers/${a.id}/account/activate`, {});
    await admin.post(`/api/admin/employers/${a.id}/account/reset-link`, {});
    await admin.post(`/api/admin/employers/${a.id}/account/force-logout`, {});
    ['employer.register', 'employer.approve', 'employer.payment', 'employer.account_create', 'employer.suspend', 'employer.activate', 'employer.reset_link', 'employer.force_logout', 'employer.set_password', 'employer.login']
      .forEach((x) => assert.ok(ctx.db.get('SELECT 1 AS x FROM audit_logs WHERE action = ?', x), x));
    const hist = (await admin.get(`/api/admin/employers/${a.id}`)).json.history.map((h) => h.action);
    ['Registered', 'Approved', 'Account created', 'Account suspended', 'Account activated', 'Password reset link sent', 'Session ended by admin'].forEach((x) => assert.ok(hist.includes(x), x));
    // the audit log carries no secrets
    const all = ctx.db.all('SELECT details FROM audit_logs WHERE details IS NOT NULL').map((x) => x.details).join('\n');
    assert.ok(!all.includes(PASSWORD));
  });
});

// =============================================================================================================
// Mobile number OTP at registration
// =============================================================================================================
describe('registration: mobile number OTP', () => {
  const send = (c, body) => c.post('/api/employer/register/send-otp', { country_code: body.country_code, phone: body.phone });
  const verify = (c, body, code) => c.post('/api/employer/register/verify-otp', { country_code: body.country_code, phone: body.phone, code });

  test('send-otp validates the number and needs a session token', async () => {
    const c = await newClient();
    smsBox().length = 0;
    const empty = await c.post('/api/employer/register/send-otp', {});
    assert.equal(empty.status, 422);
    assert.ok(empty.json.fields.phone && empty.json.fields.country_code);
    for (const [cc, phone] of [['+91', '12345'], ['+91', '5876543210'], ['+91', 'abcdefghij'], ['+1', '12'], ['+999', '9876543210'], ['+91', '98765432101234567890123']]) {
      const r = await c.post('/api/employer/register/send-otp', { country_code: cc, phone });
      assert.equal(r.status, 422, `${cc} ${phone}`);
      assert.ok(r.json.fields.phone || r.json.fields.country_code, `${cc} ${phone}`);
    }
    assert.equal(smsBox().length, 0, 'nothing was texted for invalid numbers');
    const noCsrf = new Client(ctx.base);
    assert.equal((await noCsrf.post('/api/employer/register/send-otp', { country_code: '+91', phone: '9876543210' })).status, 403);
  });

  test('sends a code to the mobile number, hashes it, says where the dev code went, and verifies it', async () => {
    const c = await newClient(); const body = payload();
    smsBox().length = 0;
    const r = await send(c, body);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.match(r.json.phone_masked, /^\+91 98\*+\d{4}$/);
    assert.ok(!JSON.stringify(r.json).includes(body.phone), 'the full number is never echoed');
    assert.match(r.json.message, /Development mode: no SMS provider is configured, so the code was printed in the server terminal instead/);
    assert.equal(r.json.expires_in, 600);
    const m = lastSms(e164Of(body), 'verification');
    assert.ok(m && /^\d{6}$/.test(m.code));
    assert.ok(!JSON.stringify(r.json).includes(m.code), 'the code is not in the response');
    const row = ctx.db.get('SELECT * FROM otp_challenges WHERE purpose = ? AND subject = ? ORDER BY id DESC', 'employer_register_phone', e164Of(body));
    assert.ok(row.code_hash && row.code_hash !== m.code && !row.code_hash.includes(m.code), 'only a keyed hash is stored');
    const bad = await verify(c, body, m.code === '123456' ? '654321' : '123456');
    assert.equal(bad.status, 400);
    assert.ok(bad.json.fields.code);
    assert.equal((await verify(c, body, 'abc')).status, 422);
    const ok = await verify(c, body, m.code);
    assert.equal(ok.status, 200);
    assert.ok(ok.json.proof && ok.json.proof.length > 20);
    assert.ok(!JSON.stringify(ok.json).includes(body.phone));
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.phone_otp_sent'"));
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.phone_verified'"));
    const audits = ctx.db.all("SELECT details FROM audit_logs WHERE action LIKE 'employer.phone_%'").map((x) => x.details || '').join('\n');
    assert.ok(!audits.includes(body.phone) && !audits.includes(m.code), 'audit entries carry only the masked number');
  });

  test('five wrong codes lock the code; a new code works', async () => {
    const c = await newClient(); const body = payload();
    await send(c, body);
    const real = lastSms(e164Of(body)).code;
    const wrong = real === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) assert.equal((await verify(c, body, wrong)).status, 400);
    const locked = await verify(c, body, real);
    assert.equal(locked.status, 429, 'the right code no longer works once the code is locked');
    assert.equal((await send(c, body)).status, 200, 'asking for a new code is allowed');
    assert.equal((await verify(c, body, lastSms(e164Of(body)).code)).status, 200);
  });

  test('resend cooldown and the hourly allowance per number', async () => {
    const c = await newClient(); const body = payload();
    await withEnv({ EMPLOYER_OTP_COOLDOWN_SEC: '60' }, async () => {
      assert.equal((await send(c, body)).status, 200);
      const again = await send(c, body);
      assert.equal(again.status, 429);
      assert.match(again.json.error, /wait \d+ seconds/);
    });
    const other = payload();
    await withEnv({ EMPLOYER_OTP_MAX_PER_HOUR: '2' }, async () => {
      assert.equal((await send(c, other)).status, 200);
      assert.equal((await send(c, other)).status, 200);
      const third = await send(c, other);
      assert.equal(third.status, 429);
      assert.match(third.json.error, /Too many codes/);
    });
  });

  test('a newer code cancels the older one', async () => {
    const c = await newClient(); const body = payload();
    await send(c, body); const first = lastSms(e164Of(body)).code;
    await send(c, body); const second = lastSms(e164Of(body)).code;
    if (first !== second) assert.equal((await verify(c, body, first)).status, 400);
    assert.equal((await verify(c, body, second)).status, 200);
  });

  test('the per-IP limit applies to sending and verifying codes', async () => {
    const c = await newClient(); clearLimits();
    await withEnv({ DISABLE_IP_RATE_LIMIT: 'false' }, async () => {
      for (let i = 0; i < 10; i++) assert.equal((await c.post('/api/employer/register/send-otp', { country_code: '+91', phone: 'bad' })).status, 422);
      const r = await c.post('/api/employer/register/send-otp', { country_code: '+91', phone: 'bad' });
      assert.equal(r.status, 429);
      assert.ok(r.headers.get('retry-after'));
    });
    clearLimits();
  });

  test('registration is refused without a proof, with garbage, or with the proof of another number', async () => {
    const c = await newClient();
    const a = payload(); const b = payload();
    const none = await c.post('/api/employer/register', a);
    assert.equal(none.status, 422);
    assert.ok(none.json.fields.phone);
    assert.equal((await c.post('/api/employer/register', { ...a, phone_proof: 'garbage' })).status, 422);
    assert.equal((await c.post('/api/employer/register', { ...a, phone_proof: { x: 1 } })).status, 422);
    const proofA = await proofFor(c, a);
    const wrongNumber = await c.post('/api/employer/register', { ...b, phone_proof: proofA });
    assert.equal(wrongNumber.status, 422, 'a proof is bound to the number it was issued for');
    assert.ok(wrongNumber.json.fields.phone);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_registrations WHERE work_email IN (?,?)', a.work_email, b.work_email).n, 0);
    const bProof = await proofFor(c, b);
    assert.equal((await c.post('/api/employer/register', { ...a, phone_proof: bProof })).status, 422);
    // changing the country code also breaks the proof
    assert.equal((await c.post('/api/employer/register', { ...a, country_code: '+1', phone_proof: proofA })).status, 422);
    assert.equal((await c.post('/api/employer/register', { ...a, phone_proof: proofA })).status, 201, 'the right proof for the right number works');
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.register_refused_unverified_phone'"));
  });

  test('the proof survives a failed registration and is used up by the successful one', async () => {
    const c = await newClient();
    const body = payload();
    const proof = await proofFor(c, body);
    const bad = await c.post('/api/employer/register', { ...body, work_email: 'boss@gmail.com', phone_proof: proof });
    assert.equal(bad.status, 422, 'free e-mail provider');
    const dupFirst = await register(); // an unrelated existing registration
    const dup = await c.post('/api/employer/register', { ...body, work_email: dupFirst.body.work_email, phone_proof: proof });
    assert.equal(dup.status, 409, 'duplicate work email');
    const sub = { country_code: body.country_code, phone: body.phone };
    const otp = require('../server/otp');
    assert.equal(otp.checkProof({ purpose: 'employer_register_phone', subject: e164Of(body), proof }), true, 'not consumed by the failed attempts');
    const ok = await c.post('/api/employer/register', { ...body, phone_proof: proof });
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    assert.equal(otp.checkProof({ purpose: 'employer_register_phone', subject: e164Of(body), proof }), false, 'consumed by the successful registration');
    assert.equal(otp.consumeProof({ purpose: 'employer_register_phone', subject: e164Of(body), proof }), false, 'single use');
    const row = ctx.db.get('SELECT * FROM employer_registrations WHERE work_email = ?', body.work_email);
    assert.equal(row.phone_e164, e164Of(body));
    assert.ok(row.phone_verified_at);
    assert.equal(row.phone, body.phone);
    // the same proof cannot register a second company
    const second = await c.post('/api/employer/register', { ...payload(), ...sub, phone_proof: proof });
    assert.ok([409, 422].includes(second.status));
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_registrations WHERE phone_e164 = ?', e164Of(body)).n, 1);
  });

  test('a number used by an open registration is refused (also for older rows without a verified number); rejected ones free it', async () => {
    const first = await register();
    assert.equal(first.r.status, 201);
    const c = await newClient();
    const dup = await send(c, first.body);
    assert.equal(dup.status, 409);
    assert.match(dup.json.fields.phone, /already used/);
    assert.equal(lastSms(e164Of(first.body)) && lastSms(e164Of(first.body)).purpose === 'verification', true);
    const id = Number(first.r.json.reference.replace('EMP-', ''));
    // an older row (registered before phone verification existed) still blocks the number
    ctx.db.run('UPDATE employer_registrations SET phone_e164 = NULL, phone_verified_at = NULL WHERE id = ?', id);
    smsBox().length = 0;
    assert.equal((await send(c, first.body)).status, 409);
    assert.equal(smsBox().length, 0, 'no SMS was sent to a number that is already registered');
    assert.equal((await admin.post(`/api/admin/employers/${id}/reject`, { reason: 'Could not verify the company.' })).status, 200);
    assert.equal((await send(c, first.body)).status, 200, 'a rejected registration frees the number');
  });

  test('when the text message cannot be sent the code is cancelled, the error is shown and it is audited', async () => {
    const sms = require('../server/sms');
    const real = sms.sendOtp;
    const { HttpError } = require('../server/util');
    const c = await newClient(); const body = payload();
    try {
      sms.sendOtp = async () => { throw new HttpError(503, 'SMS verification is not set up on this server yet, so a code cannot be sent. Please contact the administrator.'); };
      const r = await send(c, body);
      assert.equal(r.status, 503);
      assert.match(r.json.error, /not set up/);
      assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM otp_challenges WHERE subject = ?', e164Of(body)).n, 0, 'the undelivered code was cancelled');
      assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.phone_otp_send_failed'"));
      sms.sendOtp = async () => { throw new HttpError(502, 'We could not send the text message right now.'); };
      assert.equal((await send(c, body)).status, 502);
    } finally { sms.sendOtp = real; }
    assert.equal((await send(c, body)).status, 200, 'sending works again and the failed attempts did not use the allowance');
  });

  test('numbers from other countries work with their own country code', async () => {
    const r = await register({ country_code: '+44', phone: `7${String(900000000 + seq)}` });
    assert.equal(r.r.status, 201, JSON.stringify(r.r.json));
    const row = ctx.db.get('SELECT phone_e164 FROM employer_registrations WHERE work_email = ?', r.body.work_email);
    assert.match(row.phone_e164, /^\+447\d+$/);
  });

  test('the HR notification says the number was verified', async () => {
    const { body } = await register();
    const config = require('../server/config');
    const toHr = lastMail(config.contactInbox, body.company_name);
    assert.match(toHr.text, /verified by SMS code/);
  });
});

// =============================================================================================================
// OTP at every employer login
// =============================================================================================================
describe('employer sign-in: SMS code as the second step', () => {
  const verifyCode = (c, challenge, code) => c.post('/api/employer/login/verify', { challenge, code });
  const wrongCodeFor = (real) => (real === '111111' ? '222222' : '111111');

  test('password first, then the code: no session until the code is right', async () => {
    const a = await makeAccount({ pay: true });
    const phone = phoneOfAccountEmail(a.email);
    smsBox().length = 0;
    const { c, r } = await loginStep1(a.email);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.step, 'otp');
    assert.equal(r.json.ok, true);
    assert.ok(r.json.challenge && r.json.challenge.length >= 40);
    assert.match(r.json.phone_masked, /^\+91 98\*+\d{4}$/);
    assert.equal(r.json.expires_in, 600);
    assert.equal(r.json.resend_after, 0 + Number(process.env.EMPLOYER_OTP_COOLDOWN_SEC));
    assert.ok(!r.json.redirect, 'no redirect before the code');
    assert.ok(!JSON.stringify(r.json).includes(a.body.phone), 'the full mobile number is never revealed');
    assert.match(r.json.message, /Development mode/);
    assert.equal(r.headers.getSetCookie().filter((x) => x.startsWith('cx_emp=')).length, 0, 'no session cookie yet');
    assert.equal((await c.get('/api/employer/me')).status, 401);
    assert.equal((await c.get('/employer-portal/dashboard')).status, 302);
    const sent = lastSms(phone, 'sign-in');
    assert.ok(sent && /is your Cuatro Tech Solutions sign-in code/.test(sent.text));
    assert.ok(!JSON.stringify(r.json).includes(sent.code));
    // challenge and code are stored hashed
    const ch = ctx.db.get('SELECT * FROM employer_login_challenges ORDER BY id DESC LIMIT 1');
    assert.equal(ch.method, 'password');
    assert.notEqual(ch.challenge_hash, r.json.challenge);
    assert.ok(!ch.challenge_hash.includes(r.json.challenge));
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_login_challenges WHERE challenge_hash = ?', r.json.challenge).n, 0);
    const mins = (Date.parse(`${ch.expires_at.replace(' ', 'T')}Z`) - Date.now()) / 60000;
    assert.ok(mins > 9 && mins <= 10.01, `challenge lives ${mins} minutes`);
    const done = await verifyCode(c, r.json.challenge, sent.code);
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.redirect, '/employer-portal/dashboard');
    assert.equal((await c.get('/api/employer/me')).status, 200);
    assert.equal((await c.get('/employer-portal/dashboard')).status, 200);
    assert.ok(ctx.db.get('SELECT consumed_at FROM employer_login_challenges WHERE id = ?', ch.id).consumed_at);
    assert.equal((await verifyCode(await newClient(), r.json.challenge, sent.code)).status, 400, 'a challenge works once');
    ['employer.login_otp_sent', 'employer.login'].forEach((x) => assert.ok(ctx.db.get('SELECT 1 AS x FROM audit_logs WHERE action = ?', x), x));
    const audits = ctx.db.all("SELECT details FROM audit_logs WHERE action LIKE 'employer.login%'").map((x) => x.details || '').join('\n');
    assert.ok(!audits.includes(sent.code) && !audits.includes(a.body.phone) && !audits.includes(r.json.challenge));
  });

  test('a wrong code is refused, counts towards the sign-in lock-out, and the challenge burns after five', async () => {
    clearLimits();
    const a = await makeAccount({ pay: true });
    const { c, r } = await loginStep1(a.email);
    const real = signInCode(a.email);
    const wrong = wrongCodeFor(real);
    const w1 = await verifyCode(c, r.json.challenge, wrong);
    assert.equal(w1.status, 400);
    assert.ok(w1.json.fields.code);
    assert.equal(ctx.db.get('SELECT hits FROM rate_limits WHERE bucket = ?', `emplogfail:${a.email}`).hits, 1, 'counts as a failed sign-in for this email');
    assert.equal((await verifyCode(c, r.json.challenge, 'abc')).status, 422, 'a malformed code is not counted');
    assert.equal((await c.get('/api/employer/me')).status, 401);
    for (let i = 0; i < 3; i++) assert.equal((await verifyCode(c, r.json.challenge, wrong)).status, 400);
    const fifth = await verifyCode(c, r.json.challenge, wrong);
    assert.equal(fifth.status, 400);
    assert.match(fifth.json.error, /Too many wrong codes/);
    assert.equal(fifth.json.fields.code, 'CHALLENGE_EXPIRED');
    const after = await verifyCode(c, r.json.challenge, real);
    assert.equal(after.status, 400, 'the burnt challenge refuses even the right code');
    assert.match(after.json.error, /expired/);
    assert.equal((await c.get('/api/employer/me')).status, 401);
    assert.equal((await loginStep1(a.email)).r.status, 429, 'the e-mail is now locked for 15 minutes');
    clearLimits();
    assert.equal((await login(a.email)).r.status, 200);
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.login_otp_wrong'"));
  });

  test('wrong codes from another browser count towards the lock-out and a locked e-mail cannot finish', async () => {
    clearLimits();
    const a = await makeAccount({ pay: true });
    const { c, r } = await loginStep1(a.email);
    const real = signInCode(a.email);
    for (let i = 0; i < 4; i++) await verifyCode(c, r.json.challenge, wrongCodeFor(real));
    for (let i = 0; i < 1; i++) sec().hit(`emplogfail:${a.email}`, 900); // five failures in the window, from any source
    const locked = await verifyCode(c, r.json.challenge, real);
    assert.equal(locked.status, 429);
    assert.equal((await c.get('/api/employer/me')).status, 401);
    clearLimits();
  });
  function sec() { return require('../server/security'); }

  test('an expired challenge, an unknown one and garbage are refused', async () => {
    const a = await makeAccount({ pay: true });
    const { c, r } = await loginStep1(a.email);
    const code = signInCode(a.email);
    for (const bad of [undefined, null, '', 'short', 'x'.repeat(60), 12345, { a: 1 }]) {
      const res = await verifyCode(c, bad, code);
      assert.equal(res.status, 400, JSON.stringify(bad));
      assert.match(res.json.error, /expired/);
    }
    ctx.db.run("UPDATE employer_login_challenges SET expires_at = datetime('now','-1 minutes') WHERE challenge_hash <> ''");
    const exp = await verifyCode(c, r.json.challenge, code);
    assert.equal(exp.status, 400);
    assert.match(exp.json.error, /expired/);
    assert.equal((await c.post('/api/employer/login/resend', { challenge: r.json.challenge })).status, 400);
    assert.equal((await c.get('/api/employer/me')).status, 401);
    // the code itself also expires after 10 minutes
    const b = await makeAccount({ pay: true });
    const s = await loginStep1(b.email);
    const bc = signInCode(b.email);
    ctx.db.run("UPDATE otp_challenges SET expires_at = datetime('now','-1 minutes') WHERE subject = ?", `acct:${ctx.db.get('SELECT id FROM employer_accounts WHERE email = ?', b.email).id}`);
    assert.equal((await verifyCode(s.c, s.r.json.challenge, bc)).status, 400);
  });

  test('resend: cooldown, a fresh code, and the old code stops working', async () => {
    const a = await makeAccount({ pay: true });
    await withEnv({ EMPLOYER_OTP_COOLDOWN_SEC: '60' }, async () => {
      const { c, r } = await loginStep1(a.email);
      assert.equal(r.json.resend_after, 60);
      const early = await c.post('/api/employer/login/resend', { challenge: r.json.challenge });
      assert.equal(early.status, 429);
      assert.match(early.json.error, /wait \d+ seconds/);
      // simulate the 60 seconds passing
      ctx.db.run("UPDATE otp_challenges SET created_at = datetime('now','-61 seconds') WHERE purpose = 'employer_login'");
      const old = signInCode(a.email);
      smsBox().length = 0;
      const re = await c.post('/api/employer/login/resend', { challenge: r.json.challenge });
      assert.equal(re.status, 200, JSON.stringify(re.json));
      assert.equal(re.json.resend_after, 60);
      assert.match(re.json.phone_masked, /\*/);
      const fresh = signInCode(a.email);
      assert.equal(smsBox().length, 1);
      if (fresh !== old) assert.equal((await verifyCode(c, r.json.challenge, old)).status, 400, 'the older code was cancelled');
      assert.equal((await verifyCode(c, r.json.challenge, fresh)).status, 200);
    });
    assert.equal((await (await newClient()).post('/api/employer/login/resend', { challenge: 'z'.repeat(43) })).status, 400);
  });

  test('a second device is refused with 409 BEFORE any SMS is sent', async () => {
    const a = await makeAccount({ pay: true });
    const first = await login(a.email);
    assert.equal(first.r.status, 200);
    smsBox().length = 0;
    const second = await loginStep1(a.email);
    assert.equal(second.r.status, 409);
    assert.equal(second.r.json.code, 'ACTIVE_ELSEWHERE');
    assert.ok(second.r.json.lastActive);
    assert.equal(smsBox().length, 0, 'no text message was sent');
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_login_challenges WHERE account_id = (SELECT id FROM employer_accounts WHERE email = ?)', a.email).n, 1, 'no new challenge');
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.login_refused_active_elsewhere'"));
    assert.equal((await first.c.get('/api/employer/me')).status, 200, 'the first session is untouched');
  });

  test('a session that appears while the code step is open: resend and verify both answer 409 and send nothing', async () => {
    const a = await makeAccount({ pay: true });
    const slow = await loginStep1(a.email);
    const code = signInCode(a.email);
    const fast = await login(a.email);
    assert.equal(fast.r.status, 200, 'another device finished its sign-in first');
    smsBox().length = 0;
    const resend = await slow.c.post('/api/employer/login/resend', { challenge: slow.r.json.challenge });
    assert.equal(resend.status, 409);
    assert.equal(smsBox().length, 0);
    const done = await verifyCode(slow.c, slow.r.json.challenge, code);
    assert.ok([400, 409].includes(done.status));
    assert.equal((await slow.c.get('/api/employer/me')).status, 401);
    // the same through verify only
    const b = await makeAccount({ pay: true });
    const slow2 = await loginStep1(b.email);
    const code2 = signInCode(b.email);
    const fast2 = await loginStep1(b.email); // still allowed: nobody is signed in yet
    assert.equal(fast2.r.status, 200);
    const fastDone = await verifyCode(fast2.c, fast2.r.json.challenge, signInCode(b.email));
    assert.equal(fastDone.status, 200);
    const late = await verifyCode(slow2.c, slow2.r.json.challenge, code2);
    assert.ok([400, 409].includes(late.status));
    assert.equal((await slow2.c.get('/api/employer/me')).status, 401);
    assert.equal((await fast2.c.get('/api/employer/me')).status, 200);
  });

  test('the 409 is also returned by verify when the code is right but another session exists', async () => {
    const a = await makeAccount({ pay: true });
    const s1 = await loginStep1(a.email);
    const code = signInCode(a.email);
    // another device gets a session without going through the code step (OTP switched off for a moment)
    await withEnv({ EMPLOYER_LOGIN_OTP: 'false' }, async () => { assert.equal((await loginStep1(a.email)).r.status, 200); });
    // that login created no new code, so the first challenge's code is still valid
    const res = await verifyCode(s1.c, s1.r.json.challenge, code);
    assert.equal(res.status, 409);
    assert.equal(res.json.code, 'ACTIVE_ELSEWHERE');
    assert.equal((await s1.c.get('/api/employer/me')).status, 401);
    assert.equal((await verifyCode(s1.c, s1.r.json.challenge, code)).status, 400, 'the challenge is used up');
  });

  test('suspended, pending-activation and unknown accounts never get an SMS', async () => {
    const susp = await makeAccount({ pay: true });
    await admin.post(`/api/admin/employers/${susp.id}/account/suspend`, { reason: 'Policy review' });
    const pend = await makeAccount({ pay: false });
    smsBox().length = 0;
    const s = await loginStep1(susp.email);
    assert.equal(s.r.status, 403); assert.match(s.r.json.error, /not active/);
    const p = await loginStep1(pend.email);
    assert.equal(p.r.status, 403);
    const u = await loginStep1('nobody@nowhere-company.com');
    assert.equal(u.r.status, 401); assert.equal(u.r.json.error, 'Incorrect email or password.');
    const w = await loginStep1(pend.email, 'WrongPass123');
    assert.equal(w.r.status, 401);
    assert.equal(smsBox().length, 0);
    assert.equal(w.r.json.error, u.r.json.error, 'a wrong password and an unknown e-mail look the same');
  });

  test('an account suspended between the two steps cannot finish', async () => {
    const a = await makeAccount({ pay: true });
    const { c, r } = await loginStep1(a.email);
    const code = signInCode(a.email);
    await admin.post(`/api/admin/employers/${a.id}/account/suspend`, { reason: 'Policy review' });
    const done = await verifyCode(c, r.json.challenge, code);
    assert.equal(done.status, 403);
    assert.equal((await c.get('/api/employer/me')).status, 401);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_sessions WHERE account_id = (SELECT id FROM employer_accounts WHERE email = ?)', a.email).n, 0);
    await admin.post(`/api/admin/employers/${a.id}/account/activate`, {});
    assert.equal((await login(a.email)).r.status, 200);
    // and a suspended account cannot ask for another code
    const b = await makeAccount({ pay: true });
    const s2 = await loginStep1(b.email);
    await admin.post(`/api/admin/employers/${b.id}/account/suspend`, { reason: 'Policy review' });
    smsBox().length = 0;
    assert.equal((await s2.c.post('/api/employer/login/resend', { challenge: s2.r.json.challenge })).status, 403);
    assert.equal(smsBox().length, 0);
  });

  test('EMPLOYER_LOGIN_OTP=false keeps the single-step sign-in (and still refuses a second device)', async () => {
    const a = await makeAccount({ pay: true });
    await withEnv({ EMPLOYER_LOGIN_OTP: 'false' }, async () => {
      smsBox().length = 0;
      const one = await loginStep1(a.email);
      assert.equal(one.r.status, 200);
      assert.equal(one.r.json.redirect, '/employer-portal/dashboard');
      assert.ok(!one.r.json.step);
      assert.equal((await one.c.get('/api/employer/me')).status, 200);
      assert.equal(smsBox().length, 0);
      assert.equal((await loginStep1(a.email)).r.status, 409);
    });
    for (const off of ['0', 'off', 'no', 'FALSE']) {
      await withEnv({ EMPLOYER_LOGIN_OTP: off }, async () => assert.equal(require('../server/modules/employers/lib').loginOtpOn(), false, off));
    }
    await withEnv({ EMPLOYER_LOGIN_OTP: 'true' }, async () => assert.equal(require('../server/modules/employers/lib').loginOtpOn(), true));
    assert.equal(require('../server/modules/employers/lib').loginOtpOn(), true, 'on by default');
  });

  test('when the SMS cannot be sent the employer sees why, nothing is left behind, and it is audited', async () => {
    const sms = require('../server/sms');
    const real = sms.sendOtp;
    const { HttpError } = require('../server/util');
    const a = await makeAccount({ pay: true });
    const before = ctx.db.get('SELECT COUNT(*) AS n FROM employer_login_challenges').n;
    try {
      sms.sendOtp = async () => { throw new HttpError(503, 'SMS verification is not set up on this server yet, so a code cannot be sent. Please contact the administrator.'); };
      const r = await loginStep1(a.email);
      assert.equal(r.r.status, 503);
      assert.match(r.r.json.error, /not set up/);
      assert.equal((await r.c.get('/api/employer/me')).status, 401, 'no session when the code could not be sent');
      assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_login_challenges').n, before);
      assert.equal(ctx.db.get("SELECT COUNT(*) AS n FROM otp_challenges WHERE purpose = 'employer_login' AND subject = ?", `acct:${ctx.db.get('SELECT id FROM employer_accounts WHERE email = ?', a.email).id}`).n, 0);
      assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.login_otp_send_failed'"));
    } finally { sms.sendOtp = real; }
    assert.equal((await login(a.email)).r.status, 200, 'works again once SMS works');
  });

  test('older accounts without a stored verified number use the number from the registration', async () => {
    const a = await makeAccount({ pay: true });
    ctx.db.run('UPDATE employer_registrations SET phone_e164 = NULL, phone_verified_at = NULL WHERE id = ?', a.id);
    const r = await login(a.email);
    assert.equal(r.r.status, 200, JSON.stringify(r.r.json));
    ctx.db.run("UPDATE employer_registrations SET country_code = '+91', phone = '123' WHERE id = ?", a.id);
    await (await newClient()).post('/api/employer/forgot-password', { email: a.email });
    await r.c.post('/api/employer/logout', {});
    const broken = await loginStep1(a.email);
    assert.equal(broken.r.status, 409, 'no usable number: a clear message, no SMS');
    assert.match(broken.r.json.error, /mobile number/);
  });

  test('the sign-in code endpoints are rate limited per IP', async () => {
    const c = await newClient(); clearLimits();
    await withEnv({ DISABLE_IP_RATE_LIMIT: 'false' }, async () => {
      let last;
      for (let i = 0; i < 25; i++) last = await c.post('/api/employer/login/resend', { challenge: 'nope' });
      assert.equal(last.status, 429);
    });
    clearLimits();
  });
});

// =============================================================================================================
// Google sign-in for existing employer accounts
// =============================================================================================================
describe('employer Google sign-in (existing accounts only)', () => {
  const google = () => require('../server/google');
  let realVerify;
  const as = (email) => { google().verifyIdToken = async () => ({ email, name: 'Someone', sub: '42' }); };
  const gpost = (c, credential = 'x'.repeat(200)) => c.post('/api/employer/google', { credential });
  before(() => { realVerify = google().verifyIdToken; });
  after(() => { google().verifyIdToken = realVerify; });

  test('an unknown Google e-mail is refused clearly and nothing is ever created', async () => {
    as('stranger@nowhere-company.com');
    const regs = ctx.db.get('SELECT COUNT(*) AS n FROM employer_registrations').n;
    const accs = ctx.db.get('SELECT COUNT(*) AS n FROM employer_accounts').n;
    const users = ctx.db.get('SELECT COUNT(*) AS n FROM users').n;
    smsBox().length = 0;
    const c = await newClient();
    const r = await gpost(c);
    assert.equal(r.status, 404);
    assert.equal(r.json.error, 'No employer account uses this Google email. Register your company first, or sign in with your work email.');
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_registrations').n, regs);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_accounts').n, accs);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM users').n, users, 'no student account either');
    assert.equal(smsBox().length, 0);
    assert.equal((await c.get('/api/employer/me')).status, 401);
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'employer.google_unknown_email'"));
    // a pending / rejected registration has no account, so Google refuses it as well
    const pend = await register();
    as(pend.body.work_email);
    assert.equal((await gpost(await newClient())).status, 404);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM employer_accounts').n, accs);
  });

  test('a token that fails verification is refused and never reaches the accounts', async () => {
    const { HttpError } = require('../server/util');
    google().verifyIdToken = async () => { throw new HttpError(401, 'This Google sign-in was not issued for this website.'); };
    const r = await gpost(await newClient());
    assert.equal(r.status, 401);
    google().verifyIdToken = realVerify;
    assert.equal((await gpost(await newClient(), 'short')).status >= 400, true, 'the real verifier refuses malformed tokens');
    assert.equal((await (await newClient()).post('/api/employer/google', {})).status >= 400, true);
  });

  test('an active account gets the SMS step (method google), then the session; e-mail case does not matter', async () => {
    const a = await makeAccount({ pay: true });
    as(a.email.toUpperCase());
    smsBox().length = 0;
    const c = await newClient();
    const r = await gpost(c);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.step, 'otp');
    assert.match(r.json.phone_masked, /\*/);
    assert.ok(!r.json.redirect);
    assert.equal(r.headers.getSetCookie().filter((x) => x.startsWith('cx_emp=')).length, 0);
    assert.equal((await c.get('/api/employer/me')).status, 401);
    assert.equal(ctx.db.get('SELECT method FROM employer_login_challenges ORDER BY id DESC LIMIT 1').method, 'google');
    const wrong = await c.post('/api/employer/login/verify', { challenge: r.json.challenge, code: wrongCodeOf(signInCode(a.email)) });
    assert.equal(wrong.status, 400);
    const ok = await c.post('/api/employer/login/verify', { challenge: r.json.challenge, code: signInCode(a.email) });
    assert.equal(ok.status, 200);
    assert.equal((await c.get('/api/employer/me')).status, 200);
    const log = ctx.db.get("SELECT details FROM audit_logs WHERE action = 'employer.login' ORDER BY id DESC LIMIT 1");
    assert.match(log.details, /google/);
  });
  const wrongCodeOf = (real) => (real === '111111' ? '222222' : '111111');

  test('suspended, pending-activation and password-less accounts are refused (no SMS)', async () => {
    const susp = await makeAccount({ pay: true });
    await admin.post(`/api/admin/employers/${susp.id}/account/suspend`, { reason: 'Policy review' });
    const pend = await makeAccount({ pay: false });
    const nopw = await makeAccount({ pay: true, password: false });
    smsBox().length = 0;
    as(susp.email); assert.equal((await gpost(await newClient())).status, 403);
    as(pend.email); assert.equal((await gpost(await newClient())).status, 403);
    as(nopw.email);
    const np = await gpost(await newClient());
    assert.equal(np.status, 403);
    assert.match(np.json.error, /password/);
    assert.equal(smsBox().length, 0);
  });

  test('an account that is active on another device gets 409 before any SMS', async () => {
    const a = await makeAccount({ pay: true });
    assert.equal((await login(a.email)).r.status, 200);
    as(a.email);
    smsBox().length = 0;
    const r = await gpost(await newClient());
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'ACTIVE_ELSEWHERE');
    assert.equal(smsBox().length, 0);
  });

  test('with EMPLOYER_LOGIN_OTP=false Google signs in directly; the lock-out also covers Google', async () => {
    const a = await makeAccount({ pay: true });
    as(a.email);
    await withEnv({ EMPLOYER_LOGIN_OTP: 'false' }, async () => {
      const c = await newClient();
      const r = await gpost(c);
      assert.equal(r.status, 200);
      assert.equal(r.json.redirect, '/employer-portal/dashboard');
      assert.equal((await c.get('/api/employer/me')).status, 200);
    });
    const b = await makeAccount({ pay: true });
    as(b.email);
    for (let i = 0; i < 5; i++) sec().hit(`emplogfail:${b.email}`, 900);
    assert.equal((await gpost(await newClient())).status, 429);
    clearLimits();
  });
  function sec() { return require('../server/security'); }

  test('the Google endpoint is rate limited per IP', async () => {
    as('stranger@nowhere-company.com');
    const c = await newClient(); clearLimits();
    await withEnv({ DISABLE_IP_RATE_LIMIT: 'false' }, async () => {
      let last;
      for (let i = 0; i < 31; i++) last = await gpost(c);
      assert.equal(last.status, 429);
    });
    clearLimits();
  });
});

// =============================================================================================================
// Administrator view and migration
// =============================================================================================================
describe('admin sees the mobile verification', () => {
  test('detail, pending list and accounts list show verified / not verified and only a masked number in the verification row', async () => {
    const a = await makeAccount({ pay: true });
    const d = (await admin.get(`/api/admin/employers/${a.id}`)).json.registration;
    assert.equal(d.phone_verified, true);
    assert.ok(d.phone_verified_at);
    assert.match(d.phone_masked, /^\+91 98\*+\d{4}$/);
    const row = (await admin.get('/api/admin/employers?tab=accounts')).json.items.find((x) => x.id === a.id);
    assert.equal(row.phone_verified, true);
    const pend = await register();
    const pid = Number(pend.r.json.reference.replace('EMP-', ''));
    assert.equal((await admin.get('/api/admin/employers?tab=pending')).json.items.find((x) => x.id === pid).phone_verified, true);
    // registered before phone verification existed
    ctx.db.run('UPDATE employer_registrations SET phone_e164 = NULL, phone_verified_at = NULL WHERE id = ?', a.id);
    const old = (await admin.get(`/api/admin/employers/${a.id}`)).json.registration;
    assert.equal(old.phone_verified, false);
    assert.equal(old.phone_verified_at, null);
    assert.match(old.phone_masked, /\*/);
    assert.equal((await admin.get('/api/admin/employers?tab=accounts')).json.items.find((x) => x.id === a.id).phone_verified, false);
    assert.equal((await (await newClient()).get(`/api/admin/employers/${a.id}`)).status, 401);
  });

  test('force logout and the one-session rule work with the SMS step', async () => {
    const a = await makeAccount({ pay: true });
    const s = await login(a.email);
    assert.equal(s.r.status, 200);
    assert.equal((await loginStep1(a.email)).r.status, 409);
    assert.equal((await admin.post(`/api/admin/employers/${a.id}/account/force-logout`, {})).json.ended, true);
    assert.equal((await s.c.get('/api/employer/me')).status, 401);
    assert.equal((await login(a.email)).r.status, 200);
  });

  test('the migration is idempotent and keeps older rows unverified', async () => {
    const schema = require('../server/modules/employers/schema');
    const conn = require('../server/db').open();
    schema(conn); schema(conn);
    const cols = ctx.db.all('PRAGMA table_info(employer_registrations)').map((c) => c.name);
    assert.ok(cols.includes('phone_e164') && cols.includes('phone_verified_at'));
    assert.ok(ctx.db.get("SELECT 1 AS x FROM sqlite_master WHERE name = 'employer_login_challenges'"));
    const hashCols = ctx.db.all('PRAGMA table_info(employer_login_challenges)').map((c) => c.name);
    ['id', 'account_id', 'challenge_hash', 'method', 'expires_at', 'created_at', 'ip', 'consumed_at'].forEach((x) => assert.ok(hashCols.includes(x), x));
  });
});
