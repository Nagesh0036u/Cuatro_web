'use strict';
/** Five-stage application tracking, job reports, and the PDF text reader (regression test). */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, Client } = require('./helpers');

let ctx; let admin; let student; let jobId;
const newClient = async () => { const c = new Client(ctx.base); await c.init(); return c; };

before(async () => {
  ctx = await startServer();
  const { createAdmin } = require('../server/bootstrap');
  await createAdmin({ email: 'admin@test.local', password: 'AdminPass123!', name: 'Admin' });
  admin = await newClient();
  const a = await admin.post('/api/auth/admin/login', { email: 'admin@test.local', password: 'AdminPass123!' }); admin.csrf = a.json.csrfToken;
  // a student made directly in the database (the sign-up e-mail flow is covered in api.test.js)
  const sec = require('../server/security');
  const hash = await sec.hashPassword('Student123');
  const u = ctx.db.run("INSERT INTO users (full_name, email, password_hash, role, contact_number) VALUES ('Track Student','track@test.local',?, 'student','9876543210')", hash);
  ctx.db.run("INSERT INTO student_profiles (user_id, skills, degree, onboarding_step) VALUES (?, 'Python, SQL', 'B.E', 4)", Number(u.lastInsertRowid));
  student = await newClient();
  const s = await student.post('/api/auth/student/login', { email: 'track@test.local', password: 'Student123' }); student.csrf = s.json.csrfToken;
  const company = await admin.post('/api/admin/companies', { name: 'Track Works', industry: 'Fintech', company_type: 'Startup', headquarters: 'Pune', status: 'published' });
  assert.equal(company.status, 201, JSON.stringify(company.json));
  const job = await admin.post('/api/admin/jobs', { title: 'Python Developer', category_id: 1, company_name: 'Track Works', description: 'Build Python services for payments clients.', skills: 'Python, SQL', location: 'Pune', employment_type: 'Full-time', work_mode: 'Hybrid', experience_years_min: 0, publish: true });
  jobId = job.json.id;
  ctx.db.run("INSERT INTO resumes (student_id, stored_name, original_name, file_type, file_size, extracted_text, is_current) SELECT id, 'x.txt', 'cv.txt', 'txt', 10, 'Python SQL developer with projects', 1 FROM student_profiles WHERE user_id = ?", Number(u.lastInsertRowid));
});
after(async () => { await ctx.close(); });

describe('five-stage application tracking', () => {
  test('every detailed status maps to one of the five stages', () => {
    const { trackingStage, TRACKING_STAGES } = require('../server/services');
    assert.deepEqual(TRACKING_STAGES, ['Applied', 'Under Review', 'Shortlisted', 'Rejected', 'Selected']);
    const map = { 'Application Submitted': 'Applied', 'Under Review': 'Under Review', 'Assessment Pending': 'Under Review', Shortlisted: 'Shortlisted', 'Interview Scheduled': 'Shortlisted', 'Interview Completed': 'Shortlisted', Rejected: 'Rejected', Selected: 'Selected', Withdrawn: 'Withdrawn' };
    for (const [status, stage] of Object.entries(map)) assert.equal(trackingStage(status), stage, status);
  });

  test('the student sees the stage, company and logo fields that follow the admin\'s actions', async () => {
    const applied = await student.post('/api/student/applications', { job_id: jobId, applicant_name: 'Track Student', applicant_email: 'track@test.local', applicant_phone: '9876543210', confirmed: true });
    assert.equal(applied.status, 201, JSON.stringify(applied.json));
    const code = applied.json.application_id;
    const stageNow = async () => (await student.get('/api/student/applications')).json.applications[0];
    let row = await stageNow();
    assert.equal(row.stage, 'Applied'); assert.equal(row.company, 'Track Works'); assert.equal(row.company_slug, 'track-works'); assert.equal(row.company_logo, null);
    for (const [status, stage, extra] of [['Under Review', 'Under Review'], ['Shortlisted', 'Shortlisted'], ['Interview Scheduled', 'Shortlisted', { interview_at: '2030-05-01T10:30', interview_details: 'Video call' }], ['Selected', 'Selected']]) {
      assert.equal((await admin.post(`/api/admin/applications/${code}/status`, { status, ...(extra || {}) })).status, 200, status);
      row = await stageNow(); assert.equal(row.stage, stage, `${status} -> ${stage}`); assert.equal(row.status, status, 'the detailed status is still available');
      assert.ok(row.applied_at && row.updated_at, 'application date and last updated date are returned');
    }
    const detail = (await student.get(`/api/student/applications/${code}`)).json.application;
    assert.equal(detail.stage, 'Selected');
  });

  test('a withdrawn application is shown as Withdrawn and another student cannot see it', async () => {
    const other = await newClient();
    assert.equal((await other.get('/api/student/applications')).status, 401);
    ctx.db.run("UPDATE applications SET current_status = 'Application Submitted'");
    const code = ctx.db.get('SELECT application_code FROM applications').application_code;
    assert.equal((await student.post(`/api/student/applications/${code}/withdraw`, {})).status, 200);
    assert.equal((await student.get('/api/student/applications')).json.applications[0].stage, 'Withdrawn');
  });
});

describe('reported jobs', () => {
  const report = (c, body, id = jobId) => c.post(`/api/jobs/${id}/report`, body);
  test('visitors can report a job once, with validation', async () => {
    const visitor = await newClient();
    const reasons = (await visitor.get('/api/job-report-reasons')).json.reasons;
    assert.ok(reasons.length >= 5);
    assert.equal((await report(visitor, { reason: 'Because' })).status, 422);
    assert.equal((await report(visitor, { reason: reasons[0], email: 'not-an-email' })).status, 422);
    assert.equal((await report(visitor, { reason: reasons[0] }, 999999)).status, 404);
    const ok = await report(visitor, { reason: reasons[1], details: 'They asked me to pay a fee before the interview.' });
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    assert.equal((await report(visitor, { reason: reasons[1] })).status, 409, 'one report per person per job');
    const draft = await admin.post('/api/admin/jobs', { title: 'Hidden draft job', category_id: 1, description: 'A draft job nobody can see yet.', location: 'Pune', employment_type: 'Full-time', work_mode: 'Hybrid' });
    assert.equal((await report(await newClient(), { reason: reasons[0] }, draft.json.id)).status, 404, 'draft jobs cannot be reported');
  });

  test('a signed-in student can report too, and the admin reviews the reports', async () => {
    assert.equal((await report(student, { reason: 'Duplicate listing' })).status, 201);
    assert.equal((await student.get('/api/admin/job-reports')).status, 403);
    assert.equal((await (await newClient()).get('/api/admin/job-reports')).status, 401);
    const list = (await admin.get('/api/admin/job-reports')).json;
    assert.equal(list.reports.length, 2); assert.equal(list.counts.open, 2); assert.equal(list.reports[0].reports_for_job, 2);
    assert.ok(list.reports.some((r) => r.reporter === 'track@test.local'));
    const id = list.reports[0].id;
    assert.equal((await admin.post(`/api/admin/job-reports/${id}/status`, { status: 'bogus' })).status, 422);
    assert.equal((await admin.post(`/api/admin/job-reports/${id}/status`, { status: 'reviewed', note: 'Checked, the fee request is real.' })).status, 200);
    assert.equal((await admin.get('/api/admin/job-reports?status=reviewed')).json.reports.length, 1);
    assert.equal((await admin.get('/api/admin/job-reports?q=Duplicate')).json.reports.length, 1);
    assert.equal((await admin.post(`/api/admin/job-reports/9999/status`, { status: 'dismissed' })).status, 404);
    assert.equal((await admin.post(`/api/admin/jobs/${jobId}/status`, { action: 'unpublish' })).status, 200);
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'job_report.reviewed'"), 'review is audit logged');
  });
});

describe('PDF text reading', () => {
  test('different PDFs never return the same text (regression)', async () => {
    const { extractText } = require('../server/resumeParser');
    const { pdf, SAMPLES } = require('../scripts/seed-resume-samples.js');
    const files = SAMPLES.filter((s) => (s.type || s.file_type) === 'pdf').slice(0, 3).map((s) => pdf(s));
    assert.ok(files.length >= 3);
    const texts = [];
    for (const f of files) texts.push(await extractText('pdf', f));
    assert.equal(new Set(texts).size, texts.length, 'each PDF has its own text');
    assert.ok(texts.every((t) => t.length > 200));
  });
});
