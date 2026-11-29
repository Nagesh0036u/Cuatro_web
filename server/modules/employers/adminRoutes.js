'use strict';
/** Administrator API for employer registrations and accounts, mounted at /api/admin/employers. */
const express = require('express');
const db = require('../../db');
const sec = require('../../security');
const { Validator, wrap, HttpError, likeEscape } = require('../../util');
const sms = require('../../sms');
const L = require('./lib');

const router = express.Router();
router.use(sec.requireAdmin);

const TABS = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' };
const PAYMENT_STATUSES = ['Pending', 'Paid', 'Failed'];
const ACCOUNT_STATUSES = ['Pending Activation', 'Active', 'Suspended'];
const adminName = (req) => (req.user && req.user.full_name) || 'Administrator';
const iso = L.iso;

function loadReg(req) {
  const id = Number(req.params.id);
  const reg = Number.isInteger(id) && id > 0 ? db.get('SELECT * FROM employer_registrations WHERE id = ?', id) : null;
  if (!reg) throw new HttpError(404, 'Employer registration not found.');
  return reg;
}
const loadAccount = (regId) => db.get('SELECT * FROM employer_accounts WHERE registration_id = ?', regId);
const loadPayment = (regId) => db.get('SELECT * FROM employer_payments WHERE registration_id = ?', regId);
function history(req, regId, action, from, to, note) {
  db.run('INSERT INTO employer_approval_history (registration_id, admin_id, admin_name, action, from_status, to_status, note) VALUES (?,?,?,?,?,?,?)',
    regId, req.user.id, adminName(req), action, from || null, to || null, note || null);
}

// ---- views (never include hashes) --------------------------------------------------------------------
const regView = (r) => ({
  id: r.id, reference: L.refCode(r.id), work_email: r.work_email, company_name: r.company_name, website: r.website, website_domain: r.website_domain,
  industry: r.industry, company_size: r.company_size, city: r.city, recruiter_name: r.recruiter_name,
  designation: r.designation === 'Other' ? `Other: ${r.designation_other}` : r.designation, phone: `${r.country_code} ${r.phone}`,
  phone_masked: sms.mask(L.regPhone(r)), phone_verified: !!r.phone_verified_at, phone_verified_at: iso(r.phone_verified_at),
  domain_mismatch: !!r.domain_mismatch, status: r.status, rejection_reason: r.rejection_reason, decided_at: iso(r.decided_at), created_at: iso(r.created_at)
});
const paymentView = (p) => ({ status: p.status, amount: p.amount, currency: p.currency, reference: p.reference, note: p.note, updated_by: p.updated_by_name, updated_at: iso(p.updated_at) });
const accountView = (a) => (a ? {
  id: a.id, email: a.email, status: a.status, password_set: !!a.password_hash, activation_override: !!a.activation_override, override_note: a.override_note,
  suspension_reason: a.suspension_reason, suspended_at: iso(a.suspended_at), activated_at: iso(a.activated_at), last_login_at: iso(a.last_login_at),
  password_changed_at: iso(a.password_changed_at), created_at: iso(a.created_at)
} : null);
const sessionView = (s) => (s ? {
  device: L.deviceSummary(s.user_agent), ip: s.ip, signed_in_at: iso(s.created_at), last_seen: iso(s.last_seen), expires_at: iso(s.expires_at), idle_minutes: L.idleMinutes()
} : null);

// ---- list ------------------------------------------------------------------------------------------------
router.get('/', wrap((req, res) => {
  const tab = ['pending', 'approved', 'rejected', 'accounts'].includes(req.query.tab) ? req.query.tab : 'pending';
  const q = String(req.query.q || '').trim().slice(0, 100);
  const status = String(req.query.status || '');
  const like = `%${likeEscape(q)}%`;
  const counts = {
    pending: db.get("SELECT COUNT(*) AS n FROM employer_registrations WHERE status = 'Pending'").n,
    approved: db.get("SELECT COUNT(*) AS n FROM employer_registrations WHERE status = 'Approved'").n,
    rejected: db.get("SELECT COUNT(*) AS n FROM employer_registrations WHERE status = 'Rejected'").n,
    accounts: db.get('SELECT COUNT(*) AS n FROM employer_accounts').n
  };
  const [now, idle] = [L.nowSql(), sec.sqlDate(new Date(Date.now() - L.idleMinutes() * 60000))];
  const search = q ? "AND (r.company_name LIKE ? ESCAPE '\\' OR r.work_email LIKE ? ESCAPE '\\' OR r.recruiter_name LIKE ? ESCAPE '\\' OR r.website_domain LIKE ? ESCAPE '\\' OR ('EMP-' || printf('%05d', r.id)) LIKE ? ESCAPE '\\')" : '';
  const sp = q ? [like, like, like, like, like] : [];
  let items;
  if (tab === 'accounts') {
    const filter = ACCOUNT_STATUSES.includes(status) ? 'AND a.status = ?' : '';
    items = db.all(`SELECT a.id AS account_id, a.status AS account_status, a.last_login_at, a.created_at AS account_created, a.password_hash IS NOT NULL AS password_set,
        r.id, r.company_name, r.work_email, r.recruiter_name, r.phone_verified_at IS NOT NULL AS phone_verified, p.status AS payment_status,
        EXISTS (SELECT 1 FROM employer_sessions s WHERE s.account_id = a.id AND s.expires_at > ? AND s.last_seen > ?) AS signed_in
      FROM employer_accounts a JOIN employer_registrations r ON r.id = a.registration_id JOIN employer_payments p ON p.registration_id = r.id
      WHERE 1 = 1 ${search} ${filter} ORDER BY a.created_at DESC, a.id DESC LIMIT 300`, now, idle, ...sp, ...(filter ? [status] : []))
      .map((x) => ({ ...x, reference: L.refCode(x.id), password_set: !!x.password_set, phone_verified: !!x.phone_verified, signed_in: !!x.signed_in, last_login_at: iso(x.last_login_at), account_created: iso(x.account_created) }));
  } else {
    const filter = PAYMENT_STATUSES.includes(status) ? 'AND p.status = ?' : '';
    items = db.all(`SELECT r.*, p.status AS payment_status, a.id AS account_id, a.status AS account_status
      FROM employer_registrations r JOIN employer_payments p ON p.registration_id = r.id LEFT JOIN employer_accounts a ON a.registration_id = r.id
      WHERE r.status = ? ${search} ${filter} ORDER BY r.created_at DESC, r.id DESC LIMIT 300`, TABS[tab], ...sp, ...(filter ? [status] : []))
      .map((x) => ({ ...regView(x), payment_status: x.payment_status, account_id: x.account_id, account_status: x.account_status }));
  }
  res.json({ tab, counts, items });
}));

// ---- detail ------------------------------------------------------------------------------------------------
router.get('/:id', wrap((req, res) => {
  const reg = loadReg(req);
  const acc = loadAccount(reg.id);
  const tok = acc ? db.get('SELECT kind, created_at, expires_at, used_at FROM employer_tokens WHERE account_id = ? ORDER BY id DESC LIMIT 1', acc.id) : null;
  res.json({
    registration: regView(reg),
    payment: paymentView(loadPayment(reg.id)),
    payment_history: db.all('SELECT * FROM employer_payment_history WHERE registration_id = ? ORDER BY id DESC', reg.id)
      .map((h) => ({ from_status: h.from_status, to_status: h.to_status, amount: h.amount, currency: h.currency, reference: h.reference, note: h.note, admin_name: h.admin_name, created_at: iso(h.created_at) })),
    history: db.all('SELECT * FROM employer_approval_history WHERE registration_id = ? ORDER BY id DESC', reg.id)
      .map((h) => ({ action: h.action, from_status: h.from_status, to_status: h.to_status, note: h.note, admin_name: h.admin_name, created_at: iso(h.created_at) })),
    account: accountView(acc),
    session: acc ? sessionView(L.liveSession(acc.id)) : null,
    last_link: tok ? { kind: tok.kind, sent_at: iso(tok.created_at), expires_at: iso(tok.expires_at), used: !!tok.used_at, expired: !tok.used_at && tok.expires_at <= L.nowSql() } : null,
    policy: { invite_hours: L.INVITE_HOURS, session_hours: L.sessionHours(), idle_minutes: L.idleMinutes() }
  });
}));

// ---- approval ------------------------------------------------------------------------------------------------
router.post('/:id/approve', wrap(async (req, res) => {
  const reg = loadReg(req);
  const { note } = new Validator(req.body).str('note', 'Note', { max: 500, required: false }).done();
  if (reg.status !== 'Pending') throw new HttpError(409, `Only a Pending registration can be approved (this one is ${reg.status}).`);
  db.transaction(() => {
    db.run("UPDATE employer_registrations SET status = 'Approved', decided_at = datetime('now'), decided_by = ?, rejection_reason = NULL, updated_at = datetime('now') WHERE id = ? AND status = 'Pending'", req.user.id, reg.id);
    history(req, reg.id, 'Approved', 'Pending', 'Approved', note);
  });
  sec.audit(req, 'employer.approve', 'employer_registration', reg.id, { company: reg.company_name });
  const m = L.mails.approved(reg);
  const emailed = await L.mail(reg.work_email, m.subject, m.text);
  res.json({ ok: true, status: 'Approved', emailed });
}));

router.post('/:id/reject', wrap(async (req, res) => {
  const reg = loadReg(req);
  const { reason } = new Validator(req.body).str('reason', 'Reason', { min: 5, max: 500 }).done();
  if (reg.status !== 'Pending') throw new HttpError(409, `Only a Pending registration can be rejected (this one is ${reg.status}).`);
  db.transaction(() => {
    db.run("UPDATE employer_registrations SET status = 'Rejected', decided_at = datetime('now'), decided_by = ?, rejection_reason = ?, updated_at = datetime('now') WHERE id = ? AND status = 'Pending'", req.user.id, reason, reg.id);
    history(req, reg.id, 'Rejected', 'Pending', 'Rejected', reason);
  });
  sec.audit(req, 'employer.reject', 'employer_registration', reg.id, { company: reg.company_name });
  const m = L.mails.rejected(reg, reason);
  const emailed = await L.mail(reg.work_email, m.subject, m.text);
  res.json({ ok: true, status: 'Rejected', emailed });
}));

router.post('/:id/reopen', wrap((req, res) => {
  const reg = loadReg(req);
  const { note } = new Validator(req.body).str('note', 'Note', { max: 500, required: false }).done();
  if (reg.status !== 'Rejected') throw new HttpError(409, 'Only a Rejected registration can be reopened.');
  try {
    db.transaction(() => {
      db.run("UPDATE employer_registrations SET status = 'Pending', decided_at = NULL, decided_by = NULL, updated_at = datetime('now') WHERE id = ?", reg.id);
      history(req, reg.id, 'Reopened', 'Rejected', 'Pending', note);
    });
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new HttpError(409, 'Another open registration already uses this email or company, so this one cannot be reopened.');
    throw e;
  }
  sec.audit(req, 'employer.reopen', 'employer_registration', reg.id);
  res.json({ ok: true, status: 'Pending' });
}));

// ---- payment (manual) ------------------------------------------------------------------------------------------
router.put('/:id/payment', wrap((req, res) => {
  const reg = loadReg(req);
  const v = new Validator(req.body)
    .oneOf('status', 'Payment status', PAYMENT_STATUSES)
    .num('amount', 'Amount', { min: 0, max: 1000000000 })
    .str('currency', 'Currency', { max: 3, required: false })
    .str('reference', 'Reference', { max: 120, required: false })
    .str('note', 'Note', { max: 500, required: false }).done();
  const currency = (v.currency || 'INR').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(422, 'Please correct the highlighted fields.', { currency: 'Use a 3-letter currency code, for example INR.' });
  const before = loadPayment(reg.id);
  let activated = false;
  db.transaction(() => {
    db.run("UPDATE employer_payments SET status = ?, amount = ?, currency = ?, reference = ?, note = ?, updated_by = ?, updated_by_name = ?, updated_at = datetime('now') WHERE registration_id = ?",
      v.status, v.amount, currency, v.reference || null, v.note || null, req.user.id, adminName(req), reg.id);
    db.run('INSERT INTO employer_payment_history (registration_id, from_status, to_status, amount, currency, reference, note, admin_id, admin_name) VALUES (?,?,?,?,?,?,?,?,?)',
      reg.id, before.status, v.status, v.amount, currency, v.reference || null, v.note || null, req.user.id, adminName(req));
    const acc = loadAccount(reg.id);
    // activation rule: a Paid payment activates an account that was waiting for it
    if (v.status === 'Paid' && acc && acc.status === 'Pending Activation') {
      db.run("UPDATE employer_accounts SET status = 'Active', activated_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", acc.id);
      history(req, reg.id, 'Account activated', 'Pending Activation', 'Active', 'Payment marked as Paid.');
      activated = true;
    }
  });
  sec.audit(req, 'employer.payment', 'employer_registration', reg.id, { from: before.status, to: v.status, amount: v.amount, activated });
  res.json({ ok: true, payment: paymentView(loadPayment(reg.id)), account_activated: activated });
}));

// ---- account (admin-controlled) ------------------------------------------------------------------------------
function needAccount(reg) {
  const acc = loadAccount(reg.id);
  if (!acc) throw new HttpError(404, 'This registration has no employer account yet.');
  return acc;
}
router.post('/:id/account', wrap(async (req, res) => {
  const reg = loadReg(req);
  if (reg.status !== 'Approved') throw new HttpError(409, 'An account can only be created for an Approved registration.');
  if (loadAccount(reg.id)) throw new HttpError(409, 'This registration already has an account.');
  const paid = loadPayment(reg.id).status === 'Paid';
  let acc;
  try {
    acc = db.transaction(() => {
      const r = db.run('INSERT INTO employer_accounts (registration_id, email, status, activated_at, created_by) VALUES (?,?,?,?,?)',
        reg.id, reg.work_email, paid ? 'Active' : 'Pending Activation', paid ? L.nowSql() : null, req.user.id);
      history(req, reg.id, 'Account created', null, paid ? 'Active' : 'Pending Activation',
        paid ? 'Invitation sent. Payment is Paid, so the account is Active.' : 'Invitation sent. The account stays inactive until payment is Paid.');
      return db.get('SELECT * FROM employer_accounts WHERE id = ?', Number(r.lastInsertRowid));
    });
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new HttpError(409, 'An account with this email address already exists.');
    throw e;
  }
  const token = L.issueToken(acc.id, 'invite', L.INVITE_HOURS * 3600000);
  const m = L.mails.invite(reg, token);
  const emailed = await L.mail(reg.work_email, m.subject, m.text);
  sec.audit(req, 'employer.account_create', 'employer_account', acc.id, { registration: reg.id, status: acc.status });
  res.status(201).json({ ok: true, account: accountView(acc), emailed });
}));

router.post('/:id/account/resend-invite', wrap(async (req, res) => {
  const reg = loadReg(req);
  const acc = needAccount(reg);
  if (acc.password_hash) throw new HttpError(409, 'The employer has already chosen a password. Send a password reset link instead.');
  if (acc.status === 'Suspended') throw new HttpError(409, 'The account is suspended. Activate it before sending a new invitation.');
  const token = L.issueToken(acc.id, 'invite', L.INVITE_HOURS * 3600000);
  const m = L.mails.invite(reg, token);
  const emailed = await L.mail(reg.work_email, m.subject, m.text);
  db.transaction(() => history(req, reg.id, 'Invitation re-sent', null, null, null));
  sec.audit(req, 'employer.invite_resend', 'employer_account', acc.id);
  res.json({ ok: true, emailed });
}));

router.post('/:id/account/reset-link', wrap(async (req, res) => {
  const reg = loadReg(req);
  const acc = needAccount(reg);
  if (acc.status === 'Suspended') throw new HttpError(409, 'The account is suspended. Activate it before sending a reset link.');
  const token = L.issueToken(acc.id, 'reset', L.ADMIN_RESET_HOURS * 3600000);
  const m = L.mails.reset(reg, token, L.ADMIN_RESET_HOURS * 60);
  const emailed = await L.mail(reg.work_email, m.subject, m.text);
  db.transaction(() => history(req, reg.id, 'Password reset link sent', null, null, null));
  sec.audit(req, 'employer.reset_link', 'employer_account', acc.id);
  res.json({ ok: true, emailed });
}));

router.post('/:id/account/activate', wrap((req, res) => {
  const reg = loadReg(req);
  const acc = needAccount(reg);
  const v = new Validator(req.body).bool('override').str('note', 'Note', { max: 500, required: false }).done();
  if (acc.status === 'Active') throw new HttpError(409, 'The account is already Active.');
  const paid = loadPayment(reg.id).status === 'Paid';
  if (!paid) {
    if (!v.override) throw new HttpError(409, 'Payment is not marked Paid, so the account cannot be activated. Mark the payment as Paid, or confirm an override with a note.', undefined);
    if (!v.note || v.note.length < 5) throw new HttpError(422, 'Please correct the highlighted fields.', { note: 'A note of at least 5 characters is required to override the payment rule.' });
  }
  db.transaction(() => {
    db.run("UPDATE employer_accounts SET status = 'Active', activated_at = datetime('now'), suspension_reason = NULL, suspended_at = NULL, activation_override = ?, override_note = ?, updated_at = datetime('now') WHERE id = ?",
      paid ? acc.activation_override : 1, paid ? acc.override_note : v.note, acc.id);
    history(req, reg.id, paid ? 'Account activated' : 'Account activated (payment override)', acc.status, 'Active', paid ? v.note : v.note);
  });
  sec.audit(req, paid ? 'employer.activate' : 'employer.activate_override', 'employer_account', acc.id, paid ? undefined : { note: v.note, payment: loadPayment(reg.id).status });
  res.json({ ok: true, account: accountView(loadAccount(reg.id)) });
}));

router.post('/:id/account/suspend', wrap((req, res) => {
  const reg = loadReg(req);
  const acc = needAccount(reg);
  const { reason } = new Validator(req.body).str('reason', 'Reason', { min: 3, max: 300 }).done();
  if (acc.status === 'Suspended') throw new HttpError(409, 'The account is already suspended.');
  db.transaction(() => {
    db.run("UPDATE employer_accounts SET status = 'Suspended', suspension_reason = ?, suspended_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", reason, acc.id);
    L.endSessions(acc.id);
    history(req, reg.id, 'Account suspended', acc.status, 'Suspended', reason);
  });
  sec.audit(req, 'employer.suspend', 'employer_account', acc.id, { reason });
  res.json({ ok: true, account: accountView(loadAccount(reg.id)) });
}));

router.post('/:id/account/force-logout', wrap((req, res) => {
  const reg = loadReg(req);
  const acc = needAccount(reg);
  const ended = L.endSessions(acc.id);
  db.transaction(() => history(req, reg.id, 'Session ended by admin', null, null, ended ? 'Signed out of the active session.' : 'There was no active session.'));
  sec.audit(req, 'employer.force_logout', 'employer_account', acc.id, { ended: ended > 0 });
  res.json({ ok: true, ended: ended > 0 });
}));

module.exports = router;
