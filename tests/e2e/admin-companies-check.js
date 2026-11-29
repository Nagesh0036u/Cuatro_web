'use strict';
/** Browser check of admin company management. Usage: node tests/e2e/admin-companies-check.js <baseUrl>  (admin qa-admin@example.com) */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:3114';
const OUT = path.join(__dirname, 'screens'); fs.mkdirSync(OUT, { recursive: true });
const problems = [];
const check = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) problems.push(m); };
// a real 8x8 red PNG made on the fly
function makePng() {
  const crc = (buf) => { let c, crcv = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crcv ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcv = (crcv >>> 8) ^ c; } return (crcv ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.concat(Array.from({ length: 8 }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(24, 0xc8)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
(async () => {
  const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({ executablePath: exe });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g|status of (401|404|409|422)/.test(m.text())) errors.push(m.text()); });
  const logo = path.join(OUT, 'qa-logo.png'); fs.writeFileSync(logo, makePng());
  await page.goto(BASE + '/admin-portal/login', { waitUntil: 'networkidle' });
  await page.fill('#f-email', 'qa-admin@example.com'); await page.fill('#f-password', 'QaAdminPass2026');
  await Promise.all([page.waitForURL(/admin-portal\/dashboard/), page.click('#login-form button[type=submit]')]);
  check(true, 'admin signed in');
  check((await page.textContent('.cuatro-sidebar')).includes('Companies'), 'Companies is in the admin menu');

  await page.goto(BASE + '/admin-portal/companies', { waitUntil: 'networkidle' }); await page.waitForSelector('.cuatro-table');
  check((await page.$$eval('.cuatro-table tbody tr', (r) => r.length)) >= 17, 'company list shows every company');
  await page.goto(BASE + '/admin-portal/company-edit', { waitUntil: 'networkidle' }); await page.waitForSelector('#co-form');
  await page.click('#co-form button[type=submit]'); await page.waitForTimeout(700);
  check((await page.$$eval('#co-form .cf-error', (e) => e.filter((x) => x.textContent.trim()).length)) >= 2, 'required fields are validated');
  await page.fill('#f-name', 'QA Admin Company'); await page.fill('#f-tagline', 'Made in a browser test');
  await page.selectOption('#f-industry', 'Fintech'); await page.selectOption('#f-company_type', 'Startup'); await page.selectOption('#f-company_size', '51-200'); await page.selectOption('#f-headquarters', 'Pune');
  await page.fill('#f-website', 'not a url'); await page.fill('#f-rating', '4.6'); await page.fill('#f-description', 'A company created by the admin test.'); await page.fill('#f-tags', 'Payments, QA');
  await page.selectOption('#f-locations', ['Mumbai', 'Delhi']);
  await page.click('label[for="nature_of_business-0"]'); await page.click('label[for="categories-1"]'); await page.click('label[for="collections-2"]');
  await page.check('[name=active_hiring]');
  await page.click('#co-form button[type=submit]'); await page.waitForTimeout(800);
  check(/website address/i.test(await page.textContent('[data-error-for=website]')), 'an invalid website is rejected');
  await page.fill('#f-website', 'https://qa-admin-company.example');
  await Promise.all([page.waitForURL(/company-edit\?id=\d+/, { timeout: 10000 }), page.click('#co-form button[type=submit]')]);
  const id = /id=(\d+)/.exec(page.url())[1];
  check(true, 'company created (id ' + id + ')');
  await page.waitForSelector('#logo-up');
  await page.setInputFiles('#logo-file', path.join(OUT, 'qa-logo.png')); await page.click('#logo-up');
  await page.waitForSelector('#logo-box img', { timeout: 8000 });
  check(true, 'logo uploaded and shown');
  await page.setInputFiles('#logo-file', { name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('not an image') }); await page.click('#logo-up'); await page.waitForTimeout(600);
  check(/PNG, JPG or WebP/.test(await page.textContent('#logo-err')), 'a fake image is refused');

  const pub = await browser.newPage();
  await pub.goto(BASE + '/companies.html?q=QA%20Admin', { waitUntil: 'networkidle' }); await pub.waitForSelector('#co-grid .cx-ccard');
  check((await pub.$$eval('#co-grid .cx-ccard h4', (h) => h.map((x) => x.textContent))).includes('QA Admin Company'), 'the new company appears on the public site');
  check(await pub.$eval('#co-grid .cx-ccard', (c) => !!c.querySelector('img.cx-clogo')), 'its logo is shown on the card');
  await pub.goto(BASE + '/companies.html?location=Pune&category=startups&collection=fintech-companies', { waitUntil: 'networkidle' }); await pub.waitForTimeout(800);
  check((await pub.$$eval('#co-grid .cx-ccard h4', (h) => h.map((x) => x.textContent))).includes('QA Admin Company'), 'it is listed under the category, collection and city that were chosen');

  console.log('Job editor');
  await page.goto(BASE + '/admin-portal/job-edit', { waitUntil: 'networkidle' }); await page.waitForSelector('#job-form');
  check((await page.$$eval('#company-list option', (o) => o.map((x) => x.value))).includes('QA Admin Company'), 'the job form suggests existing companies');
  check((await page.$$eval('#f-department option', (o) => o.length)) > 20, 'the job form has a department list');
  await page.fill('#f-title', 'QA Payments Engineer'); await page.selectOption('#f-category_id', { index: 1 }); await page.fill('#f-company_name', 'qa admin company'); await page.fill('#f-location', 'Pune');
  await page.selectOption('#f-department', 'IT Software - QA & Testing'); await page.fill('#f-description', 'Test the payments platform and report defects clearly.'); await page.fill('#f-skills', 'Python, SQL');
  await Promise.all([page.waitForURL(/job-edit\?id=\d+/, { timeout: 10000 }), page.click('#job-form button[data-mode=publish]')]);
  await pub.goto(BASE + `/company-details.html?slug=qa-admin-company`, { waitUntil: 'networkidle' }); await pub.waitForSelector('.cx-prof');
  check((await pub.textContent('.cx-prof__jobs')).includes('QA Payments Engineer'), 'the published job appears on the company profile');
  check(await pub.$eval('.cx-prof__head', (h) => !!h.querySelector('img.cx-clogo--big')), 'the profile shows the uploaded logo');
  await pub.goto(BASE + '/companies.html?department=IT%20Software%20-%20QA%20%26%20Testing&exp=entry', { waitUntil: 'networkidle' }); await pub.waitForTimeout(800);
  check((await pub.$$eval('#co-grid .cx-ccard h4', (h) => h.map((x) => x.textContent))).includes('QA Admin Company'), 'department and experience filters find it through its job');

  console.log('Clean up');
  await page.goto(BASE + '/admin-portal/jobs', { waitUntil: 'networkidle' });
  page.once('dialog', (d) => d.accept());
  await page.fill('input[name=q]', 'QA Payments'); await page.waitForTimeout(800);
  await page.click('[data-a=delete]'); await page.waitForTimeout(800);
  await page.goto(BASE + '/admin-portal/companies', { waitUntil: 'networkidle' }); await page.fill('input[name=q]', 'QA Admin Company'); await page.waitForTimeout(800);
  page.once('dialog', (d) => d.accept()); await page.click('[data-del]'); await page.waitForTimeout(900);
  check((await page.$$eval('.cuatro-table tbody tr', (r) => r.length)) === 0, 'the company can be deleted');
  await pub.goto(BASE + '/company-details.html?slug=qa-admin-company', { waitUntil: 'networkidle' });
  check(/could not be found/.test(await pub.textContent('#co-detail')), 'its public page is gone');
  await page.screenshot({ path: path.join(OUT, 'admin-companies.png') });
  fs.rmSync(logo, { force: true });
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s)` : '\nAll admin company checks passed');
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
