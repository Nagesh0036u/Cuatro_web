/* Careers at Cuatro: public job listing, filters and job details. */
(function () {
  'use strict';
  var CT = window.CT;
  var PAGE_SIZE = 9;

  function initials(name) { return String(name || '?').split(/\s+/).slice(0, 2).map(function (w) { return w.charAt(0); }).join('').toUpperCase(); }

  function jobCard(j) {
    var applyHref = '/student-portal/apply?job=' + j.id;
    var skills = (j.skills || []).slice(0, 4);
    return '<div class="col-md-6 col-xl-4"><article class="cuatro-job">' +
      '<div class="cx-job-top"><span class="cx-logo" aria-hidden="true">' + CT.esc(initials(j.company)) + '</span>' +
      '<div class="cx-job-top__text"><p class="cuatro-job__cat">' + CT.esc(j.category) + '</p><p class="cx-job-company">' + CT.esc(j.company) + '</p></div>' + CT.saveBtn(j.id) + '</div>' +
      (j.is_demo ? '<span class="cuatro-badge cuatro-badge--demo">Demonstration listing</span>' : '') +
      '<h3 class="cuatro-job__title"><a href="job-details.html?id=' + j.id + '">' + CT.esc(j.title) + '</a></h3>' +
      '<ul class="cuatro-job__meta">' +
      '<li><i class="fas fa-map-marker-alt" aria-hidden="true"></i> ' + CT.esc(j.location) + '</li>' +
      '<li><i class="fas fa-briefcase" aria-hidden="true"></i> ' + CT.esc(j.employment_type) + ' &middot; ' + CT.esc(j.work_mode) + '</li>' +
      '<li><i class="fas fa-layer-group" aria-hidden="true"></i> ' + CT.esc(j.experience_level || 'Not specified') + '</li>' +
      (j.salary ? '<li><i class="fas fa-rupee-sign" aria-hidden="true"></i> ' + CT.esc(j.salary) + '</li>' : '') +
      '<li><i class="far fa-calendar-alt" aria-hidden="true"></i> Posted ' + CT.fmtDate(j.posted_at) + (j.deadline ? ' &middot; Apply by ' + CT.fmtDate(j.deadline) : '') + '</li>' +
      '</ul>' +
      (skills.length ? CT.skillTags(skills) : '') +
      '<p class="cuatro-job__text">' + CT.esc(j.short_description) + '</p>' +
      '<div class="cuatro-job__actions">' +
      '<a class="ostech-btn ostech-btn--secondary" href="job-details.html?id=' + j.id + '">View Details</a>' +
      (j.accepting ? '<a class="ostech-btn" href="' + applyHref + '">Apply Now</a>' : '<span class="cuatro-badge cuatro-badge--closed">Applications closed</span>') +
      '</div></article></div>';
  }

  CT.on('careers', function () {
    var form = document.getElementById('job-filter');
    var list = document.getElementById('job-list');
    var count = document.getElementById('job-count');
    var pager = document.getElementById('job-pagination');
    var chips = document.getElementById('category-chips');
    var active = document.getElementById('active-filters');
    var panel = document.getElementById('filter-panel');
    var toggle = document.getElementById('filter-toggle');
    var textFields = ['title', 'keyword', 'skills', 'salaryMin', 'salaryMax', 'postedWithin'];
    var groups = ['location', 'type', 'mode', 'exp', 'category'];
    var EXP = [['entry', 'Entry Level'], ['experienced', 'Experienced']];
    var state = { page: 1, sets: { location: new Set(), type: new Set(), mode: new Set(), exp: new Set(), category: new Set() } };
    var meta = null; var catName = {};
    var timer = null;

    function params() {
      var p = new URLSearchParams();
      textFields.forEach(function (f) { var v = form.elements[f].value.trim(); if (v) p.set(f, v); });
      groups.forEach(function (g) { if (state.sets[g].size) p.set(g, Array.from(state.sets[g]).join(',')); });
      return p;
    }

    function readUrl() {
      var q = CT.qs();
      textFields.forEach(function (f) { if (q.get(f)) form.elements[f].value = q.get(f); });
      groups.forEach(function (g) { (q.get(g) || '').split(',').filter(Boolean).forEach(function (v) { state.sets[g].add(v); }); });
      state.page = parseInt(q.get('page'), 10) || 1;
    }

    function box(group, value, label) {
      var id = 'f-' + group + '-' + CT.slug(value);
      return '<label class="cx-check2" for="' + id + '"><input type="checkbox" id="' + id + '" data-group="' + group + '" value="' + CT.esc(value) + '"' + (state.sets[group].has(String(value)) ? ' checked' : '') + '><span>' + CT.esc(label || value) + '</span></label>';
    }

    function syncUi() {
      Array.prototype.forEach.call(form.querySelectorAll('input[data-group]'), function (i) { i.checked = state.sets[i.getAttribute('data-group')].has(i.value); });
      Array.prototype.forEach.call(chips.querySelectorAll('.cuatro-chip'), function (c) {
        var id = c.getAttribute('data-id') || '';
        c.classList.toggle('active', id ? state.sets.category.has(id) : state.sets.category.size === 0);
      });
    }

    function activeList() {
      var out = [];
      textFields.forEach(function (f) {
        var v = form.elements[f].value.trim(); if (!v) return;
        var label = { title: 'Title', keyword: 'Keyword', skills: 'Skills', salaryMin: 'Min salary', salaryMax: 'Max salary', postedWithin: 'Posted within' }[f];
        var shown = v;
        if (f === 'salaryMin' || f === 'salaryMax') shown = '\u20B9' + (Number(v) / 100000) + ' LPA';
        if (f === 'postedWithin') shown = v + (v === '1' ? ' day' : ' days');
        out.push({ key: f, value: '', text: label + ': ' + shown });
      });
      groups.forEach(function (g) {
        state.sets[g].forEach(function (v) {
          var text = g === 'category' ? (catName[v] || v) : g === 'exp' ? (EXP.filter(function (e) { return e[0] === v; })[0] || [0, v])[1] : v;
          out.push({ key: g, value: v, text: text });
        });
      });
      return out;
    }

    function renderActive() {
      var items = activeList();
      var n = document.getElementById('filter-count');
      n.hidden = items.length === 0; n.textContent = items.length;
      active.innerHTML = items.length
        ? '<span class="cx-active__label">Active filters:</span>' + items.map(function (i) {
          return '<button type="button" class="cx-chip cx-chip--btn" data-key="' + i.key + '" data-value="' + CT.esc(i.value) + '" aria-label="Remove filter ' + CT.esc(i.text) + '">' + CT.esc(i.text) + ' <span aria-hidden="true">&times;</span></button>';
        }).join('') + '<button type="button" class="cx-clear" id="clear-all">Clear all</button>'
        : '';
    }

    // Jobs are listed only after the visitor searches or applies a filter. Until then a short invitation is shown.
    var openTotal = 0; var catTotal = 0;
    function hasFilter() { return activeList().length > 0; }
    function showPrompt(message) {
      count.textContent = message || 'Search or choose a filter to see open positions.';
      count.classList.toggle('cx-need', !!message);
      list.innerHTML = '<div class="col-12"><div class="cuatro-box cuatro-empty cx-prompt"><svg class="cx-prompt__ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><h3>Find your next role</h3>' +
        '<p>' + (openTotal ? '<strong>' + openTotal + '</strong> open ' + (openTotal === 1 ? 'position' : 'positions') + (catTotal ? ' across ' + catTotal + ' ' + (catTotal === 1 ? 'category' : 'categories') : '') + '. ' : '') +
        'Type a job title, keyword or skill, or choose a category, location, job type or other filter above to see the jobs that match.</p></div></div>';
      pager.innerHTML = '';
    }

    function load() {
      var p = params();
      var shown = p.toString();
      history.replaceState(null, '', location.pathname + (shown || state.page > 1 ? '?' + shown + (state.page > 1 ? (shown ? '&' : '') + 'page=' + state.page : '') : ''));
      p.set('page', state.page); p.set('pageSize', PAGE_SIZE);
      if (!hasFilter()) { renderActive(); syncUi(); showPrompt(); return Promise.resolve(); }
      count.classList.remove('cx-need');
      count.textContent = 'Loading jobs...'; list.setAttribute('aria-busy', 'true'); list.classList.add('is-loading');
      renderActive(); syncUi();
      return CT.api('GET', '/api/jobs?' + p.toString()).then(function (res) {
        count.textContent = res.total === 0 ? 'No jobs match your search.' : 'Showing ' + ((res.page - 1) * res.pageSize + 1) + '-' + Math.min(res.total, res.page * res.pageSize) + ' of ' + res.total + (res.total === 1 ? ' job' : ' jobs');
        list.innerHTML = res.jobs.length ? res.jobs.map(jobCard).join('') :
          '<div class="col-12"><div class="cuatro-box cuatro-empty"><h3>No matching jobs right now</h3><p>Try removing some filters or choose a different category. New positions are published by the Cuatro recruitment team.</p>' + (activeList().length ? '<button type="button" class="ostech-btn ostech-btn--secondary" id="empty-clear">Clear all filters</button>' : '') + '</div></div>';
        CT.saved.paint(list);
        renderPager(res);
      }).catch(function (e) { count.textContent = e.message; }).then(function () { list.removeAttribute('aria-busy'); list.classList.remove('is-loading'); });
    }
    function reload() { state.page = 1; clearTimeout(timer); timer = setTimeout(load, 150); }

    function clearAll() {
      form.reset(); // also fires "reset"; filters are cleared below
      groups.forEach(function (g) { state.sets[g].clear(); });
    }

    function renderPager(res) {
      var pages = Math.ceil(res.total / res.pageSize);
      if (pages <= 1) { pager.innerHTML = ''; return; }
      var html = '<button type="button" data-p="' + (res.page - 1) + '"' + (res.page === 1 ? ' disabled' : '') + ' aria-label="Previous page">&laquo;</button>';
      for (var i = 1; i <= pages; i++) html += '<button type="button" data-p="' + i + '" class="' + (i === res.page ? 'active' : '') + '"' + (i === res.page ? ' aria-current="page"' : '') + '>' + i + '</button>';
      html += '<button type="button" data-p="' + (res.page + 1) + '"' + (res.page === pages ? ' disabled' : '') + ' aria-label="Next page">&raquo;</button>';
      pager.innerHTML = html;
    }

    pager.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-p]');
      if (!b || b.disabled) return;
      state.page = parseInt(b.getAttribute('data-p'), 10);
      load().then(function () { list.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault(); state.page = 1;
      if (!hasFilter()) { renderActive(); syncUi(); showPrompt('Type a job title, keyword or skill, or choose at least one filter, then search.'); return; }
      load();
    });
    form.addEventListener('reset', function () { groups.forEach(function (g) { state.sets[g].clear(); }); setTimeout(function () { state.page = 1; load(); }, 0); });
    ['salaryMin', 'salaryMax', 'postedWithin'].forEach(function (f) { form.elements[f].addEventListener('change', reload); });
    form.addEventListener('change', function (e) {
      var i = e.target.closest('input[data-group]'); if (!i) return;
      var s = state.sets[i.getAttribute('data-group')];
      if (i.checked) s.add(i.value); else s.delete(i.value);
      reload();
    });
    chips.addEventListener('click', function (e) {
      var c = e.target.closest('.cuatro-chip'); if (!c) return;
      var id = c.getAttribute('data-id') || '';
      if (!id) state.sets.category.clear(); else if (state.sets.category.has(id)) state.sets.category.delete(id); else state.sets.category.add(id);
      reload();
    });
    active.addEventListener('click', function (e) {
      if (e.target.closest('#clear-all')) { clearAll(); return; }
      var b = e.target.closest('.cx-chip--btn'); if (!b) return;
      var key = b.getAttribute('data-key'); var val = b.getAttribute('data-value');
      if (state.sets[key]) state.sets[key].delete(val); else form.elements[key].value = '';
      reload();
    });
    list.addEventListener('click', function (e) { if (e.target.closest('#empty-clear')) clearAll(); });
    toggle.addEventListener('click', function () { var open = panel.hidden; panel.hidden = !open; toggle.setAttribute('aria-expanded', String(open)); });
    document.addEventListener('cx:saved-changed', function () { CT.saved.paint(list); });
    var locSearch = document.getElementById('loc-search');
    locSearch.addEventListener('input', function () {
      var t = locSearch.value.trim().toLowerCase();
      Array.prototype.forEach.call(document.querySelectorAll('#loc-list .cx-check2'), function (l) { l.hidden = !!t && l.textContent.toLowerCase().indexOf(t) === -1; });
    });

    Promise.all([CT.api('GET', '/api/meta'), CT.api('GET', '/api/categories/counts'), CT.api('GET', '/api/meta/profile-options'), CT.saved.init()]).then(function (r) {
      meta = r[0]; var counts = r[1].categories; var po = r[2];
      openTotal = counts.reduce(function (a, x) { return a + x.jobs; }, 0); catTotal = counts.filter(function (x) { return x.jobs > 0; }).length;
      meta.categories.forEach(function (c) { catName[String(c.id)] = c.name; });
      readUrl();
      document.getElementById('type-list').innerHTML = meta.employmentTypes.map(function (t) { return box('type', t); }).join('');
      document.getElementById('mode-list').innerHTML = meta.workModes.map(function (t) { return box('mode', t); }).join('');
      document.getElementById('exp-list').innerHTML = EXP.map(function (x) { return box('exp', x[0], x[1]); }).join('');
      document.getElementById('loc-list').innerHTML = po.topCities.concat(po.otherCities).map(function (c) { return box('location', c); }).join('');
      chips.innerHTML = '<button type="button" class="cuatro-chip active" data-id="">All categories</button>' + counts.map(function (c) {
        return '<button type="button" class="cuatro-chip" data-id="' + c.id + '">' + CT.esc(c.name) + ' <small>(' + c.jobs + ')</small></button>';
      }).join('');
      if (window.innerWidth < 992) { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); }
      return load();
    }).catch(function (e) { count.textContent = e.message; });
  });

  function list(items) { return '<ul class="cuatro-bullets list-unstyled">' + items.map(function (i) { return '<li>' + CT.esc(i) + '</li>'; }).join('') + '</ul>'; }

  CT.on('job-details', function () {
    var box = document.getElementById('job-detail');
    var id = parseInt(CT.qs().get('id'), 10);
    if (!id) { box.innerHTML = '<div class="cuatro-notice cuatro-notice--err">No job was selected. <a href="careers.html">Back to Careers at Cuatro</a></div>'; return; }
    CT.api('GET', '/api/jobs/' + id).then(function (res) {
      var j = res.job;
      document.title = j.title + ' || Cuatro Tech Solutions';
      var apply = j.accepting
        ? '<a class="ostech-btn" href="/student-portal/apply?job=' + j.id + '">Apply Now</a>'
        : '<p><span class="cuatro-badge cuatro-badge--closed">Applications closed</span></p><p class="cuatro-muted">This job is closed or past its application deadline.</p>';
      box.innerHTML =
        '<div class="cuatro-jobdetail"><div class="cuatro-jobdetail__head">' +
        '<span class="cuatro-badge">' + CT.esc(j.category) + '</span>' + (j.is_demo ? '<span class="cuatro-badge cuatro-badge--demo">Demonstration listing</span>' : '') +
        '<h2>' + CT.esc(j.title) + '</h2>' +
        '<ul class="cuatro-jobdetail__facts">' +
        '<li><i class="fas fa-building"></i>' + CT.esc(j.company) + '</li>' +
        '<li><i class="fas fa-map-marker-alt"></i>' + CT.esc(j.location) + '</li>' +
        '<li><i class="fas fa-briefcase"></i>' + CT.esc(j.employment_type) + ' &middot; ' + CT.esc(j.work_mode) + '</li>' +
        (j.deadline ? '<li><i class="far fa-calendar-alt"></i>Apply by ' + CT.fmtDate(j.deadline) + '</li>' : '') +
        '</ul></div>' +
        (j.is_demo ? '<div class="cuatro-notice">This is a demonstration record used to preview the Careers system. It is not a live vacancy.</div>' : '') +
        '<div class="row gutter-y-30"><div class="col-lg-8">' +
        '<h3>Job description</h3><p class="cuatro-muted">' + CT.esc(j.description).replace(/\n/g, '<br>') + '</p>' +
        (j.responsibilities.length ? '<h3>Responsibilities</h3>' + list(j.responsibilities) : '') +
        (j.skills.length ? '<h3>Required skills</h3>' + CT.skillTags(j.skills) : '') +
        (j.qualifications.length ? '<h3>Qualifications</h3>' + list(j.qualifications) : '') +
        '<h3>Experience</h3><p class="cuatro-muted">' + CT.esc(j.experience_level || 'Not specified') + (j.experience_years_min ? ' (minimum ' + CT.esc(j.experience_years_min) + ' years)' : '') + '</p>' +
        '</div><div class="col-lg-4"><div class="cuatro-box"><h3>Job summary</h3><dl class="cuatro-kv">' +
        '<dt>Category</dt><dd>' + CT.esc(j.category) + '</dd>' +
        '<dt>Company</dt><dd>' + CT.esc(j.company) + '</dd>' +
        '<dt>Location</dt><dd>' + CT.esc(j.location) + '</dd>' +
        '<dt>Job type</dt><dd>' + CT.esc(j.employment_type) + '</dd>' +
        '<dt>Work mode</dt><dd>' + CT.esc(j.work_mode) + '</dd>' +
        '<dt>Salary</dt><dd>' + CT.esc(j.salary || 'Not disclosed') + '</dd>' +
        '<dt>Posted</dt><dd>' + CT.fmtDate(j.posted_at) + '</dd>' +
        '<dt>Deadline</dt><dd>' + (j.deadline ? CT.fmtDate(j.deadline) : 'Open until filled') + '</dd>' +
        '</dl><div class="cuatro-mt cx-detail-actions">' + apply + CT.saveBtn(j.id) + '</div>' +
        '<p class="cuatro-muted cuatro-mt"><a href="careers.html">&larr; Back to all jobs</a></p></div></div></div></div>';
      CT.saved.init().then(function () { CT.saved.paint(box); });
    }).catch(function (e) {
      box.innerHTML = '<div class="cuatro-notice cuatro-notice--err">' + CT.esc(e.message) + ' <a href="careers.html">Back to Careers at Cuatro</a></div>';
    });
  });
})();
