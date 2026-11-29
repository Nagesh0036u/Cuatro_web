'use strict';
/**
 * Job reports: visitors and students can report a suspicious or wrong job; administrators review them.
 *   POST /api/jobs/:id/report                  public (rate limited, one report per person per job)
 *   GET  /api/admin/job-reports                admin list (filters: status, q)
 *   POST /api/admin/job-reports/:id/status     admin: open | reviewed | dismissed (+ note)
 */
const crypto = require('crypto');
const express = require('express');
const db = require('../../db');
const sec = require('../../security');
const { Validator, wrap, HttpError, iso, likeEscape } = require('../../util');

const REASONS = ['Fake or misleading job', 'Asks for money or personal documents', 'Offensive or discriminatory content', 'Duplicate listing', 'Already filled or expired', 'Wrong or missing information', 'Other'];
const STATUSES = ['open', 'reviewed', 'dismissed'];

function migrate(conn) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS job_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      details TEXT,
      reporter_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reporter_key TEXT NOT NULL,                 -- user id or a hash of the address: one report per person per job
      reporter_email TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','dismissed')),
      admin_note TEXT,
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (job_id, reporter_key)
    );
    CREATE INDEX IF NOT EXISTS idx_job_reports_status ON job_reports(status, created_at);
  `);
}

function mountApi(api) {
  const pub = express.Router();
  pub.get('/job-report-reasons', (_req, res) => res.json({ reasons: REASONS }));
  pub.post('/jobs/:id/report', sec.rateLimit('job-report', 8, 3600), wrap((req, res) => {
    const job = db.get("SELECT id, title FROM jobs WHERE id = ? AND status IN ('published','closed')", parseInt(req.params.id, 10) || 0);
    if (!job) throw new HttpError(404, 'This job could not be found.');
    const v = new Validator(req.body).oneOf('reason', 'Reason', REASONS).str('details', 'Details', { max: 1000, required: false }).done();
    let email = String((req.body && req.body.email) || '').trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(422, 'Please correct the highlighted fields.', { email: 'Enter a valid email address or leave it empty.' });
    if (req.user && req.user.email) email = req.user.email;
    const key = req.user ? `u${req.user.id}` : `i${crypto.createHash('sha256').update(String(req.ip)).digest('hex').slice(0, 24)}`;
    try {
      db.run('INSERT INTO job_reports (job_id, reason, details, reporter_user_id, reporter_key, reporter_email) VALUES (?,?,?,?,?,?)',
        job.id, v.reason, v.details || null, req.user ? req.user.id : null, key, email || null);
    } catch (e) {
      if (/UNIQUE/i.test(e.message)) throw new HttpError(409, 'You have already reported this job. Our team will review it.');
      throw e;
    }
    res.status(201).json({ ok: true, message: 'Thank you. Your report was sent to our team.' });
  }));
  api.use('/', pub);

  const admin = express.Router();
  admin.use(sec.requireAdmin);
  admin.get('/', (req, res) => {
    const where = []; const params = [];
    if (STATUSES.includes(req.query.status)) { where.push('r.status = ?'); params.push(req.query.status); }
    if (req.query.q) { const k = `%${likeEscape(req.query.q)}%`; where.push("(j.title LIKE ? ESCAPE '\\' OR j.company_name LIKE ? ESCAPE '\\' OR r.reason LIKE ? ESCAPE '\\')"); params.push(k, k, k); }
    const rows = db.all(
      `SELECT r.*, j.title AS job_title, j.company_name, j.status AS job_status,
         (SELECT COUNT(*) FROM job_reports x WHERE x.job_id = r.job_id) AS reports_for_job
       FROM job_reports r JOIN jobs j ON j.id = r.job_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY (r.status = 'open') DESC, r.created_at DESC, r.id DESC LIMIT 300`, ...params);
    res.json({
      reports: rows.map((r) => ({ id: r.id, job_id: r.job_id, job_title: r.job_title, company: r.company_name, job_status: r.job_status, reason: r.reason, details: r.details,
        reporter: r.reporter_email || (r.reporter_user_id ? 'Signed-in student' : 'Anonymous visitor'), status: r.status, admin_note: r.admin_note, reports_for_job: r.reports_for_job,
        created_at: iso(r.created_at), reviewed_at: iso(r.reviewed_at) })),
      counts: db.all('SELECT status, COUNT(*) AS n FROM job_reports GROUP BY status').reduce((o, r) => ({ ...o, [r.status]: r.n }), { open: 0, reviewed: 0, dismissed: 0 })
    });
  });
  admin.post('/:id/status', wrap((req, res) => {
    const id = parseInt(req.params.id, 10) || 0;
    const r = db.get('SELECT * FROM job_reports WHERE id = ?', id);
    if (!r) throw new HttpError(404, 'Report not found.');
    const v = new Validator(req.body).oneOf('status', 'Status', STATUSES).str('note', 'Note', { max: 500, required: false }).done();
    db.run("UPDATE job_reports SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?", v.status, v.note || null, req.user.id, id);
    sec.audit(req, 'job_report.' + v.status, 'job', r.job_id, { report: id });
    res.json({ ok: true });
  }));
  api.use('/admin/job-reports', admin);
}

module.exports = { migrate, mountApi, REASONS };
