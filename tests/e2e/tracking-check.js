'use strict';
/** Browser check: five-stage tracker, job reports, Career Tools menu and hub. Usage: node tests/e2e/tracking-check.js <baseUrl> <serverLogFile> */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:3125';
const LOG = process.argv[3];
const OUT = path.join(__dirname, 'screens'); fs.mkdirSync(OUT, { recursive: true });
const problems = [];
const check = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) problems.push(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function codeFor(email) {
  for (let i = 0; i < 24; i++) {
    const buf = fs.readFileSync(LOG); const txt = buf.includes(0) ? buf.toString('utf16le') : buf.toString('utf8');
    const m = [...txt.matchAll(new RegExp('To: ' + email.replace(/[.+]/g, '\\$&') + '\\r?\\nSubject: (\\d{6}) is your', 'g'))];
    if (m.length) return m[m.length - 1][1];
    await sleep(250);
  }
  throw new Error('code not found');
}
(async () => {
  const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({ executablePath: exe });
  const errors = [];
  const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g|status of (401|404|409|422)/.test(m.text())) errors.push(m.text()); }); };
  const sctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); const page = await sctx.newPage(); watch(page);
  const actx = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); const adm = await actx.newPage(); watch(adm);

  console.log('Career Tools menu and hub');
  await page.goto(BASE + '/career-tools.html', { waitUntil: 'networkidle' });
  const cards = await page.$$eval('.cx-tool h3', (h) => h.map((x) => x.textContent));
  check(cards.length === 5, 'hub lists five tools: ' + cards.join(', '));
  const hrefs = await page.$$eval('.cx-tool', (a) => a.map((x) => x.getAttribute('href')));
  for (const h of hrefs) { const r = await page.request.get(BASE + h, { maxRedirects: 0 }); check([200, 302].includes(r.status()), `tool link ${h} -> ${r.status()}`); }
  const menu = await page.$$eval('.main-menu__list a', (a) => a.map((x) => x.textContent.trim()));
  check(['Resume Score Checker', 'Interview Q&A', 'Mock Interview', 'Free Resume Samples', 'Resume Maker'].every((n) => menu.includes(n)), 'the header menu has a Career Tools dropdown with every tool');
  await page.screenshot({ path: path.join(OUT, 'career-tools.png'), fullPage: true });

  console.log('Student applies, admin moves it, the stage tracker follows');
  const email = `track.${Date.now()}@gmail.com`;
  await page.goto(BASE + '/student-portal/register', { waitUntil: 'networkidle' });
  await page.fill('#f-full_name', 'Track Tester'); await page.fill('#f-email', email); await page.fill('#f-contact_number', '9876500033'); await page.fill('#f-password', 'TrackPass123');
  await page.click('#send-code'); await page.waitForSelector('#code-row:not([hidden])'); await page.fill('#f-code', await codeFor(email)); await page.click('#verify-code'); await page.waitForSelector('.cx-verified');
  await page.check('#register-form input[name=terms]');
  await Promise.all([page.waitForURL(/complete-profile/, { timeout: 15000 }), page.click('#register-form button[type=submit]')]);
  await page.waitForSelector('#wiz-form'); await page.waitForLoadState('networkidle');
  await page.evaluate(() => CT.api('PUT', '/api/student/onboarding/2', { current_city: 'Bangalore', locality: 'HSR', functional_area: 'IT Software - Development', preferred_role: 'Python Developer', total_experience: '2 years', highest_qualification: 'Graduate', skills: 'Python, SQL, REST APIs', has_no_resume: true }));
  await page.evaluate(async () => { const fd = new FormData(); fd.append('resume', new Blob(['Track Tester\nSkills: Python, SQL, REST APIs, Git\nBachelor of Technology Computer Science\n2 years of experience in Python development.'], { type: 'text/plain' }), 'cv.txt'); await CT.api('POST', '/api/student/resume', undefined, { formData: fd }); });
  await page.goto(BASE + '/careers.html?title=python', { waitUntil: 'networkidle' }); await page.waitForSelector('.cuatro-job');
  const jobId = await page.$eval('.cuatro-job .cuatro-job__title a', (a) => /id=(\d+)/.exec(a.getAttribute('href'))[1]);
  const applied = await page.evaluate((id) => CT.api('POST', '/api/student/applications', { job_id: Number(id), applicant_name: 'Track Tester', applicant_email: 'x@example.com', applicant_phone: '9876500033', confirmed: true }).then((r) => r.application_id, (e) => 'ERR ' + e.message), jobId);
  check(/^CTS-/.test(applied), 'application submitted: ' + applied);
  await adm.goto(BASE + '/admin-portal/login', { waitUntil: 'networkidle' }); await adm.fill('#f-email', 'qa-admin@example.com'); await adm.fill('#f-password', 'QaAdminPass2026');
  await Promise.all([adm.waitForURL(/dashboard/), adm.click('#login-form button[type=submit]')]);
  const setStatus = (status, extra) => adm.evaluate(([c, s, x]) => CT.api('POST', `/api/admin/applications/${c}/status`, Object.assign({ status: s }, x || {})).then(() => 'ok', (e) => e.message), [applied, status, extra]);
  const steps = async () => page.$$eval('.cx-track__step', (s) => s.map((x) => [x.querySelector('.cx-track__label').textContent, x.className.match(/cx-track__step--(done|now|todo)/)[1]]));
  await page.goto(BASE + '/student-portal/applications', { waitUntil: 'networkidle' }); await page.waitForSelector('.cx-track');
  let st = await steps();
  check(st.length === 4 && st[0][0] === 'Applied' && st[0][1] === 'now', 'list: stage Applied is current: ' + JSON.stringify(st));
  check(await page.isVisible('.cx-appco'), 'list shows the company with a logo or initials');
  check((await page.textContent('.cuatro-table')).includes(applied), 'list shows the application id and dates');
  check((await setStatus('Assessment Pending')) === 'ok', 'admin sets Assessment Pending');
  await page.reload({ waitUntil: 'networkidle' }); st = await steps();
  check(st[1][1] === 'now' && st[0][1] === 'done', 'Assessment Pending shows as the Under Review stage');
  check((await page.textContent('.cuatro-table')).includes('Assessment Pending'), 'the detailed status stays visible');
  await setStatus('Interview Scheduled', { interview_at: '2030-05-01T10:30', interview_details: 'Video call' });
  await page.reload({ waitUntil: 'networkidle' }); st = await steps();
  check(st[2][1] === 'now' && st[1][1] === 'done', 'Interview Scheduled shows as the Shortlisted stage');
  await setStatus('Rejected');
  await page.reload({ waitUntil: 'networkidle' }); st = await steps();
  check(st[3][0] === 'Rejected' && st[3][1] === 'now', 'Rejected ends the tracker in red');
  await page.screenshot({ path: path.join(OUT, 'tracking-list.png') });
  await setStatus('Selected');
  await page.goto(BASE + '/student-portal/application-details?id=' + applied, { waitUntil: 'networkidle' }); await page.waitForSelector('.cx-track');
  st = await steps();
  check(st[3][0] === 'Selected' && st.slice(0, 3).every((s) => s[1] === 'done'), 'details page: Selected, earlier stages done');
  await page.screenshot({ path: path.join(OUT, 'tracking-details.png') });

  console.log('Reporting a job');
  // a throwaway job, because the site allows one report per person per job (so the test can be run again)
  const rjob = await adm.evaluate(() => CT.api('POST', '/api/admin/jobs', { title: 'Report test job ' + Date.now(), category_id: 1, description: 'A job created by the browser test to be reported.', skills: 'Python', location: 'Pune', employment_type: 'Full-time', work_mode: 'Hybrid', publish: true }).then((r) => r.id));
  const visitor = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); watch(visitor);
  await visitor.goto(BASE + '/job-details.html?id=' + rjob, { waitUntil: 'networkidle' }); await visitor.waitForSelector('.cx-report__open');
  check(true, 'job page has a Report this job link');
  await visitor.click('.cx-report__open'); await visitor.waitForSelector('.cx-report__form:not([hidden])');
  await visitor.click('.cx-report__form button[type=submit]'); await visitor.waitForTimeout(600);
  check(/required/i.test(await visitor.textContent('[data-error-for=reason]')), 'a reason is required');
  await visitor.selectOption('#rp-reason', 'Asks for money or personal documents'); await visitor.fill('#rp-details', 'They asked for a registration fee.');
  await visitor.click('.cx-report__form button[type=submit]'); await visitor.waitForSelector('.cx-report__form .cf-status.ok', { timeout: 8000 });
  check(true, 'report accepted');
  check((await visitor.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, 'no horizontal overflow at 390px');
  await adm.goto(BASE + '/admin-portal/job-reports', { waitUntil: 'networkidle' }); await adm.waitForSelector('#rp-list .cuatro-table');
  check((await adm.textContent('#rp-list')).includes('registration fee'), 'admin sees the report with its details');
  check((await adm.textContent('.cuatro-sidebar')).includes('Reported Jobs'), 'Reported Jobs is in the admin menu');
  adm.once('dialog', (d) => d.accept('Looks like a scam'));
  await adm.click('[data-s=reviewed]'); await adm.waitForSelector('.cuatro-badge--reviewed', { timeout: 8000 });
  check(true, 'admin marks the report reviewed');
  await adm.screenshot({ path: path.join(OUT, 'job-reports-admin.png') });
  await adm.evaluate((id) => CT.api('DELETE', '/api/admin/jobs/' + id), rjob); // removes the test job and its report
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s)` : '\nAll tracking and report checks passed');
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
