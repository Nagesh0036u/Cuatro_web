/* "Log in or sign up" dialog for Job Seekers and Employers.
 *   CT.authModal.open({ role: 'jobseeker' | 'employer', next: '/path', reason: 'text shown under the title' })
 *   Any link with data-auth="jobseeker" or data-auth="employer" opens it too (the href stays as the no-JavaScript fallback).
 * Google's own button opens Google's account chooser (the accounts signed in on this device). E-mail sign-in continues on the full page.
 * A signed-in Job Seeker who clicks such a link goes straight to the dashboard instead.
 */
(function () {
  'use strict';
  var CT = window.CT = window.CT || {};
  var root = null; var lastFocus = null; var state = null;
  var G_LOGO = '<svg viewBox="0 0 48 48" aria-hidden="true" width="20" height="20"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>';
  var MAIL = '<svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16v12H4z"/><path d="m4 7 8 6 8-6"/></svg>';

  var COPY = {
    jobseeker: {
      title: 'Log in or sign up',
      sub: 'Get job matches, save jobs, track your applications and build your resume.',
      login: '/student-portal/login', signup: '/student-portal/register', dash: '/student-portal/dashboard',
      foot: 'New here? <a href="{signup}" class="cx-am__link">Create an account</a>',
      google: '/api/auth/google'
    },
    employer: {
      title: 'Employer log in',
      sub: 'Sign in to your company account. Google works for accounts that are already registered with us.',
      login: '/employer-portal/login', signup: '/employer-portal/register', dash: '/employer-portal/dashboard',
      foot: 'Want to hire with Cuatro? <a href="{signup}" class="cx-am__link">Register your company</a>',
      google: '/api/employer/google'
    }
  };

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function safeNext(n) { return typeof n === 'string' && /^\/[A-Za-z0-9\-._~\/?=&%]*$/.test(n) && n.indexOf('//') === -1 ? n : ''; }
  function withNext(url, next) { return next ? url + '?next=' + encodeURIComponent(next) : url; }

  function build() {
    root = document.createElement('div');
    root.className = 'cx-am'; root.hidden = true;
    root.innerHTML = '<div class="cx-am__overlay" data-close="1"></div>' +
      '<div class="cx-am__card" role="dialog" aria-modal="true" aria-labelledby="cx-am-title" tabindex="-1">' +
      '<button type="button" class="cx-am__close" data-close="1" aria-label="Close">&times;</button>' +
      '<h2 class="cx-am__title" id="cx-am-title"></h2><p class="cx-am__sub"></p>' +
      '<div class="cx-am__google" id="cx-am-google"></div>' +
      '<p class="cx-am__msg" role="status" aria-live="polite"></p>' +
      '<div class="cx-am__or"><span>or</span></div>' +
      '<a class="cx-am__btn cx-am__email" href="#">' + MAIL + '<span>Continue with email</span></a>' +
      '<p class="cx-am__foot"></p>' +
      '<p class="cx-am__terms">By continuing you agree to our recruitment terms. Your details are used only for your job search.</p></div>';
    document.body.appendChild(root);
    root.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) close(); });
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      var f = Array.prototype.filter.call(root.querySelectorAll('a[href], button:not([disabled]), iframe, [tabindex="0"]'), function (x) { return x.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0]; var lastEl = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === root.querySelector('.cx-am__card'))) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus(); }
    });
  }

  function close() {
    if (!root || root.hidden) return;
    root.hidden = true; document.body.classList.remove('cx-noscroll');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function fallbackGoogle(box, why) {
    box.innerHTML = '<button type="button" class="cx-am__btn cx-am__gfake" aria-disabled="true">' + G_LOGO + '<span>Continue with Google</span></button>';
    box.querySelector('button').addEventListener('click', function () { setMsg(why, true); });
  }
  function setMsg(text, bad) { var m = root.querySelector('.cx-am__msg'); m.textContent = text || ''; m.className = 'cx-am__msg' + (bad ? ' cx-am__msg--err' : ''); }

  function open(opts) {
    opts = opts || {}; var role = opts.role === 'employer' ? 'employer' : 'jobseeker'; var c = COPY[role];
    var next = safeNext(opts.next || '');
    // a signed-in Job Seeker does not need to log in again
    var ready = role === 'jobseeker' ? CT.session().then(function (s) { return s.user && s.user.role === 'student'; }).catch(function () { return false; }) : Promise.resolve(false);
    return ready.then(function (already) {
      if (already) { location.href = next || c.dash; return false; }
      if (!root) build();
      state = { role: role, next: next };
      lastFocus = document.activeElement;
      root.querySelector('.cx-am__title').textContent = c.title;
      root.querySelector('.cx-am__sub').textContent = opts.reason || c.sub;
      root.querySelector('.cx-am__email').setAttribute('href', withNext(c.login, next));
      root.querySelector('.cx-am__foot').innerHTML = c.foot.replace('{signup}', esc(withNext(c.signup, next)));
      root.setAttribute('data-role', role);
      setMsg('');
      root.hidden = false; document.body.classList.add('cx-noscroll');
      var box = root.querySelector('#cx-am-google'); box.innerHTML = '';
      fallbackGoogle(box, 'Checking Google sign-in...');
      CT.google.render(box, {
        width: 320,
        onCredential: function (credential) {
          setMsg('Signing you in...');
          return CT.api('POST', c.google, { credential: credential }).then(function (res) {
            if (res.csrfToken) CT.setCsrf(res.csrfToken);
            if (role === 'employer') {
              if (res.step === 'otp') { try { sessionStorage.setItem('cx_emp_challenge', JSON.stringify({ challenge: res.challenge, phone_masked: res.phone_masked, resend_after: res.resend_after, saved_at: Date.now() })); } catch (e) { /* private mode */ } location.href = '/employer-portal/login?step=otp'; }
              else location.href = res.redirect || c.dash;
            } else {
              location.href = res.isNew ? '/student-portal/complete-profile' : (next || c.dash);
            }
          });
        },
        onError: function (msg) { setMsg(msg, true); }
      }).then(function (shown) {
        if (!shown) fallbackGoogle(box, 'Google sign-in is not available on this site yet. Please continue with email.');
      });
      var card = root.querySelector('.cx-am__card'); card.focus();
      return true;
    });
  }

  CT.authModal = { open: open, close: close };

  // links marked data-auth open the dialog; everything else (and no-JavaScript visitors) uses the normal page
  // "Apply Now" for a visitor who is not signed in as a Job Seeker opens the dialog and returns to the application afterwards
  document.addEventListener('click', function (e) {
    var ap = e.target.closest && e.target.closest('a[href^="/student-portal/apply?"]');
    if (!ap || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    var href = ap.getAttribute('href');
    CT.session().then(function (s) {
      if (s.user && s.user.role === 'student') location.href = href;
      else open({ role: 'jobseeker', next: href, reason: 'Log in or sign up to apply for this job.' });
    }, function () { location.href = href; });
  });

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-auth]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open({ role: a.getAttribute('data-auth'), next: a.getAttribute('data-next') || '' });
  });
})();
