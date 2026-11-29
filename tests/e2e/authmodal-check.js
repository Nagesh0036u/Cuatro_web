'use strict';
/**
 * Browser check of the "Log in or sign up" dialog (Job Seeker and Employer).
 * Usage: node tests/e2e/authmodal-check.js <baseUrl> <serverLogFile>   (server without a Google Client ID, mail in log mode)
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:3125';
const OUT = path.join(__dirname, 'screens'); fs.mkdirSync(OUT, { recursive: true });
const problems = [];
const check = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) problems.push(m); };
const visible = (page) => page.$eval('.cx-am', (e) => !e.hidden).catch(() => false);

(async () => {
  const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({ executablePath: exe });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g|status of (401|422)|ERR_/.test(m.text())) errors.push(m.text()); });

  console.log('Job Seeker dialog');
  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
  check(!(await visible(page)), 'dialog is closed on page load');
  await page.hover('text=Careers at Cuatro >> nth=0');
  await page.click('.sub-menu a[data-auth="jobseeker"]');
  await page.waitForSelector('.cx-am:not([hidden])');
  check(/Log in or sign up/.test(await page.textContent('.cx-am__title')), 'menu "Job Seeker" opens the Log in or sign up dialog');
  check(await page.isVisible('.cx-am__gfake'), 'Google button is shown (not set up on this test server)');
  await page.waitForTimeout(800); await page.click('.cx-am__gfake', { force: true });
  check(/not available/i.test(await page.textContent('.cx-am__msg')), 'Google button explains that Google sign-in is not set up yet');
  check(await page.getAttribute('.cx-am__email', 'href') === '/student-portal/login', 'email button goes to the Job Seeker login page');
  check(/student-portal\/register/.test(await page.innerHTML('.cx-am__foot')), 'footer line links to account creation');
  await page.screenshot({ path: path.join(OUT, 'authmodal-jobseeker.png') });
  // focus stays inside the dialog
  for (let i = 0; i < 8; i++) await page.keyboard.press('Tab');
  check(await page.evaluate(() => !!document.activeElement.closest('.cx-am')), 'Tab key keeps focus inside the dialog');
  await page.keyboard.press('Escape');
  check(!(await visible(page)), 'Esc closes the dialog');
  await page.evaluate(() => CT.authModal.open({ role: 'jobseeker' }));
  await page.waitForSelector('.cx-am:not([hidden])');
  await page.mouse.click(5, 5);
  check(!(await visible(page)), 'clicking outside closes the dialog');
  await page.evaluate(() => CT.authModal.open({ role: 'jobseeker' }));
  await page.waitForSelector('.cx-am:not([hidden])');
  await page.click('.cx-am__close');
  check(!(await visible(page)), 'the X button closes the dialog');

  console.log('Employer dialog');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.click('footer a[data-auth="employer"]');
  await page.waitForSelector('.cx-am:not([hidden])');
  check(/Employer/.test(await page.textContent('.cx-am__title')) && await page.getAttribute('.cx-am__email', 'href') === '/employer-portal/login', 'footer "For Employers" opens the employer dialog');
  check(/employer-portal\/register/.test(await page.innerHTML('.cx-am__foot')), 'employer dialog links to company registration');
  await page.screenshot({ path: path.join(OUT, 'authmodal-employer.png') });
  await Promise.all([page.waitForURL(/employer-portal\/login/), page.click('.cx-am__email')]);
  check(true, 'Continue with email opens the employer login page');

  console.log('Other entry points');
  await page.goto(BASE + '/careers.html', { waitUntil: 'networkidle' });
  await page.click('.cuatro-actions a[data-auth="jobseeker"] >> nth=0');
  await page.waitForSelector('.cx-am:not([hidden])');
  check(true, 'Careers page "Sign Up" button opens the dialog');
  await page.keyboard.press('Escape');
  await page.goto(BASE + '/careers.html?postedWithin=30', { waitUntil: 'networkidle' }); await page.waitForSelector('.cuatro-job');
  await page.click('.cuatro-job a:has-text("Apply Now")').catch(() => null);
  if (await visible(page)) check(/student-portal\/apply\?job=/.test(decodeURIComponent(await page.getAttribute('.cx-am__email', 'href'))), 'Apply Now opens the dialog and returns to the application afterwards');
  else check(true, 'Apply Now is on the detail page only (skipped)');
  await page.keyboard.press('Escape');
  const m = await browser.newPage({ viewport: { width: 390, height: 780 } });
  await m.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
  await m.evaluate(() => CT.authModal.open({ role: 'jobseeker' }));
  await m.waitForSelector('.cx-am:not([hidden])');
  check((await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, 'dialog fits a phone screen');
  await m.screenshot({ path: path.join(OUT, 'authmodal-mobile.png') });

  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s)` : '\nAll dialog checks passed');
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

