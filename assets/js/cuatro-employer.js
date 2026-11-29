/* Employer Portal: registration (with mobile OTP), sign-in (password or Google, then SMS code), password links and the dashboard shell.
 * Access is decided by the server (cookie cx_emp, validated on every request); nothing here is trusted for security.
 *
 * CONTRACT with other scripts (for example the site-wide sign-in dialog) for resuming the SMS step on the employer login page:
 *   After a successful first step (POST /api/employer/login or /api/employer/google answered { step: 'otp', challenge, phone_masked, resend_after })
 *   the caller stores, in sessionStorage under the key 'cx_emp_challenge', this JSON string:
 *       { "challenge": "<raw token>", "phone_masked": "+91 98****3210", "resend_after": 60, "saved_at": <Date.now() in ms> }
 *   and then opens  /employer-portal/login?step=otp .
 *   When that page loads with ?step=otp and a stored challenge younger than 10 minutes, it shows the code step directly.
 *   The key is removed once the code was verified, the sign-in was cancelled ("Use a different account"), or the challenge has expired.
 *   This page writes the same key itself after its own first step, so a page refresh keeps the code step. */
(function () {
  'use strict';
  var CT = window.CT;
  var e = CT.esc;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var LOGIN = '/employer-portal/login';

  /* own API helper: keeps the response body (CT.api drops fields such as lastActive) and never redirects to the student login */
  function api(method, url, body, retried) {
    return CT.session().then(function (s) {
      var opts = { method: method, credentials: 'same-origin', headers: { 'X-CSRF-Token': s.csrfToken } };
      if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
      return fetch(url, opts);
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (res.status === 403 && !retried && data && /security token/i.test(data.error || '')) { return CT.session(true).then(function () { return api(method, url, body, true); }); }
        if (!res.ok) {
          var err = new Error((data && data.error) || 'Something went wrong. Please try again.');
          err.status = res.status; err.fields = data && data.fields; err.data = data || {};
          throw err;
        }
        return data;
      });
    });
  }
  function bind(form, handler, onDone) {
    if (!form) return;
    var clear = function (ev) {
      var t = ev.target; if (!t || !t.name) return;
      var h = form.querySelector('[data-error-for="' + t.name + '"]'); if (h) h.textContent = '';
      if (t.classList) t.classList.remove('is-invalid');
    };
    form.addEventListener('input', clear); form.addEventListener('change', clear);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      CT.clearErrors(form);
      var btn = form.querySelector('button[type=submit]'); if (btn) btn.disabled = true;
      Promise.resolve().then(function () { return handler(CT.formValues(form), form); })
        .then(function (r) { if (onDone) onDone(r, form); })
        .catch(function (err) { CT.showErrors(form, err); })
        .then(function () { if (btn) btn.disabled = false; });
    });
  }
  function eyes() {
    Array.prototype.forEach.call(document.querySelectorAll('.cx-eye'), function (btn) {
      btn.addEventListener('click', function () {
        var inp = btn.parentElement.querySelector('input'); var on = inp.type === 'password';
        inp.type = on ? 'text' : 'password';
        btn.setAttribute('aria-pressed', String(on)); btn.setAttribute('aria-label', on ? 'Hide password' : 'Show password'); btn.classList.toggle('is-on', on);
      });
    });
  }
  function logout() {
    return api('POST', '/api/employer/logout', {}).catch(function () { /* the cookie is cleared by the server when possible */ }).then(function () { location.href = LOGIN; });
  }

  /* ------------------------------------------------------------------ mobile number OTP (registration form) */
  function setErr(form, name, msg) {
    var h = form.querySelector('[data-error-for="' + name + '"]'); if (h) h.textContent = msg || '';
    var inp = form.querySelector('[name="' + name + '"]'); if (inp && inp.classList) inp.classList.toggle('is-invalid', !!msg);
  }
  function mobileOtp(form) {
    var send = $('#phone-send'); var verify = $('#phone-verify'); var resend = $('#phone-resend'); var row = $('#phone-otp');
    var msg = $('#phone-otp-msg'); var code = $('#f-phone_code'); var okLine = $('#phone-verified');
    var s = { proof: null, sentKey: null, masked: '', timer: null, left: 0 };
    var cur = function () { return { cc: form.country_code.value, phone: form.phone.value.trim() }; };
    var keyOf = function (c) { return c.cc + '|' + c.phone.replace(/[\s\-().]/g, ''); };
    function stopTimer() { if (s.timer) { clearInterval(s.timer); s.timer = null; } }
    function paintResend() {
      resend.disabled = s.left > 0;
      resend.textContent = s.left > 0 ? 'Resend code in ' + s.left + 's' : 'Resend code';
    }
    function countdown(sec) {
      stopTimer(); s.left = Math.max(0, Number(sec) || 0); paintResend();
      if (!s.left) return;
      s.timer = setInterval(function () { s.left -= 1; paintResend(); if (s.left <= 0) stopTimer(); }, 1000);
    }
    function lock(on) {
      form.phone.readOnly = on; form.country_code.disabled = on;
      form.phone.closest('.cx-input').classList.toggle('is-verified', on);
    }
    function reset() { // back to "not verified": the number or country code changed, or the server asked for a new verification
      stopTimer(); s.proof = null; s.sentKey = null; s.verifiedKey = null; s.cc = null; s.phone = null; s.left = 0;
      lock(false); row.hidden = true; okLine.hidden = true; code.value = ''; msg.textContent = '';
      send.hidden = false; send.disabled = false; send.querySelector('span').textContent = 'Send OTP';
    }
    function sending(on) { send.disabled = on; send.querySelector('span').textContent = on ? 'Sending...' : (s.sentKey ? 'Resend' : 'Send OTP'); }
    function fail(name, err) { setErr(form, name, err.fields && (err.fields.code || err.fields.phone) ? (err.fields.code || err.fields.phone) : err.message); }
    function doSend() {
      var c = cur();
      setErr(form, 'phone', ''); setErr(form, 'phone_code', '');
      if (!c.phone) { setErr(form, 'phone', 'Enter your mobile number first.'); form.phone.focus(); return Promise.resolve(); }
      sending(true);
      return api('POST', '/api/employer/register/send-otp', { country_code: c.cc, phone: c.phone }).then(function (r) {
        s.sentKey = keyOf(c); s.masked = r.phone_masked;
        row.hidden = false; msg.textContent = r.message || ('Code sent to ' + r.phone_masked + '.');
        code.value = ''; code.focus(); countdown(r.resend_after);
        sending(false);
      }).catch(function (err) {
        sending(false); fail('phone', err);
        if (err.status === 429) { var m = /(\d+) seconds/.exec(err.message); if (m) countdown(Number(m[1])); }
      });
    }
    send.addEventListener('click', function () { if (s.left > 0 && row.hidden === false) return; doSend(); });
    resend.addEventListener('click', function () { if (!resend.disabled) doSend(); });
    function doVerify() {
      var c = cur(); var v = code.value.replace(/\s+/g, '');
      setErr(form, 'phone_code', '');
      if (!/^\d{6}$/.test(v)) { setErr(form, 'phone_code', 'Enter the 6-digit code from the text message.'); code.focus(); return; }
      verify.disabled = true;
      api('POST', '/api/employer/register/verify-otp', { country_code: c.cc, phone: c.phone, code: v }).then(function (r) {
        s.proof = r.proof; s.verifiedKey = keyOf(c); stopTimer();
        s.cc = c.cc; s.phone = c.phone;
        lock(true); row.hidden = true; send.hidden = true;
        $('#phone-verified-text').textContent = r.phone_masked || '';
        okLine.hidden = false; setErr(form, 'phone', '');
      }).catch(function (err) {
        fail('phone_code', err);
        if (err.status === 429 && /Too many wrong/i.test(err.message)) { code.value = ''; }
        code.focus();
      }).then(function () { verify.disabled = false; });
    }
    verify.addEventListener('click', doVerify);
    code.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); doVerify(); } });
    code.addEventListener('input', function () { code.value = code.value.replace(/\D/g, '').slice(0, 6); setErr(form, 'phone_code', ''); });
    // editing the number (or the country code) cancels the verification: the code and the proof belong to one exact number
    var changed = function () {
      var k = keyOf(cur());
      if ((s.proof && k !== s.verifiedKey) || (s.sentKey && k !== s.sentKey)) reset();
      if (!s.proof) { var any = form.phone.value.trim(); send.disabled = !any; }
    };
    form.phone.addEventListener('input', changed); form.phone.addEventListener('change', changed); form.country_code.addEventListener('change', changed);
    $('#phone-change').addEventListener('click', function () { reset(); form.phone.focus(); });
    send.disabled = true;
    return { proof: function () { return s.proof; }, state: function () { return { cc: s.cc || cur().cc, phone: s.phone || cur().phone }; }, reset: reset };
  }

  /* ------------------------------------------------------------------ registration */
  CT.on('employer-register', function () {
    var form = $('#em-register-form');
    var blocked = [];
    api('GET', '/api/employer/meta').then(function (m) { blocked = m.blockedDomains || []; }).catch(function () { /* the server still validates */ });
    var domainOf = function (v) { var i = String(v).lastIndexOf('@'); return i > 0 ? v.slice(i + 1).trim().toLowerCase() : ''; };
    var siteDomain = function (v) {
      var s = String(v).trim().toLowerCase(); if (!s) return '';
      try { return new URL(/^https?:\/\//.test(s) ? s : 'https://' + s).hostname.replace(/^www\./, ''); } catch (_) { return ''; }
    };
    var related = function (a, b) { return a === b || a.endsWith('.' + b) || b.endsWith('.' + a); };
    var warn = function () {
      var ed = domainOf(form.work_email.value); var wd = siteDomain(form.website.value);
      var free = ed && blocked.some(function (d) { return ed === d || ed.endsWith('.' + d); });
      $('#domain-warn').hidden = !(ed && wd && !free && !related(ed, wd));
    };
    form.work_email.addEventListener('input', warn); form.website.addEventListener('input', warn);
    form.work_email.addEventListener('blur', function () {
      var ed = domainOf(form.work_email.value);
      if (ed && blocked.some(function (d) { return ed === d || ed.endsWith('.' + d); })) {
        $('[data-error-for="work_email"]', form).textContent = 'Please use your official company email address, not a free provider such as Gmail or Yahoo.';
        form.work_email.classList.add('is-invalid');
      }
    });
    form.designation.addEventListener('change', function () {
      var other = form.designation.value === 'Other';
      $('#other-wrap').hidden = !other;
      if (other) form.designation_other.focus(); else form.designation_other.value = '';
    });
    var phoneOtp = mobileOtp(form);
    bind(form, function (v) {
      var fields = {};
      if (!phoneOtp.proof()) fields.phone = 'Verify your mobile number with the code we text you before submitting.';
      if (!v.consent) fields.consent = 'Please confirm that you agree before submitting.';
      if (Object.keys(fields).length) { var er = new Error('Please correct the highlighted fields.'); er.fields = fields; throw er; }
      var body = {}; Object.keys(v).forEach(function (k) { if (k !== 'phone_code') body[k] = v[k]; });
      body.country_code = phoneOtp.state().cc; body.phone = phoneOtp.state().phone; body.phone_proof = phoneOtp.proof();
      return api('POST', '/api/employer/register', body).catch(function (err) {
        if (err.fields && err.fields.phone && (err.status === 422 || err.status === 409)) phoneOtp.reset();
        throw err;
      });
    }, function (r) {
      $('#em-form-wrap').hidden = true;
      $('#em-title').textContent = 'Thank You'; $('#em-sub').textContent = 'We will review your registration shortly.';
      $('#em-ref').textContent = r.reference;
      $('#em-done-mail').textContent = 'A confirmation was sent to ' + r.email + '.';
      if (r.warnings && r.warnings.length) { var w = $('#em-done-warn'); w.textContent = r.warnings.join(' '); w.hidden = false; }
      var done = $('#em-done'); done.hidden = false; done.focus();
      window.scrollTo({ top: Math.max(0, $('#em-card').getBoundingClientRect().top + window.scrollY - 120), behavior: 'smooth' });
    });
  });

  /* ------------------------------------------------------------------ sign in */
  CT.on('employer-login', function () {
    eyes();
    if (CT.qs().get('ended') === '1') $('#em-ended').hidden = false;
    var box = $('#em-elsewhere');
    var KEY = 'cx_emp_challenge'; var LIFE_MS = 10 * 60000;
    var stepPw = $('#em-step-password'); var stepOtp = $('#em-step-otp'); var otpForm = $('#em-otp-form');
    var resend = $('#otp-resend'); var gbox = $('#google-box'); var gmsg = $('#google-msg');
    var ch = null; var timer = null; var left = 0; var googleShown = false;
    var store = {
      get: function () { try { var o = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return o && typeof o.challenge === 'string' ? o : null; } catch (_) { return null; } },
      put: function (info) { try { sessionStorage.setItem(KEY, JSON.stringify({ challenge: info.challenge, phone_masked: info.phone_masked, resend_after: info.resend_after, saved_at: Date.now() })); } catch (_) { /* private mode */ } },
      clear: function () { try { sessionStorage.removeItem(KEY); } catch (_) { /* ignore */ } }
    };
    var showElsewhere = function (err) {
      var when = err.data && err.data.lastActive ? ' Last activity on that device: ' + CT.fmtDate(err.data.lastActive, true) + '.' : '';
      box.className = 'cuatro-notice'; box.textContent = err.message + when; box.hidden = false;
    };
    function paintResend() { resend.disabled = left > 0; resend.textContent = left > 0 ? 'Resend code in ' + left + 's' : 'Resend code'; }
    function countdown(sec) {
      if (timer) clearInterval(timer);
      left = Math.max(0, Math.round(Number(sec) || 0)); paintResend();
      if (left) timer = setInterval(function () { left -= 1; paintResend(); if (left <= 0) { clearInterval(timer); timer = null; } }, 1000);
    }
    function showOtp(info, remaining) {
      ch = info.challenge; box.hidden = true;
      stepPw.hidden = true; stepOtp.hidden = false;
      $('#em-title').textContent = 'Verify It\u2019s You'; $('#em-sub').textContent = 'One more step to protect your account';
      $('#otp-lead').innerHTML = 'We sent a 6-digit code to <strong>' + e(info.phone_masked || 'your registered mobile number') + '</strong>.';
      otpForm.code.value = ''; CT.clearErrors(otpForm);
      countdown(remaining === undefined ? info.resend_after : remaining);
      otpForm.code.focus();
    }
    function showPassword(keepEmail) {
      ch = null; store.clear(); if (timer) { clearInterval(timer); timer = null; }
      stepOtp.hidden = true; stepPw.hidden = false;
      $('#em-title').textContent = 'Employer Login'; $('#em-sub').textContent = 'Sign in to your Employer Portal account';
      var f = $('#em-login-form'); if (!keepEmail) f.email.value = ''; f.password.value = '';
      if (googleShown && window.CT.google) CT.google.rearm();
      f.email.focus();
    }
    var firstStep = function (r) {
      if (r.step === 'otp') { store.put(r); showOtp(r); return; }
      location.href = r.redirect || '/employer-portal/dashboard';
    };

    bind($('#em-login-form'), function (v) {
      box.hidden = true;
      return api('POST', '/api/employer/login', { email: v.email, password: v.password }).catch(function (err) {
        if (err.status === 409 && err.data && err.data.code === 'ACTIVE_ELSEWHERE') {
          showElsewhere(err);
          err.message = 'Sign-in refused: this account is active on another device.';
        }
        throw err;
      });
    }, firstStep);

    bind(otpForm, function (v) {
      box.hidden = true;
      var code = String(v.code || '').replace(/\s+/g, '');
      if (!/^\d{6}$/.test(code)) { var er = new Error('Enter the 6-digit code.'); er.fields = { code: 'Enter the 6-digit code from the text message.' }; throw er; }
      return api('POST', '/api/employer/login/verify', { challenge: ch, code: code }).catch(function (err) {
        if (err.fields && err.fields.code === 'CHALLENGE_EXPIRED') { var m = err.message; showPassword(true); box.className = 'cuatro-notice cuatro-notice--err'; box.textContent = m; box.hidden = false; err.fields = {}; err.silent = true; }
        else if (err.status === 409 && err.data && err.data.code === 'ACTIVE_ELSEWHERE') { showPassword(true); showElsewhere(err); err.silent = true; }
        else if (err.status === 429 || err.status === 403) { if (err.status === 429 && /Too many failed/.test(err.message)) { showPassword(true); } }
        throw err;
      });
    }, function (r) { store.clear(); location.href = r.redirect || '/employer-portal/dashboard'; });

    resend.addEventListener('click', function () {
      if (resend.disabled || !ch) return;
      resend.disabled = true;
      var st = otpForm.querySelector('.cf-status'); st.textContent = ''; st.className = 'cf-status';
      api('POST', '/api/employer/login/resend', { challenge: ch }).then(function (r) {
        var old = store.get(); if (old) store.put({ challenge: ch, phone_masked: r.phone_masked, resend_after: r.resend_after });
        st.textContent = r.message || 'A new code was sent.'; st.className = 'cf-status ok';
        countdown(r.resend_after); otpForm.code.focus();
      }).catch(function (err) {
        if (err.status === 400 || err.status === 409) { var m = err.message; var ae = err.status === 409; showPassword(true); if (ae) showElsewhere(err); else { box.className = 'cuatro-notice cuatro-notice--err'; box.textContent = m; box.hidden = false; } return; }
        st.textContent = err.message; st.className = 'cf-status err';
        var mm = /(\d+) seconds/.exec(err.message); countdown(mm ? Number(mm[1]) : 0);
      });
    });
    $('#otp-back').addEventListener('click', function () { showPassword(false); });

    // "Continue with Google" (existing employer accounts only; the server never creates an account from Google)
    if (CT.google && gbox) {
      CT.google.render($('#google-btn'), {
        width: Math.max(240, Math.min(400, ($('#em-card').clientWidth || 360) - 80)),
        onCredential: function (credential) {
          gmsg.textContent = 'Signing you in...'; gmsg.className = 'cx-google__msg'; box.hidden = true;
          return api('POST', '/api/employer/google', { credential: credential }).then(function (r) { gmsg.textContent = ''; firstStep(r); }, function (err) {
            if (err.status === 409 && err.data && err.data.code === 'ACTIVE_ELSEWHERE') { showElsewhere(err); err.message = 'Sign-in refused: this account is active on another device.'; }
            throw err;
          });
        },
        onError: function (m) { gmsg.textContent = m; gmsg.className = 'cx-google__msg err'; }
      }).then(function (shown) { googleShown = !!shown; gbox.hidden = !shown; });
    }

    // resume the code step (sign-in dialog hand-over, or a page refresh)
    if (CT.qs().get('step') === 'otp') {
      var saved = store.get();
      var at = saved && Number(typeof saved.saved_at === 'string' ? Date.parse(saved.saved_at) : saved.saved_at);
      if (saved && at && Date.now() - at < LIFE_MS && Date.now() >= at - 60000) {
        var elapsed = Math.max(0, Math.round((Date.now() - at) / 1000));
        showOtp(saved, Math.max(0, (Number(saved.resend_after) || 60) - elapsed));
      } else { store.clear(); }
    }
  });

  /* ------------------------------------------------------------------ forgot password */
  CT.on('employer-forgot', function () {
    var form = $('#em-forgot-form');
    bind(form, function (v) { return api('POST', '/api/employer/forgot-password', { email: v.email }); }, function (r) {
      var st = form.querySelector('.cf-status'); st.textContent = r.message; st.className = 'cf-status ok';
    });
  });

  /* ------------------------------------------------------------------ set / reset password from an emailed link */
  function passwordLink(isInvite) {
    eyes();
    var token = CT.qs().get('token') || '';
    var bad = $('#em-token-bad'); var ok = $('#em-token-ok'); var form = $('#em-setpw-form');
    var fail = function (reason) {
      var again = isInvite ? 'Please ask the Cuatro team to send you a new invitation.' : 'Please request a new reset link from the login page.';
      var text = { expired: 'This link has expired. ', used: 'This link has already been used. ', invalid: 'This link is not valid. ' }[reason] || 'This link is not valid. ';
      bad.innerHTML = e(text + again) + (isInvite ? '' : ' <a class="cx-link" href="/employer-portal/forgot-password">Request a new link</a>');
      bad.hidden = false; ok.hidden = true;
    };
    if (!token) return fail('invalid');
    api('GET', '/api/employer/token-info?token=' + encodeURIComponent(token)).then(function (info) {
      if (!info.valid) return fail(info.reason);
      if (info.suspended) return fail('invalid');
      $('#em-who').innerHTML = 'Account for <strong>' + e(info.company) + '</strong> (' + e(info.email) + ')';
      ok.hidden = false;
    }).catch(function () { fail('invalid'); });
    bind(form, function (v) { return api('POST', '/api/employer/set-password', { token: token, password: v.password, confirm_password: v.confirm_password }); }, function (r) {
      form.hidden = true; $('#em-who').hidden = true;
      bad.className = 'cuatro-notice cuatro-notice--ok'; bad.textContent = r.message; bad.hidden = false;
      $('#em-title').textContent = 'All Set';
    });
  }
  CT.on('employer-set-password', function () { passwordLink(true); });
  CT.on('employer-reset-password', function () { passwordLink(false); });

  /* ------------------------------------------------------------------ dashboard */
  /* Widget registry. Add an object here (or call CTEmployerDashboard.register) to put a new tool on the dashboard:
       { id, title, order, wide, render(ctx) -> html, mount(el, ctx) (optional) }  where ctx = the /api/employer/me payload. */
  var WIDGETS = [
    {
      id: 'company', title: 'Company', order: 10,
      render: function (c) {
        return '<dl class="cx-em-kv"><dt>Company</dt><dd>' + e(c.company.name) + '</dd><dt>Website</dt><dd><a class="cx-link" href="' + e(c.company.website) + '" target="_blank" rel="noopener noreferrer">' + e(c.company.website) + '</a></dd>' +
          '<dt>Industry</dt><dd>' + e(c.company.industry) + '</dd><dt>Company size</dt><dd>' + e(c.company.size) + '</dd><dt>Headquarters</dt><dd>' + e(c.company.city) + '</dd>' +
          '<dt>Recruiter</dt><dd>' + e(c.recruiter.name) + ' &middot; ' + e(c.recruiter.designation) + '</dd><dt>Phone</dt><dd>' + e(c.recruiter.phone) + '</dd></dl>';
      }
    },
    {
      id: 'account', title: 'Account', order: 20,
      render: function (c) {
        return '<dl class="cx-em-kv"><dt>Status</dt><dd>' + CT.badge(c.account.status) + '</dd><dt>Sign-in email</dt><dd>' + e(c.account.email) + '</dd>' +
          '<dt>Reference</dt><dd>' + e(c.company.reference) + '</dd><dt>Approved on</dt><dd>' + (c.company.approved_at ? CT.fmtDate(c.company.approved_at) : '-') + '</dd>' +
          '<dt>Account active since</dt><dd>' + (c.account.activated_at ? CT.fmtDate(c.account.activated_at) : '-') + '</dd>' +
          '<dt>This session</dt><dd>Started ' + CT.fmtDate(c.session.started_at, true) + '<br><small class="cuatro-muted">Signs out after ' + e(c.session.idle_minutes) + ' minutes without activity. Only one device can be signed in at a time.</small></dd></dl>';
      }
    },
    {
      id: 'security', title: 'Change password', order: 30, wide: true,
      render: function () {
        return '<form class="cuatro-form cx-em-pw" id="em-pw-form" novalidate><div class="cx-em-row2">' +
          '<div class="cf-group cx-field"><label for="pw-cur">Current password</label><input id="pw-cur" name="current_password" type="password" autocomplete="current-password" required><div class="cf-error" data-error-for="current_password"></div></div>' +
          '<div class="cf-group cx-field"><label for="pw-new">New password</label><input id="pw-new" name="new_password" type="password" autocomplete="new-password" required><small class="cf-help">At least 8 characters with a letter and a number.</small><div class="cf-error" data-error-for="new_password"></div></div>' +
          '<div class="cf-group cx-field"><label for="pw-conf">Confirm new password</label><input id="pw-conf" name="confirm_password" type="password" autocomplete="new-password" required><div class="cf-error" data-error-for="confirm_password"></div></div></div>' +
          '<p class="cuatro-muted"><small>Changing your password signs you out of every session. You will sign in again with the new password.</small></p>' +
          '<div class="cf-status" role="status" aria-live="polite"></div><button type="submit" class="ostech-btn cuatro-btn-sm"><span>Change password</span></button></form>';
      },
      mount: function (el) {
        bind($('#em-pw-form', el), function (v) { return api('POST', '/api/employer/change-password', v); }, function (r) {
          CT.toast(r.message); setTimeout(function () { location.href = LOGIN; }, 1400);
        });
      }
    }
  ];
  window.CTEmployerDashboard = {
    widgets: WIDGETS,
    register: function (w) { WIDGETS.push(w); }
  };

  CT.on('employer-dashboard', function () {
    var app = $('#app');
    api('GET', '/api/employer/me').then(function (me) {
      app.innerHTML = '<div class="cx-em-top"><div><h2>Welcome, ' + e(me.recruiter.name) + '</h2><p>' + e(me.company.name) + ' &middot; Employer Portal</p></div>' +
        '<div class="cx-em-actions" style="margin:0"><span>' + CT.badge(me.account.status) + '</span><button type="button" class="ostech-btn ostech-btn--secondary cuatro-btn-sm" id="em-logout"><span>Log out</span></button></div></div>' +
        '<div class="cx-em-grid" id="em-grid"></div>';
      var grid = $('#em-grid');
      WIDGETS.slice().sort(function (a, b) { return (a.order || 100) - (b.order || 100); }).forEach(function (w) {
        var el = document.createElement('section');
        el.className = 'cuatro-box cx-em-widget' + (w.wide ? ' cx-em-widget--wide' : '');
        el.id = 'widget-' + w.id; el.setAttribute('aria-labelledby', 'wt-' + w.id);
        el.innerHTML = '<h3 id="wt-' + e(w.id) + '">' + e(w.title) + '</h3>' + w.render(me);
        grid.appendChild(el);
        if (w.mount) w.mount(el, me);
      });
      var more = document.createElement('section');
      more.className = 'cuatro-box cx-em-widget cx-em-widget--wide'; more.id = 'widget-more';
      more.innerHTML = '<div class="cx-em-empty"><strong>More tools will appear here</strong>New employer features will be added to this dashboard as they become available.</div>';
      grid.appendChild(more);
      $('#em-logout').addEventListener('click', logout);
      keepAlive(me.session.idle_minutes);
    }).catch(function (err) {
      if (err.status === 401) { location.href = LOGIN + '?ended=1'; return; }
      app.innerHTML = '<div class="cuatro-notice cuatro-notice--err">' + e(err.message) + '</div>';
    });
  });

  /* Heartbeat: tells the server the person is still working (only when there was real activity). When the idle limit passes
     with no activity the page signs out, matching what the server enforces anyway. */
  function keepAlive(idleMinutes) {
    var idleMs = idleMinutes * 60000; var last = Date.now(); var beatAt = Date.now(); var dirty = false;
    ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'].forEach(function (n) {
      window.addEventListener(n, function () { last = Date.now(); dirty = true; }, { passive: true });
    });
    setInterval(function () {
      var now = Date.now();
      if (now - last >= idleMs) { logout(); return; }
      if (dirty && now - beatAt >= 4 * 60000) {
        dirty = false; beatAt = now;
        api('POST', '/api/employer/heartbeat', {}).catch(function (err) { if (err.status === 401) location.href = LOGIN + '?ended=1'; });
      }
    }, 15000);
  }
})();
