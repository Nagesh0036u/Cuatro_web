'use strict';
/** Employer-facing API, mounted at /api/employer. */
const express = require('express');
const db = require('../../db');
const sec = require('../../security');
const opts = require('../../profileOptions');
const { COMPANY_SIZES } = require('../../companyData');
const { Validator, wrap, HttpError } = require('../../util');
const L = require('./lib');

const router = express.Router();
const GENERIC_LOGIN_ERROR = 'Incorrect email or password.';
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
  if (!val.errors.phone && val.values.phone) {
    const digits = val.values.phone.replace(/[\s\-().]/g, '');
    if (!/^\d+$/.test(digits)) extra.phone = 'Enter a valid direct phone number (digits only).';
    else if (val.values.country_code === '+91' && !/^[6-9]\d{9}$/.test(digits.replace(/^0/, ''))) extra.phone = 'Enter a valid 10-digit Indian mobile number.';
    else if (val.values.country_code !== '+91' && (digits.length < 6 || digits.length > 14)) extra.phone = 'Enter a valid direct phone number.';
    else val.values.phone = val.values.country_code === '+91' ? digits.replace(/^0/, '') : digits;
  }
  if (!val.values.consent) extra.consent = 'Please confirm that you agree before submitting.';
  const d = val.done(extra);
  const companyKey = d.company_name.toLowerCase().replace(/\s+/g, ' ');
  const dupEmail = db.get("SELECT 1 AS x FROM employer_registrations WHERE work_email = ? AND status <> 'Rejected'", d.work_email);
  if (dupEmail) throw new HttpError(409, 'A registration with this work email already exists. Our team reviews every registration, so there is no need to register again.', { work_email: 'This work email is already registered.' });
  const dupCo = db.get("SELECT 1 AS x FROM employer_registrations WHERE company_key = ? AND website_domain = ? AND status <> 'Rejected'", companyKey, site.domain);
  if (dupCo) throw new HttpError(409, 'This company is already registered with the same website. Our team will contact the existing recruiter if needed.', { company_name: 'This company and website are already registered.' });
  const mismatch = !domainsRelated(emailDomain, site.domain);
  let reg;
  try {
    reg = db.transaction(() => {
      const r = db.run(
        `INSERT INTO employer_registrations (work_email, company_name, company_key, website, website_domain, industry, company_size, city, recruiter_name,
          designation, designation_other, country_code, phone, domain_mismatch, ip) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        d.work_email, d.company_name, companyKey, site.url, site.domain, d.industry, d.company_size, d.city, d.recruiter_name,
        d.designation, d.designation_other || null, d.country_code, d.phone, mismatch ? 1 : 0, req.ip);
      const id = Number(r.lastInsertRowid);
      db.run('INSERT INTO employer_payments (registration_id) VALUES (?)', id);
      db.run("INSERT INTO employer_approval_history (registration_id, action, from_status, to_status, note) VALUES (?,?,?,?,?)",
        id, 'Registered', null, 'Pending', 'Submitted by the employer.');
      return db.get('SELECT * FROM employer_registrations WHERE id = ?', id);
    });
  } catch (e) {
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
router.post('/login', sec.rateLimit('emp-login', 40, 900), wrap(async (req, res) => {
  const v = new Validator(req.body).email('email').str('password', 'Password', { max: 128 });
  let d;
  try { d = v.done(); } catch (_) { throw new HttpError(401, GENERIC_LOGIN_ERROR); } // no field hints on a login form
  const bucket = loginBuckets(req, d.email);
  if (sec.peek(bucket.email, 900) >= L.LOGIN_FAIL_EMAIL_MAX || (!ipLimitsOff() && sec.peek(bucket.ip, 900) >= L.LOGIN_FAIL_IP_MAX)) {
    res.set('Retry-After', '900');
    throw new HttpError(429, 'Too many failed attempts. Please wait 15 minutes, or reset your password.');
  }
  const acc = db.get('SELECT * FROM employer_accounts WHERE email = ?', d.email);
  const ok = await sec.verifyPassword(d.password, acc && acc.password_hash ? acc.password_hash : sec.DUMMY_HASH);
  if (!acc || !acc.password_hash || !ok) {
    sec.hit(bucket.email, 900); sec.hit(bucket.ip, 900);
    throw new HttpError(401, GENERIC_LOGIN_ERROR);
  }
  // correct password from here on, so it is safe to explain the state of the account
  if (acc.status !== 'Active') {
    sec.audit(req, 'employer.login_blocked', 'employer_account', acc.id, { status: acc.status });
    throw new HttpError(403, 'This account is not active. Please contact Cuatro Tech Solutions for help.');
  }
  const started = L.startSession(req, acc.id);
  if (started.conflict) {
    sec.audit(req, 'employer.login_refused_active_elsewhere', 'employer_account', acc.id);
    return res.status(409).json({
      error: 'This account is currently signed in on another device. Sign out there first, or try again once that session has expired.',
      code: 'ACTIVE_ELSEWHERE', lastActive: L.iso(started.conflict.last_seen), idleMinutes: L.idleMinutes()
    });
  }
  db.run("UPDATE employer_accounts SET last_login_at = datetime('now') WHERE id = ?", acc.id);
  L.purgeExpired();
  L.setCookie(res, started.token);
  sec.audit(req, 'employer.login', 'employer_account', acc.id);
  res.json({ ok: true, redirect: '/employer-portal/dashboard' });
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
