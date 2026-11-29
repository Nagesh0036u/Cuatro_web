'use strict';
/** SMS service, one-time code rules, server secret and Google nonce protection. */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, Client } = require('./helpers');

let ctx;
before(async () => { ctx = await startServer(); });
after(async () => { await ctx.close(); });

describe('phone numbers', () => {
  test('are normalised to E.164 and invalid ones are refused', () => {
    const { toE164, mask } = require('../server/sms');
    assert.deepEqual(toE164('+91', '98765 43210'), { e164: '+919876543210', national: '9876543210', countryCode: '+91' });
    assert.equal(toE164('+91', '09876543210').e164, '+919876543210', 'leading 0 removed');
    assert.equal(toE164('+91', '+919876543210').e164, '+919876543210', 'pasted with the country code');
    for (const bad of ['12345', '5876543210', '98765abcde', '', '987654321012']) assert.ok(toE164('+91', bad).error, `refuse ${bad}`);
    assert.equal(toE164('+44', '7911 123456').e164, '+447911123456');
    assert.ok(toE164('+44', '123').error); assert.ok(toE164('91', '9876543210').error); assert.ok(toE164('', '9876543210').error);
    assert.equal(mask('+919876543210'), '+91 98****3210');
    assert.ok(!mask('+919876543210').includes('76543'), 'the middle digits are hidden');
    assert.equal(mask('garbage'), '');
    assert.equal(mask('+447911123456'), '+44 79****3456'); assert.equal(mask('+971501234567'), '+971 50***4567');
  });
});

describe('SMS providers send what each provider documents', () => {
  const sms = () => require('../server/sms');
  const realFetch = global.fetch; let calls;
  const fake = (status, body) => { calls = []; global.fetch = async (url, init) => { calls.push({ url: String(url), init }); return { ok: status < 300, status, json: async () => body }; }; };
  after(() => { global.fetch = realFetch; for (const k of ['SMS_PROVIDER', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'FAST2SMS_API_KEY', 'FAST2SMS_OTP_ID']) delete process.env[k]; process.env.MAIL_TRANSPORT = 'log'; });
  const useReal = () => { delete process.env.MAIL_TRANSPORT; };

  test('Twilio: form-encoded POST with basic auth', async () => {
    useReal(); Object.assign(process.env, { SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'ACtest123', TWILIO_AUTH_TOKEN: 'secrettoken', TWILIO_FROM: '+14155550100' });
    fake(201, { sid: 'SM1' });
    assert.equal((await sms().sendOtp({ to: '+919876543210', code: '482913' })).sent, true);
    const c = calls[0];
    assert.equal(c.url, 'https://api.twilio.com/2010-04-01/Accounts/ACtest123/Messages.json');
    assert.equal(c.init.method, 'POST');
    assert.equal(c.init.headers.Authorization, `Basic ${Buffer.from('ACtest123:secrettoken').toString('base64')}`);
    const form = new URLSearchParams(c.init.body);
    assert.equal(form.get('To'), '+919876543210'); assert.equal(form.get('From'), '+14155550100');
    assert.ok(form.get('Body').includes('482913') && /Do not share/.test(form.get('Body')));
  });

  test('Twilio: a Messaging Service SID is sent as MessagingServiceSid', async () => {
    useReal(); process.env.TWILIO_FROM = `MG${'a'.repeat(32)}`; fake(201, {});
    await sms().sendOtp({ to: '+919876543210', code: '111222' });
    const form = new URLSearchParams(calls[0].init.body);
    assert.equal(form.get('MessagingServiceSid'), `MG${'a'.repeat(32)}`); assert.equal(form.get('From'), null);
  });

  test('Fast2SMS: Smart OTP endpoint with our own code, Indian numbers only', async () => {
    useReal(); for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) delete process.env[k];
    Object.assign(process.env, { SMS_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'f2skey', FAST2SMS_OTP_ID: 'otp_abc' });
    fake(200, { return: true, message: 'OTP sent successfully' });
    await sms().sendOtp({ to: '+919876543210', code: '482913' });
    const c = calls[0];
    assert.equal(c.url, 'https://www.fast2sms.com/dev/otp/send'); assert.equal(c.init.headers.Authorization, 'f2skey');
    assert.deepEqual(JSON.parse(c.init.body), { mobile: '9876543210', otp_id: 'otp_abc', otp: '482913', otp_length: 6 });
    await assert.rejects(() => sms().sendOtp({ to: '+447911123456', code: '482913' }), (e) => e.status === 422 && /Indian/.test(e.message));
  });

  test('provider failures become a clear 502 and never leak provider details', async () => {
    useReal(); fake(400, { return: false, message: 'Invalid OTP ID' });
    await assert.rejects(() => sms().sendOtp({ to: '+919876543210', code: '123456' }), (e) => e.status === 502 && !/OTP ID|f2skey/.test(e.message));
  });

  test('with no provider: terminal-only outside production, refused in production, log mode records the code', async () => {
    useReal(); delete process.env.SMS_PROVIDER;
    assert.equal(sms().configured(), false); assert.equal(sms().available(), true);
    const r = await sms().sendOtp({ to: '+919876543210', code: '654321' });
    assert.equal(r.sent, false); assert.equal(sms().outbox.at(-1).code, '654321');
    const config = require('../server/config'); const was = config.isProd; config.isProd = true;
    await assert.rejects(() => sms().sendOtp({ to: '+919876543210', code: '654321' }), (e) => e.status === 503);
    config.isProd = was;
    await assert.rejects(() => sms().sendOtp({ to: '12345', code: '654321' }), (e) => e.status === 422);
  });
});

describe('one-time code rules', () => {
  const P = 'test_purpose';
  const otp = () => require('../server/otp');
  const clear = () => ctx.db.run("DELETE FROM otp_challenges WHERE purpose LIKE 'test_%'");
  const getRow = (s) => ctx.db.get('SELECT * FROM otp_challenges WHERE subject = ? ORDER BY id DESC', s);

  test('a code is 6 digits, stored only as a keyed hash, and verifies once into a single-use proof', () => {
    clear(); const s = '+910000000001';
    const { code, id } = otp().issue({ purpose: P, subject: s });
    assert.match(code, /^\d{6}$/);
    const row = getRow(s);
    assert.ok(!JSON.stringify(row).includes(code), 'the code is not stored in the database');
    assert.match(row.code_hash, /^[0-9a-f]{64}$/);
    const { createHash } = require('crypto');
    assert.notEqual(row.code_hash, createHash('sha256').update(`${P}|${s}|${code}`).digest('hex'), 'not a plain hash that could be reversed offline');
    const { proof } = otp().verify({ purpose: P, subject: s, code });
    assert.ok(proof.length >= 40); assert.ok(!JSON.stringify(getRow(s)).includes(proof), 'the proof is stored hashed');
    assert.equal(otp().checkProof({ purpose: P, subject: s, proof }), true);
    assert.equal(otp().consumeProof({ purpose: P, subject: '+910000000002', proof }), false, 'a proof only works for its own number');
    assert.equal(otp().consumeProof({ purpose: 'test_other', subject: s, proof }), false, 'and its own purpose');
    assert.equal(otp().consumeProof({ purpose: P, subject: s, proof }), true);
    assert.equal(otp().consumeProof({ purpose: P, subject: s, proof }), false, 'a proof works only once');
    assert.throws(() => otp().verify({ purpose: P, subject: s, code }), (e) => e.status === 400, 'a used code cannot be used again');
    assert.ok(id > 0);
  });

  test('wrong codes lock the code after 5 tries, even if the right code is then entered', () => {
    clear(); const s = '+910000000003';
    const { code } = otp().issue({ purpose: P, subject: s });
    const wrong = code === '111111' ? '222222' : '111111';
    for (let i = 1; i <= 5; i++) assert.throws(() => otp().verify({ purpose: P, subject: s, code: wrong }), (e) => e.status === 400 && (i < 5 ? /tr(y|ies) left/.test(e.message) : /request a new code/.test(e.message)));
    assert.throws(() => otp().verify({ purpose: P, subject: s, code }), (e) => e.status === 429, 'locked');
  });

  test('bad input, expired codes and unknown numbers are refused', () => {
    clear(); const s = '+910000000004';
    assert.throws(() => otp().verify({ purpose: P, subject: s, code: '123456' }), (e) => e.status === 400, 'nothing requested yet');
    const { code } = otp().issue({ purpose: P, subject: s });
    for (const bad of ['', 'abc123', '12345', '1234567', undefined]) assert.throws(() => otp().verify({ purpose: P, subject: s, code: bad }), (e) => e.status === 422);
    ctx.db.run("UPDATE otp_challenges SET expires_at = datetime('now','-1 minute') WHERE subject = ?", s);
    assert.throws(() => otp().verify({ purpose: P, subject: s, code }), (e) => /expired/.test(e.message));
  });

  test('requests are limited: 60 s between codes, 5 per hour, and a new code cancels the old one', () => {
    clear(); const s = '+910000000005';
    const first = otp().issue({ purpose: P, subject: s });
    assert.throws(() => otp().issue({ purpose: P, subject: s }), (e) => e.status === 429 && /wait/.test(e.message));
    const age = () => ctx.db.run("UPDATE otp_challenges SET created_at = datetime(created_at, '-2 minutes') WHERE subject = ?", s);
    age(); const second = otp().issue({ purpose: P, subject: s });
    assert.throws(() => otp().verify({ purpose: P, subject: s, code: first.code === second.code ? '000000' : first.code }), (e) => e.status === 400, 'the older code no longer works');
    assert.ok(otp().verify({ purpose: P, subject: s, code: second.code }).proof);
    clear(); let sent = 0;
    for (let i = 0; i < 8; i++) { try { otp().issue({ purpose: P, subject: s }); sent++; } catch (e) { if (!/hour/.test(e.message)) { age(); try { otp().issue({ purpose: P, subject: s }); sent++; } catch (e2) { assert.match(e2.message, /hour/); break; } } else break; } age(); }
    assert.equal(sent, 5, 'at most 5 codes per hour');
  });

  test('a failed send gives the allowance back', () => {
    clear(); const s = '+910000000006';
    const { id } = otp().issue({ purpose: P, subject: s }); otp().cancel(id);
    assert.ok(otp().issue({ purpose: P, subject: s }).code, 'can ask again straight away');
  });
});

describe('server secret', () => {
  test('is created next to the database, is private to the server and is not the database', () => {
    const secrets = require('../server/secrets');
    const a = secrets.hmac('x', 'value'); assert.equal(a, secrets.hmac('x', 'value')); assert.notEqual(a, secrets.hmac('y', 'value'));
    const file = path.join(path.dirname(process.env.DATABASE_PATH), 'app-secret');
    assert.ok(fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim().length >= 32);
    assert.ok(!fs.readFileSync(process.env.DATABASE_PATH).includes(fs.readFileSync(file, 'utf8').trim()), 'the secret is not inside the database file');
    assert.ok(!/app-secret|\.env/.test(fs.readFileSync(path.join(__dirname, '..', 'server', 'app.js'), 'utf8').replace(/\.env/g, '')), 'not served as a static file');
  });
});

describe('Google replay protection (nonce)', () => {
  const google = () => require('../server/google');
  const realFetch = global.fetch;
  const jwt = (payload) => `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${'s'.repeat(200)}`;
  const claimsFor = (extra = {}) => ({ aud: 'cid-123.apps.googleusercontent.com', iss: 'https://accounts.google.com', exp: String(Math.floor(Date.now() / 1000) + 600), email: 'nonce.person@test.local', email_verified: 'true', name: 'Nonce Person', sub: '42', ...extra });
  after(() => { global.fetch = realFetch; delete process.env.GOOGLE_CLIENT_ID; });

  async function setup() {
    process.env.GOOGLE_CLIENT_ID = 'cid-123.apps.googleusercontent.com';
    const c = new Client(ctx.base); await c.init();
    const cfg = (await c.get('/api/auth/google-config')).json;
    return { c, cfg };
  }
  const tokeninfo = (claims) => { global.fetch = async (url, init) => (String(url).startsWith('https://oauth2.googleapis.com/tokeninfo') ? { ok: true, status: 200, json: async () => claims } : realFetch(url, init)); };

  test('the page receives a fresh nonce, and a token carrying it signs in exactly once', async () => {
    const { c, cfg } = await setup();
    assert.equal(cfg.enabled, true); assert.ok(cfg.nonce && cfg.nonce.length >= 20);
    const token = jwt({ nonce: cfg.nonce });
    tokeninfo(claimsFor({ nonce: cfg.nonce }));
    const ok = await c.post('/api/auth/google', { credential: token });
    assert.equal(ok.status, 200, JSON.stringify(ok.json)); assert.equal(ok.json.isNew, true);
    c.csrf = ok.json.csrfToken;
    const again = new Client(ctx.base); await again.init();
    const replay = await again.post('/api/auth/google', { credential: token });
    assert.equal(replay.status, 401, 'the same token cannot be replayed (other browser, nonce already used)');
    ctx.db.run("DELETE FROM users WHERE email = 'nonce.person@test.local'");
  });

  test('tokens without a nonce, with a nonce from another browser, or an invented nonce are refused', async () => {
    const { c, cfg } = await setup();
    tokeninfo(claimsFor({}));
    assert.equal((await c.post('/api/auth/google', { credential: jwt({}) })).status, 401, 'no nonce');
    const other = new Client(ctx.base); await other.init(); const otherCfg = (await other.get('/api/auth/google-config')).json;
    tokeninfo(claimsFor({ nonce: otherCfg.nonce }));
    assert.equal((await c.post('/api/auth/google', { credential: jwt({ nonce: otherCfg.nonce }) })).status, 401, "another browser's nonce");
    tokeninfo(claimsFor({ nonce: 'invented-nonce-value-1234567890' }));
    assert.equal((await c.post('/api/auth/google', { credential: jwt({ nonce: 'invented-nonce-value-1234567890' }) })).status, 401, 'invented nonce');
    ctx.db.run("UPDATE google_nonces SET expires_at = datetime('now','-1 minute')");
    tokeninfo(claimsFor({ nonce: cfg.nonce }));
    assert.equal((await c.post('/api/auth/google', { credential: jwt({ nonce: cfg.nonce }) })).status, 401, 'expired nonce');
    assert.equal(ctx.db.get("SELECT COUNT(*) AS n FROM users WHERE email = 'nonce.person@test.local'").n, 0, 'no account was created by any refused attempt');
  });

  test('wrong audience, unverified email and wrong issuer are refused', async () => {
    for (const bad of [{ aud: 'someone-elses-app' }, { email_verified: 'false' }, { iss: 'https://evil.example' }, { exp: String(Math.floor(Date.now() / 1000) - 10) }]) {
      const { c, cfg } = await setup(); tokeninfo(claimsFor({ nonce: cfg.nonce, ...bad }));
      assert.equal((await c.post('/api/auth/google', { credential: jwt({ nonce: cfg.nonce }) })).status, 401, JSON.stringify(bad));
    }
  });
});

describe('password rules', () => {
  const { validatePassword } = require('../server/security');
  test('common, repetitive and personal passwords are refused; good ones are accepted', () => {
    for (const bad of ['Password123', 'password1', 'Welcome@123', 'Qwerty123', 'Admin@123', 'aaaa1111', 'short1', '12345678', 'onlyletters', 'x'.repeat(130) + '1']) assert.ok(validatePassword(bad), `refuse ${bad.slice(0, 20)}`);
    assert.match(validatePassword('priyasharma2026', { email: 'priyasharma@gmail.com' }), /email name/);
    assert.equal(validatePassword('Tulip-Garden-47', { email: 'priyasharma@gmail.com' }), null);
    assert.equal(validatePassword('Student123'), null);
    assert.ok(validatePassword('Tulip47', { admin: true }), 'administrators need 10 characters');
    assert.equal(validatePassword('Tulip-Garden-47', { admin: true }), null);
  });
  test('registration enforces them on the server', async () => {
    const { Client } = require('./helpers');
    const sendCode = async (email) => { const c = new Client(ctx.base); await c.init(); await c.post('/api/auth/student/register/send-code', { email }); return c; };
    const c = await sendCode('rules.person@test.local');
    const body = { full_name: 'Rules Person', email: 'rules.person@test.local', contact_number: '9876543210', graduation_year: 2025, verify_token: 'x'.repeat(40) };
    for (const pw of ['Password123', 'rules.person123']) {
      const r = await c.post('/api/auth/student/register', { ...body, password: pw, confirm_password: pw });
      assert.equal(r.status, 422, pw); assert.ok(r.json.fields.password, pw);
    }
  });
});
