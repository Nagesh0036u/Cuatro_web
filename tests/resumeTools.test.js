'use strict';
// Run with: node --test tests/resumeTools.test.js
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, Client, makeDocx, makePdf } = require('./helpers');

let ctx; let admin; let student; let anon;
const ADMIN = { email: 'rt-admin@test.local', password: 'AdminPass123!' };
const mailbox = () => require('../server/mailer').outbox;

async function newClient() { const c = new Client(ctx.base); await c.init(); return c; }

async function registerStudent(name, email) {
  const c = await newClient();
  const s = await c.post('/api/auth/student/register/send-code', { email });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  const code = /\b(\d{6})\b/.exec(mailbox()[mailbox().length - 1].text)[1];
  const v = await c.post('/api/auth/student/register/verify-code', { email, code });
  assert.equal(v.status, 200);
  const r = await c.post('/api/auth/student/register', {
    verify_token: v.json.verifyToken, full_name: name, email, contact_number: '+91 9876543210', password: 'Student123', confirm_password: 'Student123',
    college: 'Test University', degree: "Bachelor's degree", specialisation: 'Computer Science', graduation_year: 2025, skills: 'Python, SQL', location: 'Bengaluru'
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  c.csrf = r.json.csrfToken;
  return c;
}

before(async () => {
  ctx = await startServer();
  const { createAdmin } = require('../server/bootstrap');
  await createAdmin({ ...ADMIN, name: 'RT Admin' });
  admin = await newClient();
  const r = await admin.post('/api/auth/admin/login', ADMIN);
  assert.equal(r.status, 200);
  admin.csrf = r.json.csrfToken;
  student = await registerStudent('Rita Rao', 'rita@test.local');
  anon = await newClient();
});
after(async () => { await ctx.close(); });

// ------------------------------------------------------------------------------------------------
// sample resume texts
// ------------------------------------------------------------------------------------------------
const GOOD = [
  'Priya Nair', 'priya.nair@example.com | +91 98765 43210 | linkedin.com/in/priya-nair | github.com/priyan', '',
  'Professional Summary', 'Data analyst with 3 years of experience building dashboards and automating reporting using Python, SQL and Power BI for retail and finance teams, focused on clear insights.', '',
  'Skills', 'Python, SQL, Power BI, Excel, Tableau, Pandas, Machine Learning, Git, Statistics, Data Visualization, ETL', '',
  'Experience', 'Data Analyst | Acme Retail | Jan 2022 - Present',
  '\u2022 Built 12 Power BI dashboards used by 40+ managers, cutting reporting time by 35%',
  '\u2022 Automated weekly ETL in Python, saving 10 hours per week',
  '\u2022 Reduced data errors by 22% through SQL validation checks',
  '\u2022 Led a team of 3 analysts to deliver forecasting for 150 stores',
  'Junior Analyst | Beta Corp | Jun 2020 - Dec 2021',
  '\u2022 Analysed sales of 2 million records to find 5 growth segments',
  '\u2022 Created monthly reports for 8 stakeholders', '',
  'Education', 'B.Tech in Computer Science, National Institute of Technology, 2016 - 2020', '',
  'Projects', 'Churn Predictor - Python, scikit-learn: built a model with 87% accuracy on 50,000 customers. Deployed with Flask and Docker for the support team to use every week.', '',
  'Certifications', 'Google Data Analytics Certificate, Coursera, 2021', '',
  'Achievements', '\u2022 Winner, Hackathon 2021', 'Languages', 'English, Hindi'
];
const GOOD_TEXT = GOOD.join('\n');
const POOR_TEXT = 'John Smith\nI am a hard working person looking for a job in any company. I like to work in a team and learn new things quickly and I am good at many things.';
const NO_PROJECTS = GOOD.filter((l) => !/^Projects$|^Churn Predictor|^Certifications$|^Google Data/.test(l)).join('\n');

function scoreForm(filename, content, fields = {}, type = 'application/octet-stream') {
  const form = new FormData();
  form.append('resume', new Blob([content], { type }), filename);
  Object.entries(fields).forEach(([k, v]) => form.append(k, String(v)));
  return form;
}
const score = (c, filename, content, fields) => c.request('POST', '/api/resume-tools/score', { form: scoreForm(filename, content, fields) });

// ------------------------------------------------------------------------------------------------
describe('resume score checker', () => {
  test('a complete, quantified resume scores high and explains its sections', async () => {
    const r = await score(anon, 'good.txt', GOOD_TEXT);
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.score >= 85, `score ${r.json.score}`);
    assert.equal(r.json.sections.length, 10);
    assert.equal(r.json.sections.reduce((a, s) => a + s.weight, 0), 100);
    const contact = r.json.sections.find((s) => s.key === 'contact');
    assert.equal(contact.status, 'Good');
    assert.ok(contact.evidence.some((e) => e.includes('priya.nair@example.com')), 'evidence names the detected email');
    const skills = r.json.sections.find((s) => s.key === 'skills');
    assert.ok(skills.evidence[0].startsWith('1') || /^\d+ recognised skills/.test(skills.evidence[0]));
    assert.ok(r.json.skills.includes('Python') && r.json.skills.includes('SQL'));
    assert.deepEqual(r.json.missing_sections, []);
    assert.equal(r.json.weights.experience, 20);
    assert.match(r.json.method, /rule-based/);
    assert.ok(!/\bAI\b/.test(JSON.stringify(r.json)), 'the report never claims to be AI');
  });

  test('a short vague resume scores low with concrete, prioritised suggestions', async () => {
    const r = await score(anon, 'poor.txt', POOR_TEXT);
    assert.equal(r.status, 200);
    assert.ok(r.json.score <= 25, `score ${r.json.score}`);
    for (const s of ['Work experience', 'Education', 'Technical skills', 'Contact information']) assert.ok(r.json.missing_sections.includes(s), `missing: ${s}`);
    assert.ok(r.json.suggestions.length >= 5);
    assert.equal(r.json.suggestions[0].rank, 1);
    assert.equal(r.json.suggestions[0].priority, 'High');
    const pts = r.json.suggestions.map((s) => s.potential_points);
    assert.deepEqual([...pts].sort((a, b) => b - a), pts, 'suggestions are ordered by potential points');
    assert.ok(r.json.suggestions.some((s) => /email/i.test(s.text)));
    r.json.suggestions.forEach((s) => assert.ok(s.text.length > 20 && s.section));
  });

  test('the same input always gives the same result', async () => {
    const a = await score(anon, 'good.txt', GOOD_TEXT);
    const b = await score(anon, 'again.txt', GOOD_TEXT);
    assert.deepEqual(a.json, b.json);
    const c = await score(student, 'poor.txt', POOR_TEXT);
    const d = await score(anon, 'poor2.txt', POOR_TEXT);
    assert.deepEqual(c.json, d.json);
  });

  test('missing sections are reported when parts of the resume are left out', async () => {
    const full = (await score(anon, 'full.txt', GOOD_TEXT)).json;
    const r = (await score(anon, 'partial.txt', NO_PROJECTS)).json;
    assert.ok(r.score < full.score);
    assert.ok(r.missing_sections.includes('Projects'));
    assert.ok(r.missing_sections.includes('Certifications'));
    assert.ok(r.suggestions.some((s) => s.section === 'projects'));
  });

  test('bullets without numbers or action verbs lower the impact score', async () => {
    const weak = GOOD_TEXT.replace(/\u2022 Built 12 Power BI dashboards used by 40\+ managers, cutting reporting time by 35%/, '\u2022 Responsible for the dashboards')
      .replace(/\u2022 Automated weekly ETL in Python, saving 10 hours per week/, '\u2022 Worked on the ETL')
      .replace(/\u2022 Reduced data errors by 22% through SQL validation checks/, '\u2022 Helped with data checks')
      .replace(/\u2022 Led a team of 3 analysts to deliver forecasting for 150 stores/, '\u2022 Part of the forecasting team')
      .replace(/\u2022 Analysed sales of 2 million records to find 5 growth segments/, '\u2022 Sales analysis')
      .replace(/\u2022 Created monthly reports for 8 stakeholders/, '\u2022 Monthly reports');
    const a = (await score(anon, 'strong.txt', GOOD_TEXT)).json; const b = (await score(anon, 'weak.txt', weak)).json;
    const impact = (x) => x.sections.find((s) => s.key === 'impact');
    assert.ok(impact(b).points < impact(a).points - 6);
    assert.ok(b.suggestions.some((s) => s.section === 'impact' && /number/i.test(s.text)));
  });

  test('DOCX and several different PDFs are read independently', async () => {
    const docx = makeDocx(GOOD.filter(Boolean).map((l) => l.replace(/&/g, '&amp;')));
    const d = await score(anon, 'good.docx', docx);
    assert.equal(d.status, 200, d.text);
    assert.equal(d.json.file_type, 'docx');
    assert.ok(d.json.score >= 60, `docx score ${d.json.score}`);

    const { SAMPLES, pdf } = require('../scripts/seed-resume-samples');
    const pdfs = SAMPLES.filter((s) => s.type === 'pdf').slice(0, 3);
    const results = [];
    for (const s of pdfs) {
      const r = await score(anon, 'resume.pdf', pdf(s));
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.file_type, 'pdf');
      assert.ok(r.json.score >= 80, `${s.name}: ${r.json.score}`);
      assert.ok(r.json.contact.email.startsWith(s.name.split(' ')[0].toLowerCase()), `email of ${s.name}`);
      results.push(r.json.contact.email);
    }
    assert.equal(new Set(results).size, pdfs.length, 'each PDF is analysed on its own text');
  });

  test('target role: keyword coverage for a published job and for a category', async () => {
    const created = await admin.post('/api/admin/jobs', {
      title: 'Python Data Engineer', category_id: 1, description: 'Build data pipelines using Python and SQL for analytics.', responsibilities: 'Build pipelines',
      skills: 'Python, SQL, Kubernetes, Machine Learning', qualifications: "Bachelor's degree", experience_level: '1-3 years', experience_years_min: 0,
      location: 'Bengaluru', employment_type: 'Full-time', work_mode: 'Hybrid', publish: true,
      deadline: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
    });
    assert.equal(created.status, 201, created.text);
    const draft = await admin.post('/api/admin/jobs', {
      title: 'Hidden Draft Job', category_id: 1, description: 'Build data pipelines using Python and SQL for analytics.', responsibilities: 'x', skills: 'Python',
      qualifications: "Bachelor's degree", experience_level: '1-3 years', experience_years_min: 0, location: 'Pune', employment_type: 'Full-time', work_mode: 'Hybrid',
      deadline: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
    });
    const opts = (await anon.get('/api/resume-tools/options')).json;
    assert.ok(opts.categories.length === 19 && opts.jobs.some((j) => j.id === created.json.id));
    assert.ok(!opts.jobs.some((j) => j.id === draft.json.id), 'unpublished jobs are not offered');

    const r = await score(anon, 'good.txt', GOOD_TEXT, { job_id: created.json.id });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.coverage.target.type, 'job');
    assert.equal(r.json.coverage.total, 4);
    assert.deepEqual(r.json.coverage.found.sort(), ['Machine Learning', 'Python', 'SQL']);
    assert.deepEqual(r.json.coverage.missing, ['Kubernetes']);
    assert.equal(r.json.coverage.percent, 75);
    const plain = (await score(anon, 'good.txt', GOOD_TEXT)).json;
    assert.equal(r.json.score, plain.score, 'target role does not change the score');
    assert.equal(plain.coverage, undefined);

    const cat = await score(anon, 'good.txt', GOOD_TEXT, { category_id: 1 });
    assert.equal(cat.status, 200);
    assert.equal(cat.json.coverage.target.type, 'category');
    assert.ok(cat.json.coverage.total >= 3 && cat.json.coverage.found.includes('Python'));

    assert.equal((await score(anon, 'good.txt', GOOD_TEXT, { job_id: created.json.id, category_id: 1 })).status, 422);
    assert.equal((await score(anon, 'good.txt', GOOD_TEXT, { job_id: draft.json.id })).status, 422);
    assert.equal((await score(anon, 'good.txt', GOOD_TEXT, { job_id: 999999 })).status, 422);
    assert.equal((await score(anon, 'good.txt', GOOD_TEXT, { category_id: 'abc' })).status, 422);
  });

  test('rejects missing, wrong, fake, empty and oversized files', async () => {
    const none = await anon.request('POST', '/api/resume-tools/score', { form: new FormData() });
    assert.equal(none.status, 422); assert.ok(none.json.fields.resume);
    const exe = await score(anon, 'resume.exe', 'MZ binary');
    assert.equal(exe.status, 422); assert.match(exe.json.error, /Unsupported file type/);
    const fakePdf = await score(anon, 'resume.pdf', 'this is only text, not a pdf');
    assert.equal(fakePdf.status, 422); assert.match(fakePdf.json.error, /not a valid PDF/);
    const fakeDocx = await score(anon, 'resume.docx', 'plain text');
    assert.equal(fakeDocx.status, 422); assert.match(fakeDocx.json.error, /not a valid DOCX/);
    const empty = await score(anon, 'empty.txt', '');
    assert.equal(empty.status, 422); assert.match(empty.json.error, /empty/i);
    const bin = await score(anon, 'bin.txt', Buffer.from([1, 2, 0, 3, 0, 4]));
    assert.equal(bin.status, 422);
    const big = await score(anon, 'big.txt', Buffer.alloc(5 * 1024 * 1024 + 100, 65));
    assert.equal(big.status, 413); assert.match(big.json.error, /too large/);
  });

  test('unreadable PDFs and scanned (no text) PDFs return a clear message and no score', async () => {
    const garbage = await score(anon, 'broken.pdf', Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('garbage data that is not a real pdf '.repeat(20))]));
    assert.equal(garbage.status, 422);
    assert.match(garbage.json.error, /could not read this file/i);
    assert.equal(garbage.json.score, undefined);
    const imageOnly = await score(anon, 'scan.pdf', makePdf(''));
    assert.equal(imageOnly.status, 422);
    assert.equal(imageOnly.json.code, 'no_text');
    assert.equal(imageOnly.json.score, null);
    assert.match(imageOnly.json.error, /scanned/i);
    const tiny = await score(anon, 'tiny.txt', 'Hello there');
    assert.equal(tiny.status, 422); assert.equal(tiny.json.code, 'no_text');
  });

  test('requires the CSRF token and is rate limited per IP', async () => {
    const raw = await fetch(`${ctx.base}/api/resume-tools/score`, { method: 'POST', body: scoreForm('a.txt', GOOD_TEXT) });
    assert.equal(raw.status, 403);
    process.env.DISABLE_IP_RATE_LIMIT = 'false';
    try {
      const c = await newClient(); let last = 0;
      for (let i = 0; i < 22; i += 1) { last = (await score(c, 'p.txt', POOR_TEXT)).status; if (last === 429) break; }
      assert.equal(last, 429);
    } finally { process.env.DISABLE_IP_RATE_LIMIT = 'true'; }
  });

  test('uploaded resumes are not stored on the server', async () => {
    const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
    const files = walk(ctx.tmp).filter((f) => !/\.sqlite/.test(f));
    assert.deepEqual(files.filter((f) => /resumes[\\/]/.test(f)), []);
  });
});

// ------------------------------------------------------------------------------------------------
// resume samples
// ------------------------------------------------------------------------------------------------
const BASE_ADMIN = '/api/resume-tools/admin/samples';
const BASE_PUB = '/api/resume-tools/samples';
const sampleDir = () => require('../server/modules/resumeTools/storage').dir();
const filesInDir = () => (fs.existsSync(sampleDir()) ? fs.readdirSync(sampleDir()) : []);
const PNG = () => require('../scripts/seed-resume-samples').png({ title: 'x', sections: [{ h: 'A', lines: ['a'] }] });

function sampleForm(over = {}) {
  const f = new FormData();
  const v = { title: 'Test Sample Resume', category: 'IT & Software', style: 'ATS-friendly', description: 'A test sample resume for automated checks.', is_published: 'false', ...over.fields };
  Object.entries(v).forEach(([k, val]) => { if (val !== undefined) f.append(k, String(val)); });
  const file = over.file === undefined ? { name: 'sample.pdf', content: makePdf('Sample resume text for testing'), type: 'application/pdf' } : over.file;
  if (file) f.append('file', new Blob([file.content], { type: file.type || 'application/octet-stream' }), file.name);
  if (over.preview) f.append('preview', new Blob([over.preview.content], { type: 'image/png' }), over.preview.name);
  return f;
}
const create = (c, over) => c.request('POST', BASE_ADMIN, { form: sampleForm(over) });

describe('resume samples: admin management', () => {
  let id; let docxId;

  test('only an administrator can manage samples', async () => {
    for (const [name, c] of [['anonymous', anon], ['student', student]]) {
      const want = name === 'anonymous' ? 401 : 403;
      assert.equal((await c.get(BASE_ADMIN)).status, want, `${name} list`);
      assert.equal((await c.get(`${BASE_ADMIN}/meta`)).status, want);
      assert.equal((await create(c, {})).status, want, `${name} create`);
      assert.equal((await c.request('PUT', `${BASE_ADMIN}/1`, { form: sampleForm() })).status, want);
      assert.equal((await c.post(`${BASE_ADMIN}/1/publish`, { published: true })).status, want);
      assert.equal((await c.del(`${BASE_ADMIN}/1`)).status, want);
      assert.equal((await c.get(`${BASE_ADMIN}/1/file`)).status, want);
    }
    assert.equal((await admin.get(`${BASE_ADMIN}/meta`)).json.categories.length, 12);
  });

  test('validation errors are reported per field', async () => {
    const r = await create(admin, { fields: { title: '', category: 'Nope', style: '', description: 'short' }, file: null });
    assert.equal(r.status, 422);
    for (const k of ['title', 'category', 'style', 'description', 'file']) assert.ok(r.json.fields[k], `field ${k}`);
    assert.equal((await create(admin, { fields: { title: 'Bad <b>title</b>' } })).json.fields.title, 'Title contains characters that are not allowed.');
    assert.equal(filesInDir().length, 0, 'nothing is stored when validation fails');
  });

  test('uploads are checked by real content, not by name or type', async () => {
    const cases = [
      ['text named .pdf', { name: 'x.pdf', content: 'just some text' }],
      ['pdf header without trailer', { name: 'x.pdf', content: '%PDF-1.4 truncated' }],
      ['text named .docx', { name: 'x.docx', content: 'not a zip' }],
      ['zip that is not a docx', { name: 'x.docx', content: require('../scripts/seed-resume-samples').zip([['hello.txt', Buffer.from('hi')]]) }],
      ['valid PDF with .docx name', { name: 'x.docx', content: makePdf('abc') }],
      ['exe', { name: 'x.exe', content: 'MZ' }],
      ['empty pdf', { name: 'x.pdf', content: '' }]
    ];
    for (const [label, file] of cases) {
      const r = await create(admin, { file, fields: { title: `Case ${label}` } });
      assert.equal(r.status, 422, label); assert.ok(r.json.fields.file, label);
    }
    const badImg = await create(admin, { preview: { name: 'p.png', content: 'not an image' }, fields: { title: 'Bad preview' } });
    assert.equal(badImg.status, 422); assert.ok(badImg.json.fields.preview);
    const bigImg = await create(admin, { preview: { name: 'p.png', content: Buffer.concat([PNG(), Buffer.alloc(1100000)]) }, fields: { title: 'Big preview' } });
    assert.equal(bigImg.status, 422); assert.match(bigImg.json.fields.preview, /1 MB/);
    const big = await create(admin, { file: { name: 'big.pdf', content: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5 * 1024 * 1024 + 10)]) } });
    assert.equal(big.status, 413);
    assert.equal(filesInDir().length, 0, 'rejected uploads leave no files behind');
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM resume_samples').n, 0);
  });

  test('creates a PDF sample with a preview image; random stored names; audit logged', async () => {
    const r = await create(admin, { preview: { name: 'thumb.png', content: PNG() }, fields: { title: 'Test "Quoted" Sample / Resume', is_published: 'false' } });
    assert.equal(r.status, 201, r.text);
    id = r.json.id;
    const row = ctx.db.get('SELECT * FROM resume_samples WHERE id = ?', id);
    assert.match(row.file_name, /^[a-f0-9]{32}\.pdf$/);
    assert.match(row.preview_file, /^[a-f0-9]{32}\.png$/);
    assert.equal(row.is_published, 0);
    assert.equal(row.download_count, 0);
    assert.equal(filesInDir().length, 2);
    assert.equal((await create(admin, { fields: { title: 'test "quoted" sample / resume' } })).json.fields.title, 'A sample with this title already exists.');
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'resume_sample.create' AND entity_id = ?", String(id)));
    const view = (await admin.get(`${BASE_ADMIN}/${id}`)).json.sample;
    assert.equal(view.is_published, false); assert.equal(view.has_preview, true);
    assert.equal(view.file_name, undefined, 'stored names are never exposed');
  });

  test('unpublished samples are hidden from the public but visible to the admin', async () => {
    assert.equal((await anon.get(BASE_PUB)).json.samples.some((s) => s.id === id), false);
    for (const p of ['download', 'view', 'preview']) assert.equal((await anon.get(`${BASE_PUB}/${id}/${p}`)).status, 404, p);
    assert.ok((await admin.get(BASE_ADMIN)).json.samples.some((s) => s.id === id));
    const f = await admin.request('GET', `${BASE_ADMIN}/${id}/file`, { raw: true });
    assert.equal(f.status, 200); assert.equal(f.headers.get('content-type'), 'application/pdf');
    assert.equal((await admin.get(`${BASE_ADMIN}/${id}/preview`, { raw: true })).headers.get('content-type'), 'image/png');
  });

  test('publish, public download with safe headers and a download counter', async () => {
    assert.equal((await admin.post(`${BASE_ADMIN}/${id}/publish`, { published: 'yes' })).status, 422);
    assert.equal((await admin.post(`${BASE_ADMIN}/${id}/publish`, { published: true })).status, 200);
    const pub = (await anon.get(BASE_PUB)).json.samples.find((s) => s.id === id);
    assert.ok(pub); assert.equal(pub.file_type, 'pdf'); assert.ok(pub.preview_url && pub.view_url && pub.download_url);
    assert.equal(pub.file_name, undefined); assert.equal(pub.is_published, undefined);

    const d1 = await anon.request('GET', `${BASE_PUB}/${id}/download`, { raw: true });
    assert.equal(d1.status, 200);
    assert.equal(d1.headers.get('content-type'), 'application/pdf');
    assert.equal(d1.headers.get('x-content-type-options'), 'nosniff');
    const cd = d1.headers.get('content-disposition');
    assert.match(cd, /^attachment; filename="Test-Quoted-Sample-Resume\.pdf"/);
    assert.ok(!/["\r\n]/.test(cd.replace(/filename="[^"]*"/, '')), 'no stray quotes or line breaks in the header');
    assert.ok(d1.buffer.subarray(0, 5).toString() === '%PDF-');
    assert.equal(ctx.db.get('SELECT download_count AS n FROM resume_samples WHERE id = ?', id).n, 1);
    await student.request('GET', `${BASE_PUB}/${id}/download`, { raw: true });
    await anon.request('HEAD', `${BASE_PUB}/${id}/download`, { raw: true });
    assert.equal(ctx.db.get('SELECT download_count AS n FROM resume_samples WHERE id = ?', id).n, 2, 'HEAD does not count');

    const v = await anon.request('GET', `${BASE_PUB}/${id}/view`, { raw: true });
    assert.equal(v.status, 200); assert.match(v.headers.get('content-disposition'), /^inline;/); assert.equal(v.headers.get('content-type'), 'application/pdf');
    assert.equal(v.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(ctx.db.get('SELECT download_count AS n FROM resume_samples WHERE id = ?', id).n, 2, 'viewing does not count as a download');
    const p = await anon.request('GET', `${BASE_PUB}/${id}/preview`, { raw: true });
    assert.equal(p.headers.get('content-type'), 'image/png'); assert.equal(p.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(p.buffer.subarray(1, 4).toString(), 'PNG');
  });

  test('DOCX samples download with the Word type and cannot be viewed inline', async () => {
    const docx = makeDocx(['Fictional Person', 'Skills: Python']);
    const r = await create(admin, { file: { name: 'My Resume (final).docx', content: docx }, fields: { title: 'Word Sample', category: 'Fresher', style: 'Chronological', is_published: 'true' } });
    assert.equal(r.status, 201, r.text);
    docxId = r.json.id;
    const d = await anon.request('GET', `${BASE_PUB}/${docxId}/download`, { raw: true });
    assert.equal(d.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.match(d.headers.get('content-disposition'), /filename="Word-Sample\.docx"/);
    assert.ok(d.buffer.equals(docx));
    assert.equal((await anon.get(`${BASE_PUB}/${docxId}/view`)).status, 415);
    assert.equal((await anon.get(`${BASE_PUB}/${docxId}/preview`)).status, 404, 'no preview image was uploaded');
    assert.equal(ctx.db.get('SELECT original_name FROM resume_samples WHERE id = ?', docxId).original_name, 'My Resume (final).docx');
  });

  test('edit metadata, replace the file, remove the preview: old files are deleted', async () => {
    const before = ctx.db.get('SELECT * FROM resume_samples WHERE id = ?', id);
    const n0 = filesInDir().length;
    const f = sampleForm({ fields: { title: 'Renamed Sample', category: 'Fresher', style: 'One-page', description: 'An updated description for this sample.', is_published: 'true', remove_preview: 'true' }, file: { name: 'new.pdf', content: makePdf('Replacement document body') } });
    const r = await admin.request('PUT', `${BASE_ADMIN}/${id}`, { form: f });
    assert.equal(r.status, 200, r.text);
    const after = ctx.db.get('SELECT * FROM resume_samples WHERE id = ?', id);
    assert.equal(after.title, 'Renamed Sample'); assert.equal(after.category, 'Fresher'); assert.equal(after.preview_file, null);
    assert.notEqual(after.file_name, before.file_name);
    assert.equal(fs.existsSync(path.join(sampleDir(), before.file_name)), false, 'old file removed');
    assert.equal(fs.existsSync(path.join(sampleDir(), before.preview_file)), false, 'old preview removed');
    assert.equal(filesInDir().length, n0 - 1);
    assert.equal(after.download_count, before.download_count, 'counter is kept');
    // metadata only (no file) keeps the stored file
    const m = await admin.request('PUT', `${BASE_ADMIN}/${id}`, { form: sampleForm({ fields: { title: 'Renamed Sample', category: 'Fresher', style: 'One-page', description: 'Another description for this sample.', is_published: 'true' }, file: null }) });
    assert.equal(m.status, 200);
    assert.equal(ctx.db.get('SELECT file_name FROM resume_samples WHERE id = ?', id).file_name, after.file_name);
    // errors
    assert.equal((await admin.request('PUT', `${BASE_ADMIN}/${id}`, { form: sampleForm({ fields: { title: 'Word Sample' }, file: null }) })).json.fields.title, 'A sample with this title already exists.');
    const bad = await admin.request('PUT', `${BASE_ADMIN}/${id}`, { form: sampleForm({ fields: { category: 'Nope' }, file: { name: 'x.pdf', content: 'bad' } }) });
    assert.equal(bad.status, 422); assert.ok(bad.json.fields.category && bad.json.fields.file);
    assert.equal(ctx.db.get('SELECT file_name FROM resume_samples WHERE id = ?', id).file_name, after.file_name);
    assert.equal((await admin.request('PUT', `${BASE_ADMIN}/99999`, { form: sampleForm() })).status, 404);
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'resume_sample.update'"));
  });

  test('public listing: filters, search, sorting and pagination', async () => {
    const { seed } = require('../scripts/seed-resume-samples');
    const first = seed();
    assert.equal(first.created, 6);
    assert.equal(seed().created, 0, 'seeding twice creates nothing new');
    assert.equal(ctx.db.get("SELECT COUNT(*) AS n FROM resume_samples WHERE title LIKE 'SAMPLE - %'").n, 6);

    const all = (await anon.get(BASE_PUB)).json;
    assert.equal(all.total, 8); assert.equal(all.pageSize, 9);
    const meta = (await anon.get(`${BASE_PUB}/meta`)).json;
    assert.equal(meta.categories.length, 12); assert.equal(meta.styles.length, 6); assert.equal(meta.total, 8);

    const it = (await anon.get(`${BASE_PUB}?category=${encodeURIComponent('IT & Software')}`)).json;
    assert.equal(it.total, 1); assert.equal(it.samples[0].category, 'IT & Software');
    const ats = (await anon.get(`${BASE_PUB}?style=ATS-friendly`)).json;
    assert.ok(ats.total >= 1 && ats.samples.every((s) => s.style === 'ATS-friendly'));
    const both = (await anon.get(`${BASE_PUB}?category=Fresher&style=One-page`)).json;
    assert.ok(both.total >= 1 && both.samples.every((s) => s.category === 'Fresher' && s.style === 'One-page'));
    assert.equal((await anon.get(`${BASE_PUB}?category=Fresher&style=Creative`)).json.total, 0);

    const q = (await anon.get(`${BASE_PUB}?q=accountant`)).json;
    assert.equal(q.total, 1); assert.match(q.samples[0].title, /Accountant/);
    assert.equal((await anon.get(`${BASE_PUB}?q=${encodeURIComponent('%')}`)).json.total, 0, 'LIKE wildcards are escaped');
    assert.equal((await anon.get(`${BASE_PUB}?q=${encodeURIComponent("' OR 1=1 --")}`)).json.total, 0);

    const p1 = (await anon.get(`${BASE_PUB}?pageSize=3&page=1`)).json; const p3 = (await anon.get(`${BASE_PUB}?pageSize=3&page=3`)).json;
    assert.equal(p1.samples.length, 3); assert.equal(p3.samples.length, 2); assert.equal(p3.total, 8);
    const ids = [1, 2, 3].flatMap((p) => []).concat((await Promise.all([1, 2, 3].map((p) => anon.get(`${BASE_PUB}?pageSize=3&page=${p}`)))).flatMap((x) => x.json.samples.map((s) => s.id)));
    assert.equal(new Set(ids).size, 8, 'pages do not overlap');
    assert.equal((await anon.get(`${BASE_PUB}?pageSize=1000`)).json.pageSize, 48);
    assert.equal((await anon.get(`${BASE_PUB}?page=-5&pageSize=abc`)).json.page, 1);
    const pop = (await anon.get(`${BASE_PUB}?sort=popular`)).json.samples;
    assert.equal(pop[0].id, id, 'most downloaded first');
    const byTitle = (await anon.get(`${BASE_PUB}?sort=title`)).json.samples.map((s) => s.title.toLowerCase());
    assert.deepEqual([...byTitle].sort(), byTitle);
  });

  test('seeded samples are real files that the score checker can read', async () => {
    const list = (await anon.get(`${BASE_PUB}?pageSize=48`)).json.samples.filter((s) => s.title.startsWith('SAMPLE - '));
    assert.equal(list.length, 6);
    assert.deepEqual([...new Set(list.map((s) => s.file_type))].sort(), ['docx', 'pdf']);
    for (const s of list) {
      const d = await anon.request('GET', s.download_url, { raw: true });
      assert.equal(d.status, 200, s.title);
      const r = await anon.request('POST', '/api/resume-tools/score', { form: scoreForm(`x.${s.file_type}`, d.buffer) });
      assert.equal(r.status, 200, `${s.title}: ${r.text}`);
      assert.ok(r.json.score >= 85, `${s.title} scores ${r.json.score}`);
    }
    assert.ok(list.some((s) => s.preview_url));
    const withPreview = list.find((s) => s.preview_url);
    const img = await anon.request('GET', withPreview.preview_url, { raw: true });
    assert.equal(img.headers.get('content-type'), 'image/png');
  });

  test('path traversal and tampered records cannot reach other files', async () => {
    for (const bad of ['..%2F..%2Fpackage.json', '1%2F..%2F..', '..', '%2e%2e%2f', 'abc', '0', '-1', '1e3', '99999999999999999999']) {
      for (const p of ['download', 'view', 'preview']) assert.equal((await anon.get(`${BASE_PUB}/${bad}/${p}`)).status, 404, `${bad}/${p}`);
    }
    assert.equal((await anon.get('/storage/resume-samples/anything.pdf')).status, 404);
    assert.equal((await anon.get('/assets/../storage/resume-samples/x.pdf')).status, 404);
    // a record whose stored name was tampered with is refused (names must be 32 hex characters + extension)
    const secret = path.join(ctx.tmp, 'secret.pdf'); fs.writeFileSync(secret, '%PDF-1.4 secret');
    const original = ctx.db.get('SELECT file_name FROM resume_samples WHERE id = ?', docxId).file_name;
    for (const evil of ['../secret.pdf', '..\\secret.pdf', path.join(ctx.tmp, 'secret.pdf'), 'x.pdf']) {
      ctx.db.run('UPDATE resume_samples SET file_name = ? WHERE id = ?', evil, docxId);
      assert.equal((await anon.get(`${BASE_PUB}/${docxId}/download`)).status, 404, evil);
      assert.equal((await admin.get(`${BASE_ADMIN}/${docxId}/file`)).status, 404, evil);
    }
    ctx.db.run('UPDATE resume_samples SET file_name = ? WHERE id = ?', original, docxId);
    assert.equal((await anon.get(`${BASE_PUB}/${docxId}/download`)).status, 200, 'restored record works again');
    assert.ok(fs.existsSync(secret));
    // admin ids are numeric only
    assert.equal((await admin.get(`${BASE_ADMIN}/..%2F..%2Fx`)).status, 404);
  });

  test('unpublish hides a sample again; delete removes the record and its files', async () => {
    assert.equal((await admin.post(`${BASE_ADMIN}/${id}/publish`, { published: false })).status, 200);
    assert.equal((await anon.get(`${BASE_PUB}/${id}/download`)).status, 404);
    assert.equal((await anon.get(BASE_PUB)).json.samples.some((s) => s.id === id), false);
    const row = ctx.db.get('SELECT * FROM resume_samples WHERE id = ?', id);
    const seededWithPreview = ctx.db.get("SELECT * FROM resume_samples WHERE preview_file IS NOT NULL AND title LIKE 'SAMPLE - %'");
    assert.ok(fs.existsSync(path.join(sampleDir(), row.file_name)));
    assert.equal((await admin.del(`${BASE_ADMIN}/${id}`)).status, 200);
    assert.equal(fs.existsSync(path.join(sampleDir(), row.file_name)), false, 'file removed');
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM resume_samples WHERE id = ?', id).n, 0);
    assert.equal((await admin.del(`${BASE_ADMIN}/${id}`)).status, 404);
    assert.equal((await admin.del(`${BASE_ADMIN}/${seededWithPreview.id}`)).status, 200);
    assert.equal(fs.existsSync(path.join(sampleDir(), seededWithPreview.preview_file)), false, 'preview removed');
    for (const a of ['resume_sample.publish', 'resume_sample.unpublish', 'resume_sample.delete']) assert.ok(ctx.db.get('SELECT 1 AS x FROM audit_logs WHERE action = ?', a), a);
    // the folder only holds files that still have a record
    const used = new Set(ctx.db.all('SELECT file_name, preview_file FROM resume_samples').flatMap((r) => [r.file_name, r.preview_file]).filter(Boolean));
    filesInDir().forEach((f) => assert.ok(used.has(f), `orphan file ${f}`));
  });

  test('the sample pages are served', async () => {
    for (const p of ['/resume-score.html', '/resume-samples.html']) assert.equal((await anon.get(p)).status, 200, p);
    assert.equal((await anon.get('/admin-portal/resume-samples')).status, 302);
    assert.equal((await admin.get('/admin-portal/resume-samples')).status, 200);
    assert.equal((await student.get('/admin-portal/resume-samples')).status, 302);
  });
});

// ------------------------------------------------------------------------------------------------
// resume builder: section order
// ------------------------------------------------------------------------------------------------
describe('resume builder: section order', () => {
  const BASE = '/api/student/resume-builder';
  let docId;
  test('the order and hidden sections are saved, validated and returned in full', async () => {
    docId = (await student.post(`${BASE}/documents`, { template: 'chronological' })).json.id;
    const doc = (await student.get(`${BASE}/documents/${docId}`)).json.document;
    assert.deepEqual(doc.data.sectionOrder, []); assert.deepEqual(doc.data.hiddenSections, []);
    doc.data.sectionOrder = ['skills', 'bogus', 'summary', 'skills', 7, null];
    doc.data.hiddenSections = ['languages', 'nope', 'languages', { a: 1 }];
    assert.equal((await student.put(`${BASE}/documents/${docId}`, { data: doc.data })).status, 200);
    const saved = (await student.get(`${BASE}/documents/${docId}`)).json.document.data;
    assert.deepEqual(saved.sectionOrder, ['skills', 'summary', 'experience', 'education', 'projects', 'certifications', 'achievements', 'languages']);
    assert.deepEqual(saved.hiddenSections, ['languages']);
    saved.sectionOrder = 'not an array'; saved.hiddenSections = 'x';
    await student.put(`${BASE}/documents/${docId}`, { data: saved });
    const reset = (await student.get(`${BASE}/documents/${docId}`)).json.document.data;
    assert.deepEqual(reset.sectionOrder, []); assert.deepEqual(reset.hiddenSections, []);
  });

  test('the plain-text export (job matching) follows the saved order and skips hidden sections', async () => {
    const rb = require('../server/resumeBuilder');
    const d = rb.sanitize({ personal: { full_name: 'A B' }, summary: 'Summary text here', skills: [{ name: 'Core', items: 'Python' }], languages: 'English, Hindi', achievements: 'Won a prize' });
    const def = rb.toText(d);
    assert.ok(def.indexOf('SUMMARY') < def.indexOf('SKILLS') && def.indexOf('SKILLS') < def.indexOf('ACHIEVEMENTS') && def.indexOf('ACHIEVEMENTS') < def.indexOf('LANGUAGES'));
    d.sectionOrder = ['languages', 'achievements', 'skills', 'summary'].concat(rb.SECTION_KEYS.filter((k) => !['languages', 'achievements', 'skills', 'summary'].includes(k)));
    d.hiddenSections = ['skills'];
    const custom = rb.toText(d);
    assert.ok(custom.indexOf('LANGUAGES') < custom.indexOf('ACHIEVEMENTS') && custom.indexOf('ACHIEVEMENTS') < custom.indexOf('SUMMARY'));
    assert.ok(!custom.includes('SKILLS'), 'hidden section is left out');
  });
});
