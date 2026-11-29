'use strict';
/**
 * Browser check of the Careers page filters, active-filter chips, empty state, pagination and the Save Job button.
 * Usage: node tests/e2e/careers-check.js <baseUrl> <serverLogFile>   (server with demo jobs, mail in log mode)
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
const total = (page) => page.$eval('#job-count', (e) => { const m = /of (\d+)/.exec(e.textContent) || /^(\d+) job/.exec(e.textContent); return m ? Number(m[1]) : (/No jobs/.test(e.textContent) ? 0 : -1); });
const settle = async (page) => { await page.waitForTimeout(450); await page.waitForFunction(() => !document.getElementById('job-list').classList.contains('is-loading'), null, { timeout: 10000 }); };

(async () => {
  const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({ executablePath: exe });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g|status of (401|422)/.test(m.text())) errors.push(m.text()); });

  console.log('Filters');
  await page.goto(BASE + '/careers.html', { waitUntil: 'networkidle' });
  await page.waitForSelector('.cx-prompt');
  check((await page.$$eval('.cuatro-job', (j) => j.length)) === 0, 'no jobs are listed until a filter or search is used');
  const all = (await (await fetch(BASE + '/api/jobs?pageSize=1')).json()).total;
  const broad = (await (await fetch(BASE + '/api/jobs?postedWithin=30&pageSize=1')).json()).total;
  check(all > 9 && broad > 9, `there are open positions to find (${all}; ${broad} in the last 30 days)`);
  await page.waitForFunction((n) => new RegExp('(^|\\D)' + n + '(\\D|$)').test((document.querySelector('.cx-prompt') || {}).textContent || ''), all, { timeout: 5000 }).then(() => check(true, 'the invitation shows the open-position count'), () => check(false, 'the invitation shows the open-position count: ' + '[' + '' + ']'));
  await page.click('#job-filter button[type=submit]');
  check(await page.isVisible('.cx-prompt') && (await page.$$eval('.cuatro-job', (j) => j.length)) === 0, 'searching with nothing chosen still shows no jobs');
  await page.goto(BASE + '/careers.html?postedWithin=30', { waitUntil: 'networkidle' });
  await page.waitForSelector('.cuatro-job');
  check((await page.$$eval('.cuatro-job', (j) => j.length)) === 9, 'a filter in the link lists jobs; page size is 9 and pagination is shown: ' + (await page.$$eval('#job-pagination button', (b) => b.length)) + ' buttons');
  check((await total(page)) === broad, 'the count matches the server (' + broad + ')');
  check(await page.$eval('.cuatro-job', (j) => /Posted/.test(j.textContent) && j.querySelector('.cx-logo') !== null && j.querySelector('.cx-save') !== null), 'cards show company badge, posted date and Save button');
  check((await page.$$eval('.cuatro-job .cuatro-tag', (t) => t.length)) > 0, 'cards show required skills');

  await page.click('label[for="f-mode-remote"]'); await settle(page);
  const remote = await total(page);
  check(remote > 0 && remote < all, `work mode Remote narrows results (${remote})`);
  check((await page.$$eval('#active-filters .cx-chip--btn', (c) => c.map((x) => x.textContent.trim()))).some((t) => /Remote/.test(t)), 'active filter chip shown for Remote');
  const modes = await page.$$eval('.cuatro-job__meta li:nth-child(2)', (l) => l.map((x) => x.textContent));
  check(modes.length > 0 && modes.every((t) => /Remote/.test(t)), 'every result is Remote');
  await page.click('label[for="f-mode-hybrid"]'); await settle(page);
  const both = await total(page);
  check(both > remote, `Remote + Hybrid selected together widen the result (${both})`);
  await page.click('label[for="f-type-full-time"]'); await settle(page);
  const combined = await total(page);
  check(combined <= both && combined > 0, `filters combine (Full-time AND Remote/Hybrid = ${combined})`);
  check(/mode=/.test(page.url()) && /type=/.test(page.url()), 'filters are kept in the URL');

  const chipsBefore = await page.$$eval('#active-filters .cx-chip--btn', (c) => c.length);
  await page.click('#active-filters .cx-chip--btn >> nth=0'); await settle(page);
  check((await page.$$eval('#active-filters .cx-chip--btn', (c) => c.length)) === chipsBefore - 1, 'a single filter can be removed from its chip (' + chipsBefore + ' before)');
  await page.click('#clear-all'); await settle(page);
  check(await page.isVisible('.cx-prompt') && (await page.$$eval('.cuatro-job', (j) => j.length)) === 0 && (await page.$$eval('#active-filters .cx-chip--btn', (c) => c.length)) === 0, 'Clear all hides the jobs again and shows the invitation');

  await page.fill('#loc-search', 'Bang');
  const visible = await page.$$eval('#loc-list .cx-check2', (l) => l.filter((x) => !x.hidden).map((x) => x.textContent.trim()));
  check(visible.length >= 1 && visible.length < 6 && visible.includes('Bangalore'), 'city search narrows the location list: ' + visible.join(', '));
  await page.click('label[for="f-location-bangalore"]'); await settle(page);
  const blr = await total(page);
  check(blr > 0 && blr < all, `Bangalore finds Bengaluru jobs (${blr})`);
  check((await page.$$eval('.cuatro-job__meta li:first-child', (l) => l.every((x) => /Bengaluru|Bangalore/.test(x.textContent)))), 'every result is in Bengaluru');
  await page.click('#clear-all'); await settle(page);

  await page.click('#category-chips .cuatro-chip >> nth=1'); await page.click('#category-chips .cuatro-chip >> nth=2'); await settle(page);
  check((await page.$$eval('#category-chips .cuatro-chip.active', (c) => c.length)) === 2, 'two categories can be selected at once');
  await page.click('#clear-all'); await settle(page);

  await page.selectOption('#salaryMin', '1000000'); await page.selectOption('#salaryMax', '2500000'); await settle(page);
  const sal = await total(page);
  check(sal >= 0 && sal < all, `salary range filters results (${sal})`);
  await page.click('#clear-all'); await settle(page);

  await page.fill('#skills', 'zzzNoSuchSkill'); await page.click('#job-filter button[type=submit]'); await settle(page);
  check(await page.isVisible('.cuatro-empty') && await page.isVisible('#empty-clear'), 'empty state offers Clear all filters');
  await page.click('#empty-clear'); await settle(page);
  check(await page.isVisible('.cx-prompt') && (await page.$$eval('.cuatro-job', (j) => j.length)) === 0, 'clearing from the empty state returns to the invitation');

  console.log('Save job');
  await page.goto(BASE + '/careers.html?postedWithin=30', { waitUntil: 'networkidle' }); await page.waitForSelector('.cuatro-job');
  await page.click('.cuatro-job .cx-save >> nth=0'); await page.waitForSelector('.cx-am:not([hidden])', { timeout: 8000 });
  check(/student-portal\/login\?next=/.test(await page.getAttribute('.cx-am__email', 'href')), 'anonymous visitor gets the Log in or sign up dialog when saving');
  await page.keyboard.press('Escape');
  const email = `save.${Date.now()}@gmail.com`;
  await page.goto(BASE + '/student-portal/register', { waitUntil: 'networkidle' });
  await page.fill('#f-full_name', 'Save Tester'); await page.fill('#f-email', email); await page.fill('#f-contact_number', '9876500011'); await page.fill('#f-password', 'SavePass123');
  await page.click('#send-code'); await page.waitForSelector('#code-row:not([hidden])'); await page.fill('#f-code', await codeFor(email)); await page.click('#verify-code'); await page.waitForSelector('.cx-verified');
  await page.check('#register-form input[name=terms]');
  await Promise.all([page.waitForURL(/complete-profile/, { timeout: 15000 }), page.click('#register-form button[type=submit]')]);
  await page.goto(BASE + '/careers.html?postedWithin=30', { waitUntil: 'networkidle' }); await page.waitForSelector('.cuatro-job');
  const title = await page.$eval('.cuatro-job >> nth=0', (j) => j.querySelector('.cuatro-job__title').textContent.trim());
  await page.click('.cuatro-job .cx-save >> nth=0'); await page.waitForSelector('.cuatro-job .cx-save.is-saved');
  check(true, 'Save turns into Saved for a logged-in student');
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForSelector('.cuatro-job');
  check(await page.$eval('.cuatro-job .cx-save', (b) => b.classList.contains('is-saved')), 'saved state survives a reload');
  await page.goto(BASE + '/student-portal/find-jobs?tab=saved', { waitUntil: 'networkidle' }); await page.waitForSelector('.cuatro-table');
  check((await page.textContent('.cuatro-table')).includes(title), 'job appears under Saved jobs');
  await page.screenshot({ path: path.join(OUT, 'saved-jobs.png') });
  await page.click('.cuatro-table .cx-save'); await page.waitForSelector('.cuatro-empty h3', { timeout: 8000 });
  check(/No saved jobs/.test(await page.textContent('.cuatro-empty')), 'removing the last saved job shows the empty state');

  console.log('Layout');
  await page.goto(BASE + '/careers.html?postedWithin=30', { waitUntil: 'networkidle' }); await page.waitForSelector('.cuatro-job');
  await page.screenshot({ path: path.join(OUT, 'careers-desktop.png'), fullPage: false });
  const m = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await m.goto(BASE + '/careers.html?postedWithin=30', { waitUntil: 'networkidle' }); await m.waitForSelector('.cuatro-job');
  check(await m.$eval('#filter-panel', (p) => p.hidden), 'filters are collapsed on mobile');
  await m.click('#filter-toggle');
  check(!(await m.$eval('#filter-panel', (p) => p.hidden)), 'Filters button opens the panel');
  check((await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, 'no horizontal overflow at 390px');
  await m.screenshot({ path: path.join(OUT, 'careers-mobile.png') });
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s)` : '\nAll careers checks passed');
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });


