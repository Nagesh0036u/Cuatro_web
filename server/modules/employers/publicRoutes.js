'use strict';
/** Employer-facing API, mounted at /api/employer. */
const express = require('express');
const db = require('../../db');
const sec = require('../../security');
const opts = require('../../profileOptions');
const { COMPANY_SIZES } = require('../../companyData');
const { Validator, wrap, HttpError } = require('../../util');
const sms = require('../../sms');
const otp = require('../../otp');
const google = require('../../google');
const secrets = require('../../secrets');
const L = require('./lib');

const router = express.Router();
const GENERIC_LOGIN_ERROR = 'Incorrect email or password.';
/** The shared error handler hides the text of every 5xx answer. The SMS messages are written for people (not set up / could not be sent), so they are sent as they are. */
const smsError = (res, err) => {
  if (!(err instanceof HttpError) || err.status < 500) return false;
  res.status(err.status).json({ error: err.message, code: 'SMS_UNAVAILABLE' });
  return true;
};
const PHONE_PURPOSE = 'employer_register_phone';
const LOGIN_PURPOSE = 'employer_login';
const PHONE_IN_USE = 'This mobile number is already used by another employer registration. Use a different number, or contact us if you think this is a mistake.';
const ipLimitsOff = () => process.env.DISABLE_IP_RATE_LIMIT === 'true' && process.env.NODE_ENV !== 'production';

// ---------------------------------------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------------------------------------
/** Returns { url, domain } or { error }. Accepts a bare domain (https is assumed) but never another scheme. */
function parseWebsite(raw) {
  let s = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!s) return { error: 'Official website URL is required.' };
  if (s.length > 255) return { error: 'Official website URL is too long.' };
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:\/\//i.test(s)) return { error: 'Enter a website address starting with http:// or https://.' };
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch (_) { return { error: 'Enter a valid website address, for example https://www.yourcompany.com.' }; }
  const host = u.hostname.toLowerCase();
  const valid = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host) && /\.[a-z]{2,}$/.test(host) && !/^\d+(\.\d+){3}$/.test(host);
  if (u.username || u.password || !valid) return { error: 'Enter a valid website address, for example https://www.yourcompany.com.' };
  const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
  return { url: `${u.protocol}//${host}${path}`, domain: L.stripWww(host) };
}
const domainsRelated = (a, b) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

router.get('/meta', (_req, res) => {
  res.json({
    industries: opts.INDUSTRIES, sizes: COMPANY_SIZES, cities: opts.ALL_CITIES, countryCodes: opts.COUNTRY_CODES,
    designations: L.DESIGNATIONS, blockedDomains: L.FREE_EMAIL_DOMAINS
  });
});

/** Is this number on a registration that is still open (Pending or Approved)? Older rows have no phone_e164, so they are compared by parts. */
const phoneInUse = (e164, countryCode, national) => !!db.get(
  "SELECT 1 AS x FROM employer_registrations WHERE status <> 'Rejected' AND (phone_e164 = ? OR (phone_e164 IS NULL AND country_code = ? AND phone = ?))", e164, countryCode, national);

/** Validates { country_code, phone } of a request body and returns the normalised number, or throws a 422 with a field error. */
function readPhone(body) {
  const v = new Validator(body)
    .oneOf('country_code', 'Country code', opts.COUNTRY_CODES.map((x) => x.code))
    .str('phone', 'Mobile number', { max: 20 });
  const extra = {};
  let p = {};
  if (!v.errors.phone && !v.errors.country_code) { p = sms.toE164(v.values.country_code, v.values.phone); if (p.error) extra.phone = p.error; }
  v.done(extra);
  return p;
}

router.post('/register/send-otp', sec.rateLimit('emp-reg-otp', 10, 3600), wrap(async (req, res) => {
  const p = readPhone(req.body);
  if (phoneInUse(p.e164, p.countryCode, p.national)) {
    sec.audit(req, 'employer.phone_otp_refused_in_use', 'employer_registration', null, { phone: sms.mask(p.e164) });
    throw new HttpError(409, PHONE_IN_USE, { phone: PHONE_IN_USE });
  }
  const pol = L.otpPolicy('register');
  const issued = otp.issue({ purpose: PHONE_PURPOSE, subject: p.e164, ip: req.ip, cooldownSec: pol.cooldownSec, maxPerHour: pol.maxPerHour });
  try {
    await sms.sendOtp({ to: p.e164, code: issued.code, purpose: 'verification', minutes: 10 });
  } catch (err) {
    otp.cancel(issued.id);
    sec.audit(req, 'employer.phone_otp_send_failed', 'employer_registration', null, { phone: sms.mask(p.e164), status: err.status || 500 });
    if (smsError(res, err)) return;
    throw err;
  }
  sec.audit(req, 'employer.phone_otp_sent', 'employer_registration', null, { phone: sms.mask(p.e164) });
  res.json({ ok: true, phone_masked: sms.mask(p.e164), expires_in: 600, resend_after: pol.cooldownSec, message: `Code sent to ${sms.mask(p.e164)}.${L.devSmsNote()}` });
}));

router.post('/register/verify-otp', sec.rateLimit('emp-reg-otp-verify', 40, 3600), wrap(async (req, res) => {
  const p = readPhone(req.body);
  let r;
  try {
    r = otp.verify({ purpose: PHONE_PURPOSE, subject: p.e164, code: req.body && req.body.code });
  } catch (err) {
    if (err instanceof HttpError && err.status !== 422) sec.audit(req, 'employer.phone_otp_wrong', 'employer_registration', null, { phone: sms.mask(p.e164), status: err.status });
    throw err;
  }
  sec.audit(req, 'employer.phone_verified', 'employer_registration', null, { phone: sms.mask(p.e164) });
  res.json({ ok: true, proof: r.proof, phone_masked: sms.mask(p.e164) });
}));

router.post('/register', sec.rateLimit('emp-register', 8, 3600), wrap(async (req, res) => {
  const b = req.body || {};
  const val = new Validator(b)
    .email('work_email', 'Official work email')
    .str('company_name', 'Company name', { min: 2, max: 150 })
    .oneOf('industry', 'Industry', opts.INDUSTRIES)
    .oneOf('company_size', 'Company size', COMPANY_SIZES)
    .oneOf('city', 'City / Headquarters', opts.ALL_CITIES)
    .str('recruiter_name', 'Recruiter full name', { min: 2, max: 100 })
    .oneOf('designation', 'Designation', L.DESIGNATIONS)
    .str('designation_other', 'Designation', { max: 60, required: false })
    .oneOf('country_code', 'Country code', opts.COUNTRY_CODES.map((x) => x.code))
    .str('phone', 'Direct phone number', { max: 20 })
    .bool('consent');
  const extra = {};
  const site = parseWebsite(b.website);
  if (site.error) extra.website = site.error;
  const emailDomain = val.values.work_email && !val.errors.work_email ? val.values.work_email.split('@')[1] : '';
  if (emailDomain && L.isFreeEmailDomain(emailDomain)) extra.work_email = 'Please use your official company email address. Personal or free email providers (such as Gmail or Yahoo) are not accepted.';
  if (val.values.designation === 'Other' && !val.values.designation_other) extra.designation_other = 'Please tell us your designation.';
  if (val.values.designation && val.values.designation !== 'Other') val.values.designation_other = '';
  let e164 = '';
  if (!val.errors.phone && !val.errors.country_code && val.values.phone) {
    const p = sms.toE164(val.values.country_code, val.values.phone);
    if (p.error) extra.phone = p.error;
    else { val.values.phone = p.national; e164 = p.e164; }
  }
  if (!val.values.consent) extra.consent = 'Please confirm that you agree before submitting.';
  const d = val.done(extra);
  const companyKey = d.company_name.toLowerCase().replace(/\s+/g, ' ');
  const dupEmail = db.get("SELECT 1 AS x FROM employer_registrations WHERE work_email = ? AND status <> 'Rejected'", d.work_email);
  if (dupEmail) throw new HttpError(409, 'A registration with this work email already exists. Our team reviews every registration, so there is no need to register again.', { work_email: 'This work email is already registered.' });
  const dupCo = db.get("SELECT 1 AS x FROM employer_registrations WHERE company_key = ? AND website_domain = ? AND status <> 'Rejected'", companyKey, site.domain);
  if (dupCo) throw new HttpError(409, 'This company is already registered with the same website. Our team will contact the existing recruiter if needed.', { company_name: 'This company and website are already registered.' });
  if (phoneInUse(e164, d.country_code, d.phone)) throw new HttpError(409, PHONE_IN_USE, { phone: PHONE_IN_USE });
  // the mobile number must have been verified with an SMS code (the proof is bound to this exact number)
  const proof = typeof b.phone_proof === 'string' ? b.phone_proof : '';
  if (!otp.checkProof({ purpose: PHONE_PURPOSE, subject: e164, proof })) {
    sec.audit(req, 'employer.register_refused_unverified_phone', 'employer_registration', null, { phone: sms.mask(e164) });
    throw new HttpError(422, 'Please verify your mobile number with the code we text you before submitting.', { phone: 'Verify your mobile number with the code we text you.' });
  }
  const mismatch = !domainsRelated(emailDomain, site.domain);
  let reg;
  try {
    reg = db.transaction(() => {
      const r = db.run(
        `INSERT INTO employer_registrations (work_email, company_name, company_key, website, website_domain, industry, company_size, city, recruiter_name,
          designation, designation_other, country_code, phone, phone_e164, phone_verified_at, domain_mismatch, ip) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        d.work_email, d.company_name, companyKey, site.url, site.domain, d.industry, d.company_size, d.city, d.recruiter_name,
        d.designation, d.designation_other || null, d.country_code, d.phone, e164, L.nowSql(), mismatch ? 1 : 0, req.ip);
      const id = Number(r.lastInsertRowid);
      // used up only now: if anything above or below fails, the transaction rolls back and the verification is kept
      if (!otp.consumeProof({ purpose: PHONE_PURPOSE, subject: e164, proof })) throw new HttpError(422, 'Your mobile verification has expired or was already used. Please verify the number again.', { phone: 'Verify your mobile number again.' });
      db.run('INSERT INTO employer_payments (registration_id) VALUES (?)', id);
      db.run("INSERT INTO employer_approval_history (registration_id, action, from_status, to_status, note) VALUES (?,?,?,?,?)",
        id, 'Registered', null, 'Pending', 'Submitted by the employer.');
      return db.get('SELECT * FROM employer_registrations WHERE id = ?', id);
    });
  } catch (e) {
    if (/phone_e164/i.test(e.message)) throw new HttpError(409, PHONE_IN_USE, { phone: PHONE_IN_USE });
    if (/UNIQUE/i.test(e.message)) throw new HttpError(409, 'This registration already exists.', { work_email: 'This work email or company is already registered.' });
    throw e;
  }
  sec.audit(req, 'employer.register', 'employer_registration', reg.id, { company: reg.company_name, domain_mismatch: mismatch });
  const m1 = L.mails.received(reg);
  const m2 = L.mails.hr(reg, mismatch);
  await L.mail(reg.work_email, m1.subject, m1.text);
  L.notifyHr(m2.subject, m2.text);
  res.status(201).json({
    ok: true, status: 'Pending', reference: L.refCode(reg.id), email: reg.work_email,
    warnings: mismatch ? ['The email domain does not match your website domain. This is not a problem, but our team may ask you for extra verification.'] : [],
    message: 'Registration received. It is pending review by our team.'
  });
}));

// ---------------------------------------------------------------------------------------------------------
// Sign-in / sign-out
// ---------------------------------------------------------------------------------------------------------
const loginBuckets = (req, email) => ({ email: `emplogfail:${email}`, ip: `emplogfail-ip:${req.ip}` });
const lockedOut = (req, email) => {
  const bucket = loginBuckets(req, email);
  return sec.peek(bucket.email, 900) >= L.LOGIN_FAIL_EMAIL_MAX || (!ipLimitsOff() && sec.peek(bucket.ip, 900) >= L.LOGIN_FAIL_IP_MAX);
};
const failHit = (req, email) => { const bucket = loginBuckets(req, email); sec.hit(bucket.email, 900); sec.hit(bucket.ip, 900); };
const tooMany = (res) => { res.set('Retry-After', '900'); return new HttpError(429, 'Too many failed attempts. Please wait 15 minutes, or reset your password.'); };
const NOT_ACTIVE = 'This account is not active. Please contact Cuatro Tech Solutions for help.';
const challengeHash = (raw) => secrets.hmac('emp-login-challenge', String(raw));
const CHALLENGE_GONE = 'This sign-in has expired. Please sign in again.';

/** The 409 answer used by every sign-in path when the account already has a live session. */
function activeElsewhere(req, res, acc, live) {
  sec.audit(req, 'employer.login_refused_active_elsewhere', 'employer_account', acc.id);
  return res.status(409).json({
    error: 'This account is currently signed in on another device. Sign out there first, or try again once that session has expired.',
    code: 'ACTIVE_ELSEWHERE', lastActive: L.iso(live.last_seen), idleMinutes: L.idleMinutes()
  });
}

/** Creates the session and answers { ok, redirect }. Returns false (after answering 409) when the account is active elsewhere. */
function finishLogin(req, res, acc, method) {
  const started = L.startSession(req, acc.id);
  if (started.conflict) { activeElsewhere(req, res, acc, started.conflict); return false; }
  db.run("UPDATE employer_accounts SET last_login_at = datetime('now') WHERE id = ?", acc.id);
  L.purgeExpired();
  L.setCookie(res, started.token);
  sec.audit(req, 'employer.login', 'employer_account', acc.id, { method });
  res.json({ ok: true, redirect: '/employer-portal/dashboard' });
  return true;
}

/**
 * Step 1 succeeded (password or Google). Active-only and one-session checks first, then either the SMS step or the session.
 * No SMS is ever sent for an account that is not Active or that is already signed in on another device.
 */
async function afterFirstFactor(req, res, acc, method) {
  if (acc.status !== 'Active') {
    sec.audit(req, 'employer.login_blocked', 'employer_account', acc.id, { status: acc.status, method });
    throw new HttpError(403, NOT_ACTIVE);
  }
  const live = L.liveSession(acc.id);
  if (live) return activeElsewhere(req, res, acc, live);
  if (!L.loginOtpOn()) { finishLogin(req, res, acc, method); return undefined; }
  const reg = db.get('SELECT * FROM employer_registrations WHERE id = ?', acc.registration_id);
  const phone = L.regPhone(reg);
  if (!phone) {
    sec.audit(req, 'employer.login_otp_no_phone', 'employer_account', acc.id);
    throw new HttpError(409, 'No valid mobile number is on file for this account, so the sign-in code cannot be sent. Please contact Cuatro Tech Solutions.');
  }
  const pol = L.otpPolicy('login');
  const issued = otp.issue({ purpose: LOGIN_PURPOSE, subject: `acct:${acc.id}`, ip: req.ip, cooldownSec: pol.cooldownSec, maxPerHour: pol.maxPerHour });
  try {
    await sms.sendOtp({ to: phone, code: issued.code, purpose: 'sign-in', minutes: 10 });
  } catch (err) {
    otp.cancel(issued.id);
    sec.audit(req, 'employer.login_otp_send_failed', 'employer_account', acc.id, { status: err.status || 500 });
    if (smsError(res, err)) return undefined;
    throw err;
  }
  const raw = sec.randomToken(32);
  db.run('INSERT INTO employer_login_challenges (account_id, challenge_hash, method, expires_at, ip) VALUES (?,?,?,?,?)',
    acc.id, challengeHash(raw), method, L.inSql(L.CHALLENGE_MINUTES * 60000), req.ip || null);
  sec.audit(req, 'employer.login_otp_sent', 'employer_account', acc.id, { method, phone: sms.mask(phone) });
  res.json({ ok: true, step: 'otp', challenge: raw, phone_masked: sms.mask(phone), expires_in: L.CHALLENGE_MINUTES * 60, resend_after: pol.cooldownSec, message: `Code sent to ${sms.mask(phone)}.${L.devSmsNote()}` });
  return undefined;
}

router.post('/login', sec.rateLimit('emp-login', 40, 900), wrap(async (req, res) => {
  const v = new Validator(req.body).email('email').str('password', 'Password', { max: 128 });
  let d;
  try { d = v.done(); } catch (_) { throw new HttpError(401, GENERIC_LOGIN_ERROR); } // no field hints on a login form
  if (lockedOut(req, d.email)) throw tooMany(res);
  const acc = db.get('SELECT * FROM employer_accounts WHERE email = ?', d.email);
  const ok = await sec.verifyPassword(d.password, acc && acc.password_hash ? acc.password_hash : sec.DUMMY_HASH);
  if (!acc || !acc.password_hash || !ok) { failHit(req, d.email); throw new HttpError(401, GENERIC_LOGIN_ERROR); }
  // correct password from here on, so it is safe to explain the state of the account
  await afterFirstFactor(req, res, acc, 'password');
}));

/** Existing employer accounts only: Google proves the e-mail address, the account must already exist, be Active and have a password. */
router.post('/google', sec.rateLimit('emp-google', 30, 900), wrap(async (req, res) => {
  const credential = req.body && req.body.credential;
  const claims = await google.verifyIdToken(credential, req);
  const email = String(claims.email || '').trim().toLowerCase();
  if (lockedOut(req, email)) throw tooMany(res);
  const acc = db.get('SELECT * FROM employer_accounts WHERE email = ?', email);
  if (!acc) {
    sec.audit(req, 'employer.google_unknown_email', 'employer_account', null, { email: L.maskEmail(email) });
    throw new HttpError(404, 'No employer account uses this Google email. Register your company first, or sign in with your work email.');
  }
  if (!acc.password_hash) {
    sec.audit(req, 'employer.google_no_password', 'employer_account', acc.id);
    throw new HttpError(403, 'This employer account is not ready yet. Open the invitation email and choose a password first.');
  }
  await afterFirstFactor(req, res, acc, 'google');
}));

/** Loads a live challenge (exists, not consumed, not expired, not burnt) with its account, or throws the generic "expired" error. */
function loadChallenge(raw) {
  const gone = () => new HttpError(400, CHALLENGE_GONE, { code: 'CHALLENGE_EXPIRED' });
  if (typeof raw !== 'string' || raw.length < 20 || raw.length > 200) throw gone();
  const row = db.get('SELECT * FROM employer_login_challenges WHERE challenge_hash = ?', challengeHash(raw));
  if (!row || row.consumed_at || row.expires_at <= L.nowSql() || row.attempts >= L.CHALLENGE_MAX_ATTEMPTS) throw gone();
  const acc = db.get('SELECT * FROM employer_accounts WHERE id = ?', row.account_id);
  if (!acc) throw gone();
  return { row, acc };
}
const burn = (id) => db.run("UPDATE employer_login_challenges SET consumed_at = datetime('now') WHERE id = ? AND consumed_at IS NULL", id);

router.post('/login/resend', sec.rateLimit('emp-login-resend', 20, 900), wrap(async (req, res) => {
  const { row, acc } = loadChallenge(req.body && req.body.challenge);
  if (lockedOut(req, acc.email)) throw tooMany(res);
  if (acc.status !== 'Active') { burn(row.id); throw new HttpError(403, NOT_ACTIVE); }
  const live = L.liveSession(acc.id);
  if (live) { burn(row.id); return activeElsewhere(req, res, acc, live); }
  const phone = L.regPhone(db.get('SELECT * FROM employer_registrations WHERE id = ?', acc.registration_id));
  if (!phone) throw new HttpError(409, 'No valid mobile number is on file for this account. Please contact Cuatro Tech Solutions.');
  const pol = L.otpPolicy('login');
  const issued = otp.issue({ purpose: LOGIN_PURPOSE, subject: `acct:${acc.id}`, ip: req.ip, cooldownSec: pol.cooldownSec, maxPerHour: pol.maxPerHour });
  try {
    await sms.sendOtp({ to: phone, code: issued.code, purpose: 'sign-in', minutes: 10 });
  } catch (err) {
    otp.cancel(issued.id);
    sec.audit(req, 'employer.login_otp_send_failed', 'employer_account', acc.id, { status: err.status || 500, resend: true });
    if (smsError(res, err)) return undefined;
    throw err;
  }
  db.run('UPDATE employer_login_challenges SET expires_at = ? WHERE id = ?', L.inSql(L.CHALLENGE_MINUTES * 60000), row.id);
  sec.audit(req, 'employer.login_otp_resent', 'employer_account', acc.id, { phone: sms.mask(phone) });
  res.json({ ok: true, phone_masked: sms.mask(phone), expires_in: L.CHALLENGE_MINUTES * 60, resend_after: pol.cooldownSec, message: `Code sent to ${sms.mask(phone)}.${L.devSmsNote()}` });
  return undefined;
}));

router.post('/login/verify', sec.rateLimit('emp-login-verify', 60, 900), wrap(async (req, res) => {
  const { row, acc } = loadChallenge(req.body && req.body.challenge);
  if (lockedOut(req, acc.email)) { burn(row.id); throw tooMany(res); }
  let result;
  try {
    result = otp.verify({ purpose: LOGIN_PURPOSE, subject: `acct:${acc.id}`, code: req.body && req.body.code });
  } catch (err) {
    if (err instanceof HttpError && err.status !== 422) {
      // a wrong (or unknown) code counts towards the sign-in lock-out of this e-mail and IP, and towards burning this challenge
      failHit(req, acc.email);
      const attempts = row.attempts + 1;
      db.run('UPDATE employer_login_challenges SET attempts = ? WHERE id = ?', attempts, row.id);
      sec.audit(req, 'employer.login_otp_wrong', 'employer_account', acc.id, { attempts });
      if (attempts >= L.CHALLENGE_MAX_ATTEMPTS) {
        burn(row.id);
        throw new HttpError(400, 'Too many wrong codes. Please sign in again.', { code: 'CHALLENGE_EXPIRED' });
      }
    }
    throw err;
  }
  otp.consumeProof({ purpose: LOGIN_PURPOSE, subject: `acct:${acc.id}`, proof: result.proof });
  // the code was right: from here the challenge is used up whatever happens next
  if (burn(row.id).changes !== 1) throw new HttpError(400, CHALLENGE_GONE, { code: 'CHALLENGE_EXPIRED' });
  const fresh = db.get('SELECT * FROM employer_accounts WHERE id = ?', acc.id);
  if (!fresh || fresh.status !== 'Active') {
    sec.audit(req, 'employer.login_blocked', 'employer_account', acc.id, { status: fresh && fresh.status, method: row.method, step: 'otp' });
    throw new HttpError(403, NOT_ACTIVE);
  }
  finishLogin(req, res, fresh, row.method);
}));

router.post('/logout', (req, res) => {
  const token = L.cookieToken(req);
  if (token) {
    const s = db.get('SELECT account_id FROM employer_sessions WHERE token_hash = ?', sec.sha256(token));
    if (s) { db.run('DELETE FROM employer_sessions WHERE token_hash = ?', sec.sha256(token)); sec.audit(req, 'employer.logout', 'employer_account', s.account_id); }
  }
  L.clearCookie(res);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------------------------------------
// Protected API (valid server-side session required)
// ---------------------------------------------------------------------------------------------------------
router.get('/me', L.requireEmployer, (req, res) => {
  const { account, session } = req.employer;
  const reg = db.get('SELECT * FROM employer_registrations WHERE id = ?', account.registration_id);
  res.json({
    account: { email: account.email, status: account.status, created_at: L.iso(account.created_at), activated_at: L.iso(account.activated_at), last_login_at: L.iso(account.last_login_at), password_changed_at: L.iso(account.password_changed_at) },
    company: { name: reg.company_name, website: reg.website, industry: reg.industry, size: reg.company_size, city: reg.city, reference: L.refCode(reg.id), approved_at: L.iso(reg.decided_at) },
    recruiter: { name: reg.recruiter_name, designation: reg.designation === 'Other' ? reg.designation_other : reg.designation, phone: `${reg.country_code} ${reg.phone}` },
    session: { started_at: L.iso(session.created_at), expires_at: L.iso(session.expires_at), idle_minutes: L.idleMinutes() }
  });
});

router.post('/heartbeat', L.requireEmployer, (req, res) => {
  const { session } = req.employer;
  res.json({ ok: true, last_seen: L.iso(session.last_seen), expires_at: L.iso(session.expires_at), idle_minutes: L.idleMinutes() });
});

router.post('/change-password', L.requireEmployer, wrap(async (req, res) => {
  const { account } = req.employer;
  const bucket = `emppwfail:${account.id}`;
  if (sec.peek(bucket, 900) >= 5) { res.set('Retry-After', '900'); throw new HttpError(429, 'Too many attempts. Please wait 15 minutes and try again.'); }
  const b = req.body || {};
  const errors = {};
  const pwError = sec.validatePassword(b.new_password);
  if (pwError) errors.new_password = pwError;
  if (b.confirm_password !== b.new_password) errors.confirm_password = 'Passwords do not match.';
  if (typeof b.current_password !== 'string' || !b.current_password) errors.current_password = 'Enter your current password.';
  if (Object.keys(errors).length) throw new HttpError(422, 'Please correct the highlighted fields.', errors);
  const ok = await sec.verifyPassword(b.current_password, account.password_hash);
  if (!ok) { sec.hit(bucket, 900); throw new HttpError(422, 'Your current password is not correct.', { current_password: 'Your current password is not correct.' }); }
  if (b.new_password === b.current_password) throw new HttpError(422, 'Choose a password different from the current one.', { new_password: 'Choose a password different from the current one.' });
  const hash = await sec.hashPassword(b.new_password);
  db.transaction(() => {
    db.run("UPDATE employer_accounts SET password_hash = ?, password_changed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", hash, account.id);
    L.endSessions(account.id);
  });
  L.clearCookie(res);
  sec.audit(req, 'employer.change_password', 'employer_account', account.id);
  const reg = db.get('SELECT * FROM employer_registrations WHERE id = ?', account.registration_id);
  const m = L.mails.passwordChanged(reg);
  L.mail(account.email, m.subject, m.text);
  res.json({ ok: true, relogin: true, message: 'Your password has been changed. Please sign in again.' });
}));

// ---------------------------------------------------------------------------------------------------------
// Forgotten password / invitation links
// ---------------------------------------------------------------------------------------------------------
router.post('/forgot-password', sec.rateLimit('emp-forgot', 10, 3600), wrap(async (req, res) => {
  const generic = { ok: true, message: 'If an active employer account uses this email address, a password reset link has been sent to it. Check your inbox and spam folder.' };
  const d = new Validator(req.body).email('email').done();
  const acc = db.get("SELECT * FROM employer_accounts WHERE email = ? AND status <> 'Suspended'", d.email);
  if (acc) {
    const recent = db.get("SELECT 1 AS x FROM employer_tokens WHERE account_id = ? AND kind = 'reset' AND created_at > datetime('now','-60 seconds')", acc.id);
    if (!recent) {
      const reg = db.get('SELECT * FROM employer_registrations WHERE id = ?', acc.registration_id);
      const token = L.issueToken(acc.id, 'reset', L.FORGOT_MINUTES * 60000);
      const m = L.mails.reset(reg, token, L.FORGOT_MINUTES);
      L.mail(acc.email, m.subject, m.text);
      sec.audit(req, 'employer.forgot_password', 'employer_account', acc.id);
    }
  }
  res.json(generic);
}));

router.get('/token-info', sec.rateLimit('emp-token', 60, 900), (req, res) => {
  const t = L.findToken(String(req.query.token || ''));
  if (!t) return res.json({ valid: false, reason: 'invalid' });
  if (t.used_at) return res.json({ valid: false, reason: 'used' });
  if (!L.tokenUsable(t)) return res.json({ valid: false, reason: 'expired' });
  const acc = db.get('SELECT a.email, a.status, r.company_name FROM employer_accounts a JOIN employer_registrations r ON r.id = a.registration_id WHERE a.id = ?', t.account_id);
  res.json({ valid: true, kind: t.kind, company: acc.company_name, email: L.maskEmail(acc.email), suspended: acc.status === 'Suspended' });
});

router.post('/set-password', sec.rateLimit('emp-setpw', 20, 3600), wrap(async (req, res) => {
  const b = req.body || {};
  const errors = {};
  const pwError = sec.validatePassword(b.password);
  if (pwError) errors.password = pwError;
  if (b.confirm_password !== b.password) errors.confirm_password = 'Passwords do not match.';
  if (Object.keys(errors).length) throw new HttpError(422, 'Please correct the highlighted fields.', errors);
  const bad = () => new HttpError(400, 'This link is invalid, has expired or was already used. Ask for a new one.');
  const t = L.findToken(String(b.token || ''));
  if (!L.tokenUsable(t)) throw bad();
  const acc = db.get('SELECT * FROM employer_accounts WHERE id = ?', t.account_id);
  if (!acc || acc.status === 'Suspended') throw bad();
  const hash = await sec.hashPassword(b.password);
  const consumed = db.transaction(() => {
    const r = db.run('UPDATE employer_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?', L.nowSql(), t.id, L.nowSql());
    if (r.changes !== 1) return false;
    db.run("UPDATE employer_accounts SET password_hash = ?, password_changed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", hash, acc.id);
    L.endSessions(acc.id);
    return true;
  });
  if (!consumed) throw bad();
  sec.audit(req, t.kind === 'invite' ? 'employer.set_password' : 'employer.reset_password', 'employer_account', acc.id);
  const active = acc.status === 'Active';
  res.json({
    ok: true, active,
    message: active ? 'Your password has been saved. You can now sign in.'
      : 'Your password has been saved. Your account will be activated once our team confirms your payment; you can then sign in.'
  });
}));

module.exports = router;
module.exports.parseWebsite = parseWebsite;
