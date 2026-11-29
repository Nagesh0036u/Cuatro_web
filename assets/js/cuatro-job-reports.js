/* Job reports: a "Report this job" form on the job details page and the admin review screen. */
(function () {
  'use strict';
  var CT = window.CT;
  var e = CT.esc;

  /* ------------------------------------------------------------ public: report button on a job page */
  function addReportButton(box, jobId) {
    var actions = box.querySelector('.cx-detail-actions');
    if (!actions || box.querySelector('.cx-report')) return;
    var wrap = document.createElement('div');
    wrap.className = 'cx-report';
    wrap.innerHTML = '<button type="button" class="cx-report__open">Report this job</button>' +
      '<form class="cuatro-form cx-report__form" hidden novalidate aria-label="Report this job"><h4>Report this job</h4>' +
      '<p class="cuatro-muted">Tell us what is wrong. Our team reviews every report.</p>' +
      '<div class="cf-group"><label for="rp-reason">Reason <span class="cf-req" aria-hidden="true">*</span></label><select id="rp-reason" name="reason"><option value="">Select a reason</option></select><div class="cf-error" data-error-for="reason"></div></div>' +
      '<div class="cf-group"><label for="rp-details">Details (optional)</label><textarea id="rp-details" name="details" maxlength="1000" rows="3"></textarea><div class="cf-error" data-error-for="details"></div></div>' +
      '<div class="cf-group rp-email"><label for="rp-email">Your email (optional, only if you want a reply)</label><input id="rp-email" name="email" type="email" autocomplete="email"><div class="cf-error" data-error-for="email"></div></div>' +
      '<div class="cf-status" role="status" aria-live="polite"></div>' +
      '<div class="cuatro-inline"><button type="submit" class="ostech-btn cuatro-btn-sm">Send report</button><button type="button" class="cuatro-btn-link cx-report__cancel">Cancel</button></div></form>';
    actions.parentNode.insertBefore(wrap, actions.nextSibling);
    var form = wrap.querySelector('form'); var open = wrap.querySelector('.cx-report__open');
    CT.api('GET', '/api/job-report-reasons').then(function (r) {
      var sel = form.elements.reason; r.reasons.forEach(function (x) { var o = document.createElement('option'); o.value = x; o.textContent = x; sel.appendChild(o); });
    });
    CT.session().then(function (s) { if (s.user) wrap.querySelector('.rp-email').hidden = true; });
    open.addEventListener('click', function () { form.hidden = !form.hidden; if (!form.hidden) form.elements.reason.focus(); });
    wrap.querySelector('.cx-report__cancel').addEventListener('click', function () { form.hidden = true; open.focus(); });
    CT.bindForm(form, function (v) { return CT.api('POST', '/api/jobs/' + jobId + '/report', v); }, function (res, f) {
      var st = f.querySelector('.cf-status'); st.textContent = res.message; st.className = 'cf-status ok';
      f.querySelectorAll('input,select,textarea,button[type=submit]').forEach(function (x) { x.disabled = true; });
      CT.toast('Report sent');
    });
  }
  CT.on('job-details', function () {
    var box = document.getElementById('job-detail');
    var id = parseInt(CT.qs().get('id'), 10);
    if (!box || !id) return;
    var obs = new MutationObserver(function () { addReportButton(box, id); });
    obs.observe(box, { childList: true, subtree: true });
  });

  /* ------------------------------------------------------------ admin: review reports */
  CT.on('admin-job-reports', function () {
    CT.portalView(async function (app) {
      var P = '/admin-portal';
      app.innerHTML = '<h2 class="cuatro-app__title">Reported Jobs</h2><p class="cuatro-app__lead">Reports sent by visitors and Job Seekers. Review them, dismiss the ones that are wrong, or unpublish a job.</p>' +
        '<div class="cuatro-stats" id="rp-counts"></div>' +
        '<form class="cuatro-toolbar" id="rp-filters"><input type="search" name="q" placeholder="Search job, company or reason" aria-label="Search"><select name="status" aria-label="Status"><option value="">All reports</option><option value="open">Open</option><option value="reviewed">Reviewed</option><option value="dismissed">Dismissed</option></select></form>' +
        '<div class="cuatro-box" id="rp-list"></div>';
      var form = document.getElementById('rp-filters'); var t;
      var load = async function () {
        var p = new URLSearchParams(); if (form.q.value) p.set('q', form.q.value); if (form.status.value) p.set('status', form.status.value);
        var res = await CT.api('GET', '/api/admin/job-reports?' + p.toString());
        document.getElementById('rp-counts').innerHTML = ['open', 'reviewed', 'dismissed'].map(function (k) { return '<div class="cuatro-stat"><strong>' + res.counts[k] + '</strong><span>' + k.charAt(0).toUpperCase() + k.slice(1) + '</span></div>'; }).join('');
        var list = document.getElementById('rp-list');
        list.innerHTML = res.reports.length ? '<div class="cuatro-table-wrap"><table class="cuatro-table"><thead><tr><th>Job</th><th>Reason</th><th>Reported by</th><th>Date</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
          res.reports.map(function (r) {
            return '<tr><td><a href="' + P + '/job-edit?id=' + r.job_id + '">' + e(r.job_title) + '</a><br><small class="cuatro-muted">' + e(r.company) + ' &middot; job is ' + e(r.job_status) + (r.reports_for_job > 1 ? ' &middot; ' + r.reports_for_job + ' reports' : '') + '</small></td>' +
              '<td><strong>' + e(r.reason) + '</strong>' + (r.details ? '<br><small class="cuatro-muted">' + e(r.details) + '</small>' : '') + (r.admin_note ? '<br><small>Note: ' + e(r.admin_note) + '</small>' : '') + '</td>' +
              '<td>' + e(r.reporter) + '</td><td>' + CT.fmtDate(r.created_at, true) + '</td><td>' + CT.badge(r.status) + '</td>' +
              '<td><div class="cuatro-inline">' + (r.status !== 'reviewed' ? '<button class="cuatro-btn-link" data-s="reviewed" data-id="' + r.id + '">Mark reviewed</button>' : '') +
              (r.status !== 'dismissed' ? '<button class="cuatro-btn-link" data-s="dismissed" data-id="' + r.id + '">Dismiss</button>' : '') +
              (r.status !== 'open' ? '<button class="cuatro-btn-link" data-s="open" data-id="' + r.id + '">Reopen</button>' : '') +
              (r.job_status === 'published' ? '<button class="cuatro-btn-link" data-unpub="' + r.job_id + '">Unpublish job</button>' : '') + '</div></td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="cuatro-empty">No reports found.</div>';
        list.querySelectorAll('[data-s]').forEach(function (b) {
          b.addEventListener('click', async function () {
            var note = b.getAttribute('data-s') === 'open' ? '' : (prompt('Add a short note (optional):') || '');
            try { await CT.api('POST', '/api/admin/job-reports/' + b.getAttribute('data-id') + '/status', { status: b.getAttribute('data-s'), note: note }); CT.toast('Report updated'); load(); } catch (err) { CT.toast(err.message, true); }
          });
        });
        list.querySelectorAll('[data-unpub]').forEach(function (b) {
          b.addEventListener('click', async function () {
            if (!confirm('Unpublish this job so it no longer appears on the site?')) return;
            try { await CT.api('POST', '/api/admin/jobs/' + b.getAttribute('data-unpub') + '/status', { action: 'unpublish' }); CT.toast('Job unpublished'); load(); } catch (err) { CT.toast(err.message, true); }
          });
        });
      };
      form.addEventListener('input', function () { clearTimeout(t); t = setTimeout(load, 300); });
      form.addEventListener('change', load); form.addEventListener('submit', function (ev) { ev.preventDefault(); load(); });
      await load();
    });
  });
})();
