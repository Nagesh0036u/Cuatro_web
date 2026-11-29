# Cuatro Tech Solutions: project notes (read this first)

Written 29 Nov 2026 so the whole project can be picked up again without the chat history. No passwords or keys are stored here.

## What this is
A website and recruitment platform for **Cuatro Tech Solutions**, built on the Ostech HTML template.
- Public site (home, about, services, FAQ, contact), **Careers**, **Companies**, **Career Tools**.
- **Job Seeker portal** (`/student-portal`), **Admin portal** (`/admin-portal`), **Employer portal** (`/employer-portal`).
- Node 22+ / Express + SQLite (`node:sqlite`). No AI service anywhere: every tool is rule based and says so.

## Where things are
- Project folder: `c:\My Web Sites\website_Cuatro\bracketweb.com\ostech-html` (this is the git repo).
- GitHub (the only remote): https://github.com/Nagesh0036u/Cuatro_web.git, branch `main`. Push only there.
- Live data (never commit): `data/cuatro.sqlite`, `storage/` (resumes, company logos, sample resumes), `.env` (holds the Gmail app password and admin login).
- Local backups: `c:\My Web Sites\website_Cuatro\_backups\` (see the bottom of this file).
- The real site runs from the user's own terminal with `npm start` on port **3001** (`PORT` in `.env`). Render was removed on purpose; hosting is a later job.

## Commands
```
npm start                 # run the site (http://localhost:3001)
npm run setup             # create/update database, first admin, demo data (safe to repeat)
npm run setup-email       # connect Gmail (app password) so codes and links reach inboxes
npm run setup-google      # save the Google Client ID for "Continue with Google"
npm run create-admin      # reset or create an admin
npm run seed-demo         # demonstration jobs + 17 fictional companies
npm run seed-resume-samples
npm run build:site        # regenerate every HTML page (pages are GENERATED, never hand-edit .html)
npm test                  # 182 API tests on a temporary database
```
Restart the site after any server change. Press Ctrl+F5 after page or script changes.

## How the code is organised
- `server/` Express app: `app.js`, `db.js` (core schema `schema.sql` plus ALTER migrations), `routes/` (public, auth, student, admin, companies, adminCompanies, profileDetails, resumeBuilder), `services.js`, `matching.js` (job matching), `companyService.js`, `profileOptions.js` (every dropdown list), `google.js`, `mailer.js`.
- **Feature modules** (loaded automatically): `server/modules/<name>/index.js` with `migrate`, `mountApi`, `mountApp`. Existing modules: `resumeTools`, `interview`, `employers`, `jobReports`. Page generators live in `tools/pages/<name>.js`; build one with `node tools/build-site.js --only=<name>`.
- Pages: `tools/build-site.js` + `tools/site-content.js` (+ `tools/job-seeker-auth.js`, `tools/social.js`). Scripts in `assets/js/cuatro-*.js`, styles in `assets/css/cuatro*.css` and `cx-*.css`. Theme layer: `cuatro-theme.css` (Midnight Copper: navy #0A0F1E, silver-blue #8FA3C7, copper #E8743B, ivory #F3EEE6, rounded corners).
- Tests: `tests/*.test.js` (API) and `tests/e2e/*-check.js` (browser, Playwright + Edge).

## What exists (URLs)
- **Job Seeker:** `/student-portal/login` and `/register` (tabs on one card; Google button appears only with a Client ID), 3-step wizard (`/register` then `/complete-profile`), profile, resume upload, Find Jobs (recommended, all, saved), applications with a five-stage tracker, notifications, Resume Builder (10 templates, section reorder).
- **Jobs and companies:** `/careers.html` (multi-select filters, save, report), `/job-details.html`, `/companies.html` (categories, collections, recommendations, filters, drawer), `/company-details.html?slug=`.
- **Career Tools:** `/career-tools.html` hub, `/resume-score.html`, `/interview-qa.html`, `/mock-interview.html`, `/resume-samples.html`.
- **Employers:** `/employer-portal/register`, `/login`, `/set-password`, `/forgot-password`, `/dashboard`. Manual admin approval, manual payment status, admin-created accounts with one-time set-password links, one active session per account (server enforced).
- **Admin portal menu:** Overview, Applications, Jobs, Companies, Reported Jobs, Employers, Interview Questions, Resume Samples, Candidates, Contact Messages, Audit Log, Account Settings.
- Footer social icons and a floating WhatsApp button on every public page (WhatsApp number 9902720247).

## Rules and decisions to keep
- Keep the existing look; only extend it. Never rebuild. Never remove working features.
- Everything the user types or selects is validated on the server; SQL is always parameterised; tokens are stored hashed; no plaintext passwords.
- Emails are required for sign-up codes, reset links and employer invitations. In tests `MAIL_TRANSPORT=log` prints mails instead of sending them (never send real mail from tests).
- Jobs link to a company by **company name** (`jobs.company_name = companies.name`). Renaming a company renames its jobs. Company page addresses (slugs) stay fixed on rename.
- Candidate-facing application stages: Applied, Under Review, Shortlisted, Rejected, Selected (detailed statuses stay as text).
- The employer dashboard is only a shell; the client has not named its tabs, so none were invented. No payment gateway (payments are recorded by hand).
- Interview scoring and the resume score are keyword/structure based and must always be described as rule based, never as AI.
- Demonstration data is labelled and removable: demo jobs, 17 fictional companies, 6 sample resumes.

## Things learned the hard way
- The development shell is **Windows PowerShell 5**: no `&&`, and `$` or backticks break here-strings, so complicated edits are done with small Node patch scripts.
- Tests must `require` server modules only AFTER `startServer()` (otherwise they could touch the real database; the helper refuses).
- Every test server needs its **own folder** (database and `RESUME_DIR` below a private parent), because logos and sample resumes live in `<parent of RESUME_DIR>/logos` and `/resume-samples`.
- A stale `npm start` keeps old code: many "Not found" and "port in use (EADDRINUSE)" errors were an old copy still running. Stop it first.
- The old `pdf-parse` reader mixed up different PDFs; resumes are now read by `server/modules/resumeTools/pdfText.js`.
- Several scripts may handle one page: `CT.on(name, fn)` runs all handlers.
- Browser test pitfalls: clicks before smooth scrolling ends, hidden landing sections matching selectors, and one-report-per-person limits making tests non-repeatable.

## How to run a browser test server
```
$env:MAIL_TRANSPORT='log'; $env:PORT='3125'; $env:SITE_URL='http://localhost:3125'
$env:DATABASE_PATH="$env:TEMP\qa\db.sqlite"; $env:RESUME_DIR="$env:TEMP\qa\res"; $env:DISABLE_IP_RATE_LIMIT='true'
$env:ADMIN_EMAIL='qa-admin@example.com'; $env:ADMIN_PASSWORD='QaAdminPass2026'
node scripts/setup.js; node server/index.js *> "$env:TEMP\qa\server.log"
node tests/e2e/smoke.js http://localhost:3125 "$env:TEMP\qa\server.log"
```
Last full result: 182 API tests and 12 browser suites passed (see `docs/IMPLEMENTATION_REPORT.md`).

## Still open
- Google sign-in needs the user's Google Client ID (`npm run setup-google`); the real pop-up was never tried.
- Real email through Gmail was set up by the user but not tested by Kiro.
- Not built: employer dashboard tabs, employers posting their own jobs, a payment gateway, `.doc`/`.rtf` resume support, hosting.
- Interview answers were written by Kiro and not reviewed by experts.
- The user asked for the manual test checklist in chat (sections 0 to 10: sign-up, login, jobs, tracking, companies, admin, career tools, employers, reports, mobile). Results of that testing have not come back yet.

## User preferences
Short, plain English. Do everything in one go, not one step at a time. Keep the same colour palette and rounded edges. Local first; hosting later.

## Login security, mobile OTP and the sign-in dialog (latest)
- **Dialog**: `assets/js/cuatro-authmodal.js` shows "Log in or sign up" (Continue with Google / Continue with email). Opened by any link with `data-auth="jobseeker|employer"` (menu, footer, Careers buttons), by the anonymous Save button, by Apply Now, and by the interview pages. A signed-in Job Seeker is sent to the dashboard instead. No JavaScript: the link falls back to the normal page.
- **Google**: `assets/js/cuatro-google.js` (`CT.google.render/rearm`). Each attempt gets a one-time nonce tied to the browser session (`google_nonces`; `GOOGLE_REQUIRE_NONCE=false` turns it off). The button needs the Client ID (`npm run setup-google`); without it the dialog says Google is not set up. Employer Google login only works for existing Active accounts.
- **Employer mobile OTP**: required at registration (`/api/employer/register/send-otp`, `/verify-otp`, then `/register` with `phone_proof`) and at every login (`EMPLOYER_LOGIN_OTP`, default true). Codes are made and checked by the site (`server/otp.js`, stored as HMAC with `data/app-secret` or `APP_SECRET`); SMS only delivers (`server/sms.js`: Twilio or Fast2SMS). `npm run setup-sms` saves the keys. No provider in development: the code prints in the terminal. No provider in production: employer sign-up and login are refused (503) unless `EMPLOYER_LOGIN_OTP=false`.
- **Job Seeker** keeps email codes (now HMAC-stored). Password rules: 8+ characters (10 for admin), a letter and a number, not a common password, 4+ different characters, must not contain the email name.
- **Careers** shows no jobs until a filter or search is used; an invitation card with the open-position count is shown instead. Tests must apply a filter (for example `?postedWithin=30`) before expecting cards.
- New test: `tests/e2e/authmodal-check.js`. Full result: 235 API tests, 14 browser suites pass.
