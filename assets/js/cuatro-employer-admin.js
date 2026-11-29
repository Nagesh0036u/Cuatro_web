/* Admin Portal: employer registrations, approval, manual payment status and employer accounts. */
(function () {
  'use strict';
  var CT = window.CT;
  var e = CT.esc;
  var P = '/admin-portal';
  var API = '/api/admin/employers';
  var title = function (t, lead) { return '<h2 class="cuatro-app__title">' + t + '</h2>' + (lead ? '<p class="cuatro-app__lead">' + lead + '</p>' : ''); };
  var debounce = function (fn, ms) { var t; return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms || 300); }; };
  var money = function (p) { return p.amount === null || p.amount === undefined ? '-' : e(p.currency) + ' ' + Number(p.amount).toLocaleString('en-IN'); };

  /* ------------------------------------------------------------------ queue and accounts */
  CT.on('admin-employers', function () {
    CT.portalView(function (app) {
      var q = CT.qs();
      var state = { tab: ['pending', 'approved', 'rejected', 'accounts'].indexOf(q.get('tab')) >= 0 ? q.get('tab') : 'pending', q: q.get('q') || '', status: '' };
      var LABELS = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', accounts: 'Accounts' };
      app.innerHTML = title('Employers', 'Review employer registrations, record payments and manage employer accounts.') +
        '<div class="cx-em-tabs" role="tablist" aria-label="Employer lists" id="em-tabs"></div>' +
        '<form class="cx-em-toolbar" id="em-filters" role="search"><input type="search" name="q" placeholder="Search company, email, recruiter or reference" aria-label="Search" value="' + e(state.q) + '">' +
        '<select name="status" aria-label="Filter by status"></select></form><div class="cuatro-box" id="em-list" aria-live="polite"><p class="cuatro-muted">Loading...</p></div>';
      var form = document.getElementById('em-filters');
      var drawTabs = function (counts) {
        document.getElementById('em-tabs').innerHTML = Object.keys(LABELS).map(function (k) {
          return '<button type="button" role="tab" data-tab="' + k + '" aria-selected="' + (state.tab === k) + '">' + LABELS[k] + '<b>' + (counts ? counts[k] : '') + '</b></button>';
        }).join('');
      };
      var drawFilter = function () {
        var opts = state.tab === 'accounts' ? [['', 'All account statuses'], ['Pending Activation', 'Pending activation'], ['Active', 'Active'], ['Suspended', 'Suspended']]
          : [['', 'All payment statuses'], ['Pending', 'Payment pending'], ['Paid', 'Payment paid'], ['Failed', 'Payment failed']];
        form.status.innerHTML = opts.map(function (o) { return '<option value="' + e(o[0]) + '"' + (state.status === o[0] ? ' selected' : '') + '>' + e(o[1]) + '</option>'; }).join('');
      };
      var load = function () {
        var list = document.getElementById('em-list');
        var p = new URLSearchParams({ tab: state.tab }); if (state.q) p.set('q', state.q); if (state.status) p.set('status', state.status);
        return CT.api('GET', API + '?' + p.toString()).then(function (d) {
          drawTabs(d.counts);
          if (!d.items.length) { list.innerHTML = '<div class="cuatro-empty">' + (state.q || state.status ? 'Nothing matches this search.' : 'No ' + LABELS[state.tab].toLowerCase() + ' employers yet.') + '</div>'; return; }
          var rows;
          if (state.tab === 'accounts') {
            rows = '<thead><tr><th>Company</th><th>Sign-in email</th><th>Account</th><th>Payment</th><th>Signed in</th><th>Last login</th></tr></thead><tbody>' + d.items.map(function (x) {
              return '<tr><td><a href="' + P + '/employer-detail?id=' + x.id + '">' + e(x.company_name) + '</a><br><small class="cuatro-muted">' + e(x.reference) + '</small></td><td>' + e(x.work_email) + (x.password_set ? '' : '<br><small class="cuatro-muted">Invitation not accepted</small>') + (x.phone_verified ? '<br><span class="cx-em-vbadge">Mobile verified</span>' : '') + '</td>' +
                '<td>' + CT.badge(x.account_status) + '</td><td>' + CT.badge(x.payment_status) + '</td><td>' + (x.signed_in ? 'Yes' : 'No') + '</td><td>' + (x.last_login_at ? CT.fmtDate(x.last_login_at, true) : '-') + '</td></tr>';
            }).join('');
          } else {
            rows = '<thead><tr><th>Company</th><th>Recruiter</th><th>Industry / city</th><th>Registered</th><th>Payment</th><th>' + (state.tab === 'pending' ? 'Account' : 'Account') + '</th></tr></thead><tbody>' + d.items.map(function (x) {
              return '<tr><td><a href="' + P + '/employer-detail?id=' + x.id + '">' + e(x.company_name) + '</a><br><small class="cuatro-muted">' + e(x.reference) + '</small></td>' +
                '<td>' + e(x.recruiter_name) + '<br><small class="cuatro-muted">' + e(x.work_email) + '</small>' + (x.domain_mismatch ? '<span class="cx-em-flag" title="Email domain differs from the website domain">Domain differs</span>' : '') + (x.phone_verified ? '<br><span class="cx-em-vbadge">Mobile verified</span>' : '') + '</td>' +
                '<td>' + e(x.industry) + '<br><small class="cuatro-muted">' + e(x.city) + '</small></td><td>' + CT.fmtDate(x.created_at, true) + '</td><td>' + CT.badge(x.payment_status) + '</td><td>' + (x.account_status ? CT.badge(x.account_status) : '<span class="cuatro-muted">-</span>') + '</td></tr>';
            }).join('');
          }
          list.innerHTML = '<div class="cuatro-table-wrap"><table class="cuatro-table">' + rows + '</tbody></table></div>';
        });
      };
      drawTabs(null); drawFilter();
      document.getElementById('em-tabs').addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-tab]'); if (!b) return;
        state.tab = b.getAttribute('data-tab'); state.status = ''; drawFilter();
        history.replaceState(null, '', P + '/employers?tab=' + state.tab);
        load().catch(function (err) { CT.toast(err.message, true); });
      });
      var apply = function () { state.q = form.q.value.trim(); state.status = form.status.value; load().catch(function (err) { CT.toast(err.message, true); }); };
      form.addEventListener('input', debounce(apply)); form.addEventListener('change', apply); form.addEventListener('submit', function (ev) { ev.preventDefault(); apply(); });
      return load();
    });
  });

  /* ------------------------------------------------------------------ one registration / account */
  CT.on('admin-employer-detail', function () {
    CT.portalView(function (app) {
      var id = Number(CT.qs().get('id'));
      if (!id) { app.innerHTML = '<div class="cuatro-notice cuatro-notice--err">No employer selected. <a class="cx-link" href="' + P + '/employers">Back to the list</a></div>'; return; }
      var base = API + '/' + id;
      var draw = function () {
        return CT.api('GET', base).then(function (d) {
          var r = d.registration, pay = d.payment, acc = d.account, ses = d.session;
          var paid = pay.status === 'Paid';
          var info = '<dl class="cuatro-kv"><dt>Company</dt><dd>' + e(r.company_name) + '</dd><dt>Website</dt><dd><a class="cx-link" href="' + e(r.website) + '" target="_blank" rel="noopener noreferrer">' + e(r.website) + '</a></dd>' +
            '<dt>Industry</dt><dd>' + e(r.industry) + '</dd><dt>Company size</dt><dd>' + e(r.company_size) + '</dd><dt>Headquarters</dt><dd>' + e(r.city) + '</dd>' +
            '<dt>Recruiter</dt><dd>' + e(r.recruiter_name) + ' (' + e(r.designation) + ')</dd><dt>Work email</dt><dd>' + e(r.work_email) + (r.domain_mismatch ? '<span class="cx-em-flag">Domain differs from website</span>' : '') + '</dd>' +
            '<dt>Phone</dt><dd>' + e(r.phone) + '</dd><dt>Mobile verification</dt><dd id="em-phone-ver">' + (r.phone_verified
              ? '<span class="cx-em-vbadge" title="Verified with an SMS code">Mobile verified</span> ' + CT.fmtDate(r.phone_verified_at, true) + '<br><small class="cuatro-muted">Code was sent to ' + e(r.phone_masked) + '</small>'
              : 'Not verified <small class="cuatro-muted">(registered before phone verification existed)</small>' + (r.phone_masked ? '<br><small class="cuatro-muted">' + e(r.phone_masked) + '</small>' : '')) + '</dd><dt>Registered</dt><dd>' + CT.fmtDate(r.created_at, true) + '</dd>' +
            (r.decided_at ? '<dt>' + (r.status === 'Rejected' ? 'Rejected' : 'Approved') + ' on</dt><dd>' + CT.fmtDate(r.decided_at, true) + '</dd>' : '') +
            (r.rejection_reason ? '<dt>Rejection reason</dt><dd>' + e(r.rejection_reason) + '</dd>' : '') + '</dl>' +
            (r.status === 'Approved' ? '<p><a class="ostech-btn ostech-btn--secondary cuatro-btn-sm" href="/admin-portal/company-edit?from_employer=' + r.id + '"><span>Create company profile</span></a></p><p class="cuatro-muted">Opens the company form filled in from this registration, so the company can appear on the Companies pages.</p>' : '');

          var decide = '';
          if (r.status === 'Pending') {
            decide = '<div class="cx-em-actions"><button class="ostech-btn cuatro-btn-sm" data-act="approve"><span>Approve</span></button><button class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-open="reject-panel"><span>Reject...</span></button></div>' +
              '<form class="cx-em-panel cuatro-form" id="reject-panel" hidden novalidate><h4>Reject this registration</h4><div class="cf-group"><label for="rj-reason">Reason (emailed to the employer)</label><textarea id="rj-reason" name="reason" maxlength="500" style="height:90px"></textarea><div class="cf-error" data-error-for="reason"></div></div><div class="cf-status"></div><button class="ostech-btn cuatro-btn-sm" type="submit"><span>Reject and email</span></button></form>';
          } else if (r.status === 'Rejected') {
            decide = '<div class="cx-em-actions"><button class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-act="reopen"><span>Reopen as Pending</span></button></div>';
          }

          var payBox = '<div class="cuatro-box"><div class="cuatro-box__head"><h3>Payment</h3>' + CT.badge(pay.status) + '</div>' +
            '<p class="cuatro-muted">Recorded by hand. Amount: <strong>' + money(pay) + '</strong>' + (pay.reference ? ' &middot; Ref ' + e(pay.reference) : '') + (pay.updated_by ? ' &middot; updated by ' + e(pay.updated_by) + ' on ' + CT.fmtDate(pay.updated_at, true) : '') + '</p>' +
            '<form class="cuatro-form" id="pay-form" novalidate><div class="cx-em-row2"><div class="cf-group"><label for="pay-status">Status</label><select id="pay-status" name="status">' + ['Pending', 'Paid', 'Failed'].map(function (s) { return '<option' + (s === pay.status ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select><div class="cf-error" data-error-for="status"></div></div>' +
            '<div class="cf-group"><label for="pay-amount">Amount (optional)</label><input id="pay-amount" name="amount" type="number" min="0" step="0.01" value="' + (pay.amount === null ? '' : e(pay.amount)) + '"><div class="cf-error" data-error-for="amount"></div></div>' +
            '<div class="cf-group"><label for="pay-currency">Currency</label><input id="pay-currency" type="text" name="currency" maxlength="3" value="' + e(pay.currency) + '"><div class="cf-error" data-error-for="currency"></div></div>' +
            '<div class="cf-group"><label for="pay-ref">Reference (optional)</label><input id="pay-ref" type="text" name="reference" maxlength="120" value="' + e(pay.reference || '') + '"><div class="cf-error" data-error-for="reference"></div></div></div>' +
            '<div class="cf-group"><label for="pay-note">Note (optional)</label><input id="pay-note" type="text" name="note" maxlength="500"><div class="cf-error" data-error-for="note"></div></div><div class="cf-status"></div><button class="ostech-btn cuatro-btn-sm" type="submit"><span>Save payment status</span></button></form>' +
            (d.payment_history.length ? '<h4 style="margin:22px 0 10px">Payment history</h4><div class="cuatro-table-wrap"><table class="cuatro-table"><thead><tr><th>When</th><th>Change</th><th>Amount</th><th>By</th></tr></thead><tbody>' + d.payment_history.map(function (h) {
              return '<tr><td>' + CT.fmtDate(h.created_at, true) + '</td><td>' + e(h.from_status || '-') + ' &rarr; ' + e(h.to_status) + (h.reference ? '<br><small class="cuatro-muted">Ref ' + e(h.reference) + '</small>' : '') + (h.note ? '<br><small class="cuatro-muted">' + e(h.note) + '</small>' : '') + '</td><td>' + (h.amount === null ? '-' : e(h.currency) + ' ' + Number(h.amount).toLocaleString('en-IN')) + '</td><td>' + e(h.admin_name || '') + '</td></tr>';
            }).join('') + '</tbody></table></div>' : '') + '</div>';

          var accBox;
          if (!acc) {
            accBox = '<div class="cuatro-box"><h3>Employer account</h3>' + (r.status === 'Approved'
              ? '<p class="cuatro-muted">No account yet. Creating it emails a secure one-time link (valid ' + d.policy.invite_hours + ' hours) so the employer chooses their own password. You never see or set the password.' + (paid ? '' : ' Payment is not Paid yet, so the account will stay inactive until it is.') + '</p><div class="cx-em-actions"><button class="ostech-btn cuatro-btn-sm" data-act="create-account"><span>Create account and send invitation</span></button></div>'
              : '<p class="cuatro-muted">An account can only be created after the registration is approved.</p>') + '</div>';
          } else {
            var link = d.last_link;
            accBox = '<div class="cuatro-box"><div class="cuatro-box__head"><h3>Employer account</h3>' + CT.badge(acc.status) + '</div><dl class="cuatro-kv">' +
              '<dt>Sign-in email</dt><dd>' + e(acc.email) + '</dd><dt>Password</dt><dd>' + (acc.password_set ? 'Chosen by the employer' : 'Not set yet (invitation pending)') + '</dd>' +
              '<dt>Created</dt><dd>' + CT.fmtDate(acc.created_at, true) + '</dd><dt>Activated</dt><dd>' + (acc.activated_at ? CT.fmtDate(acc.activated_at, true) : '-') + (acc.activation_override ? ' <span class="cx-em-flag">Payment override</span>' : '') + '</dd>' +
              (acc.override_note ? '<dt>Override note</dt><dd>' + e(acc.override_note) + '</dd>' : '') +
              (acc.status === 'Suspended' ? '<dt>Suspended</dt><dd>' + (acc.suspended_at ? CT.fmtDate(acc.suspended_at, true) : '') + (acc.suspension_reason ? ' &middot; ' + e(acc.suspension_reason) : '') + '</dd>' : '') +
              '<dt>Last login</dt><dd>' + (acc.last_login_at ? CT.fmtDate(acc.last_login_at, true) : 'Never') + '</dd>' +
              '<dt>Last emailed link</dt><dd>' + (link ? (link.kind === 'invite' ? 'Invitation' : 'Reset link') + ' sent ' + CT.fmtDate(link.sent_at, true) + ' &middot; ' + (link.used ? 'used or replaced' : link.expired ? 'expired' : 'valid until ' + CT.fmtDate(link.expires_at, true)) : 'None') + '</dd>' +
              '<dt>Active session</dt><dd>' + (ses ? e(ses.device) + '<br><small class="cuatro-muted">Signed in ' + CT.fmtDate(ses.signed_in_at, true) + ' &middot; last seen ' + CT.fmtDate(ses.last_seen, true) + ' &middot; IP ' + e(ses.ip || '-') + '<br>Ends by ' + CT.fmtDate(ses.expires_at, true) + ' or after ' + e(ses.idle_minutes) + ' idle minutes</small>' : 'Not signed in') + '</dd></dl>' +
              '<div class="cx-em-actions">' +
              (acc.status !== 'Active' ? '<button class="ostech-btn cuatro-btn-sm" data-open="activate-panel"><span>Activate...</span></button>' : '') +
              (acc.status !== 'Suspended' ? '<button class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-open="suspend-panel"><span>Suspend...</span></button>' : '') +
              (!acc.password_set && acc.status !== 'Suspended' ? '<button class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-act="resend-invite"><span>Resend invitation</span></button>' : '') +
              (acc.status !== 'Suspended' ? '<button class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-act="reset-link"><span>Send password reset link</span></button>' : '') +
              (ses ? '<button class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-act="force-logout"><span>Force logout</span></button>' : '') + '</div>' +
              '<form class="cx-em-panel cuatro-form" id="activate-panel" hidden novalidate><h4>Activate account</h4>' + (paid
                ? '<p class="cuatro-muted">Payment is Paid, so the account can be activated.</p>'
                : '<div class="cuatro-notice cuatro-notice--err">Payment is <strong>' + e(pay.status) + '</strong>. Activation normally needs a Paid payment. You can override this with a written reason; it is logged.</div><label class="cx-em-confirm"><input type="checkbox" name="override"> <span>I confirm I am activating this account without a Paid payment.</span></label><div class="cf-group"><label for="ov-note">Mandatory note</label><input id="ov-note" type="text" name="note" maxlength="500"><div class="cf-error" data-error-for="note"></div></div>') +
              '<div class="cf-status"></div><button class="ostech-btn cuatro-btn-sm" type="submit"><span>Activate account</span></button></form>' +
              '<form class="cx-em-panel cuatro-form" id="suspend-panel" hidden novalidate><h4>Suspend account</h4><p class="cuatro-muted">The employer is signed out immediately and cannot sign in until the account is activated again.</p><div class="cf-group"><label for="sp-reason">Reason</label><input id="sp-reason" type="text" name="reason" maxlength="300"><div class="cf-error" data-error-for="reason"></div></div><div class="cf-status"></div><button class="ostech-btn cuatro-btn-sm" type="submit"><span>Suspend account</span></button></form></div>';
          }

          var hist = '<div class="cuatro-box"><h3>Approval and account history</h3><ul class="cx-em-timeline">' + d.history.map(function (h) {
            return '<li><strong>' + e(h.action) + '</strong>' + (h.from_status || h.to_status ? ' <span class="cuatro-muted">(' + e(h.from_status || '-') + ' &rarr; ' + e(h.to_status || '-') + ')</span>' : '') + '<time>' + CT.fmtDate(h.created_at, true) + ' &middot; ' + e(h.admin_name || 'Employer / system') + '</time>' + (h.note ? '<p>' + e(h.note) + '</p>' : '') + '</li>';
          }).join('') + '</ul></div>';

          app.innerHTML = title(e(r.company_name), e(r.reference) + ' &middot; <a class="cx-link" href="' + P + '/employers?tab=' + (acc ? 'accounts' : r.status.toLowerCase()) + '">Back to the list</a>') +
            '<div class="row gutter-y-30"><div class="col-xl-6"><div class="cuatro-box"><div class="cuatro-box__head"><h3>Registration</h3>' + CT.badge(r.status) + '</div>' + info + decide + '</div>' + accBox + '</div><div class="col-xl-6">' + payBox + hist + '</div></div>';
          wire(d);
        });
      };
      var done = function (msg) { return function () { CT.toast(msg); return draw(); }; };
      var run = function (btn, fn, msg) {
        btn.disabled = true;
        return fn().then(done(msg)).catch(function (err) { CT.toast(err.message, true); btn.disabled = false; });
      };
      function wire(d) {
        var pay = d.payment;
        Array.prototype.forEach.call(app.querySelectorAll('[data-open]'), function (b) {
          b.addEventListener('click', function () {
            var p = document.getElementById(b.getAttribute('data-open')); p.hidden = !p.hidden;
            if (!p.hidden) { var f = p.querySelector('input:not([type=checkbox]),textarea'); if (f) f.focus(); }
          });
        });
        var acts = {
          approve: function () { return CT.api('POST', base + '/approve', {}); },
          reopen: function () { return CT.api('POST', base + '/reopen', {}); },
          'create-account': function () { return CT.api('POST', base + '/account', {}).then(function (r) { if (!r.emailed) CT.toast('Account created, but the email could not be sent. Use Resend invitation.', true); return r; }); },
          'resend-invite': function () { return CT.api('POST', base + '/account/resend-invite', {}); },
          'reset-link': function () { return CT.api('POST', base + '/account/reset-link', {}); },
          'force-logout': function () { return CT.api('POST', base + '/account/force-logout', {}); }
        };
        var msgs = { approve: 'Registration approved and employer emailed', reopen: 'Registration reopened', 'create-account': 'Account created and invitation sent', 'resend-invite': 'Invitation sent again', 'reset-link': 'Password reset link emailed to the employer', 'force-logout': 'Employer signed out' };
        Array.prototype.forEach.call(app.querySelectorAll('[data-act]'), function (b) {
          b.addEventListener('click', function () { var k = b.getAttribute('data-act'); run(b, acts[k], msgs[k]); });
        });
        var reject = document.getElementById('reject-panel');
        if (reject) CT.bindForm(reject, function (v) { return CT.api('POST', base + '/reject', { reason: v.reason }); }, done('Registration rejected and employer emailed'));
        var activate = document.getElementById('activate-panel');
        if (activate) CT.bindForm(activate, function (v) { return CT.api('POST', base + '/account/activate', { override: !!v.override, note: v.note }); }, done('Account activated'));
        var suspend = document.getElementById('suspend-panel');
        if (suspend) CT.bindForm(suspend, function (v) { return CT.api('POST', base + '/account/suspend', { reason: v.reason }); }, done('Account suspended'));
        CT.bindForm(document.getElementById('pay-form'), function (v) {
          return CT.api('PUT', base + '/payment', { status: v.status, amount: v.amount, currency: v.currency, reference: v.reference, note: v.note });
        }, function (r) { CT.toast(r.account_activated ? 'Payment saved. The account is now Active.' : 'Payment status saved'); return draw(); });
        void pay;
      }
      return draw();
    });
  });
})();
