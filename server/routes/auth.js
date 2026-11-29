'use strict';

const express = require('express');
const db = require('../db');
const config = require('../config');
const sec = require('../security');
const { Validator, wrap, HttpError } = require('../util');
const { notify } = require('../services');
const crypto = require('crypto');
const dns = require('dns').promises;
const { sendMail, smtpConfigured } = require('../mailer');
const opts = require('../profileOptions');
const google = require('../google');
const secrets = require('../secrets');
const multer = require('multer');
const { detectType, extractText } = require('../resumeParser');
const { extractSkills } = require('../skills');
const { extractExperienceYears } = require('../matching');

const router = express.Router();

const GENERIC_LOGIN_ERROR = 'Incorrect email or password.';

function userPayload(u) { return { id: u.id, name: u.full_name, email: u.email, role: u.role }; }

const DISPOSABLE = new Set(['mailinator.com', 'guerrillamail.com', 'guerrillamail.net', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com',
  'trashmail.com', 'sharklasers.com', 'getnada.com', 'dispostable.com', 'throwawaymail.com', 'maildrop.cc', 'fakeinbox.com', 'mailnesia.com', 'mohmal.com', 'tempail.com']);
const OTP_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const codeHash = (email, code) => secrets.hmac('email-otp', `${email}:${code}`); // keyed hash: a leaked database cannot be used to work out the 6-digit codes

/** Rejects addresses that cannot receive mail: disposable providers and domains without mail servers. */
async function assertDeliverableDomain(email) {
  const domain = email.split('@')[1];
  const bad = (msg) => new HttpError(422, msg, { email: msg });
  if (DISPOSABLE.has(domain)) throw bad('Temporary or disposable email addresses are not accepted. Use your real email address.');
  if (!config.verifyMx) return;
  try {
    const mx = await dns.resolveMx(domain);
    if (mx && mx.length) return;
  } catch (e) {
    if (!['ENOTFOUND', 'ENODATA'].includes(e.code)) return; // DNS temporarily unavailable: the code e-mail will decide
  }
  try {
    const a = await dns.resolve4(domain);
    if (a && a.length) return;
  } catch (_) { /* fall through */ }
  throw bad('This email domain cannot receive email. Check the spelling of your address.');
}

function requireMailService() {
  if (!smtpConfigured() && config.isProd) {
    throw new HttpError(503, 'Email service is not configured on this server yet, so verification emails cannot be sent. Please contact the administrator.');
  }
}

// Resume autofill for the sign-up form. The file is read in memory, never stored, and only suggestions are returned.
const parseUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxResumeBytes, files: 1, fields: 2 } });
router.post('/student/register/parse-resume', sec.rateLimit('parse-resume', 20, 3600), (req, res, next) => {
  parseUpload.single('resume')(req, res, async (err) => {
    try {
      if (err) throw new HttpError(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400, err.code === 'LIMIT_FILE_SIZE' ? `The file is too large. The maximum size is ${config.maxResumeBytes / 1024 / 1024} MB.` : 'The upload could not be read.');
      if (!req.file) throw new HttpError(422, 'Choose a resume file first.', { resume: 'Choose a resume file.' });
      const detected = detectType(req.file.originalname, req.file.buffer);
      if (detected.error) throw new HttpError(422, detected.error, { resume: detected.error });
      let text = '';
      try { text = await extractText(detected.type, req.file.buffer); } catch (_) { throw new HttpError(422, 'We could not read text from this file. Fill in the details manually.', { resume: 'The text could not be read.' }); }
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const name = lines.slice(0, 6).find((l) => /^[A-Za-z][A-Za-z.' -]{2,60}$/.test(l) && l.split(/\s+/).length >= 2 && l.split(/\s+/).length <= 4 && !/resume|curriculum|vitae|profile/i.test(l)) || '';
      const email = (text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) || [''])[0].toLowerCase();
      const phoneRaw = (text.match(/(?:\+?\d{1,3}[\s-]?)?\d{5}[\s-]?\d{5}/) || [''])[0].replace(/[^\d+]/g, '');
      const phone = phoneRaw.replace(/^\+?91(?=\d{10}$)/, '');
      const skills = extractSkills(text).slice(0, 25);
      const years = extractExperienceYears(text);
      res.json({ ok: true, suggestions: { full_name: name, email, contact_number: phone, skills: skills.join(', '), experience_years: years } });
    } catch (e) { next(e); }
  });
});

// Step 1 of registration: e-mail a 6-digit code to the address the student typed.
router.post('/student/register/send-code', sec.rateLimit('otp-send', 10, 3600), wrap(async (req, res) => {
  const v = new Validator(req.body).email('email').done();
  requireMailService();
  if (db.get('SELECT 1 AS x FROM users WHERE email = ?', v.email)) {
    throw new HttpError(409, 'An account with this email address already exists. Please log in or reset your password.', { email: 'An account with this email address already exists.' });
  }
  const last = db.get("SELECT created_at FROM email_verifications WHERE email = ? AND created_at > datetime('now','-60 seconds') ORDER BY id DESC LIMIT 1", v.email);
  if (last) throw new HttpError(429, 'A code was sent a moment ago. Please wait a minute before requesting another.', { email: 'Please wait a minute before requesting another code.' });
  await assertDeliverableDomain(v.email);
  const code = String(crypto.randomInt(100000, 1000000));
  db.transaction(() => {
    db.run('DELETE FROM email_verifications WHERE email = ?', v.email);
    db.run('INSERT INTO email_verifications (email, code_hash, expires_at) VALUES (?,?,?)',
      v.email, codeHash(v.email, code), sec.sqlDate(new Date(Date.now() + OTP_MINUTES * 60 * 1000)));
  });
  try {
    await sendMail({
      to: v.email,
      subject: `${code} is your Cuatro Tech Solutions verification code`,
      text: `Your verification code is ${code}\n\nEnter it on the registration page to confirm this email address. The code is valid for ${OTP_MINUTES} minutes.\n\nIf you did not request this, you can ignore this message.`
    });
  } catch (e) {
    db.run('DELETE FROM email_verifications WHERE email = ?', v.email);
    console.error('Verification mail failed:', e.message);
    throw new HttpError(502, 'We could not send an email to that address. Check that it is correct and try again.', { email: 'We could not send an email to this address.' });
  }
  res.json({ ok: true, message: `A 6-digit code has been sent to ${v.email}. It is valid for ${OTP_MINUTES} minutes.` });
}));

// Step 2: check the code. On success the browser receives a one-time token that registration requires.
router.post('/student/register/verify-code', sec.rateLimit('otp-verify', 30, 3600), wrap(async (req, res) => {
  const v = new Validator(req.body).email('email').done();
  const code = String((req.body && req.body.code) || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) throw new HttpError(422, 'Enter the 6-digit code from the email.', { code: 'Enter the 6-digit code from the email.' });
  const row = db.get("SELECT * FROM email_verifications WHERE email = ? AND consumed_at IS NULL ORDER BY id DESC LIMIT 1", v.email);
  if (!row || row.expires_at <= sec.sqlDate(new Date())) {
    throw new HttpError(400, 'This code has expired or was not requested. Please request a new code.', { code: 'Code expired. Request a new one.' });
  }
  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    throw new HttpError(429, 'Too many wrong attempts. Please request a new code.', { code: 'Too many attempts. Request a new code.' });
  }
  const given = Buffer.from(codeHash(v.email, code));
  const want = Buffer.from(row.code_hash);
  if (!crypto.timingSafeEqual(given, want)) {
    db.run('UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?', row.id);
    throw new HttpError(400, 'That code is not correct.', { code: 'Incorrect code.' });
  }
  const token = sec.randomToken(32);
  db.run("UPDATE email_verifications SET verified_at = datetime('now'), token_hash = ? WHERE id = ?", sec.sha256(token), row.id);
  res.json({ ok: true, verifyToken: token, message: 'Email verified. You can now complete your registration.' });
}));

router.post('/student/register', sec.rateLimit('register', 10, 3600), wrap(async (req, res) => {
  const val = new Validator(req.body)
    .str('full_name', 'Full name', { min: 2, max: 100 })
    .email('email')
    .oneOf('gender', 'Gender', opts.GENDERS, { required: false })
    .oneOf('country_code', 'Country code', opts.COUNTRY_CODES.map((x) => x.code), { required: false })
    .bool('updates_opt_in')
    .phone('contact_number', 'Contact number')
    .str('college', 'College / University', { max: 150, required: false })
    .str('degree', 'Degree', { max: 100, required: false })
    .str('specialisation', 'Course / Specialisation', { max: 100, required: false })
    .int('graduation_year', 'Graduation year', { min: 1970, max: 2100 })
    .str('skills', 'Skills', { max: 1000, required: false })
    .str('experience', 'Experience', { max: 2000, required: false })
    .str('location', 'Location', { max: 100, required: false });
  const pw = req.body.password;
  const pwError = sec.validatePassword(pw, { email: req.body.email });
  const errors = {};
  if (pwError) errors.password = pwError;
  if (req.body.confirm_password !== pw) errors.confirm_password = 'Passwords do not match.';
  const v = val.done(errors);
  // store the number with its country code, e.g. "+91 9876543210"
  if (v.country_code && !v.contact_number.startsWith('+')) v.contact_number = `${v.country_code} ${v.contact_number}`;

  if (db.get('SELECT 1 AS x FROM users WHERE email = ?', v.email)) {
    throw new HttpError(409, 'An account with this email address already exists.', { email: 'An account with this email address already exists.' });
  }
  const ver = req.body.verify_token ? db.get("SELECT * FROM email_verifications WHERE token_hash = ? AND email = ? AND consumed_at IS NULL AND verified_at > datetime('now','-30 minutes')", sec.sha256(String(req.body.verify_token)), v.email) : null;
  if (!ver) throw new HttpError(422, 'Please verify your email address with the code we send you before creating the account.', { email: 'Verify this email address first.' });

  const hash = await sec.hashPassword(pw);
  let user;
  try {
    user = db.transaction(() => {
      const r = db.run("INSERT INTO users (full_name, email, password_hash, role, contact_number) VALUES (?,?,?,'student',?)",
        v.full_name, v.email, hash, v.contact_number);
      const uid = Number(r.lastInsertRowid);
      const p = db.run(
        `INSERT INTO student_profiles (user_id, college, degree, specialisation, graduation_year, skills, experience, location, gender, country_code, updates_opt_in, onboarding_step)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`,
        uid, v.college, v.degree, v.specialisation, v.graduation_year, v.skills, v.experience, v.location, v.gender || null, v.country_code || '+91', v.updates_opt_in ? 1 : 0);
      notify(Number(p.lastInsertRowid), 'Registration completed',
        'Welcome to Cuatro Careers. Complete your experience and education details to get matching job offers.', '/student-portal/complete-profile');
      db.run("UPDATE email_verifications SET consumed_at = datetime('now') WHERE id = ?", ver.id);
      return db.get('SELECT * FROM users WHERE id = ?', uid);
    });
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new HttpError(409, 'An account with this email address already exists.', { email: 'An account with this email address already exists.' });
    throw e;
  }
  if (req.session) sec.destroySession(req, res);
  const session = sec.createSession(res, user);
  res.status(201).json({ ok: true, csrfToken: session.csrf_token, user: userPayload(user) });
}));

async function login(req, res, role) {
  const v = new Validator(req.body).email('email').str('password', 'Password', { max: 128 }).done();
  const emailBucket = `loginfail:${v.email}`;
  if (sec.peek(emailBucket, 900) >= 5) {
    res.set('Retry-After', '900');
    throw new HttpError(429, 'Too many failed attempts. Please wait 15 minutes or reset your password.');
  }
  const user = db.get('SELECT * FROM users WHERE email = ?', v.email);
  const ok = await sec.verifyPassword(v.password, user ? user.password_hash : sec.DUMMY_HASH);
  if (!user || !ok || user.role !== role || !user.is_active) {
    sec.hit(emailBucket, 900);
    throw new HttpError(401, GENERIC_LOGIN_ERROR);
  }
  if (req.session) sec.destroySession(req, res);
  const session = sec.createSession(res, user);
  if (role === 'admin') { req.user = user; sec.audit(req, 'admin.login', 'user', user.id); }
  res.json({ ok: true, csrfToken: session.csrf_token, user: userPayload(user) });
}

router.post('/student/login', sec.rateLimit('login', 20, 900), wrap((req, res) => login(req, res, 'student')));
router.post('/admin/login', sec.rateLimit('adminlogin', 20, 900), wrap((req, res) => login(req, res, 'admin')));

// ---- Google sign-in -----------------------------------------------------------------------
router.get('/google-config', sec.rateLimit('google-config', 60, 900), (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ enabled: google.enabled(), clientId: google.enabled() ? config.googleClientId : null, nonce: google.enabled() ? google.issueNonce(req) : null });
});

router.post('/google', sec.rateLimit('google', 30, 900), wrap(async (req, res) => {
  const claims = await google.verifyIdToken(req.body && req.body.credential, req);
  let user = db.get('SELECT * FROM users WHERE email = ?', claims.email);
  let isNew = false;
  if (user) {
    if (user.role !== 'student') throw new HttpError(403, 'This email belongs to an administrator. Please use the Admin Portal login.');
    if (!user.is_active) throw new HttpError(403, 'This account has been disabled. Please contact support.');
  } else {
    isNew = true;
    // a random password nobody knows: the student can set one later with "Forgot password?"
    const hash = await sec.hashPassword(sec.randomToken(24) + 'Aa1');
    user = db.transaction(() => {
      const r = db.run("INSERT INTO users (full_name, email, password_hash, role) VALUES (?,?,?,'student')", claims.name, claims.email, hash);
      const uid = Number(r.lastInsertRowid);
      const p = db.run('INSERT INTO student_profiles (user_id, onboarding_step) VALUES (?, 1)', uid);
      notify(Number(p.lastInsertRowid), 'Registration completed',
        'Welcome to Cuatro Careers. Complete your experience and education details to get matching job offers.', '/student-portal/complete-profile');
      return db.get('SELECT * FROM users WHERE id = ?', uid);
    });
  }
  if (req.session) sec.destroySession(req, res);
  const session = sec.createSession(res, user);
  res.json({ ok: true, isNew, csrfToken: session.csrf_token, user: userPayload(user) });
}));

router.post('/logout', (req, res) => {
  sec.destroySession(req, res);
  // issue a fresh anonymous session so the page can keep making CSRF-protected calls
  const s = sec.createSession(res, null);
  res.json({ ok: true, csrfToken: s.csrf_token });
});

router.post('/student/forgot-password', sec.rateLimit('forgot', 10, 3600), wrap(async (req, res) => {
  const v = new Validator(req.body).email('email').done();
  requireMailService();
  const user = db.get("SELECT * FROM users WHERE email = ? AND role = 'student' AND is_active = 1", v.email);
  if (!user) {
    throw new HttpError(404, 'No student account is registered with this email address.', { email: 'No student account uses this email.' });
  }
  const recent = db.get("SELECT 1 AS x FROM password_resets WHERE user_id = ? AND created_at > datetime('now','-60 seconds')", user.id);
  if (recent) throw new HttpError(429, 'A reset link was sent less than a minute ago. Please check your inbox and spam folder.');
  const token = sec.randomToken(32);
  const expires = sec.sqlDate(new Date(Date.now() + 30 * 60 * 1000));
  db.run('UPDATE password_resets SET used_at = datetime(\'now\') WHERE user_id = ? AND used_at IS NULL', user.id); // only the newest link works
  const row = db.run('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?,?,?)', user.id, sec.sha256(token), expires);
  const link = `${config.siteUrl}/student-portal/reset-password?token=${token}`;
  try {
    await sendMail({
      to: user.email,
      subject: 'Reset your Cuatro Student Portal password',
      text: `Hello ${user.full_name},\n\nWe received a request to reset the password of your Cuatro Student Portal account.\nOpen the link below to choose a new password. It is valid for 30 minutes and can be used once.\n\n${link}\n\nIf you did not request this, you can ignore this email; your password stays the same.\n\nCuatro Tech Solutions`
    });
  } catch (e) {
    db.run('DELETE FROM password_resets WHERE id = ?', Number(row.lastInsertRowid));
    console.error('Reset mail failed:', e.message);
    throw new HttpError(502, 'The reset email could not be sent right now. Please try again in a few minutes.');
  }
  const [name, domain] = user.email.split('@');
  const masked = `${name.slice(0, 2)}${'*'.repeat(Math.max(1, name.length - 2))}@${domain}`;
  const devNote = smtpConfigured() ? '' : ' (Development mode: no email service is configured, so the link was printed in the server terminal instead. Run "npm run setup-email".)';
  res.json({ ok: true, message: `A password reset link has been sent to ${masked}. Check your inbox and spam folder.${devNote}` });
}));
router.post('/student/reset-password', sec.rateLimit('reset', 10, 3600), wrap(async (req, res) => {
  const token = String((req.body && req.body.token) || '');
  const pw = req.body && req.body.password;
  const pwError = sec.validatePassword(pw);
  if (pwError) throw new HttpError(422, pwError, { password: pwError });
  if (req.body.confirm_password !== pw) throw new HttpError(422, 'Passwords do not match.', { confirm_password: 'Passwords do not match.' });
  const row = db.get(
    "SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')", sec.sha256(token));
  if (!row) throw new HttpError(400, 'This reset link is invalid or has expired. Please request a new one.');
  const hash = await sec.hashPassword(pw);
  db.transaction(() => {
    db.run("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?", hash, row.user_id);
    db.run("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?", row.id);
    db.run('DELETE FROM sessions WHERE user_id = ?', row.user_id);
  });
  res.json({ ok: true, message: 'Your password has been updated. You can now sign in.' });
}));

module.exports = router;
