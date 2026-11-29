'use strict';
/**
 * Browser check of the Employer module: registration with mobile OTP -> pending -> admin approval -> payment -> account invitation ->
 * password -> login (password, then SMS code) -> dashboard -> second device refused BEFORE an SMS is sent -> force logout -> logout;
 * plus rejection, suspension, forgot password and the mobile layout.
 * Usage: node tests/e2e/employers-check.js <baseUrl> <serverLogFile>
 * The server must run with MAIL_TRANSPORT=log (e-mails and SMS are printed in the log, never sent) and with a short resend cooldown so the
 * sign-ins do not wait a minute each:   $env:EMPLOYER_OTP_COOLDOWN_SEC='2'; $env:EMPLOYER_OTP_MAX_PER_HOUR='1000'
 * (the real 60 second cooldown is covered by tests/employers.test.js).  Google sign-in needs a Google client and is covered by the API tests.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:3123';
const LOG = process.argv[3];
const OUT = path.join(__dirname, 'screens'); fs.mkdirSync(OUT, { recursive: true });
const ADMIN = { email: 'qa-admin@example.com', password: 'QaAdminPass2026' };
const PASSWORD = 'QaEmployer2026';
const COOLDOWN_MS = 2200;
const problems = [];
const check = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) problems.push(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (page, name, full = true) => page.screenshot({ path: path.join(OUT, `employers-${name}.png`), fullPage: full });
const logText = () => { const b = fs.readFileSync(LOG); return b.includes(0) ? b.toString('utf16le') : b.toString('utf8'); };
/** Finds the newest emailed link for an address whose subject contains `subject` (links are only printed in log mode). */
async function linkFor(email, subject) {
  for (let i = 0; i < 30; i++) {
    const re = new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\r?\\nSubject: [^\\r\\n]*${subject}[^\\r\\n]*\\r?\\n[\\s\\S]*?(http://localhost:\\d+/employer-portal/[a-z-]+\\?token=[\\w-]+)`, 'g');
    const m = [...logText().matchAll(re)];
    if (m.length) return m[m.length - 1][1].replace(/^http:\/\/localhost:\d+/, BASE);
    await sleep(300);
  }
  throw new Error(`no "${subject}" mail for ${email}`);
}
const mailSeen = (email, subject) => new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\r?\\nSubject: [^\\r\\n]*${subject}`).test(logText());
/** Every text message printed for a number: [{ code, kind }] ("verification" or "sign-in"), oldest first. */
const smsList = (e164) => [...logText().matchAll(new RegExp(`To: ${e164.replace(/\+/g, '\\+')}\\r?\\n(\\d{6}) is your Cuatro Tech Solutions (verification|sign-in) code`, 'g'))].map((m) => ({ code: m[1], kind: m[2] }));
const smsTotal = () => [...logText().matchAll(/is your Cuatro Tech Solutions (?:verification|sign-in) code/g)].length;
/** Waits for a text message that was not there before (`had` = how many existed) and returns its code. */
async function newSms(e164, kind, had) {
  for (let i = 0; i < 40; i++) {
    const list = smsList(e164).filter((x) => x.kind === kind);
    if (list.length > had) return list[list.length - 1].code;
    await sleep(250);
  }
  throw new Error(`no ${kind} SMS for ${e164}`);
}
const countSms = (e164, kind) => smsList(e164).filter((x) => x.kind === kind).length;
const bodyText = (page) => page.evaluate(() => document.body.innerText);
const waitText = (page, re, timeout = 10000) => page.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), re.source, { timeout });
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
let n = Date.now() % 100000;
const phoneOf = {}; // e-mail -> E.164
const lastCode = {}; // e-mail -> time of the last sign-in code (the resend cooldown of the QA server)

/** Sends and verifies the mobile number on the registration form (the code is read from the server log). */
async function verifyPhone(page, e164) {
  const had = countSms(e164, 'verification');
  await page.click('#phone-send');
  await page.waitForSelector('#phone-otp:not([hidden])');
  const code = await newSms(e164, 'verification', had);
  await page.fill('#f-phone_code', code);
  await page.click('#phone-verify');
  await page.waitForSelector('#phone-verified:not([hidden])');
  return code;
}
async function fillRegistration(page, over = {}, { verify = true } = {}) {
  n += 1;
  const d = { company_name: `QA Company ${n} Ltd`, website: `https://qa-company-${n}.com`, industry: 'Software Product', company_size: '51-200', city: 'Pune', recruiter_name: 'Asha Verma', work_email: `asha@qa-company-${n}.com`, designation: 'HR Manager', phone: `9${800000000 + n}`, ...over };
  await page.goto(BASE + '/employer-portal/register', { waitUntil: 'networkidle' });
  await page.fill('#f-company_name', d.company_name); await page.fill('#f-website', d.website);
  await page.selectOption('#f-industry', d.industry); await page.selectOption('#f-company_size', d.company_size); await page.selectOption('#f-city', d.city);
  await page.fill('#f-recruiter_name', d.recruiter_name); await page.fill('#f-work_email', d.work_email);
  await page.selectOption('#f-designation', d.designation);
  if (d.designation === 'Other') await page.fill('#f-designation_other', d.designation_other || 'Talent Partner');
  await page.fill('#f-phone', d.phone);
  if (verify) await verifyPhone(page, `+91${d.phone}`);
  return d;
}
/** Password step + SMS step. Returns when the dashboard is open. `page` must be on the login page. */
async function signIn(page, email, password = PASSWORD, { expectOtpFor } = {}) {
  const wait = COOLDOWN_MS - (Date.now() - (lastCode[email] || 0));
  if (wait > 0) await sleep(wait);
  const e164 = expectOtpFor || phoneOf[email];
  const had = countSms(e164, 'sign-in');
  await page.fill('#l-email', email); await page.fill('#l-password', password);
  await page.click('#em-login-form button[type=submit]');
  await page.waitForSelector('#em-step-otp:not([hidden])');
  lastCode[email] = Date.now();
  const code = await newSms(e164, 'sign-in', had);
  await page.fill('#l-code', code);
  await Promise.all([page.waitForURL(/employer-portal\/dashboard/), page.click('#em-otp-form button[type=submit]')]);
}
(async () => {
  const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({ executablePath: exe });
  const errors = [];
  const watch = (page) => { page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g|status of (400|401|403|404|409|422|429)/.test(m.text())) errors.push(m.text()); }); return page; };
  const visitor = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const adminCtx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const dev1 = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const dev2 = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const v = watch(await visitor.newPage()); const adm = watch(await adminCtx.newPage()); const e1 = watch(await dev1.newPage()); const e2 = watch(await dev2.newPage());

  console.log('Registration form and mobile OTP');
  let d = await fillRegistration(v, { work_email: 'boss@gmail.com' }, { verify: false });
  const e164a = `+91${d.phone}`;
  await v.screenshot({ path: path.join(OUT, 'employers-register-top.png') });
  await v.click('input[name=consent]');
  check(await v.isVisible('#phone-send') && /Send OTP/.test(await v.textContent('#phone-send')), 'the phone row has a "Send OTP" button');
  check(!(await v.isVisible('#phone-otp')), 'the code row is hidden until a code was requested');
  await v.click('#em-register-form button[type=submit]');
  await v.waitForFunction(() => document.querySelector('[data-error-for="phone"]').textContent.length > 0);
  check(/verify your mobile number/i.test(await v.textContent('[data-error-for="phone"]')), 'submitting without verifying the mobile number is blocked in the browser');
  // an invalid number is refused by the server when asking for a code
  await v.fill('#f-phone', '12345'); await v.click('#phone-send');
  await v.waitForFunction(() => /valid 10-digit/i.test(document.querySelector('[data-error-for="phone"]').textContent));
  check(!(await v.isVisible('#phone-otp')), 'no code row for an invalid number');
  await shot(v, 'register-errors');
  await v.fill('#f-phone', d.phone);
  const had0 = countSms(e164a, 'verification');
  await v.click('#phone-send');
  await v.waitForSelector('#phone-otp:not([hidden])');
  const realCode = await newSms(e164a, 'verification', had0);
  const msgText = await v.textContent('#phone-otp-msg');
  check(/Code sent to \+91 98\*+\d{4}/.test(msgText), `masked confirmation is shown ("${msgText.trim().slice(0, 60)}...")`);
  check(!msgText.includes(d.phone), 'the full number is not shown in the confirmation');
  check(/Development mode/.test(msgText), 'development mode says the code went to the server terminal');
  check(/Resend code in \d+s/.test(await v.textContent('#phone-resend')) && await v.isDisabled('#phone-resend'), 'the resend button counts down and is disabled');
  await shot(v, 'register-otp-open');
  await v.fill('#f-phone_code', realCode === '111111' ? '222222' : '111111'); await v.click('#phone-verify');
  await v.waitForFunction(() => /not correct/i.test(document.querySelector('[data-error-for="phone_code"]').textContent));
  check(true, 'a wrong code is refused with the number of tries left');
  // editing the number while the code row is open cancels it
  await v.fill('#f-phone', d.phone.slice(0, 9) + (d.phone[9] === '1' ? '2' : '1'));
  check(!(await v.isVisible('#phone-otp')), 'editing the number closes the code row (the code belonged to the old number)');
  await v.fill('#f-phone', d.phone);
  await sleep(COOLDOWN_MS);
  await verifyPhone(v, e164a);
  check(await v.isVisible('#phone-verified') && /Verified/.test(await v.textContent('#phone-verified')), 'a green "Verified" state is shown');
  check(await v.$eval('#f-phone', (el) => el.readOnly) && await v.$eval('#f-country_code', (el) => el.disabled), 'the verified number and country code are locked');
  check(!/\d{10}/.test(await v.textContent('#phone-verified')), 'the verified line shows only the masked number');
  await shot(v, 'register-verified');
  await v.click('#phone-change');
  check(!(await v.isVisible('#phone-verified')) && !(await v.$eval('#f-phone', (el) => el.readOnly)), '"Change number" unlocks the number and removes the verification');
  await v.fill('#f-phone', d.phone);
  await sleep(COOLDOWN_MS); // the QA server only allows a new code every 2 seconds per number
  await verifyPhone(v, e164a);
  await v.fill('#f-work_email', 'boss@gmail.com');
  await v.click('#em-register-form button[type=submit]');
  await v.waitForFunction(() => document.querySelector('[data-error-for="work_email"]').textContent.length > 0);
  check(/official company email/i.test(await v.textContent('[data-error-for="work_email"]')), 'a free email provider is refused with a clear message');
  check(await v.isVisible('#phone-verified'), 'the verification is kept after another field failed');
  await v.fill('#f-work_email', `asha@different-domain-${n}.com`);
  check(await v.isVisible('#domain-warn'), 'a gentle warning appears when the email domain differs from the website domain');
  await v.selectOption('#f-designation', 'Other');
  check(await v.isVisible('#f-designation_other'), 'choosing Other reveals the free-text designation');
  await v.click('#em-register-form button[type=submit]');
  await v.waitForFunction(() => document.querySelector('[data-error-for="designation_other"]').textContent.length > 0);
  check(true, 'Other without text is refused');
  await v.fill('#f-designation_other', 'Talent Partner');
  await v.click('#em-register-form button[type=submit]');
  await v.waitForSelector('#em-done:not([hidden])');
  const ref1 = (await v.textContent('#em-ref')).trim();
  check(/^EMP-\d{5}$/.test(ref1), `pending confirmation shows the reference ${ref1}`);
  check(/pending review/i.test(await bodyText(v)), 'confirmation says the registration is pending review');
  await shot(v, 'register-done');
  const id1 = Number(ref1.replace('EMP-', ''));
  const email1 = `asha@different-domain-${n}.com`;
  phoneOf[email1] = e164a;
  check(mailSeen(email1, 'received your Cuatro employer registration'), 'confirmation email was sent to the employer');
  check(mailSeen('hr@cuatrotechsolutions.com', 'New employer registration'), 'the HR inbox was notified');
  check(/verified by SMS code/.test(logText()), 'the HR mail says the mobile number was verified');

  console.log('Duplicate mobile number');
  await fillRegistration(v, { phone: d.phone }, { verify: false });
  await v.click('#phone-send');
  await v.waitForFunction(() => /already used/i.test(document.querySelector('[data-error-for="phone"]').textContent));
  check(!(await v.isVisible('#phone-otp')), 'a number that is already registered is refused with a clear message and no code is sent');

  console.log('Pending registration has no access');
  await e1.goto(BASE + '/employer-portal/login', { waitUntil: 'networkidle' });
  await shot(e1, 'login');
  check(!(await e1.isVisible('#google-box')), 'the Google button stays hidden when Google sign-in is not set up');
  await e1.fill('#l-email', email1); await e1.fill('#l-password', PASSWORD);
  await e1.click('#em-login-form button[type=submit]');
  await waitText(e1, /Incorrect email or password/);
  check(true, 'a pending registration cannot sign in (generic message)');
  check(!(await e1.isVisible('#em-step-otp')) && countSms(e164a, 'sign-in') === 0, 'no code step and no sign-in SMS for a pending registration');
  await e1.goto(BASE + '/employer-portal/dashboard', { waitUntil: 'networkidle' });
  check(/employer-portal\/login/.test(e1.url()), 'the dashboard redirects to login without a session');

  console.log('Admin: queue, approval, payment, account');
  await adm.goto(BASE + '/admin-portal/login', { waitUntil: 'networkidle' });
  await adm.fill('#f-email', ADMIN.email); await adm.fill('#f-password', ADMIN.password);
  await Promise.all([adm.waitForURL(/admin-portal\/dashboard/), adm.click('#login-form button[type=submit]')]);
  await adm.goto(BASE + '/admin-portal/employers', { waitUntil: 'networkidle' });
  await adm.waitForSelector('.cuatro-table');
  check(/Employers/.test(await adm.textContent('.cuatro-sidebar a.active')), 'the Employers sidebar entry is highlighted');
  check(Number(await adm.textContent('[data-tab=pending] b')) >= 1, 'the Pending tab shows a count');
  await adm.fill('#em-filters input[name=q]', ref1); await sleep(900);
  check((await adm.$$eval('.cuatro-table tbody tr', (r) => r.length)) === 1, 'search by reference finds exactly the registration');
  check(/Domain differs/.test(await bodyText(adm)), 'the domain-mismatch flag is visible to the admin');
  check(/Mobile verified/.test(await adm.textContent('.cuatro-table tbody')), 'the list shows a "Mobile verified" badge');
  await shot(adm, 'admin-list-pending');
  await adm.click(`.cuatro-table a[href*="employer-detail?id=${id1}"]`);
  await adm.waitForSelector('[data-act=approve]');
  const verText = await adm.textContent('#em-phone-ver');
  check(/Mobile verified/.test(verText) && /\+91 98\*+\d{4}/.test(verText), `the detail page shows when the mobile was verified and the masked number ("${verText.trim().replace(/\s+/g, ' ').slice(0, 70)}")`);
  await shot(adm, 'admin-detail-pending');
  await adm.click('[data-act=approve]');
  await adm.waitForSelector('[data-act=create-account]');
  check(/Approved/.test(await adm.textContent('.cuatro-box__head .cuatro-badge')), 'approved: the status badge changes');
  check(mailSeen(email1, 'registration was approved'), 'the employer was emailed about the approval');
  await adm.selectOption('#pay-status', 'Failed'); await adm.fill('#pay-ref', 'UTR-FAIL');
  await adm.click('#pay-form button[type=submit]');
  await waitText(adm, /Pending\s*→\s*Failed|Pending .* Failed/);
  await adm.selectOption('#pay-status', 'Paid'); await adm.fill('#pay-amount', '25000'); await adm.fill('#pay-ref', 'UTR-12345'); await adm.fill('#pay-note', 'Bank transfer received');
  await adm.click('#pay-form button[type=submit]');
  await waitText(adm, /Failed\s*→\s*Paid|Failed .* Paid/);
  check(/UTR-12345/.test(await bodyText(adm)), 'manual payment status and history are recorded');
  await adm.click('[data-act=create-account]');
  await adm.waitForSelector('text=Pending Activation, text=Active', { timeout: 10000 }).catch(() => {});
  await waitText(adm, /Invitation not accepted|Not set yet|invitation pending/i);
  check(/Chosen by the employer|Not set yet/.test(await bodyText(adm)), 'account created, password not set (admin never sees a password)');
  check(!/password:/i.test(await bodyText(adm)), 'no password is shown anywhere');
  await shot(adm, 'admin-detail-account');

  console.log('Employer: invitation, set password, login with SMS code, dashboard');
  const invite = await linkFor(email1, 'Set your password');
  await e1.goto(invite, { waitUntil: 'networkidle' });
  await e1.waitForSelector('#em-token-ok:not([hidden])');
  check(/QA Company|Company/.test(await e1.textContent('#em-who')), 'the invitation page greets the company');
  await shot(e1, 'set-password');
  await e1.fill('#f-password', 'short'); await e1.fill('#f-confirm_password', 'short');
  await e1.click('#em-setpw-form button[type=submit]');
  await e1.waitForFunction(() => document.querySelector('[data-error-for="password"]').textContent.length > 0);
  check(true, 'a weak password is refused');
  await e1.fill('#f-password', PASSWORD); await e1.fill('#f-confirm_password', PASSWORD);
  await e1.click('#em-setpw-form button[type=submit]');
  await waitText(e1, /password has been saved/i);
  await e1.goto(invite, { waitUntil: 'networkidle' });
  await e1.waitForSelector('#em-token-bad:not([hidden])');
  check(/already been used/i.test(await e1.textContent('#em-token-bad')), 'the invitation link cannot be used a second time');
  await e1.goto(BASE + '/employer-portal/login', { waitUntil: 'networkidle' });
  // first step, then look at the code step
  const hadA = countSms(e164a, 'sign-in');
  await e1.fill('#l-email', email1); await e1.fill('#l-password', 'WrongPassword1');
  await e1.click('#em-login-form button[type=submit]');
  await waitText(e1, /Incorrect email or password/);
  check(countSms(e164a, 'sign-in') === hadA, 'a wrong password sends no SMS');
  await e1.fill('#l-password', PASSWORD);
  await e1.click('#em-login-form button[type=submit]');
  await e1.waitForSelector('#em-step-otp:not([hidden])');
  lastCode[email1] = Date.now();
  const leadText = await e1.textContent('#otp-lead');
  check(/We sent a 6-digit code to\s+\+91 98\*+\d{4}/.test(leadText), `the code step says where the code went ("${leadText.trim()}")`);
  check(!leadText.includes(d.phone), 'the full mobile number is not shown at login');
  check(!(await e1.isVisible('#em-login-form')) && /\/employer-portal\/login/.test(e1.url()), 'still on the login page, no session yet');
  check(/Resend code in \d+s|Resend code/.test(await e1.textContent('#otp-resend')), 'a resend button is present');
  check(await e1.isVisible('#otp-back'), 'a "Use a different account" link is present');
  check(await e1.evaluate(() => { const o = JSON.parse(sessionStorage.getItem('cx_emp_challenge') || 'null'); return !!(o && o.challenge && o.phone_masked && o.saved_at && 'resend_after' in o); }), 'the challenge is kept in sessionStorage (cx_emp_challenge)');
  await shot(e1, 'login-otp');
  await e1.goto(BASE + '/employer-portal/dashboard', { waitUntil: 'networkidle' });
  check(/employer-portal\/login/.test(e1.url()), 'the dashboard stays closed until the code is entered');
  await e1.goto(BASE + '/employer-portal/login?step=otp', { waitUntil: 'networkidle' });
  check(await e1.isVisible('#em-step-otp'), 'opening login?step=otp resumes the code step from the stored challenge');
  const firstCode = (smsList(e164a).filter((x) => x.kind === 'sign-in').pop() || {}).code;
  await e1.fill('#l-code', firstCode === '111111' ? '222222' : '111111');
  await e1.click('#em-otp-form button[type=submit]');
  await e1.waitForFunction(() => /not correct/i.test(document.querySelector('[data-error-for="code"]').textContent));
  check(true, 'a wrong code is refused with a clear message');
  await e1.click('#otp-back');
  check(await e1.isVisible('#em-login-form') && !(await e1.evaluate(() => sessionStorage.getItem('cx_emp_challenge'))), '"Use a different account" returns to the password step and forgets the challenge');
  await e1.goto(BASE + '/employer-portal/login?step=otp', { waitUntil: 'networkidle' });
  check(!(await e1.isVisible('#em-step-otp')), 'with no stored challenge ?step=otp shows the normal password step');
  await signIn(e1, email1);
  await e1.waitForSelector('#widget-company');
  check(!(await e1.evaluate(() => sessionStorage.getItem('cx_emp_challenge'))), 'the stored challenge is removed after the sign-in');
  check(/Welcome, Asha Verma/.test(await bodyText(e1)), 'the dashboard welcomes the recruiter');
  check(/More tools will appear here/.test(await bodyText(e1)), 'the placeholder for future tools is shown');
  check((await e1.$$eval('.cx-em-widget', (w) => w.length)) >= 4, 'widgets are rendered from the registry');
  check(await e1.evaluate(() => Array.isArray(window.CTEmployerDashboard.widgets)), 'the widget registry is exposed');
  check(!(await e1.evaluate(() => JSON.stringify(Object.assign({}, localStorage)) + document.cookie)).includes('cx_emp'), 'the session cookie is not readable by scripts (HttpOnly)');
  await shot(e1, 'dashboard');

  console.log('Second device refused before an SMS is sent, force logout');
  await e2.goto(BASE + '/employer-portal/login', { waitUntil: 'networkidle' });
  const smsBefore = smsTotal();
  await e2.fill('#l-email', email1); await e2.fill('#l-password', PASSWORD);
  await e2.click('#em-login-form button[type=submit]');
  await e2.waitForSelector('#em-elsewhere:not([hidden])');
  check(/another device/i.test(await e2.textContent('#em-elsewhere')), 'the second login is refused with an "active on another device" message');
  check(/Last activity/i.test(await e2.textContent('#em-elsewhere')), 'the message says when the other session was last active');
  check(smsTotal() === smsBefore, 'no SMS was sent for the refused second device');
  check(!(await e2.isVisible('#em-step-otp')), 'the second device never reaches the code step');
  await shot(e2, 'login-active-elsewhere');
  await e1.reload({ waitUntil: 'networkidle' });
  check(/employer-portal\/dashboard/.test(e1.url()), 'the first device keeps its session');
  await adm.goto(BASE + `/admin-portal/employer-detail?id=${id1}`, { waitUntil: 'networkidle' });
  await adm.waitForSelector('[data-act=force-logout]');
  check(/Edge|Chrome/.test(await bodyText(adm)) && /Signed in/.test(await bodyText(adm)), 'the admin sees the active session (device summary and last seen)');
  await shot(adm, 'admin-session');
  await adm.click('[data-act=force-logout]');
  await adm.waitForSelector('[data-act=force-logout]', { state: 'detached' });
  await e1.reload({ waitUntil: 'networkidle' });
  check(/employer-portal\/login/.test(e1.url()), 'after force-logout the first device is sent back to login by the server');
  check(await e1.isVisible('#em-ended'), 'the login page explains that the session ended');
  await signIn(e2, email1);
  check(true, 'the second device can sign in (password and code) after the force-logout');
  await e2.click('#em-logout');
  await e2.waitForURL(/employer-portal\/login/);
  await e2.goto(BASE + '/employer-portal/dashboard', { waitUntil: 'networkidle' });
  check(/employer-portal\/login/.test(e2.url()), 'after logout the dashboard is closed again');
  await signIn(e1, email1);
  check(true, 'sign-in works again after logout');

  console.log('Resend and expired code');
  await e1.click('#em-logout'); await e1.waitForURL(/employer-portal\/login/);
  await sleep(COOLDOWN_MS);
  const hadR = countSms(e164a, 'sign-in');
  await e1.fill('#l-email', email1); await e1.fill('#l-password', PASSWORD);
  await e1.click('#em-login-form button[type=submit]');
  await e1.waitForSelector('#em-step-otp:not([hidden])');
  const c1 = await newSms(e164a, 'sign-in', hadR);
  await e1.waitForFunction(() => !document.querySelector('#otp-resend').disabled, null, { timeout: 8000 });
  await e1.click('#otp-resend');
  const c2 = await newSms(e164a, 'sign-in', hadR + 1);
  check(true, 'Resend sends a new code once the countdown is over');
  await e1.fill('#l-code', c1 === c2 ? '000000' : c1); await e1.click('#em-otp-form button[type=submit]');
  if (c1 !== c2) { await e1.waitForFunction(() => /not correct|expired/i.test(document.querySelector('[data-error-for="code"]').textContent)); check(true, 'the older code no longer works after a resend'); }
  await e1.fill('#l-code', c2);
  await Promise.all([e1.waitForURL(/employer-portal\/dashboard/), e1.click('#em-otp-form button[type=submit]')]);
  check(true, 'the newest code signs in');

  console.log('Change password');
  await e1.fill('#pw-cur', 'Wrong12345'); await e1.fill('#pw-new', 'ChangedPass2027'); await e1.fill('#pw-conf', 'ChangedPass2027');
  await e1.click('#em-pw-form button[type=submit]');
  await e1.waitForFunction(() => document.querySelector('[data-error-for="current_password"]').textContent.length > 0);
  check(true, 'a wrong current password is refused');
  await e1.fill('#pw-cur', PASSWORD);
  await Promise.all([e1.waitForURL(/employer-portal\/login/), e1.click('#em-pw-form button[type=submit]')]);
  check(true, 'changing the password signs the employer out');
  await signIn(e1, email1, 'ChangedPass2027');
  check(true, 'the new password works');
  await e1.click('#em-logout'); await e1.waitForURL(/employer-portal\/login/);

  console.log('Forgot password');
  await e1.goto(BASE + '/employer-portal/forgot-password', { waitUntil: 'networkidle' });
  await e1.fill('#f-email', 'nobody@nowhere-company.com'); await e1.click('#em-forgot-form button[type=submit]');
  await e1.waitForSelector('.cf-status.ok'); const unknownMsg = await e1.textContent('.cf-status');
  await e1.fill('#f-email', email1); await e1.click('#em-forgot-form button[type=submit]');
  await sleep(800); const knownMsg = await e1.textContent('.cf-status');
  check(unknownMsg === knownMsg, 'the forgot-password answer is identical for known and unknown emails');
  const reset = await linkFor(email1, 'Reset your');
  await e1.goto(reset, { waitUntil: 'networkidle' });
  await e1.waitForSelector('#em-token-ok:not([hidden])');
  await e1.fill('#f-password', PASSWORD); await e1.fill('#f-confirm_password', PASSWORD);
  await e1.click('#em-setpw-form button[type=submit]');
  await waitText(e1, /password has been saved/i);
  check(true, 'the reset link sets a new password');

  console.log('Suspension');
  await adm.goto(BASE + `/admin-portal/employer-detail?id=${id1}`, { waitUntil: 'networkidle' });
  await adm.click('[data-open=suspend-panel]'); await adm.fill('#sp-reason', 'QA suspension test');
  await adm.click('#suspend-panel button[type=submit]');
  await waitText(adm, /Account suspended/);
  await e1.goto(BASE + '/employer-portal/login', { waitUntil: 'networkidle' });
  const smsSusp = smsTotal();
  await e1.fill('#l-email', email1); await e1.fill('#l-password', PASSWORD); await e1.click('#em-login-form button[type=submit]');
  await waitText(e1, /not active/i);
  check(smsTotal() === smsSusp, 'a suspended employer cannot sign in and no SMS is sent');
  await adm.click('[data-open=activate-panel]'); await adm.click('#activate-panel button[type=submit]');
  await waitText(adm, /Account activated/);
  await signIn(e1, email1);
  check(true, 'the account works again after the admin activates it');
  await adm.goto(BASE + '/admin-portal/employers?tab=accounts', { waitUntil: 'networkidle' });
  await adm.waitForSelector('.cuatro-table'); await shot(adm, 'admin-accounts');
  check(/Yes/.test(await adm.textContent('.cuatro-table tbody')), 'the Accounts tab shows who is signed in');
  check(/Mobile verified/.test(await adm.textContent('.cuatro-table tbody')), 'the Accounts tab shows the verified badge');

  console.log('Rejection and activation override');
  d = await fillRegistration(v, {});
  await v.click('input[name=consent]'); await v.click('#em-register-form button[type=submit]');
  await v.waitForSelector('#em-done:not([hidden])');
  const id2 = Number((await v.textContent('#em-ref')).replace('EMP-', ''));
  await adm.goto(BASE + `/admin-portal/employer-detail?id=${id2}`, { waitUntil: 'networkidle' });
  await adm.click('[data-open=reject-panel]'); await adm.fill('#rj-reason', 'We could not verify this company.');
  await adm.click('#reject-panel button[type=submit]');
  await adm.waitForSelector('[data-act=reopen]');
  check(mailSeen(d.work_email, 'Update on your Cuatro') && /could not verify this company/.test(logText()), 'the rejection reason was emailed');
  await shot(adm, 'admin-detail-rejected');
  await adm.goto(BASE + '/admin-portal/employers?tab=rejected', { waitUntil: 'networkidle' });
  await adm.waitForSelector('.cuatro-table');
  check(await adm.isVisible(`.cuatro-table a[href*="id=${id2}"]`), 'the Rejected tab lists it');
  await adm.goto(BASE + `/admin-portal/employer-detail?id=${id2}`, { waitUntil: 'networkidle' });
  await adm.click('[data-act=reopen]'); await adm.waitForSelector('[data-act=approve]');
  await adm.click('[data-act=approve]'); await adm.waitForSelector('[data-act=create-account]');
  await adm.click('[data-act=create-account]'); await adm.waitForSelector('[data-open=activate-panel]');
  await adm.click('[data-open=activate-panel]');
  check(/Payment is\s+Pending/i.test(await bodyText(adm)), 'an unpaid account shows the payment warning before activation');
  await adm.click('#activate-panel button[type=submit]');
  await adm.waitForFunction(() => document.querySelector('#activate-panel [data-error-for="note"]').textContent.length > 0 || /Payment is not marked Paid/.test(document.querySelector('#activate-panel .cf-status').textContent));
  check(true, 'activation without Paid and without an override is refused');
  await adm.check('#activate-panel input[name=override]'); await adm.fill('#ov-note', 'Approved by finance on call');
  await adm.click('#activate-panel button[type=submit]');
  await waitText(adm, /Payment override/);
  check(true, 'activation with an explicit override and note works and is flagged');
  await shot(adm, 'admin-override');

  await e1.click('#em-logout'); await e1.waitForURL(/employer-portal\/login/); // the single-session rule would refuse the phone otherwise
  console.log('Mobile layout (390px)');
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 });
  const m = watch(await mob.newPage());
  for (const [name, url] of [['register', '/employer-portal/register'], ['login', '/employer-portal/login'], ['forgot', '/employer-portal/forgot-password']]) {
    await m.goto(BASE + url, { waitUntil: 'networkidle' });
    check((await overflow(m)) <= 1, `mobile ${name}: no horizontal overflow (${await overflow(m)}px)`);
    await shot(m, `mobile-${name}`);
  }
  // the registration with the code row open and verified
  const md = await fillRegistration(m, {}, { verify: false });
  const mE164 = `+91${md.phone}`;
  const hadM = countSms(mE164, 'verification');
  await m.click('#phone-send'); await m.waitForSelector('#phone-otp:not([hidden])');
  const mCode = await newSms(mE164, 'verification', hadM);
  check((await overflow(m)) <= 1, `mobile register with the code row open: no horizontal overflow (${await overflow(m)}px)`);
  check(await m.evaluate(() => { const b = document.querySelector('#phone-send').getBoundingClientRect(); const i = document.querySelector('#f-phone').getBoundingClientRect(); return b.right <= window.innerWidth && i.width >= 70; }), 'mobile: the Send OTP button fits and the number box stays usable');
  await m.locator('#phone-otp').scrollIntoViewIfNeeded();
  await shot(m, 'mobile-register-otp', false);
  await m.fill('#f-phone_code', mCode); await m.click('#phone-verify'); await m.waitForSelector('#phone-verified:not([hidden])');
  check((await overflow(m)) <= 1, `mobile register verified: no horizontal overflow (${await overflow(m)}px)`);
  await m.locator('#phone-verified').scrollIntoViewIfNeeded();
  await shot(m, 'mobile-register-verified', false);
  await m.goto(BASE + '/employer-portal/login', { waitUntil: 'networkidle' });
  await m.fill('#l-email', email1); await m.fill('#l-password', PASSWORD);
  await sleep(COOLDOWN_MS);
  const hadMobile = countSms(e164a, 'sign-in');
  await m.click('#em-login-form button[type=submit]'); await m.waitForSelector('#em-step-otp:not([hidden])');
  check((await overflow(m)) <= 1, `mobile login code step: no horizontal overflow (${await overflow(m)}px)`);
  await shot(m, 'mobile-login-otp');
  await m.fill('#l-code', await newSms(e164a, 'sign-in', hadMobile));
  await Promise.all([m.waitForURL(/employer-portal\/dashboard/), m.click('#em-otp-form button[type=submit]')]);
  await m.waitForSelector('#widget-company');
  check((await overflow(m)) <= 1, `mobile dashboard: no horizontal overflow (${await overflow(m)}px)`);
  await shot(m, 'mobile-dashboard');
  const madm = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })).newPage());
  await madm.goto(BASE + '/admin-portal/login', { waitUntil: 'networkidle' });
  await madm.fill('#f-email', ADMIN.email); await madm.fill('#f-password', ADMIN.password);
  await Promise.all([madm.waitForURL(/admin-portal\/dashboard/), madm.click('#login-form button[type=submit]')]);
  await madm.goto(BASE + '/admin-portal/employers?tab=approved', { waitUntil: 'networkidle' }); await madm.waitForSelector('.cuatro-table');
  check((await madm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1, 'mobile admin list: no page-level horizontal overflow');
  await shot(madm, 'mobile-admin-list');
  await madm.goto(BASE + `/admin-portal/employer-detail?id=${id1}`, { waitUntil: 'networkidle' }); await madm.waitForSelector('#pay-form');
  check((await madm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1, 'mobile admin detail: no page-level horizontal overflow');
  await shot(madm, 'mobile-admin-detail');

  check(errors.length === 0, 'no unexpected browser errors' + (errors.length ? ': ' + errors.slice(0, 4).join(' | ') : ''));
  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s):\n- ${problems.join('\n- ')}` : '\nAll employer browser checks passed.');
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
