/* Employer Portal: registration, sign-in, password links and the dashboard shell.
 * Access is decided by the server (cookie cx_emp, validated on every request); nothing here is trusted for security. */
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
    bind(form, function (v) {
      if (!v.consent) { var er = new Error('Please correct the highlighted fields.'); er.fields = { consent: 'Please confirm that you agree before submitting.' }; throw er; }
      return api('POST', '/api/employer/register', v);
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
    bind($('#em-login-form'), function (v) {
      box.hidden = true;
      return api('POST', '/api/employer/login', { email: v.email, password: v.password }).catch(function (err) {
        if (err.status === 409) {
          var when = err.data && err.data.lastActive ? ' Last activity on that device: ' + CT.fmtDate(err.data.lastActive, true) + '.' : '';
          box.textContent = err.message + when; box.hidden = false;
          err.message = 'Sign-in refused: this account is active on another device.';
        }
        throw err;
      });
    }, function (r) { location.href = r.redirect || '/employer-portal/dashboard'; });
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
