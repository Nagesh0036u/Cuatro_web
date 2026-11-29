'use strict';
/**
 * Browser check of company discovery: categories, collections, overview counts, filters, search, profiles,
 * recommendations and the mobile filter drawer. Usage: node tests/e2e/companies-check.js <baseUrl> <serverLogFile>
 * The server must have the demonstration companies (npm run setup / seed-demo) and mail in log mode.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:3114';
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
const api = (page, url) => page.evaluate((u) => fetch(u).then((r) => r.json()), url);
const settle = async (page) => { await page.waitForTimeout(450); await page.waitForFunction(() => !document.getElementById('co-grid').classList.contains('is-loading'), null, { timeout: 10000 }); };
const total = (page) => page.$eval('#co-count', (e) => { const m = /of (\d+)/.exec(e.textContent) || /^Showing \d+-\d+ of (\d+)/.exec(e.textContent); return m ? Number(m[1]) : (/No companies/.test(e.textContent) ? 0 : -1); });

(async () => {
  const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({ executablePath: exe });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g|status of (401|404|422)/.test(m.text())) errors.push(m.text()); });

  console.log('Landing');
  await page.goto(BASE + '/companies.html', { waitUntil: 'networkidle' });
  await page.waitForSelector('.cx-ov');
  const meta = await api(page, '/api/companies/meta');
  check((await page.$$eval('#co-cats a', (a) => a.length)) === 5, 'five Explore Categories are shown');
  const names = await page.$$eval('#co-cats a', (a) => a.map((x) => x.textContent.trim()));
  check(['Unicorn Companies', 'Startups', 'MNCs', 'Product-Based Companies', 'Internet Companies'].every((n) => names.includes(n)), 'category names: ' + names.join(', '));
  check((await page.$$eval('.cx-ov', (a) => a.length)) === 7, 'overview shows 7 category cards');
  const shown = await page.$$eval('.cx-ov', (a) => a.map((x) => [x.querySelector('.cx-ov__name').textContent, Number(x.querySelector('.cx-ov__n').textContent.replace(/,/g, ''))]));
  check(shown.every(([n, c]) => meta.categories.find((x) => x.short_name === n).count === c), 'overview counts equal the database counts: ' + shown.map((s) => s.join('=')).join(', '));
  check(shown.some(([, c]) => c > 0), 'at least one category has companies');
  check((await page.$$eval('#co-col-tabs .cx-co-tab', (t) => t.length)) === 5, 'five collections');
  const firstCol = await page.$$eval('#co-col-grid .cx-ccard h4', (h) => h.map((x) => x.textContent));
  await page.click('#co-col-tabs .cx-co-tab >> nth=2'); await page.waitForTimeout(800);
  const thirdCol = await page.$$eval('#co-col-grid .cx-ccard h4', (h) => h.map((x) => x.textContent));
  check(firstCol.length > 0 && thirdCol.length > 0 && firstCol.join() !== thirdCol.join(), 'switching a collection changes the companies');
  check(await page.isHidden('#co-reco-wrap'), 'recommendations are hidden for visitors who are not signed in');
  await page.screenshot({ path: path.join(OUT, 'companies-landing.png'), fullPage: true });

  console.log('Category list and filters');
  await page.click('.cx-ov >> nth=0'); await settle(page); // Unicorns
  check(await page.isVisible('#co-list-view') && await page.isHidden('#co-landing'), 'category opens the list view');
  const uni = meta.categories.find((c) => c.slug === 'unicorns').count;
  check((await total(page)) === uni, `unicorn list count equals ${uni}`);
  check((await page.textContent('#co-title')).includes('Unicorn'), 'title names the category');
  check(/category=unicorns/.test(page.url()), 'category is in the URL');
  await page.click('#co-clear'); await settle(page);
  check(await page.isVisible('#co-landing'), 'Clear all returns to the explore page');

  await page.click('#co-cats a >> nth=1'); await settle(page); // Startups
  const startups = await total(page);
  check(startups > 0, `Startups list (${startups})`);
  check((await page.$$eval('#co-filter-body .cx-fd', (d) => d.length)) >= 6, 'filter groups are shown (type, location, industry, department, experience, nature, date)');
  const typeCounts = await page.$$eval('#co-filter-body input[data-group=type] ~ em', (e) => e.map((x) => Number(x.textContent)));
  check(typeCounts.length === 4 && typeCounts.some((c) => c > 0), 'company type options show counts: ' + typeCounts.join(','));
  await page.click('label[for="cf-type-startup"]'); await settle(page);
  const st = await total(page);
  check(st > 0 && st <= startups, `Startup type keeps ${st} of ${startups}`);
  await page.click('label[for="cf-nature-saas"]'); await settle(page);
  const saas = await total(page);
  check(saas <= st, `plus SaaS: ${saas}`);
  const chipsNow = await page.$$eval('#co-active .cx-chip--btn', (c) => c.map((x) => x.textContent.trim()));
  check(chipsNow.length === 3, 'three active filter chips: ' + chipsNow.join(' | '));
  await page.click('#co-active .cx-chip--btn >> nth=2'); await settle(page);
  check((await total(page)) === st, 'removing one chip undoes only that filter');
  await page.click('#co-hiring'); await settle(page);
  check((await total(page)) <= st, 'hiring-only narrows or keeps the list');
  await page.click('#co-hiring'); await settle(page);

  const locSearch = await page.$('[data-search=location]');
  check(!!locSearch, 'location list has a search box');
  await locSearch.fill('Ban'); await page.waitForTimeout(300);
  const locs = await page.$$eval('#co-filter-body input[data-group=location] + span', (s) => s.map((x) => x.textContent));
  check(locs.length >= 1 && locs.every((l) => /ban/i.test(l)), 'location search narrows the list: ' + locs.join(', '));
  await page.click('label[for="cf-location-bangalore"]'); await settle(page);
  const blr = await total(page);
  check(blr > 0, `Bangalore finds companies (${blr})`);
  await page.click('#co-clear'); await settle(page);

  console.log('Search, empty state, profile');
  await page.fill('#co-q', 'cloud'); await page.click('#co-search button'); await settle(page);
  const hits = await page.$$eval('#co-grid .cx-ccard h4', (h) => h.map((x) => x.textContent));
  check(hits.some((n) => /Hexora/.test(n)), 'text search finds Hexora Cloud: ' + hits.join(', '));
  await page.fill('#co-q', 'zzzznothing'); await page.click('#co-search button'); await settle(page);
  check(await page.isVisible('.cuatro-empty') && await page.isVisible('#co-empty-clear'), 'empty state offers Clear all filters');
  await page.click('#co-empty-clear'); await settle(page);
  check(await page.isVisible('#co-landing'), 'clearing restores the explore page');

  await page.goto(BASE + '/companies.html?q=hexora', { waitUntil: 'networkidle' }); await page.waitForSelector('#co-grid .cx-ccard');
  await page.click('#co-grid .cx-ccard .ostech-btn');
  await page.waitForURL(/company-details/, { timeout: 8000 }); await page.waitForSelector('.cx-prof');
  check((await page.textContent('.cx-prof__title h2')).includes('Hexora Cloud'), 'company profile opens');
  check(await page.isVisible('.cuatro-badge--demo'), 'demonstration companies are labelled');
  const detailFacts = await page.textContent('.cx-prof .cuatro-kv');
  check(/Industry/.test(detailFacts) && /Headquarters/.test(detailFacts) && /Company size/.test(detailFacts) && /Nature of business/.test(detailFacts), 'profile shows industry, size, headquarters and nature of business');
  check(await page.isVisible('.cx-prof__jobs'), 'profile lists open positions');
  await page.screenshot({ path: path.join(OUT, 'company-profile.png'), fullPage: true });
  await page.goto(BASE + '/company-details.html?slug=does-not-exist', { waitUntil: 'networkidle' });
  check(/could not be found/.test(await page.textContent('#co-detail')), 'unknown company shows a clear message');

  console.log('Recommendations for a signed-in student');
  const email = `reco.${Date.now()}@gmail.com`;
  await page.goto(BASE + '/student-portal/register', { waitUntil: 'networkidle' });
  await page.fill('#f-full_name', 'Reco Tester'); await page.fill('#f-email', email); await page.fill('#f-contact_number', '9876500022'); await page.fill('#f-password', 'RecoPass123');
  await page.click('#send-code'); await page.waitForSelector('#code-row:not([hidden])'); await page.fill('#f-code', await codeFor(email)); await page.click('#verify-code'); await page.waitForSelector('.cx-verified');
  await page.check('#register-form input[name=terms]');
  await Promise.all([page.waitForURL(/complete-profile/, { timeout: 15000 }), page.click('#register-form button[type=submit]')]);
  await page.waitForSelector('#wiz-form'); await page.waitForLoadState('networkidle');
  const step2 = await page.evaluate(() => CT.api('PUT', '/api/student/onboarding/2', { current_city: 'Bangalore', locality: 'Indiranagar', functional_area: 'IT Software - Development', preferred_role: 'Python Developer', total_experience: '2 years', highest_qualification: 'Graduate', skills: 'Python, SQL, Cloud, Docker', has_no_resume: true }).then(() => 'ok', (e) => e.message));
  check(step2 === 'ok', 'profile saved for recommendations (' + step2 + ')');
  await page.evaluate(() => CT.api('PUT', '/api/student/onboarding/3', { resume_headline: 'Python developer', date_of_birth: '2001-05-05', industry: 'Software Product', degree: 'B.E', specialisation: 'Computer Science', preferred_locations: ['Bangalore'] }));
  await page.goto(BASE + '/companies.html', { waitUntil: 'networkidle' });
  await page.waitForSelector('#co-reco-wrap:not([hidden])', { timeout: 8000 });
  await page.waitForSelector('#co-reco .cx-ccard', { timeout: 8000 });
  const reco = await page.$$eval('#co-reco .cx-ccard', (c) => c.map((x) => x.querySelector('h4').textContent + ' :: ' + (x.querySelector('.cx-reco-why') || {}).textContent));
  check(reco.length > 0 && reco.every((r) => /fit/.test(r)), 'recommended companies show why they fit: ' + reco[0]);
  await page.screenshot({ path: path.join(OUT, 'companies-reco.png') });

  console.log('Mobile');
  const m = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await m.goto(BASE + '/companies.html?category=startups', { waitUntil: 'networkidle' }); await m.waitForSelector('#co-grid .cx-ccard');
  check(await m.isVisible('#co-filter-open'), 'Filters button is shown on mobile');
  const offscreen = await m.$eval('#co-filters', (e) => e.getBoundingClientRect().right <= 0);
  check(offscreen, 'filter drawer is closed by default');
  await m.click('#co-filter-open'); await m.waitForTimeout(500);
  check(await m.$eval('#co-filters', (e) => e.getBoundingClientRect().left >= 0 && e.classList.contains('is-open')), 'drawer slides in');
  await m.screenshot({ path: path.join(OUT, 'companies-drawer.png') });
  await m.click('#co-overlay', { position: { x: 370, y: 400 } }); await m.waitForTimeout(500);
  check(await m.$eval('#co-filters', (e) => !e.classList.contains('is-open')), 'drawer closes from the overlay');
  check((await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, 'no horizontal overflow at 390px');
  await m.goto(BASE + '/companies.html', { waitUntil: 'networkidle' }); await m.waitForSelector('.cx-ov');
  check((await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, 'landing has no horizontal overflow at 390px');
  await m.screenshot({ path: path.join(OUT, 'companies-mobile.png') });
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s)` : '\nAll company checks passed');
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
