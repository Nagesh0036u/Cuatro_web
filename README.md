# Cuatro Tech Solutions: Website, Careers, Student Portal and Admin Portal

The Ostech HTML template (design, colours, fonts, images, animations, layouts) adapted to Cuatro Tech Solutions, with a
Node.js backend and SQLite database for recruitment.

## Before you start: add the official logo files

The two supplied logo files must be copied into `assets/images/brand/` using these exact names:

| File | Used for |
| --- | --- |
| `cuatro-logo.png` | Header, footer, mobile menu, login pages |
| `cuatro-icon.png` | Favicon, apple-touch icon, preloader |

Until they are added, the pages show the alt text "Cuatro Tech Solutions" where the logo belongs.

## Prerequisites

* Node.js **22.13 or newer** (uses the built-in `node:sqlite`, so no native database driver is needed). Tested on Node 24.
* npm.

## Installation

```bash
npm install
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
```

Edit `.env`: at minimum set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` (10+ characters, letters and numbers).

```bash
npm run setup               # creates the database, the first admin, and DEMONSTRATION jobs
npm start                   # http://localhost:3000
```

Set `SEED_DEMO_JOBS=false` in `.env` before `npm run setup` if you do not want demonstration jobs.
Demonstration jobs are labelled "Demonstration listing" on the public site; delete them in the Admin Portal when real vacancies are added.

## Running on your computer (complete process)

```powershell
npm install            # first time only
npm run setup-email    # first time only: connect Gmail so codes / reset links / updates reach inboxes
npm start              # then open http://localhost:3001  (PORT in .env)
```

Stop with Ctrl+C. If `npm start` says `EADDRINUSE`, the site is already running in another terminal:
use that one, or run `Stop-Process -Name node -Force` and start again.

1. **Student signs up** at `/student-portal/register`: Send Code > enter the 6-digit code from the email > fill the form > Create Account.
2. **Profile and resume**: upload a PDF/DOCX/TXT or build one in Resume Builder and choose *Use for job matching*.
3. **Find Jobs** shows match percentages; **Apply** gives an application ID and sends a confirmation email.
4. **HR** opens `/admin-portal/login` (admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env`, or `npm run create-admin`),
   adds jobs, reviews applications, downloads resumes, changes status / schedules interviews.
5. **Student** gets an email and a portal notification for each update and sees the timeline in *My Applications*.
6. **Forgot password**: on the login page type the email and click *Forgot password?*; the reset link arrives by email.

## Where things are

| Area | URL |
| --- | --- |
| Public site | `/` (`index.html`, `about.html`, `services.html`, five service pages, `contact.html`, `faq.html`) |
| Careers at Cuatro | `/careers.html` (listing, filters), `/job-details.html?id=` |
| Student Portal | `/student-portal/register`, `/login`, `/dashboard`, `/profile`, `/resume`, `/find-jobs`, `/applications`, `/application-details?id=`, `/notifications`, `/settings` |
| Admin Portal | `/admin-portal/login` (not linked from the public site), then `/dashboard`, `/applications`, `/jobs`, `/candidates`, `/messages`, `/audit` |

## Creating the initial admin account

Either set `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env` (created on first start), or run:

```bash
npm run create-admin -- you@example.com "AStrongPassw0rd" "Your Name"
```

Running it again for an existing admin resets that admin's password. Public users cannot create admin accounts.

## Student journey

1. Visitor opens **Careers at Cuatro**, filters by any of the 19 categories, opens a job and selects **Apply Now**.
2. Unauthenticated visitors are sent to student login/registration and returned to the job afterwards.
3. After registration the student completes the profile and uploads a resume (PDF, DOCX or TXT, max 5 MB).
4. **Find Jobs > Recommended for me** ranks open jobs by match percentage. **Inspect match** shows the breakdown.
5. **Apply**: review the summary, confirm, receive an application ID like `CTS-2026-8F3K2Q`.
6. **My Applications** shows the timeline, status history, messages and next steps. Notifications appear in the portal.

## How resume matching works

`server/matching.js` is a transparent keyword and skills matcher (no external AI service is used or claimed).

1. Text is extracted from the resume (`pdf-parse`, `mammoth`, plain text).
2. Skills are detected against the editable dictionary in `server/skills.js` and merged with the skills typed in the profile.
3. Each job is scored on five criteria: skills (55), keywords (15), qualification (10), experience (10), category fit (10).
   Weights are re-normalised across the criteria that apply to the job. Every percentage is computed from real data.
4. The portal shows matching skills, skills to improve, additional skills and the reasons for the score.
5. If the profile and resume hold too little information, the student is told to add more instead of seeing a score.

`scoreJob(candidate, job)` is a pure function, so an NLP or embedding matcher can replace it later without changing routes or pages.

## How administrators manage applications

* **Jobs**: create, edit, publish, unpublish, close, reopen and delete (jobs with applications cannot be deleted, close them instead).
  Each job uses one of the 19 fixed categories and has an optional deadline. Closed or expired jobs reject new applications.
* **Applications**: open an application, download the resume, change the status (9 statuses), write a candidate-visible message,
  schedule an interview and add private notes. Every change is stored in the status history and the student is notified.
  Private notes and admin identities are never returned by student endpoints.
* **Candidates**: search and filter by category, job and status.
* **Reapplication**: duplicates are blocked unless an admin allows reapplication on that application.
* **Audit log**: logins, job changes, status changes, notes and resume downloads are recorded.

## Security summary

* Passwords hashed with bcrypt. Login rate limiting (per IP and per account), generic login errors.
* Server-side sessions (random token, hashed in the database, HttpOnly + SameSite=Lax cookie, `Secure` in production).
* CSRF token required for every state-changing API call.
* Role-based access in the API for every `/api/student/*` and `/api/admin/*` route. Student queries are scoped by the signed-in student.
  Portal HTML pages also redirect when the visitor is not signed in.
* Resumes: type checked by content (not just extension), size limited, saved under a random name in `storage/resumes`
  (outside the web root), served only by authorised routes.
* Helmet security headers and a strict Content-Security-Policy. All input validated server-side. Parameterised SQL everywhere.
* Password reset: single-use token, 30-minute expiry, hashed at rest, no account enumeration. Admin passwords are reset with `npm run create-admin`.

## E-mail

E-mail is required for two student flows:

* **Sign-up verification.** The student enters an email and clicks *Send Code*. Addresses with bad syntax,
  disposable providers, or a domain with no mail server (DNS MX check) are refused and no code is sent.
  Otherwise a 6-digit code (10-minute expiry, 5 attempts, hashed at rest) is e-mailed. Only after the
  correct code is entered can the account be created, and only for that exact address.
* **Forgot password.** On the login page the student types their email and clicks *Forgot password?*; a single-use reset link (30 minutes) is e-mailed to that account's address (unknown addresses get no email). After resetting, the old password
  stops working, all sessions are signed out, and the student logs in with the new password.

Students are also e-mailed when they apply and whenever HR changes the status of their application
(with interview details and next step). HR (`CONTACT_INBOX`) is e-mailed for every new application and contact message.

Connect Gmail once with `npm run setup-email`: it asks for the Gmail address and a Google *App Password*
(https://myaccount.google.com/apppasswords, needs 2-Step Verification), sends a test email and saves the
`SMTP_*` settings in `.env`. The server prints `Email: ON` or `Email: OFF` when it starts.
Option 2 in the same command uses a Brevo API key (`BREVO_API_KEY`) instead of SMTP, useful later if the
hosting provider blocks SMTP ports.

Without a mail service, codes and links are printed in the server terminal (development only). In production,
sign-up and password reset are refused with a clear message until e-mail is configured.
Contact form messages are always saved in **Admin Portal > Contact Messages** and also e-mailed to `CONTACT_INBOX`
when a mail service is configured. Browser check: `node tests/e2e/email-flow.js <url> <server-log-file>` (server running without a mail service).

## Development

```bash
npm run dev            # restarts on change
npm run build:site     # regenerates the HTML pages from tools/build-site.js and tools/site-content.js
npm test               # API/integration tests (isolated temp database)
npm run test:e2e       # browser test (needs Edge or Chrome and a running server: see tests/e2e/smoke.js)
```

Page copy lives in `tools/site-content.js`. The original template pages are kept untouched in `_template_reference/`.
Generated pages are the files you deploy; edit the generator and re-run `npm run build:site` for site-wide changes.

## Production deployment

1. Install Node 22.13+ on the server. Copy the project (without `node_modules`, `data`, `storage`).
2. `npm ci --omit=dev`, create `.env` with `NODE_ENV=production`, `SITE_URL=https://cuatrotechsolutions.com`,
   `COOKIE_SECURE=true`, `TRUST_PROXY=true` (behind nginx / a load balancer), SMTP settings and a strong admin password.
3. `npm run setup` (with `SEED_DEMO_JOBS=false`), then run `node server/index.js` under a process manager (pm2, systemd).
4. Terminate HTTPS at a reverse proxy and forward to the Node port.
5. Back up `data/` (SQLite file) and `storage/resumes/` regularly. Keep both outside any public folder.

## Notes

* The Google Fonts stylesheet used by the original template is still loaded from Google. Self-host Barlow if you need offline use.
* The original template's shop, blog, gallery, team, project, packages and alternate home pages were not carried over because they
  contained sample content unrelated to Cuatro. They remain in `_template_reference/`; all images stay in `assets/images`.
* Stock imagery from the template is reused as the supplied reference design. No clients, awards, testimonials or statistics were invented.

## Image credits

The page banners in `assets/images/backgrounds/banners/` are free-to-use photos from Pexels (https://www.pexels.com/license/), converted to greyscale and darkened to match the template. Pexels IDs: 3153198, 3183150, 3182812, 325229, 267350, 196644, 577585, 1595385, 3861958, 1181244, 3184292, 1181263, 270408. Replace any of them by overwriting the file with a 1920x600 image of the same name.


## Resume Builder (Student Portal)

Students open **Student Portal > Resume Builder** (`/student-portal/resume-builder`).

* **10 templates:** Classic Chronological, Skills Focus (Functional), Skills + Experience (Combination/Hybrid), Mini One-Pager, Targeted Application, Modern Sidebar, Executive Serif, Fresher / Student, Creative Bold and ATS Minimal.
* **Editor** (`/student-portal/resume-editor?id=`): personal details, summary, experience, education, projects, grouped skills, certifications, achievements, languages and a target job. Entries can be added, removed and reordered. The preview updates as you type, changes autosave, and the template, font and accent colour can be switched at any time without losing content.
* **Download PDF:** opens the browser print dialog with only the resume on an A4 page. Choose **Save as PDF** and turn off "Headers and footers". The PDF keeps real, selectable text.
* **Use for job matching:** saves a plain-text copy of the resume as the student's current resume, so job recommendations and recruiters use it.
* Each student can keep up to 10 resumes. All data is validated on the server, stored in the `resume_docs` table and only readable by its owner.
* The editor shows how many A4 pages the resume will print on. Resumes with more content than one page continue on a second page.

Run `node tests/e2e/resume-check.js` (server running on a fresh database) for a browser check of all 10 templates, including a PDF text check.

## Colour palette and rounded corners

The site uses the Cuatro brand palette: **Navy** `#0A0F1E`, **Silver Blue** `#8FA3C7`, **Copper** `#E8743B` and **Champagne Ivory** `#F3EEE6`.
The template's colour variables at the top of `assets/css/ostech.css` (`--ostech-base` = Copper, `--ostech-secondary` = Navy, `--ostech-gray` = Ivory,
`--ostech-text-gray` = Silver Blue) drive nearly every colour, so a future palette change is a matter of editing those lines.
Body text uses a darkened Silver Blue (`#5A6783`) so it stays readable on white and ivory. The orange graphics in `assets/images/shapes` and the logo were recoloured to Copper.

All boxes, cards, images, buttons and form fields have rounded corners. The radius sizes are the `--cr-*` variables in `assets/css/cuatro.css`
(`--cr-sm` 12px, `--cr-md` 18px, `--cr-xl` 40px for the page banner and footer edges). The printed resume stays square on purpose.

## Job Seeker sign-up, Google sign-in and job preferences

* **Sign-up wizard** (`/student-portal/register`): step 1 account (optional resume autofill, email code), step 2 experience, step 3 education,
  employment and job preferences. Every answer is a selectable option from `server/profileOptions.js`, validated again on the server.
  Existing accounts get a "Complete your profile" reminder on the dashboard.
* **Continue with Google**: shows the Google accounts signed in on the visitor's device (account picker and One Tap). It needs a free
  Google OAuth *Client ID*, which only you can create: run `npm run setup-google` and follow the printed steps (add `http://localhost:3001`
  and your real https address as *Authorized JavaScript origins*). Without a Client ID the button stays hidden. The server verifies
  every Google token itself (audience, issuer, expiry, verified email); no client secret is stored.
* Recommended jobs use skills, resume text, education, experience **and** the student's job preferences (locations, employment type,
  work mode, category, expected salary). It is rule based; no external AI service is used.
* **Saved jobs**: Save button on job cards, job details and portal lists; "Saved jobs" tab under Find Jobs.

## Companies

* Public: `/companies.html` (Explore Categories, Collections, Recommended for you, category overview with live counts, searchable list with
  combined filters: type, location, industry, department, experience, nature of business, job posting date, actively hiring) and
  `/company-details.html?slug=...` (profile and open jobs). All counts are calculated from the database.
* Admin: **Admin Portal > Companies** (add/edit/delete, logo upload, categories, collections, hiring flag, draft/published). Jobs link to a
  company by company name; choose an existing name in the job editor. Run `npm run seed-demo` once to add 17 fictional, clearly labelled
  demonstration companies; delete them in the Admin Portal when real companies are added.
* Company logos are stored in `storage/logos` (outside the public folder) and served only through `/api/companies/<slug>/logo`.

## Career tools, interview practice, employers and reports

All of these are rule based. No AI service, API key or paid third party is needed (e-mail delivery and Google sign-in need their own free accounts).

* **Career Tools** (`/career-tools.html`): Resume Score Checker (`/resume-score.html`), Resume Maker (Job Seeker portal, now with section reordering), Interview Q&A (`/interview-qa.html`), Mock Interview (`/mock-interview.html`), Free Resume Samples (`/resume-samples.html`).
  * The Resume Score Checker reads the text of an uploaded PDF/DOCX/TXT in memory (nothing is stored) and scores it from fixed, documented weights.
  * The interview bank has 224 questions with model answers. The Mock Interview scores answers on keywords, length and structure; the weights are editable in *Admin Portal > Interview Questions > Scoring settings*.
  * Sample resumes are managed in *Admin Portal > Resume Samples* (files in `storage/resume-samples`, outside the public folder).
* **Employer portal** (`/employer-portal/register`, `/employer-portal/login`): employers register, stay **Pending** until an administrator approves them (never automatic), payment is recorded by hand (Pending / Paid / Failed, no gateway), the administrator creates the account (the employer chooses the password through an emailed one-time link) and an account can be signed in on **one device at a time** (checked on the server; admin can force a log out). Manage everything in *Admin Portal > Employers*. For an approved employer, *Create company profile* opens the company form filled in from the registration.
* **Application tracking**: candidates see five stages (Applied, Under Review, Shortlisted, Rejected, Selected); the detailed status stays visible beside it.
* **Reported jobs**: every job page has "Report this job"; review reports in *Admin Portal > Reported Jobs*.

## Adding a feature module (for developers)

New features live in their own folders so they do not collide:

* `server/modules/<name>/index.js` exporting `migrate(conn)`, `mountApi(api)`, `mountApp(app, ctx)` (all optional); loaded automatically.
* `tools/pages/<name>.js` exporting `(kit) => { ... }` to generate pages; build only that module with `node tools/build-site.js --only=<name>`.
* Put scripts in `assets/js/cuatro-<name>.js` and styles in `assets/css/cx-<name>.css`; tests in `tests/<name>.test.js` and `tests/e2e/<name>-check.js`.

## Tests

```bash
npm test                      # 182 API/integration tests on a temporary database (never sends e-mail)
```

Browser checks (Microsoft Edge or Chrome) need a running test server with its own folders, for example:

```powershell
$env:MAIL_TRANSPORT='log'; $env:PORT='3125'; $env:SITE_URL='http://localhost:3125'
$env:DATABASE_PATH="$env:TEMP\qa\db.sqlite"; $env:RESUME_DIR="$env:TEMP\qa\res"; $env:DISABLE_IP_RATE_LIMIT='true'
$env:ADMIN_EMAIL='qa-admin@example.com'; $env:ADMIN_PASSWORD='QaAdminPass2026'
node scripts/setup.js; node server/index.js *> "$env:TEMP\qa\server.log"
# in another terminal:
node tests/e2e/smoke.js http://localhost:3125 "$env:TEMP\qa\server.log"
```

Other scripts in `tests/e2e/` take the same two arguments (`careers-check`, `wizard-check`, `companies-check`, `admin-companies-check`, `employers-check`, `interview-check`, `resume-tools-check`, `tracking-check`, `email-flow`, `resume-check`, `employer-company-link-check`).

## Employer mobile codes, sign-in dialog and filter-first Careers
Run `npm run setup-sms` (Twilio or Fast2SMS) so employer registration and login can text a code; run `npm run setup-google` for the Google button. Without an SMS provider the code is printed in the server terminal (development only) and production employer sign-up and login are refused. Set `EMPLOYER_LOGIN_OTP=false` to skip the login code. The Careers page lists jobs only after a search or filter is used. See `docs/PROJECT_NOTES.md` for details.
