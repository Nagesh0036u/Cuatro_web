'use strict';
/** Employer module: registration, admin approval, payment, invitation accounts, single-session sign-in, dashboard gating. */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, Client } = require('./helpers');

let ctx; let admin;
const ADMIN = { email: 'emp-admin@test.local', password: 'AdminPass123!' };
const PASSWORD = 'Employer2026';
let seq = 0;
// loaded lazily: requiring server modules before startServer() would bind config to the real database
const mailbox = () => require('../server/mailer').outbox;
const sha = (v) => require('../server/security').sha256(v);
async function newClient() { const c = new Client(ctx.base); await c.init(); return c; }
const lastMail = (to, subjectPart) => [...mailbox()].reverse().find((m) => m.to === to && (!subjectPart || m.subject.includes(subjectPart)));
const tokenFrom = (mail) => /token=([\w-]+)/.exec(mail.text)[1];
const payload = (over = {}) => {
  const n = ++seq;
  return {
    work_email: `hr@company${n}.com`, company_name: `Company ${n} Pvt Ltd`, website: `https://www.company${n}.com`,
    industry: 'IT Services & Consulting', company_size: '51-200', city: 'Bangalore', recruiter_name: 'Priya Sharma',
    designation: 'HR Manager', country_code: '+91', phone: '9876543210', consent: true, ...over
  };
};
async function register(over) {
  const c = await newClient();
  const body = payload(over);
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
const login = async (email, password = PASSWORD, c) => { const cl = c || await newClient(); const r = await cl.post('/api/employer/login', { email, password }); return { c: cl, r }; };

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
    const ok = await c.post('/api/employer/register', payload({ designation: 'Other', designation_other: 'Talent Lead' }));
    assert.equal(ok.status, 201);
    const row = ctx.db.get('SELECT designation, designation_other FROM employer_registrations ORDER BY id DESC LIMIT 1');
    assert.deepEqual({ ...row }, { designation: 'Other', designation_other: 'Talent Lead' });
    const founder = await c.post('/api/employer/register', payload({ designation: 'Founder', designation_other: 'ignored' }));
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
    assert.equal((await c.post('/api/employer/register', { ...first.body })).status, 201, 'a rejected registration does not block a new one');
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
    const res = await fetch(`${ctx.base}/api/employer/login`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: c.cookie, 'x-csrf-token': c.csrf }, body: JSON.stringify({ email: a.email, password: PASSWORD }) });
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
    const ua = await fetch(`${ctx.base}/api/employer/login`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: browser.cookie, 'x-csrf-token': browser.csrf, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36 Edg/120' }, body: JSON.stringify({ email: a.email, password: PASSWORD }) });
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
