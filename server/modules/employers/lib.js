'use strict';
/** Shared helpers for the employer module: policies, session store, one-time tokens, e-mail templates. */
const db = require('../../db');
const config = require('../../config');
const sec = require('../../security');
const { sendMail } = require('../../mailer');
const { notifyHr } = require('../../services');
const { iso } = require('../../util');
const sms = require('../../sms');

// ---------------------------------------------------------------------------------------------------------
// Policies
// ---------------------------------------------------------------------------------------------------------
const COOKIE = 'cx_emp';
const num = (name, fallback) => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? v : fallback; };
/** Absolute session lifetime (hours) and idle timeout (minutes). Environment overrides exist for tests only. */
const sessionHours = () => num('EMPLOYER_SESSION_HOURS', 12);
const idleMinutes = () => num('EMPLOYER_IDLE_MINUTES', 30);
const INVITE_HOURS = 72;
const FORGOT_MINUTES = 60;
const ADMIN_RESET_HOURS = 24;
const LOGIN_FAIL_EMAIL_MAX = 5; // failed sign-ins per e-mail address per 15 minutes
const LOGIN_FAIL_IP_MAX = 20; // failed sign-ins per IP address per 15 minutes

/**
 * Free / personal / disposable mail providers. A registration must use an official company address, so these
 * domains (and any sub-domain of them) are refused for the work e-mail.
 */
const FREE_EMAIL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.in', 'yahoo.co.in', 'yahoo.co.uk', 'ymail.com', 'rocketmail.com',
  'outlook.com', 'outlook.in', 'hotmail.com', 'hotmail.co.uk', 'hotmail.in', 'live.com', 'live.in', 'msn.com',
  'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com', 'pm.me', 'tutanota.com', 'tuta.io', 'rediffmail.com',
  'rediff.com', 'aol.com', 'gmx.com', 'gmx.net', 'gmx.de', 'mail.com', 'zoho.com', 'zohomail.com', 'yandex.com', 'yandex.ru',
  'inbox.com', 'fastmail.com', 'hey.com', 'qq.com', '163.com', '126.com', 'sina.com', 'naver.com', 'web.de', 'libero.it',
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com',
  'trashmail.com', 'sharklasers.com', 'getnada.com', 'dispostable.com', 'throwawaymail.com', 'maildrop.cc', 'fakeinbox.com',
  'mailnesia.com', 'mohmal.com', 'tempail.com', 'sify.com', 'indiatimes.com', 'in.com'
];
const FREE_SET = new Set(FREE_EMAIL_DOMAINS);
function isFreeEmailDomain(domain) {
  const d = String(domain || '').toLowerCase();
  if (FREE_SET.has(d)) return true;
  return FREE_EMAIL_DOMAINS.some((f) => d.endsWith(`.${f}`));
}
const DESIGNATIONS = ['HR Manager', 'Founder', 'Other'];

// ---------------------------------------------------------------------------------------------------------
// Mobile OTP policy
// ---------------------------------------------------------------------------------------------------------
/** Second sign-in step (SMS code). On unless EMPLOYER_LOGIN_OTP is false / 0 / off / no. */
const loginOtpOn = () => !/^(false|0|off|no)$/i.test(String(process.env.EMPLOYER_LOGIN_OTP === undefined ? 'true' : process.env.EMPLOYER_LOGIN_OTP).trim());
const CHALLENGE_MINUTES = 10;
const CHALLENGE_MAX_ATTEMPTS = 5;
/** Resend cooldown (seconds) and codes per hour. Environment overrides exist for tests; production never goes below 30 s. */
function otpPolicy(kind) {
  const raw = process.env.EMPLOYER_OTP_COOLDOWN_SEC;
  const cd = Number(raw);
  const cooldownSec = raw !== undefined && raw !== '' && Number.isFinite(cd) && cd >= 0 ? (config.isProd ? Math.max(30, cd) : cd) : 60;
  const mh = Number(process.env.EMPLOYER_OTP_MAX_PER_HOUR);
  // registration: 5 codes per number per hour. Sign-in: 10 per account per hour (several staff may share one account).
  const fallback = kind === 'login' ? 10 : 5;
  const maxPerHour = Number.isFinite(mh) && mh > 0 ? mh : fallback;
  return { cooldownSec, maxPerHour };
}
/** E.164 number of a registration (verified one, or derived from the stored country code + number for older rows). */
function regPhone(reg) {
  if (reg.phone_e164) return reg.phone_e164;
  const p = sms.toE164(reg.country_code, reg.phone);
  return p.e164 || '';
}
const devSmsNote = () => (sms.configured() ? '' : ' (Development mode: no SMS provider is configured, so the code was printed in the server terminal instead.)');

// ---------------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------------
const nowSql = () => sec.sqlDate(new Date());
const inSql = (ms) => sec.sqlDate(new Date(Date.now() + ms));
const refCode = (id) => `EMP-${String(id).padStart(5, '0')}`;
const maskEmail = (email) => { const [n, d] = String(email).split('@'); return `${n.slice(0, 1)}${'*'.repeat(Math.max(2, n.length - 1))}@${d}`; };
const stripWww = (host) => String(host).toLowerCase().replace(/^www\./, '');

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch (_) { /* malformed cookie */ }
  });
  return out;
}
const cookieAttrs = () => `Path=/; HttpOnly; SameSite=Lax${config.secureCookies ? '; Secure' : ''}`;
function setCookie(res, token) { res.append('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; ${cookieAttrs()}; Max-Age=${sessionHours() * 3600}`); }
function clearCookie(res) { res.append('Set-Cookie', `${COOKIE}=; ${cookieAttrs()}; Max-Age=0`); }
const cookieToken = (req) => parseCookies(req.headers.cookie)[COOKIE] || '';

/** "Chrome on Windows" style summary, so an administrator never sees the raw user agent. */
function deviceSummary(ua) {
  const s = String(ua || '');
  if (!s) return 'Unknown device';
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Browser';
  const os = /Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /iPhone|iPad|iOS/.test(s) ? 'iOS' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : 'unknown OS';
  return `${browser} on ${os}`;
}

// ---------------------------------------------------------------------------------------------------------
// Session store (server side, single session per account)
// ---------------------------------------------------------------------------------------------------------
const liveWhere = () => 'expires_at > ? AND last_seen > ?';
const liveParams = () => [nowSql(), sec.sqlDate(new Date(Date.now() - idleMinutes() * 60000))];
function purgeExpired(accountId) {
  const [now, idle] = liveParams();
  if (accountId) db.run('DELETE FROM employer_sessions WHERE account_id = ? AND NOT (expires_at > ? AND last_seen > ?)', accountId, now, idle);
  else db.run('DELETE FROM employer_sessions WHERE NOT (expires_at > ? AND last_seen > ?)', now, idle);
}
/** The currently valid session of an account, or null. Expired rows are removed. */
function liveSession(accountId) {
  purgeExpired(accountId);
  return db.get('SELECT * FROM employer_sessions WHERE account_id = ?', accountId) || null;
}
/**
 * Creates the session for an account unless it already has a valid one.
 * Returns { token } or { conflict: <existing session row> }. Runs in one transaction.
 */
function startSession(req, accountId) {
  return db.transaction(() => {
    purgeExpired(accountId);
    const live = db.get('SELECT * FROM employer_sessions WHERE account_id = ?', accountId);
    if (live) return { conflict: live };
    const token = sec.randomToken(32);
    const now = nowSql();
    db.run('INSERT INTO employer_sessions (token_hash, account_id, created_at, last_seen, expires_at, ip, user_agent) VALUES (?,?,?,?,?,?,?)',
      sec.sha256(token), accountId, now, now, inSql(sessionHours() * 3600000), req.ip || null, String(req.get('user-agent') || '').slice(0, 300));
    return { token };
  });
}
const endSessions = (accountId) => db.run('DELETE FROM employer_sessions WHERE account_id = ?', accountId).changes;

/**
 * Validates the employer cookie on the server. Returns { account, session } or { reason }.
 * Reasons: 'none' (no cookie), 'expired' (unknown / expired / idle session), 'inactive' (account not Active).
 * A valid session gets last_seen refreshed (this is the idle-timeout clock).
 */
function authenticate(req) {
  if (req.employer !== undefined) return req.employer;
  const token = cookieToken(req);
  let result = { reason: 'none' };
  if (token) {
    const s = db.get('SELECT * FROM employer_sessions WHERE token_hash = ?', sec.sha256(token));
    const [now, idle] = liveParams();
    if (!s) result = { reason: 'expired' };
    else if (!(s.expires_at > now && s.last_seen > idle)) { db.run('DELETE FROM employer_sessions WHERE id = ?', s.id); result = { reason: 'expired' }; }
    else {
      const account = db.get('SELECT * FROM employer_accounts WHERE id = ?', s.account_id);
      if (!account || account.status !== 'Active') { db.run('DELETE FROM employer_sessions WHERE id = ?', s.id); result = { reason: 'inactive' }; }
      else {
        db.run('UPDATE employer_sessions SET last_seen = ? WHERE id = ?', now, s.id);
        s.last_seen = now;
        result = { account, session: s };
      }
    }
  }
  req.employer = result;
  return result;
}
function requireEmployer(req, res, next) {
  const r = authenticate(req);
  if (!r.account) {
    if (r.reason !== 'none') clearCookie(res);
    return res.status(401).json({ error: r.reason === 'none' ? 'Please sign in to continue.' : 'Your session has ended. Please sign in again.', code: 'SESSION_ENDED' });
  }
  next();
}

// ---------------------------------------------------------------------------------------------------------
// One-time tokens (invitation / reset). Only the SHA-256 hash is stored.
// ---------------------------------------------------------------------------------------------------------
/** Issues a token; every earlier unused token of the account is cancelled, so only the newest link works. */
function issueToken(accountId, kind, ttlMs) {
  const token = sec.randomToken(32);
  db.transaction(() => {
    db.run("UPDATE employer_tokens SET used_at = datetime('now') WHERE account_id = ? AND used_at IS NULL", accountId);
    db.run('INSERT INTO employer_tokens (account_id, kind, token_hash, expires_at) VALUES (?,?,?,?)', accountId, kind, sec.sha256(token), inSql(ttlMs));
  });
  return token;
}
const findToken = (raw) => (raw ? db.get('SELECT * FROM employer_tokens WHERE token_hash = ?', sec.sha256(String(raw))) : null);
const tokenUsable = (t) => !!t && !t.used_at && t.expires_at > nowSql();

// ---------------------------------------------------------------------------------------------------------
// Mail (never throws; resolves to true when handed to a mail service or the log)
// ---------------------------------------------------------------------------------------------------------
async function mail(to, subject, text) {
  try { await sendMail({ to, subject, text }); return true; } catch (e) { console.error('Employer mail failed:', e.message); return false; }
}
const SIGN = '\n\nCuatro Tech Solutions';
const link = (path, token) => `${config.siteUrl}/employer-portal/${path}?token=${token}`;
const mails = {
  received: (r) => ({ subject: 'We received your Cuatro employer registration', text: `Hello ${r.recruiter_name},\n\nThank you for registering ${r.company_name} on the Cuatro Employer Portal. Your registration reference is ${refCode(r.id)}.\n\nYour registration is now PENDING REVIEW. Our team verifies every employer before access is granted, and you will hear from us by email. You cannot sign in until the registration has been approved and your account has been created.${SIGN}` }),
  hr: (r, warn) => ({ subject: `New employer registration: ${r.company_name} (${refCode(r.id)})`, text: `A new employer registration is waiting for review.\n\nReference: ${refCode(r.id)}\nCompany: ${r.company_name}\nWebsite: ${r.website}\nIndustry: ${r.industry}, size ${r.company_size}, ${r.city}\nRecruiter: ${r.recruiter_name} (${r.designation === 'Other' ? r.designation_other : r.designation})\nWork email: ${r.work_email}\nPhone: ${r.country_code} ${r.phone}${r.phone_verified_at ? ' (verified by SMS code)' : ''}${warn ? '\nNote: the email domain does not match the website domain.' : ''}\n\nReview it: ${config.siteUrl}/admin-portal/employer-detail?id=${r.id}` }),
  approved: (r) => ({ subject: 'Your Cuatro employer registration was approved', text: `Hello ${r.recruiter_name},\n\nGood news. The registration of ${r.company_name} (${refCode(r.id)}) has been approved.\n\nOur team will now set up your employer account. You will receive a separate email with a secure link to choose your own password.${SIGN}` }),
  rejected: (r, reason) => ({ subject: 'Update on your Cuatro employer registration', text: `Hello ${r.recruiter_name},\n\nThank you for your interest. After review we could not approve the registration of ${r.company_name} (${refCode(r.id)}).\n\nReason: ${reason}\n\nIf you believe this is a mistake, reply to this email or contact ${config.contactInbox}.${SIGN}` }),
  invite: (r, token) => ({ subject: 'Set your password for the Cuatro Employer Portal', text: `Hello ${r.recruiter_name},\n\nAn employer account has been created for ${r.company_name}. Use the secure link below to choose your own password. The link is valid for ${INVITE_HOURS} hours and can be used once.\n\n${link('set-password', token)}\n\nNobody at Cuatro can see or set your password. If you did not expect this email, you can ignore it.${SIGN}` }),
  reset: (r, token, minutes) => ({ subject: 'Reset your Cuatro Employer Portal password', text: `Hello ${r.recruiter_name},\n\nUse the secure link below to choose a new password for your Employer Portal account. The link is valid for ${minutes >= 120 ? `${Math.round(minutes / 60)} hours` : `${minutes} minutes`} and can be used once.\n\n${link('reset-password', token)}\n\nIf you did not request this, you can ignore this email; your password stays the same.${SIGN}` }),
  passwordChanged: (r) => ({ subject: 'Your Cuatro Employer Portal password was changed', text: `Hello ${r.recruiter_name},\n\nThe password of your Employer Portal account was just changed and all sessions were signed out. If this was not you, contact ${config.contactInbox} immediately.${SIGN}` })
};

module.exports = {
  COOKIE, sessionHours, idleMinutes, INVITE_HOURS, FORGOT_MINUTES, ADMIN_RESET_HOURS, LOGIN_FAIL_EMAIL_MAX, LOGIN_FAIL_IP_MAX,
  FREE_EMAIL_DOMAINS, isFreeEmailDomain, DESIGNATIONS, nowSql, inSql, refCode, maskEmail, stripWww, setCookie, clearCookie, cookieToken,
  deviceSummary, liveWhere, liveSession, startSession, endSessions, purgeExpired, authenticate, requireEmployer, issueToken, findToken,
  tokenUsable, mail, mails, notifyHr, iso, loginOtpOn, CHALLENGE_MINUTES, CHALLENGE_MAX_ATTEMPTS, otpPolicy, regPhone, devSmsNote
};
