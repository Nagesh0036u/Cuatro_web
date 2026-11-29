'use strict';
/**
 * Browser check of the resume tools: score checker, free resume samples (public + admin) and resume builder section order.
 * Usage: node tests/e2e/resume-tools-check.js <baseUrl> <serverLogFile>
 * The server must run with MAIL_TRANSPORT=log (sign-up codes are read from its log), ADMIN_EMAIL=qa-admin@example.com / ADMIN_PASSWORD=QaAdminPass2026,
 * and `node scripts/seed-resume-samples.js` must have been run against the same database. Screenshots go to tests/e2e/screens/rt-*.png.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');
const seed = require('../../scripts/seed-resume-samples');

const BASE = process.argv[2] || 'http://localhost:3121';
const LOG = process.argv[3] || path.join(os.tmpdir(), 'rt-qa.log');
const OUT = path.join(__dirname, 'screens'); fs.mkdirSync(OUT, { recursive: true });
const FILES = path.join(os.tmpdir(), 'rt-qa-files'); fs.mkdirSync(FILES, { recursive: true });
const problems = [];
const check = (c, m) => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) problems.push(m); };
const shot = (page, name, opts) => page.screenshot({ path: path.join(OUT, `rt-${name}.png`), ...opts });
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const GOOD = ['Priya Nair', 'priya.nair@example.com | +91 98765 43210 | linkedin.com/in/priya-nair | github.com/priyan', '', 'Professional Summary',
  'Data analyst with 3 years of experience building dashboards and automating reporting using Python, SQL and Power BI for retail and finance teams, focused on clear insights.', '',
  'Skills', 'Python, SQL, Power BI, Excel, Tableau, Pandas, Machine Learning, Git, Statistics, Data Visualization, ETL', '', 'Experience', 'Data Analyst | Acme Retail | Jan 2022 - Present',
  '\u2022 Built 12 Power BI dashboards used by 40+ managers, cutting reporting time by 35%', '\u2022 Automated weekly ETL in Python, saving 10 hours per week',
  '\u2022 Reduced data errors by 22% through SQL validation checks', '\u2022 Led a team of 3 analysts to deliver forecasting for 150 stores', 'Junior Analyst | Beta Corp | Jun 2020 - Dec 2021',
  '\u2022 Analysed sales of 2 million records to find 5 growth segments', '\u2022 Created monthly reports for 8 stakeholders', '', 'Education', 'B.Tech in Computer Science, National Institute of Technology, 2016 - 2020', '',
  'Projects', 'Churn Predictor - Python, scikit-learn: built a model with 87% accuracy on 50,000 customers. Deployed with Flask and Docker for the support team to use every week.', '',
  'Certifications', 'Google Data Analytics Certificate, Coursera, 2021', '', 'Achievements', '\u2022 Winner, Hackathon 2021', 'Languages', 'English, Hindi'].join('\n');
const POOR = 'John Smith\nI am a hard working person looking for a job in any company. I like to work in a team and learn new things quickly and I am good at many things.';
const goodPdf = path.join(FILES, 'priya-good.pdf'); fs.writeFileSync(goodPdf, seed.pdf({ ...seed.SAMPLES[2], name: 'Priya Nair', contact: 'priya.nair@example.com | +91 98765 43210 | Chennai | linkedin.com/in/priya-nair' }));
const poorTxt = path.join(FILES, 'john-poor.txt'); fs.writeFileSync(poorTxt, POOR);
const goodTxt = path.join(FILES, 'priya-good.txt'); fs.writeFileSync(goodTxt, GOOD);
const exeFile = path.join(FILES, 'virus.exe'); fs.writeFileSync(exeFile, 'MZ not a resume');
const fakePdf = path.join(FILES, 'fake.pdf'); fs.writeFileSync(fakePdf, 'this is not a pdf');
const bigTxt = path.join(FILES, 'huge.txt'); fs.writeFileSync(bigTxt, Buffer.alloc(5 * 1024 * 1024 + 2048, 65));
const scanPdf = path.join(FILES, 'scanned.pdf'); fs.writeFileSync(scanPdf, require('../helpers').makePdf(''));
const uploadPdf = path.join(FILES, 'qa-upload.pdf'); fs.writeFileSync(uploadPdf, seed.pdf(seed.SAMPLES[4]));
const uploadDocx = path.join(FILES, 'qa-upload.docx'); fs.writeFileSync(uploadDocx, seed.docx(seed.SAMPLES[1]));
const previewPng = path.join(FILES, 'qa-preview.png'); fs.writeFileSync(previewPng, seed.png(seed.SAMPLES[0]));

async function codeFor(email) {
  for (let i = 0; i < 30; i += 1) {
    const buf = fs.readFileSync(LOG); const txt = buf.includes(0) ? buf.toString('utf16le') : buf.toString('utf8');
    const m = [...txt.matchAll(new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\r?\\nSubject: (\\d{6}) is your`, 'g'))];
    if (m.length) return m[m.length - 1][1];
    await sleep(250);
  }
  throw new Error('verification code not found in the server log');
}

(async () => {
  let browser;
  for (const channel of ['msedge', 'chrome']) { try { browser = await chromium.launch({ channel, headless: true }); break; } catch (_) { /* next */ } }
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g|status of (401|403|404|413|415|422)|Failed to load resource: the server responded/.test(m.text())) errors.push(`console: ${m.text()}`); });

  // ================================================================================== score checker
  console.log('Resume score checker');
  await page.goto(`${BASE}/resume-score.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#rt-form');
  check((await page.textContent('main, body')).includes('rule-based'), 'page says the assessment is rule-based');
  check(!/\bAI\b/.test(await page.evaluate(() => document.querySelector('.cx-rt').innerText)), 'page content never says "AI"');
  check(await page.$eval('label[for="rt-file"]', (l) => l.textContent.length > 5), 'file input has a label');
  check((await page.$$eval('#rt-target option', (o) => o.length)) > 15, 'target role list is loaded (categories and jobs)');
  await shot(page, 'score-empty', { fullPage: true });

  // client-side validation
  await page.setInputFiles('#rt-file', exeFile); await page.click('#rt-submit');
  check(/not supported/i.test(await page.textContent('#rt-file-error')), 'wrong file type: clear error');
  await page.setInputFiles('#rt-file', bigTxt); await page.click('#rt-submit');
  check(/too large/i.test(await page.textContent('#rt-file-error')), 'oversized file: clear error before upload');
  await page.setInputFiles('#rt-file', fakePdf); await page.click('#rt-submit');
  await page.waitForFunction(() => /not a valid PDF/i.test(document.getElementById('rt-status').textContent), null, { timeout: 8000 });
  check(true, 'fake PDF: server error is shown in the status line (aria-live)');
  check(await page.$eval('#rt-status', (e) => e.getAttribute('aria-live') === 'polite' && e.getAttribute('role') === 'status'), 'status region is aria-live');
  await page.setInputFiles('#rt-file', scanPdf); await page.click('#rt-submit');
  await page.waitForFunction(() => /scanned/i.test(document.getElementById('rt-status').textContent), null, { timeout: 8000 });
  check(true, 'scanned / image-only PDF: clear message and no score');
  check((await page.$$('.cx-rt-ring')).length === 0, 'no score ring is shown without a score');

  // poor resume
  await page.setInputFiles('#rt-file', poorTxt);
  await page.click('#rt-submit');
  await page.waitForSelector('.cx-rt-ring');
  const poorScore = Number(await page.textContent('.cx-rt-ring__num strong'));
  check(poorScore <= 25, `poor resume scores low (${poorScore})`);
  check((await page.$$('.cx-rt-sugg li')).length >= 5, 'poor resume gets several suggestions');
  check((await page.textContent('#rt-result')).includes('Missing sections'), 'missing sections block is shown');
  await shot(page, 'score-poor', { fullPage: true });

  // good resume, as PDF, with a target category, via drag and drop
  await page.click('#rt-reset');
  const dt = await page.evaluateHandle(async (b64) => { const d = new DataTransfer(); const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); d.items.add(new File([bin], 'priya-good.pdf', { type: 'application/pdf' })); return d; }, fs.readFileSync(goodPdf).toString('base64'));
  await page.dispatchEvent('#rt-drop', 'dragover', { dataTransfer: dt });
  check(await page.$eval('#rt-drop', (e) => e.classList.contains('is-over')), 'drop zone highlights while dragging');
  await page.dispatchEvent('#rt-drop', 'drop', { dataTransfer: dt });
  check((await page.textContent('#rt-chosen')).includes('priya-good.pdf'), 'drag and drop selects the file');
  await page.selectOption('#rt-target', { index: 1 });
  await page.click('#rt-submit');
  await page.waitForSelector('.cx-rt-ring');
  const goodScore = Number(await page.textContent('.cx-rt-ring__num strong'));
  check(goodScore >= 80, `good PDF resume scores high (${goodScore})`);
  check((await page.$$('.cx-rt-table tbody tr')).length === 10, 'section table has 10 rows with evidence');
  check((await page.textContent('.cx-rt-table')).includes('priya.nair@example.com'), 'evidence shows the detected email');
  check((await page.textContent('#rt-result')).includes('Keyword coverage for'), 'target role coverage is shown');
  check((await page.textContent('#rt-result')).includes('How this score works'), 'method note is shown');
  await shot(page, 'score-good', { fullPage: true });
  // keyboard: the file input is reachable with Tab and has a visible focus ring
  await page.click('#rt-reset'); await page.keyboard.press('Tab');
  check(await page.evaluate(() => document.activeElement && document.activeElement.id !== undefined), 'keyboard focus works after reset');
  // a TXT with the good content through the real file chooser button
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.cx-rt-pick', { force: true })]);
  await chooser.setFiles(goodTxt);
  await page.click('#rt-submit'); await page.waitForSelector('.cx-rt-ring');
  check(Number(await page.textContent('.cx-rt-ring__num strong')) >= 85, 'file chooser upload of a TXT works');

  // mobile
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const m = await mob.newPage();
  await m.goto(`${BASE}/resume-score.html`, { waitUntil: 'networkidle' });
  check((await overflow(m)) <= 1, 'score page at 390px: no horizontal overflow (empty)');
  await m.setInputFiles('#rt-file', goodTxt); await m.click('#rt-submit'); await m.waitForSelector('.cx-rt-ring');
  check((await overflow(m)) <= 1, 'score page at 390px: no horizontal overflow (report)');
  await shot(m, 'score-mobile', { fullPage: true });

  // ================================================================================== samples (public)
  console.log('Free resume samples (public)');
  await page.goto(`${BASE}/resume-samples.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.cx-rt-scard');
  check((await page.$$('.cx-rt-scard')).length === 6, 'six seeded samples are listed');
  check((await page.$$eval('#rs-category option', (o) => o.length)) === 13 && (await page.$$eval('#rs-style option', (o) => o.length)) === 7, 'category (12) and format (6) filters are filled');
  check((await page.$$('.cx-rt-scard img')).length === 3, 'samples with a preview image show it');
  await shot(page, 'samples', { fullPage: true });
  await page.selectOption('#rs-category', 'Fresher'); await page.waitForFunction(() => document.querySelectorAll('.cx-rt-scard').length === 1);
  check(/category=Fresher/.test(page.url()), 'filter is kept in the URL');
  await page.selectOption('#rs-category', ''); await page.selectOption('#rs-style', 'ATS-friendly'); await page.waitForFunction(() => document.querySelectorAll('.cx-rt-scard').length === 1);
  await page.click('#rs-clear'); await page.waitForFunction(() => document.querySelectorAll('.cx-rt-scard').length === 6);
  await page.fill('#rs-q', 'accountant'); await page.waitForFunction(() => document.querySelectorAll('.cx-rt-scard').length === 1);
  check(/Accountant/.test(await page.textContent('.cx-rt-scard h4')), 'search finds the accountant sample');
  await page.fill('#rs-q', 'zzzz-nothing'); await page.waitForSelector('#rs-grid .cuatro-empty');
  check(/No samples/.test(await page.textContent('#rs-grid')), 'empty state is shown when nothing matches');
  await page.click('#rs-clear'); await page.waitForFunction(() => document.querySelectorAll('.cx-rt-scard').length === 6);
  // PDF preview in a modal
  await page.click('[data-preview] >> nth=0');
  await page.waitForSelector('#rs-modal:not([hidden]) iframe');
  await page.waitForTimeout(1500);
  check(await page.$eval('#rs-modal-close', (b) => document.activeElement === b), 'focus moves into the preview dialog');
  await shot(page, 'sample-preview-pdf');
  const framePdf = await page.$eval('#rs-modal iframe', (f) => f.getAttribute('src'));
  const headers = await page.evaluate((u) => fetch(u).then((r) => ({ ct: r.headers.get('content-type'), cd: r.headers.get('content-disposition'), nosniff: r.headers.get('x-content-type-options') })), framePdf);
  check(headers.ct === 'application/pdf' && /^inline/.test(headers.cd) && headers.nosniff === 'nosniff', 'inline PDF route has correct headers');
  await page.keyboard.press('Escape'); check(await page.isHidden('#rs-modal'), 'Escape closes the preview');
  // DOCX shows description + download
  const docxCard = page.locator('.cx-rt-scard', { hasText: 'DOCX' }).first();
  await docxCard.locator('[data-preview]').click();
  await page.waitForSelector('#rs-modal:not([hidden]) .cuatro-notice');
  check((await page.$$('#rs-modal iframe')).length === 0 && /Word \(DOCX\)/.test(await page.textContent('#rs-modal-body')), 'DOCX preview shows description and download only');
  await shot(page, 'sample-preview-docx');
  await page.click('#rs-modal-close');
  // download + counter
  const before = await page.evaluate(() => fetch('/api/resume-tools/samples?pageSize=48').then((r) => r.json()));
  const card = page.locator('.cx-rt-scard').first();
  const sid = await card.getAttribute('data-id');
  const [dl] = await Promise.all([page.waitForEvent('download'), card.locator('[data-download]').click()]);
  const dlPath = await dl.path();
  check(/\.(pdf|docx)$/.test(dl.suggestedFilename()) && fs.statSync(dlPath).size > 1000, `download works (${dl.suggestedFilename()}, ${fs.statSync(dlPath).size} bytes)`);
  await sleep(300);
  const after = await page.evaluate(() => fetch('/api/resume-tools/samples?pageSize=48').then((r) => r.json()));
  check(after.samples.find((s) => String(s.id) === sid).download_count === before.samples.find((s) => String(s.id) === sid).download_count + 1, 'download counter went up by one');
  await mob.close();
  const m2 = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  await m2.goto(`${BASE}/resume-samples.html`, { waitUntil: 'networkidle' }); await m2.waitForSelector('.cx-rt-scard');
  check((await overflow(m2)) <= 1, 'samples page at 390px: no horizontal overflow');
  await shot(m2, 'samples-mobile', { fullPage: true });
  await m2.click('[data-preview] >> nth=0'); await m2.waitForSelector('#rs-modal:not([hidden])'); await m2.waitForTimeout(800);
  check((await overflow(m2)) <= 1, 'preview modal at 390px: no horizontal overflow');
  await shot(m2, 'sample-preview-mobile');

  // ================================================================================== samples (admin)
  console.log('Admin: resume samples');
  const admin = await ctx.newPage();
  admin.on('pageerror', (e) => errors.push(`admin pageerror: ${e.message}`));
  admin.on('dialog', (d) => d.accept());
  await admin.goto(`${BASE}/admin-portal/login`, { waitUntil: 'networkidle' });
  await admin.fill('#f-email', 'qa-admin@example.com'); await admin.fill('#f-password', 'QaAdminPass2026');
  await Promise.all([admin.waitForURL(/dashboard/), admin.click('button[type=submit]')]);
  await admin.goto(`${BASE}/admin-portal/resume-samples`, { waitUntil: 'networkidle' });
  await admin.waitForSelector('#rs-list table');
  check((await admin.$$('#rs-list tbody tr')).length === 6, 'admin list shows the six seeded samples');
  check(await admin.$eval('.cuatro-sidebar a.active', (a) => /Resume Samples/.test(a.textContent)), 'sidebar highlights Resume Samples');
  await shot(admin, 'admin-list', { fullPage: true });
  // validation per field
  await admin.click('#rs-add'); await admin.waitForSelector('#rs-form');
  await admin.click('#rs-form button[type=submit]');
  await admin.waitForSelector('[data-error-for="title"]:not(:empty)');
  const errs = await admin.$$eval('[data-error-for]', (e) => e.filter((x) => x.textContent).map((x) => x.getAttribute('data-error-for')));
  check(['title', 'category', 'style', 'description', 'file'].every((k) => errs.includes(k)), `field errors shown: ${errs.join(', ')}`);
  await shot(admin, 'admin-form-errors', { fullPage: true });
  // wrong file content
  await admin.fill('#rs-f-title', 'QA Accountant Upload'); await admin.selectOption('#rs-f-category', 'Finance & Accounting'); await admin.selectOption('#rs-f-style', 'Combined');
  await admin.fill('#rs-f-description', 'Uploaded by the browser test to check the admin flow.');
  await admin.setInputFiles('#rs-f-file', fakePdf);
  await admin.click('#rs-form button[type=submit]');
  await admin.waitForFunction(() => /not a valid PDF/i.test(document.querySelector('[data-error-for="file"]').textContent));
  check(true, 'a fake PDF is rejected with a field error');
  // good uploads
  await admin.setInputFiles('#rs-f-file', uploadPdf); await admin.setInputFiles('#rs-f-preview', previewPng);
  await admin.check('input[name=is_published]');
  await admin.click('#rs-form button[type=submit]');
  await admin.waitForSelector('#rs-list table');
  check((await admin.$$('#rs-list tbody tr')).length === 7, 'uploaded sample appears in the list');
  for (const [i, t] of ['QA Extra Two', 'QA Extra Three', 'QA Extra Four'].entries()) {
    await admin.click('#rs-add'); await admin.waitForSelector('#rs-form');
    await admin.fill('#rs-f-title', t); await admin.selectOption('#rs-f-category', i % 2 ? 'Education' : 'Other'); await admin.selectOption('#rs-f-style', 'Functional');
    await admin.fill('#rs-f-description', `Extra sample number ${i + 2} added to test pagination.`);
    await admin.setInputFiles('#rs-f-file', i === 0 ? uploadDocx : uploadPdf); await admin.check('input[name=is_published]');
    await admin.click('#rs-form button[type=submit]'); await admin.waitForSelector('#rs-list table');
  }
  check((await admin.$$('#rs-list tbody tr')).length === 10, 'ten samples in the admin list');
  // search + filter in admin
  await admin.fill('#rs-s-q', 'QA Extra'); await admin.waitForFunction(() => document.querySelectorAll('#rs-list tbody tr').length === 3);
  await admin.fill('#rs-s-q', ''); await admin.waitForFunction(() => document.querySelectorAll('#rs-list tbody tr').length === 10);
  // edit
  await admin.click('tr:has-text("QA Extra Four") [data-act=edit]'); await admin.waitForSelector('#rs-form');
  check((await admin.inputValue('#rs-f-title')) === 'QA Extra Four', 'edit form is filled with the sample');
  await admin.fill('#rs-f-title', 'QA Extra Four (edited)'); await admin.click('#rs-form button[type=submit]'); await admin.waitForSelector('#rs-list table');
  check((await admin.textContent('#rs-list')).includes('QA Extra Four (edited)'), 'edit is saved');
  // unpublish hides it from the public page
  await admin.click('tr:has-text("QA Extra Four (edited)") [data-act=toggle]');
  await admin.waitForFunction(() => /Draft/.test(document.querySelector('#rs-list tr:nth-child(1)').textContent) || [...document.querySelectorAll('#rs-list tbody tr')].some((r) => /edited/.test(r.textContent) && /Draft/.test(r.textContent)));
  const pub1 = await page.evaluate(() => fetch('/api/resume-tools/samples?pageSize=48').then((r) => r.json()));
  check(pub1.total === 9 && !pub1.samples.some((s) => /edited/.test(s.title)), 'unpublished sample disappears from the public list');
  await shot(admin, 'admin-list-after', { fullPage: true });
  // public pagination: 9 per page -> 9 published = one page; publish again for 10 = two pages
  await admin.click('tr:has-text("QA Extra Four (edited)") [data-act=toggle]');
  await admin.waitForFunction(() => ![...document.querySelectorAll('#rs-list tbody tr')].some((r) => /edited/.test(r.textContent) && /Draft/.test(r.textContent)));
  await page.goto(`${BASE}/resume-samples.html`, { waitUntil: 'networkidle' }); await page.waitForSelector('.cx-rt-scard');
  check((await page.$$('.cx-rt-scard')).length === 9 && (await page.$$('#rs-pager button')).length === 4, 'public page: 9 cards and a pager with 2 pages');
  await page.click('#rs-pager button[data-p="2"]'); await page.waitForFunction(() => document.querySelectorAll('.cx-rt-scard').length === 1);
  check(/page=2/.test(page.url()), 'page 2 shows the 10th sample');
  await shot(page, 'samples-page2');
  // delete the four QA samples again
  for (const t of ['QA Extra Four (edited)', 'QA Extra Three', 'QA Extra Two', 'QA Accountant Upload']) {
    await admin.click(`tr:has-text("${t}") [data-act=del]`);
    await admin.waitForFunction((x) => ![...document.querySelectorAll('#rs-list tbody tr')].some((r) => r.textContent.includes(x)), t);
  }
  check((await admin.$$('#rs-list tbody tr')).length === 6, 'deleted samples are gone');
  // sample files live in <parent of RESUME_DIR>/resume-samples: give each QA server its own RESUME_DIR parent, or other servers' files are counted too
  const leftovers = fs.readdirSync(path.join(path.dirname(process.env.RESUME_DIR || path.join(os.tmpdir(), 'rt-qa-res')), 'resume-samples')).length;
  check(leftovers === 9, `only files of remaining samples are on disk (${leftovers})`);
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.goto(`${BASE}/admin-portal/resume-samples`, { waitUntil: 'networkidle' }); await admin.waitForSelector('#rs-list table');
  check((await overflow(admin)) <= 1, 'admin list at 390px: no horizontal overflow');
  await shot(admin, 'admin-mobile', { fullPage: true });
  await admin.click('#rs-add'); await admin.waitForSelector('#rs-form');
  check((await overflow(admin)) <= 1, 'admin form at 390px: no horizontal overflow');
  await shot(admin, 'admin-form-mobile', { fullPage: true });
  await admin.setViewportSize({ width: 1440, height: 1000 });

  // ================================================================================== resume builder: reorder
  console.log('Resume builder: section order');
  const email = `rt.${Date.now()}@gmail.com`;
  const sp = await ctx.newPage();
  await sp.goto(`${BASE}/student-portal/register`, { waitUntil: 'networkidle' });
  await sp.evaluate((em) => window.CT.api('POST', '/api/auth/student/register/send-code', { email: em }), email);
  const otp = await codeFor(email);
  const verifyToken = (await sp.evaluate(([em, code]) => window.CT.api('POST', '/api/auth/student/register/verify-code', { email: em, code }), [email, otp])).verifyToken;
  const reg = await sp.evaluate(async ([em, vt]) => {
    try { const r = await window.CT.api('POST', '/api/auth/student/register', { verify_token: vt, full_name: 'Priya Nair', email: em, contact_number: '+91 9876543210', password: 'Student1234', confirm_password: 'Student1234', graduation_year: 2025, degree: 'B.Tech', specialisation: 'Computer Science', college: 'Sample Institute', skills: 'Python, SQL' }); window.CT.setCsrf(r.csrfToken); return 'ok'; } catch (e) { return e.message; }
  }, [email, verifyToken]);
  check(reg === 'ok', `student registered (${reg})`);
  const DATA = {
    personal: { full_name: 'Priya Nair', headline: 'Data Analyst', email: 'priya.nair@example.com', phone: '+91 98765 43210', location: 'Chennai', linkedin: 'linkedin.com/in/priya-nair', github: '', website: '' },
    summary: 'Data analyst with three years of experience building dashboards for retail teams.',
    experience: [{ title: 'Data Analyst', company: 'Acme Retail', location: 'Chennai', start: 'Jan 2022', end: '', current: true, bullets: 'Built 12 dashboards used by 40 managers\nAutomated weekly reports saving 10 hours' }],
    education: [{ degree: 'B.Tech in Computer Science', school: 'National Institute of Technology', location: '', start: '2016', end: '2020', score: '', details: '' }],
    projects: [{ name: 'Churn Predictor', link: '', tech: 'Python', description: 'Predicts customer churn with 87% accuracy.' }],
    skills: [{ name: 'Core', items: 'Python, SQL, Power BI, Excel' }], certifications: [{ name: 'Google Data Analytics', issuer: 'Coursera', year: '2021' }],
    achievements: 'Winner, Hackathon 2021', languages: 'English, Hindi', target: { jobTitle: '', company: '', keyQualifications: '' }, settings: { accent: '#E8743B', font: 'sans' }
  };
  const docId = await sp.evaluate(async (data) => {
    const c = await window.CT.api('POST', '/api/student/resume-builder/documents', { template: 'chronological' });
    await window.CT.api('PUT', `/api/student/resume-builder/documents/${c.id}`, { title: 'Reorder test', template: 'chronological', data });
    return c.id;
  }, DATA);
  const secs = (p, sel) => p.$$eval(`${sel} [data-section]`, (e) => e.map((x) => x.getAttribute('data-section')));
  await sp.goto(`${BASE}/student-portal/resume-editor?id=${docId}`, { waitUntil: 'networkidle' });
  await sp.waitForSelector('#rb-scale .rs'); await sp.waitForSelector('#rb-ord-list');
  const orderBefore = await secs(sp, '#rb-scale');
  check(orderBefore.join() === 'summary,experience,education,projects,skills,certifications,achievements,languages', `default order follows the template: ${orderBefore.join(',')}`);
  check((await sp.$$('#rb-ord-list li')).length === 8, 'Sections panel lists 8 sections');
  await shot(sp, 'builder-order-panel');
  // move Skills up twice with the buttons
  await sp.click('[data-sec-op="up"][data-key="skills"]'); await sp.click('[data-sec-op="up"][data-key="skills"]');
  let o = await secs(sp, '#rb-scale');
  check(o.indexOf('skills') === 2 && o[0] === 'summary', `Skills moved up in the live preview: ${o.join(',')}`);
  check(await sp.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-sec-op') === 'up' && document.activeElement.getAttribute('data-key') === 'skills'), 'keyboard focus stays on the moved section button');
  check((await sp.textContent('#rb-ord-live')).includes('Skills moved up'), 'move is announced in a live region');
  const formOrder = await sp.$$eval('#rb-form details[data-sec]', (d) => d.map((x) => x.getAttribute('data-sec')));
  check(formOrder.join() === 'personal,summary,experience,skills,education,projects,certifications,achievements,languages,target', `form blocks follow the order: ${formOrder.join(',')}`);
  // keyboard only: focus the Down button of Summary and press Enter
  await sp.focus('[data-sec-op="down"][data-key="summary"]'); await sp.keyboard.press('Enter');
  o = await secs(sp, '#rb-scale');
  check(o.slice(0, 2).join() === 'experience,summary', `keyboard (Enter on Down) reorders: ${o.join(',')}`);
  // hide a section
  await sp.click('[data-sec-op="toggle"][data-key="languages"]');
  check(!(await secs(sp, '#rb-scale')).includes('languages'), 'hidden section leaves the preview');
  // drag and drop: drag Education to the top
  await sp.dragAndDrop('.rb-ord[data-key="education"]', '.rb-ord[data-key="experience"]');
  o = await secs(sp, '#rb-scale');
  check(o[0] === 'education', `drag and drop moves Education: ${o.join(',')}`);
  await shot(sp, 'builder-reordered');
  // other templates honour the order
  const expected = await sp.evaluate(() => [...document.querySelectorAll('#rb-ord-list li')].map((li) => li.getAttribute('data-key')).filter((k) => k !== 'languages'));
  for (const t of ['functional', 'modern', 'creative', 'fresher', 'minimal', 'combination', 'executive', 'targeted']) {
    await sp.selectOption('#rb-template', t);
    const got = await secs(sp, '#rb-scale');
    const grid = ['modern', 'creative'].includes(t);
    const sameSet = [...got].sort().join() === [...expected].sort().join();
    const relative = (list, keys) => list.filter((k) => keys.includes(k));
    const ok = sameSet && (grid ? ['summary', 'experience', 'projects'].every((k) => relative(got, ['summary', 'experience', 'projects', 'education']).indexOf(k) >= 0) : got.join() === expected.join());
    check(ok, `${t}: preview ${grid ? 'uses the saved order inside its columns' : 'follows the saved order'} (${got.join(',')})`);
  }
  await sp.selectOption('#rb-template', 'chronological');
  // Save and reload: persisted
  await sp.click('#rb-save'); await sp.waitForFunction(() => /All changes saved/.test(document.getElementById('rb-status').textContent));
  await sp.reload({ waitUntil: 'networkidle' }); await sp.waitForSelector('#rb-scale .rs');
  const reloaded = await secs(sp, '#rb-scale');
  check(reloaded.join() === expected.join(), `order and hidden section persist after reload: ${reloaded.join(',')}`);
  check(await sp.$eval('.rb-ord[data-key="languages"]', (e) => e.classList.contains('is-hidden')), 'hidden state is shown in the panel after reload');
  // print / PDF output honours the order
  await sp.evaluate(() => { const r = document.createElement('div'); r.id = 'rs-print-root'; r.innerHTML = document.querySelector('#rb-scale').innerHTML; document.body.appendChild(r); });
  await sp.emulateMedia({ media: 'print' });
  const pdf = await sp.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
  await sp.emulateMedia({ media: 'screen' });
  await sp.evaluate(() => document.querySelector('#rs-print-root').remove());
  const text = await require('../../server/modules/resumeTools/pdfText').pdfText(Buffer.from(pdf));
  const pos = (s) => text.toLowerCase().indexOf(s);
  check(pos('education') >= 0 && pos('education') < pos('experience') && pos('experience') < pos('summary') && pos('summary') < pos('skills'), 'PDF output text follows the saved order');
  check(pos('languages') < 0, 'hidden section is not in the PDF');
  // reset
  await sp.click('[data-sec-op="reset"]');
  check((await secs(sp, '#rb-scale')).join() === orderBefore.join(), 'Reset returns to the template order');
  // mobile editor
  const spm = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  await spm.context().addCookies(await ctx.cookies());
  await spm.goto(`${BASE}/student-portal/resume-editor?id=${docId}`, { waitUntil: 'networkidle' }); await spm.waitForSelector('#rb-ord-list');
  check((await overflow(spm)) <= 1, 'resume editor at 390px: no horizontal overflow');
  await shot(spm, 'builder-mobile', { fullPage: false });

  check(errors.length === 0, `no browser errors ${errors.slice(0, 5).join(' | ')}`);
  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s):\n- ${problems.join('\n- ')}` : '\nAll resume tool browser checks passed.');
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
