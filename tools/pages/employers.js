'use strict';
/**
 * Employers module pages (build with: node tools/build-site.js --only=employers).
 * Public: /employer-portal/register, login, set-password, forgot-password, reset-password. Protected: dashboard.
 * Admin: admin-portal/employers (queue and accounts) and admin-portal/employer-detail.
 * Behaviour lives in assets/js/cuatro-employer.js and assets/js/cuatro-employer-admin.js, styles in assets/css/cx-employer.css.
 */
const ICONS = {
  mail: '<path d="M4 6h16v12H4z"/><path d="m4 7 8 6 8-6"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  phone: '<path d="M6.6 3h3l1.5 4.5-2.2 1.4a11 11 0 0 0 6.2 6.2l1.4-2.2L21 14.4v3A2.6 2.6 0 0 1 18.4 20 15.4 15.4 0 0 1 4 5.6 2.6 2.6 0 0 1 6.6 3z"/>',
  building: '<path d="M4 21V4h10v17"/><path d="M14 9h6v12"/><path d="M8 8h2M8 12h2M8 16h2"/><path d="M2 21h20"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>',
  industry: '<path d="M3 21V9l6 4V9l6 4V5h6v16z"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 5a3.5 3.5 0 0 1 0 6.5M18 14.8c1.8.7 3 2.5 3.5 5.2"/>',
  pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/>',
  badge: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2"/><path d="M3 13h18"/>',
  arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12.500 3 3 5-6"/>'
};
const icon = (n) => `<svg class="cx-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[n]}</svg>`;

module.exports = (kit) => {
  const { page, pageHeader, portalPage, LOGO, company } = kit;
  const { COUNTRY_CODES, INDUSTRIES, ALL_CITIES } = require('../../server/profileOptions');
  const { COMPANY_SIZES } = require('../../server/companyData');
  const DESIGNATIONS = ['HR Manager', 'Founder', 'Other'];

  const input = ({ id, name, type = 'text', label, ico, required = true, autocomplete = '', attrs = '', after = '', help = '' }) => `<div class="cf-group cx-field">
                                <label class="cx-sr" for="${id}">${label}</label>
                                <div class="cx-input">${icon(ico)}<input id="${id}" name="${name}" type="${type}" placeholder="${label}${required ? '' : ' (optional)'}"${required ? ' required' : ''}${autocomplete ? ` autocomplete="${autocomplete}"` : ''} ${attrs}>${after}</div>
                                ${help ? `<small class="cf-help">${help}</small>` : ''}<div class="cf-error" data-error-for="${name}"></div>
                            </div>`;
  const select = ({ id, name, label, ico, options }) => `<div class="cf-group cx-field">
                                <label class="cx-sr" for="${id}">${label}</label>
                                <div class="cx-input cx-input--select cx-em-sel">${icon(ico)}<select id="${id}" name="${name}" required><option value="">${label}</option>${options.map((o) => `<option value="${o}">${o}</option>`).join('')}</select></div>
                                <div class="cf-error" data-error-for="${name}"></div>
                            </div>`;
  const eye = `<button type="button" class="cx-eye" aria-label="Show password" aria-pressed="false">${icon('eye')}</button>`;
  const card = ({ id, title, sub, inner, wide = false }) => `        <section class="cx-auth cx-em">
            <div class="container">
                <div class="cx-auth__card cx-em-card${wide ? ' cx-em-card--wide' : ''} wow fadeInUp animated" data-wow-delay="200ms" id="${id}">
                    <div class="cx-auth__brand"><img src="/${LOGO}" alt="${company.name}" width="170"></div>
                    <h2 class="cx-auth__title" id="em-title">${title}</h2>
                    <p class="cx-auth__sub" id="em-sub">${sub}</p>
${inner}
                </div>
            </div>
        </section>
`;
  const publicPage = ({ file, title, heading, dataPage, body }) => page({
    file: `employer-portal/${file}.html`, title, desc: `${title} - ${company.name}`, p: '/', noindex: true,
    body: `${pageHeader(heading, [{ href: '/employer-portal/login', label: 'Employer Portal' }, { label: heading }], '/')}
${body}`,
    scripts: ['cuatro-employer.js'], dataPage, extraCss: ['cx-employer.css']
  });

  // ---- registration -----------------------------------------------------------------------------------
  publicPage({
    file: 'register', title: 'Employer Registration', heading: 'Employer Registration', dataPage: 'employer-register',
    body: card({
      id: 'em-card', wide: true, title: 'Register Your Company',
      sub: 'Tell us about your company. Our team reviews every registration before access is granted.',
      inner: `                    <div id="em-form-wrap">
                    <form class="cuatro-form cx-form" id="em-register-form" novalidate>
                        <h3 class="cx-em-sec">Company</h3>
                        <div class="cx-grid2">
                            ${input({ id: 'f-company_name', name: 'company_name', label: 'Company name', ico: 'building', autocomplete: 'organization' })}
                            ${input({ id: 'f-website', name: 'website', type: 'text', label: 'Official website (https://...)', ico: 'globe', autocomplete: 'url', attrs: 'inputmode="url"' })}
                            ${select({ id: 'f-industry', name: 'industry', label: 'Industry', ico: 'industry', options: INDUSTRIES })}
                            ${select({ id: 'f-company_size', name: 'company_size', label: 'Company size (employees)', ico: 'team', options: COMPANY_SIZES })}
                        </div>
                        ${select({ id: 'f-city', name: 'city', label: 'City / Headquarters', ico: 'pin', options: ALL_CITIES })}
                        <h3 class="cx-em-sec">Recruiter</h3>
                        <div class="cx-grid2">
                            ${input({ id: 'f-recruiter_name', name: 'recruiter_name', label: 'Recruiter full name', ico: 'user', autocomplete: 'name' })}
                            ${input({ id: 'f-work_email', name: 'work_email', type: 'email', label: 'Official work email', ico: 'mail', autocomplete: 'email', help: 'Use your company address. Free providers such as Gmail or Yahoo are not accepted.' })}
                            ${select({ id: 'f-designation', name: 'designation', label: 'Designation', ico: 'badge', options: DESIGNATIONS })}
                            <div class="cf-group cx-field" id="other-wrap" hidden>
                                <label class="cx-sr" for="f-designation_other">Your designation</label>
                                <div class="cx-input">${icon('badge')}<input id="f-designation_other" name="designation_other" type="text" maxlength="60" placeholder="Your designation"></div>
                                <div class="cf-error" data-error-for="designation_other"></div>
                            </div>
                        </div>
                        <div class="cx-em-warn" id="domain-warn" role="status" aria-live="polite" hidden>The email domain does not match your website domain. You can still continue; our team may ask for extra verification.</div>
                        <div class="cx-row cx-row--phone">
                            <div class="cf-group cx-field"><label class="cx-sr" for="f-country_code">Country code</label><div class="cx-input cx-input--select"><select id="f-country_code" name="country_code">${COUNTRY_CODES.map((x) => `<option value="${x.code}">${x.label}</option>`).join('')}</select></div></div>
                            ${input({ id: 'f-phone', name: 'phone', type: 'tel', label: 'Direct mobile number', ico: 'phone', autocomplete: 'tel-national', attrs: 'inputmode="tel" maxlength="20"', after: '<button type="button" class="cx-inline-btn" id="phone-send"><span>Send OTP</span></button>' })}
                        </div>
                        <div class="cx-em-otp" id="phone-otp" hidden>
                            <p class="cx-em-otp__msg" id="phone-otp-msg" role="status" aria-live="polite"></p>
                            <div class="cf-group cx-field" id="phone-code-group">
                                <label class="cx-sr" for="f-phone_code">6-digit code from the text message</label>
                                <div class="cx-input">${icon('lock')}<input id="f-phone_code" name="phone_code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6-digit code"><button type="button" class="cx-inline-btn" id="phone-verify"><span>Verify</span></button></div>
                                <div class="cf-error" data-error-for="phone_code"></div>
                            </div>
                            <div class="cx-em-otp__links"><button type="button" class="cx-em-linkbtn" id="phone-resend" disabled>Resend code</button></div>
                        </div>
                        <p class="cx-em-vline" id="phone-verified" role="status" hidden><span class="cx-em-vbadge">Verified</span> <span id="phone-verified-text"></span> <button type="button" class="cx-em-linkbtn" id="phone-change">Change number</button></p>
                        <small class="cf-help cx-em-phone-help">We text a 6-digit code to this number to confirm it is yours. Standard message rates may apply.</small>
                        <label class="cf-check cx-check"><input type="checkbox" name="consent" required> <span>I confirm the details are correct and I agree that ${company.name} may store and process them to review my registration and contact me.</span></label>
                        <div class="cf-error" data-error-for="consent"></div>
                        <div class="cf-status" role="status" aria-live="polite"></div>
                        <button type="submit" class="ostech-btn cx-submit"><span>Submit for Review</span>${icon('arrow')}</button>
                    </form>
                    <p class="cx-auth__switch">Already have an account? <a href="/employer-portal/login" class="cx-link">Employer login</a></p>
                    </div>
                    <div id="em-done" class="cx-em-done" hidden tabindex="-1">
                        <div class="cx-em-done__ico">${icon('check')}</div>
                        <h3>Registration received</h3>
                        <p>Your registration is <strong>pending review</strong>. Reference <strong id="em-ref">-</strong>.</p>
                        <p id="em-done-mail" class="cuatro-muted"></p>
                        <ul class="cx-em-steps"><li>Our team verifies your company details.</li><li>If approved, you receive an email and an account is created for you.</li><li>You then choose your own password from a secure link.</li></ul>
                        <p class="cx-em-done__warn" id="em-done-warn" hidden></p>
                        <a class="ostech-btn cx-submit" href="/index.html"><span>Back to Home</span></a>
                    </div>`
    })
  });

  // ---- sign in -----------------------------------------------------------------------------------------
  publicPage({
    file: 'login', title: 'Employer Login', heading: 'Employer Login', dataPage: 'employer-login',
    body: card({
      id: 'em-card', title: 'Employer Login', sub: 'Sign in to your Employer Portal account',
      inner: `                    <div class="cuatro-notice cuatro-notice--err" id="em-ended" role="status" hidden>Your session has ended. Please sign in again.</div>
                    <div class="cuatro-notice" id="em-elsewhere" role="alert" hidden></div>
                    <div id="em-step-password">
                    <div class="cx-google" id="google-box" hidden>
                        <div id="google-btn" class="cx-google__btn"></div>
                        <p class="cx-google__msg" id="google-msg" role="status" aria-live="polite"></p>
                        <div class="cx-or"><span>or sign in with email</span></div>
                    </div>
                    <form class="cuatro-form cx-form" id="em-login-form" novalidate>
                        ${input({ id: 'l-email', name: 'email', type: 'email', label: 'Work email', ico: 'mail', autocomplete: 'username' })}
                        ${input({ id: 'l-password', name: 'password', type: 'password', label: 'Password', ico: 'lock', autocomplete: 'current-password', after: eye })}
                        <div class="cx-form__row cx-form__row--end"><a href="/employer-portal/forgot-password" class="cx-link">Forgot password?</a></div>
                        <div class="cf-status" role="status" aria-live="polite"></div>
                        <button type="submit" class="ostech-btn cx-submit"><span>Sign In</span></button>
                    </form>
                    </div>
                    <div id="em-step-otp" hidden>
                    <p class="cx-em-who" id="otp-lead" role="status" aria-live="polite"></p>
                    <form class="cuatro-form cx-form" id="em-otp-form" novalidate>
                        <div class="cf-group cx-field">
                            <label class="cx-sr" for="l-code">6-digit sign-in code</label>
                            <div class="cx-input">${icon('lock')}<input id="l-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6-digit code" required></div>
                            <div class="cf-error" data-error-for="code"></div>
                        </div>
                        <div class="cf-status" role="status" aria-live="polite"></div>
                        <button type="submit" class="ostech-btn cx-submit"><span>Verify and Sign In</span></button>
                        <div class="cx-em-otp__links cx-em-otp__links--split"><button type="button" class="cx-em-linkbtn" id="otp-resend" disabled>Resend code</button><button type="button" class="cx-em-linkbtn" id="otp-back">Use a different account</button></div>
                    </form>
                    </div>
                    <p class="cx-auth__switch">New employer? <a href="/employer-portal/register" class="cx-link">Register your company</a></p>
                    <p class="cx-auth__note">Accounts are created by our team after a registration is approved. You will receive an email invitation.</p>`
    })
  });

  // ---- forgot password -------------------------------------------------------------------------------
  publicPage({
    file: 'forgot-password', title: 'Forgot Password', heading: 'Forgot Password', dataPage: 'employer-forgot',
    body: card({
      id: 'em-card', title: 'Forgot Password', sub: 'Enter your work email. If an employer account uses it, we will email a reset link.',
      inner: `                    <form class="cuatro-form cx-form" id="em-forgot-form" novalidate>
                        ${input({ id: 'f-email', name: 'email', type: 'email', label: 'Work email', ico: 'mail', autocomplete: 'email' })}
                        <div class="cf-status" role="status" aria-live="polite"></div>
                        <button type="submit" class="ostech-btn cx-submit"><span>Send Reset Link</span></button>
                    </form>
                    <p class="cx-auth__switch"><a href="/employer-portal/login" class="cx-link">Back to login</a></p>`
    })
  });

  // ---- set / reset password (same behaviour, different wording) --------------------------------
  const pwForm = (button) => `                    <div class="cuatro-notice cuatro-notice--err" id="em-token-bad" role="alert" hidden></div>
                    <div id="em-token-ok" hidden>
                    <p class="cx-em-who" id="em-who"></p>
                    <form class="cuatro-form cx-form" id="em-setpw-form" novalidate>
                        ${input({ id: 'f-password', name: 'password', type: 'password', label: 'New password', ico: 'lock', autocomplete: 'new-password', after: eye, help: 'At least 8 characters with a letter and a number.' })}
                        ${input({ id: 'f-confirm_password', name: 'confirm_password', type: 'password', label: 'Confirm new password', ico: 'lock', autocomplete: 'new-password', after: eye })}
                        <div class="cf-status" role="status" aria-live="polite"></div>
                        <button type="submit" class="ostech-btn cx-submit"><span>${button}</span></button>
                    </form>
                    </div>
                    <p class="cx-auth__switch"><a href="/employer-portal/login" class="cx-link">Go to login</a></p>`;
  publicPage({
    file: 'set-password', title: 'Set Your Password', heading: 'Set Your Password', dataPage: 'employer-set-password',
    body: card({ id: 'em-card', title: 'Set Your Password', sub: 'Choose a password for your Employer Portal account.', inner: pwForm('Save Password') })
  });
  publicPage({
    file: 'reset-password', title: 'Reset Password', heading: 'Reset Password', dataPage: 'employer-reset-password',
    body: card({ id: 'em-card', title: 'Reset Password', sub: 'Choose a new password for your account.', inner: pwForm('Update Password') })
  });

  // ---- dashboard (protected on the server; widgets are rendered by cuatro-employer.js) ------------------------
  page({
    file: 'employer-portal/dashboard.html', title: 'Employer Dashboard', desc: `Employer Portal - ${company.name}`, p: '/', noindex: true,
    body: `${pageHeader('Employer Dashboard', [{ label: 'Employer Portal' }, { label: 'Dashboard' }], '/')}
        <section class="cuatro-portal cx-em-dash">
            <div class="container">
                <div id="app" class="cuatro-app cx-em-app" aria-live="polite"><p class="cuatro-muted">Loading...</p></div>
            </div>
        </section>
`,
    scripts: ['cuatro-employer.js'], dataPage: 'employer-dashboard', extraCss: ['cx-employer.css']
  });

  // ---- admin pages ------------------------------------------------------------------------------------------
  portalPage({ area: 'admin', file: 'employers', title: 'Employers', current: 'employers', dataPage: 'employers', scripts: ['cuatro-employer-admin.js'], extraCss: ['cx-employer.css'] });
  portalPage({ area: 'admin', file: 'employer-detail', title: 'Employer Details', current: 'employers', dataPage: 'employer-detail', scripts: ['cuatro-employer-admin.js'], extraCss: ['cx-employer.css'] });
};
