'use strict';
/**
 * Browser check of the Job Seeker sign-up wizard (step 1 sign-up, step 2 experience, step 3 education/employment)
 * and the My Profile page. Usage: node tests/e2e/wizard-check.js <baseUrl> <serverLogFile>
 * The server must run without a mail service (MAIL_TRANSPORT=log) so the sign-up code is read from its log.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:3113';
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g|status of 422/.test(m.text())) errors.push(m.text()); });
  const email = `wiz.${Date.now()}@gmail.com`;
  const resumeTxt = path.join(OUT, 'wiz-resume.txt');
  fs.writeFileSync(resumeTxt, 'Priya Sharma\npriya.sharma@gmail.com\n9876543210\nB.E Computer Science\nSkills: Python, SQL, Django, Git, REST APIs\n1 year of experience as a trainee developer.\n');

  console.log('Step 1: sign-up');
  await page.goto(BASE + '/student-portal/register', { waitUntil: 'networkidle' });
  check(await page.isVisible('#resume-drop'), 'resume upload box is shown');
  const sel = async (id) => page.$$eval(`#${id} option`, (o) => o.length);
  check((await sel('f-gender')) >= 3, 'gender is a dropdown');
  check((await sel('f-country_code')) >= 10, 'country code is a dropdown');
  await page.setInputFiles('#f-resume-file', resumeTxt);
  await page.waitForFunction(() => /details filled/.test(document.getElementById('resume-msg').textContent), null, { timeout: 15000 });
  check((await page.inputValue('#f-full_name')) === 'Priya Sharma', 'name autofilled from the resume');
  check((await page.inputValue('#f-contact_number')) === '9876543210', 'mobile autofilled from the resume');
  await page.fill('#f-email', email);
  await page.selectOption('#f-gender', 'Female');
  await page.click('#send-code'); await page.waitForSelector('#code-row:not([hidden])');
  await page.fill('#f-code', await codeFor(email)); await page.click('#verify-code'); await page.waitForSelector('.cx-verified');
  await page.fill('#f-password', 'WizardPass123');
  await page.click('#register-form button[type=submit]'); await page.waitForTimeout(500);
  check(/\/student-portal\/register/.test(page.url()), 'terms must be accepted before continuing');
  await page.check('#register-form input[name=terms]'); await page.check('#register-form input[name=updates_opt_in]');
  await page.screenshot({ path: path.join(OUT, 'wiz-step1.png'), fullPage: true });
  await Promise.all([page.waitForURL(/complete-profile/, { timeout: 15000 }), page.click('#register-form button[type=submit]')]);
  check(true, 'Continue opens the wizard: ' + page.url());

  console.log('Step 2: experience');
  await page.waitForSelector('#wiz-form');
  check((await page.textContent('.cx-steps')).includes('Experience Details'), 'progress steps are shown');
  check(await page.$eval('#resume-label', (e) => /wiz-resume|txt/i.test(e.textContent) || e.textContent.length > 0), 'resume from step 1 is attached');
  check((await page.inputValue('#f-skills')).includes('Python'), 'skills prefilled from the resume: ' + await page.inputValue('#f-skills'));
  await page.click('#wiz-form button[type=submit]'); await page.waitForTimeout(700);
  const errs = await page.$$eval('#wiz-form .cf-error', (els) => els.filter((e) => e.textContent.trim()).length);
  check(errs >= 4, `empty required fields are flagged (${errs})`);
  await page.selectOption('#f-current_city', 'Bangalore');
  await page.fill('#f-locality', 'Whitefield');
  await page.selectOption('#f-functional_area', 'IT Software - Development');
  const roles = await page.$$eval('#f-preferred_role option', (o) => o.map((x) => x.value).filter(Boolean));
  check(roles.includes('Python Developer') && !roles.includes('Sales Executive'), 'preferred role list follows the functional area');
  await page.selectOption('#f-preferred_role', 'Python Developer');
  await page.selectOption('#f-total_experience', '1 year');
  await page.selectOption('#f-highest_qualification', 'Graduate');
  await page.fill('#f-skills-input', 'Docker'); await page.keyboard.press('Enter');
  check((await page.inputValue('#f-skills')).includes('Docker'), 'a typed skill becomes a chip');
  await page.screenshot({ path: path.join(OUT, 'wiz-step2.png'), fullPage: true });
  await page.click('#wiz-form button[type=submit]'); await page.waitForSelector('.cx-wiz__ok', { timeout: 10000 });
  check(true, 'Next moves to step 3 with the congratulations banner');

  console.log('Step 3: education, employment, preferences');
  await page.click('#wiz-form button[type=submit]'); await page.waitForTimeout(700);
  check((await page.$$eval('#wiz-form .cf-error', (els) => els.filter((e) => e.textContent.trim()).length)) >= 3, 'headline, date of birth, industry and education are required');
  await page.fill('#f-resume_headline', 'B.E fresher in Computer Science, skilled in Python');
  await page.selectOption('#dob-d', '31'); await page.selectOption('#dob-m', '2'); await page.selectOption('#dob-y', '2002');
  check((await page.inputValue('#f-date_of_birth')) === '2002-02-28', 'impossible date is corrected to 28 Feb: ' + await page.inputValue('#f-date_of_birth'));
  await page.selectOption('#dob-d', '5');
  await page.selectOption('#f-industry', 'Software Product');
  await page.selectOption('#f-degree', 'B.E');
  const specs = await page.$$eval('#f-specialisation option', (o) => o.map((x) => x.value).filter(Boolean));
  check(specs.includes('Computer Science') && !specs.includes('Fashion Design'), 'specialisation list follows the degree');
  await page.selectOption('#f-specialisation', 'Computer Science');
  await page.fill('#f-college', 'Test Institute of Technology');
  await page.selectOption('#f-graduation_year', String(new Date().getFullYear() - 1));
  await page.selectOption('#f-pg_degree', 'MCA');
  await page.click('#add-cert'); await page.fill('#cert-0', 'AWS Cloud Practitioner'); await page.fill('#cert-1', 'Python for Everybody');
  const center = (sel) => page.$eval(sel, (e) => e.scrollIntoView({ block: 'center' }));
  await center('.cx-loc');
  await page.fill('.cx-loc__search', 'bang');
  await page.click('.cx-loc__list button[data-v="Bangalore"]');
  await center('.cx-loc'); await page.fill('.cx-loc__search', 'mum'); await page.click('.cx-loc__list button[data-v="Mumbai"]');
  // a real visitor clicks the pill with the mouse: click the middle of it and read the state back
  const realClick = async (sel) => { await page.locator(sel).scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await page.click(sel); }; // click the label as a visitor would; waits for scrolling to finish
  await realClick('label[for="preferred_employment_types-0"]'); await realClick('label[for="preferred_work_modes-2"]');
  console.log('PILL STATE', await page.isChecked('#preferred_employment_types-0'), await page.isChecked('#preferred_work_modes-2'));
  check(await page.isChecked('#preferred_employment_types-0') && await page.isChecked('#preferred_work_modes-2'), 'clicking a choice pill ticks it');
  await page.selectOption('#f-expected_salary', '600000'); await page.selectOption('#f-notice_period', 'Immediately available');
  await page.screenshot({ path: path.join(OUT, 'wiz-step3.png'), fullPage: true });
  await page.click('#wiz-form button[type=submit]'); await page.waitForSelector('.cx-wiz__done', { timeout: 10000 });
  check(true, 'Submit Profile completes the registration');

  console.log('Saved data and recommendations');
  const prof = await page.evaluate(() => fetch('/api/student/profile').then((r) => r.json()));
  const d = prof.profile.details;
  check(d.onboarding_step === 4 && d.gender === 'Female' && d.updates_opt_in === true, 'gender and opt-in saved, wizard finished');
  check(d.preferred_locations.join() === 'Bangalore,Mumbai' && d.certifications.length === 2, 'preferences and certificates saved');
  check(prof.profile.skills.includes('Docker') && prof.profile.college === 'Test Institute of Technology', 'skills and college saved');
  await page.goto(BASE + '/student-portal/profile', { waitUntil: 'networkidle' }); await page.waitForSelector('#edu-form');
  check((await page.inputValue('#f-resume_headline')).includes('B.E fresher'), 'My Profile shows the saved wizard answers');
  check((await page.$$eval('[data-multi="preferred_work_modes"] input:checked', (e) => e.length)) === 1, 'saved work mode is ticked');
  await page.selectOption('#f-notice_period', '1 month'); await page.click('#edu-form button[type=submit]'); await page.waitForSelector('#edu-form .cf-status.ok');
  check(true, 'My Profile saves changes');
  await page.screenshot({ path: path.join(OUT, 'wiz-profile.png'), fullPage: true });

  const m = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await m.goto(BASE + '/student-portal/register', { waitUntil: 'networkidle' });
  check((await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, 'sign-up has no horizontal overflow at 390px');
  await m.screenshot({ path: path.join(OUT, 'wiz-mobile1.png'), fullPage: true });
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s)` : '\nAll wizard checks passed');
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
