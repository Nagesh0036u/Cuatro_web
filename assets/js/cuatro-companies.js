/* Company discovery: categories, collections, recommendations, searchable filtered list and company profiles. */
(function () {
  'use strict';
  var CT = window.CT;
  var e = CT.esc;
  var PAGE = 12;

  var ICONS = {
    unicorn: '<path d="M4 20 12 4l8 16-8-4z"/><path d="M12 4v12"/>', rocket: '<path d="M5 19c0-4 3-7 7-9 4-2 7-2 7-2s0 3-2 7c-2 4-5 7-9 7"/><circle cx="14.5" cy="9.5" r="1.5"/><path d="M5 19l-1 2 2-1"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>', box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
    wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 13a10 10 0 0 1 14 0M8.5 16.5a5 5 0 0 1 7 0"/><circle cx="12" cy="20" r="1"/>', book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5"/>',
    heart: '<path d="M12 21s-8-5-8-11a4.5 4.5 0 0 1 8-2.5A4.5 4.5 0 0 1 20 10c0 6-8 11-8 11z"/>', building: '<path d="M4 21V5l8-2v18M12 9h8v12M4 21h16M7 9h2M7 13h2M7 17h2"/>'
  };
  function icon(name) { return '<svg class="cx-ico2" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || ICONS.building) + '</svg>'; }
  function initials(n) { return String(n || '?').split(/\s+/).slice(0, 2).map(function (w) { return w.charAt(0); }).join('').toUpperCase(); }
  function logo(c, big) {
    return c.logo ? '<img class="cx-clogo' + (big ? ' cx-clogo--big' : '') + '" src="' + e(c.logo) + '" alt="' + e(c.name) + ' logo" loading="lazy">'
      : '<span class="cx-logo' + (big ? ' cx-logo--big' : '') + '" aria-hidden="true">' + e(initials(c.name)) + '</span>';
  }
  function rating(c) { return c.rating !== null && c.rating !== undefined ? '<span class="cx-rating" title="Company rating"><span aria-hidden="true">&#9733;</span> ' + Number(c.rating).toFixed(1) + '</span>' : ''; }

  function card(c) {
    return '<div class="col-md-6 col-xl-4"><article class="cx-ccard">' +
      '<div class="cx-ccard__top">' + logo(c) + '<div class="cx-ccard__id"><h4><a href="company-details.html?slug=' + e(c.slug) + '">' + e(c.name) + '</a></h4>' + rating(c) + '</div></div>' +
      '<p class="cx-ccard__meta">' + e([c.industry, c.company_type].filter(Boolean).join(' \u00B7 ')) + '</p>' +
      (c.headquarters ? '<p class="cx-ccard__meta"><i class="fas fa-map-marker-alt" aria-hidden="true"></i> ' + e(c.headquarters) + '</p>' : '') +
      '<p class="cx-ccard__text">' + e(c.description || c.tagline || '') + '</p>' +
      (c.tags.length ? CT.skillTags(c.tags.slice(0, 3)) : '') +
      '<div class="cx-ccard__badges">' + (c.hiring ? '<span class="cuatro-badge cx-hiring">Hiring' + (c.open_jobs ? ' \u00B7 ' + c.open_jobs + ' open ' + (c.open_jobs === 1 ? 'job' : 'jobs') : '') + '</span>' : '') +
      (c.is_demo ? '<span class="cuatro-badge cuatro-badge--demo">Demonstration listing</span>' : '') + '</div>' +
      '<a class="ostech-btn ostech-btn--secondary cx-ccard__btn" href="company-details.html?slug=' + e(c.slug) + '">Explore Company Profile</a></article></div>';
  }
  function empty(msg, withClear) {
    return '<div class="col-12"><div class="cuatro-box cuatro-empty"><h3>' + e(msg) + '</h3><p>Try removing some filters or searching with different words.</p>' + (withClear ? '<button type="button" class="ostech-btn ostech-btn--secondary" id="co-empty-clear">Clear all filters</button>' : '') + '</div></div>';
  }

  /* ------------------------------------------------------------------ companies page */
  CT.on('companies', function () {
    var landing = document.getElementById('co-landing'); var listView = document.getElementById('co-list-view');
    var qInput = document.getElementById('co-q');
    var GROUPS = ['category', 'collection', 'type', 'location', 'industry', 'department', 'exp', 'nature'];
    var state = { page: 1, sort: '', q: '', posted: '', hiring: false, sets: {}, view: false };
    GROUPS.forEach(function (g) { state.sets[g] = new Set(); });
    var meta = null; var facets = null; var timer = null; var names = { category: {}, collection: {} };
    var expLabel = { entry: 'Entry Level', experienced: 'Experienced' };
    var searchBox = {}; var expanded = {};

    function params(withPaging) {
      var p = new URLSearchParams();
      if (state.q) p.set('q', state.q);
      GROUPS.forEach(function (g) { if (state.sets[g].size) p.set(g, Array.from(state.sets[g]).join(',')); });
      if (state.posted) p.set('postedWithin', state.posted);
      if (state.hiring) p.set('hiring', '1');
      if (state.sort) p.set('sort', state.sort);
      if (state.view) p.set('view', 'all');
      if (withPaging && state.page > 1) p.set('page', state.page);
      return p;
    }
    function isFiltered() { return !!(state.q || state.posted || state.hiring || state.view || GROUPS.some(function (g) { return state.sets[g].size; })); }
    function readUrl() {
      var q = CT.qs();
      state.q = q.get('q') || ''; state.posted = q.get('postedWithin') || ''; state.hiring = q.get('hiring') === '1'; state.sort = q.get('sort') || ''; state.view = q.get('view') === 'all';
      GROUPS.forEach(function (g) { (q.get(g) || '').split(',').filter(Boolean).forEach(function (v) { state.sets[g].add(v); }); });
      state.page = parseInt(q.get('page'), 10) || 1; qInput.value = state.q;
      document.getElementById('co-sort').value = state.sort;
    }

    /* ---- landing ---- */
    function renderLanding() {
      document.getElementById('co-cats').innerHTML = meta.categories.slice(0, 5).map(function (c) {
        return '<a class="cx-co-cat" role="listitem" href="companies.html?category=' + e(c.slug) + '">' + icon(c.icon) + '<span>' + e(c.name) + '</span></a>';
      }).join('');
      document.getElementById('co-overview').innerHTML = meta.categories.map(function (c) {
        return '<a class="cx-ov" href="companies.html?category=' + e(c.slug) + '" aria-label="Explore ' + e(c.name) + ', ' + c.count + ' companies">' +
          '<span class="cx-ov__ico">' + icon(c.icon) + '</span><strong class="cx-ov__n">' + c.count.toLocaleString('en-IN') + '</strong><span class="cx-ov__name">' + e(c.short_name) + '</span><span class="cx-ov__go">Explore companies &rarr;</span></a>';
      }).join('');
      var tabs = document.getElementById('co-col-tabs');
      tabs.innerHTML = meta.collections.map(function (c, i) { return '<button type="button" role="tab" class="cx-co-tab' + (i === 0 ? ' active' : '') + '" data-slug="' + e(c.slug) + '" aria-selected="' + (i === 0) + '">' + e(c.name) + ' <small>(' + c.count + ')</small></button>'; }).join('');
      tabs.addEventListener('click', function (ev) { var b = ev.target.closest('.cx-co-tab'); if (b) loadCollection(b.getAttribute('data-slug')); });
      loadCollection(meta.collections[0].slug);
      CT.session().then(function (s) {
        if (!s.user || s.user.role !== 'student') return;
        return CT.api('GET', '/api/student/recommended-companies').then(function (r) {
          var wrap = document.getElementById('co-reco-wrap'); wrap.hidden = false;
          document.getElementById('co-reco-note').textContent = r.sufficient ? 'Matched to your profile, preferred locations, industry and skills.' : r.message;
          document.getElementById('co-reco').innerHTML = r.sufficient ? (r.results.length ? r.results.map(function (x) {
            return card(x.company).replace('<p class="cx-ccard__text">', '<p class="cx-reco-why"><strong>' + x.score + '% fit.</strong> ' + e(x.reasons.slice(0, 2).join(' ')) + '</p><p class="cx-ccard__text">');
          }).join('') : '<div class="col-12"><p class="cuatro-muted">No companies match your profile yet. Check back as more companies join.</p></div>')
            : '<div class="col-12"><a class="ostech-btn" href="/student-portal/complete-profile">Complete your profile</a></div>';
        });
      }).catch(function () { /* recommendations are optional */ });
    }
    function loadCollection(slug) {
      Array.prototype.forEach.call(document.querySelectorAll('.cx-co-tab'), function (t) { var on = t.getAttribute('data-slug') === slug; t.classList.toggle('active', on); t.setAttribute('aria-selected', String(on)); });
      var grid = document.getElementById('co-col-grid'); grid.classList.add('is-loading');
      document.getElementById('co-col-all').setAttribute('href', 'companies.html?collection=' + encodeURIComponent(slug));
      CT.api('GET', '/api/companies?collection=' + encodeURIComponent(slug) + '&pageSize=6').then(function (r) {
        grid.innerHTML = r.companies.length ? r.companies.map(card).join('') : empty('No companies in this collection yet');
        document.getElementById('co-col-all').hidden = r.total <= 6;
      }).catch(function (er) { grid.innerHTML = '<div class="col-12">' + e(er.message) + '</div>'; }).then(function () { grid.classList.remove('is-loading'); });
    }

    /* ---- list view ---- */
    function optionRow(group, value, label, count, checked, type) {
      var id = 'cf-' + group + '-' + CT.slug(value);
      return '<label class="cx-check2" for="' + id + '"' + (count === 0 && !checked ? ' data-zero="1"' : '') + '><input type="' + (type || 'checkbox') + '" id="' + id + '" data-group="' + group + '" value="' + e(value) + '"' + (checked ? ' checked' : '') + '><span>' + e(label || value) + '</span><em>' + count + '</em></label>';
    }
    function searchableGroup(group, title, items) {
      var term = (searchBox[group] || '').toLowerCase();
      var selected = state.sets[group];
      var shown = items.filter(function (i) { return selected.has(String(i.value)) || !term || String(i.value).toLowerCase().indexOf(term) !== -1; });
      var limit = expanded[group] || term ? 999 : 6;
      var rows = shown.slice(0, limit).map(function (i) { return optionRow(group, i.value, i.value, i.count, selected.has(String(i.value))); }).join('');
      items.forEach(function (i) { /* keep selected options that have no results visible */ });
      selected.forEach(function (v) { if (!items.some(function (i) { return String(i.value) === v; })) rows += optionRow(group, v, v, 0, true); });
      return '<details class="cx-fd" open><summary>' + title + '</summary>' +
        ('<input type="search" class="cx-fgroup__search" data-search="' + group + '" value="' + e(searchBox[group] || '') + '" placeholder="Search ' + title.toLowerCase() + '" aria-label="Search ' + title.toLowerCase() + '">') +
        '<div class="cx-fd__list' + (expanded[group] ? ' cx-fd__list--scroll' : '') + '">' + (rows || '<p class="cuatro-muted">No options</p>') + '</div>' +
        (items.length > 6 && !term ? '<button type="button" class="cx-more" data-more="' + group + '">' + (expanded[group] ? 'Show less' : 'Show all ' + items.length) + '</button>' : '') + '</details>';
    }
    function renderFilters() {
      if (!facets) return;
      var s = state.sets;
      var html = '<label class="cx-switch"><input type="checkbox" id="co-hiring"' + (state.hiring ? ' checked' : '') + '><span>Actively hiring only</span><em>' + facets.hiring + '</em></label>';
      html += '<details class="cx-fd" open><summary>Company type</summary><div class="cx-fd__list">' + facets.type.map(function (i) { return optionRow('type', i.value, i.value, i.count, s.type.has(i.value)); }).join('') + '</div></details>';
      html += searchableGroup('location', 'Location', facets.location);
      html += searchableGroup('industry', 'Industry', facets.industry);
      html += searchableGroup('department', 'Department', facets.department);
      html += '<details class="cx-fd" open><summary>Experience</summary><div class="cx-fd__list">' + facets.exp.map(function (i) { return optionRow('exp', i.value, i.label, i.count, s.exp.has(i.value)); }).join('') + '</div></details>';
      html += '<details class="cx-fd" open><summary>Nature of business</summary><div class="cx-fd__list">' + facets.nature.map(function (i) { return optionRow('nature', i.value, i.value, i.count, s.nature.has(i.value)); }).join('') + '</div></details>';
      html += '<details class="cx-fd" open><summary>Job posting date</summary><div class="cx-fd__list">' +
        '<label class="cx-check2"><input type="radio" name="posted" value=""' + (!state.posted ? ' checked' : '') + '><span>Any time</span></label>' +
        facets.posted.map(function (i) { return '<label class="cx-check2"><input type="radio" name="posted" value="' + i.value + '"' + (String(state.posted) === String(i.value) ? ' checked' : '') + '><span>Jobs posted in the last ' + i.value + ' days</span><em>' + i.count + '</em></label>'; }).join('') + '</div></details>';
      var body = document.getElementById('co-filter-body');
      var focusId = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-search');
      var pos = focusId ? document.activeElement.selectionStart : 0;
      body.innerHTML = html;
      if (focusId) { var again = body.querySelector('[data-search="' + focusId + '"]'); if (again) { again.focus(); again.setSelectionRange(pos, pos); } }
    }
    function activeItems() {
      var out = [];
      if (state.q) out.push({ k: 'q', v: '', t: 'Search: ' + state.q });
      if (state.hiring) out.push({ k: 'hiring', v: '', t: 'Actively hiring' });
      if (state.posted) out.push({ k: 'posted', v: '', t: 'Posted in last ' + state.posted + ' days' });
      GROUPS.forEach(function (g) { state.sets[g].forEach(function (v) { out.push({ k: g, v: v, t: g === 'exp' ? expLabel[v] || v : g === 'category' || g === 'collection' ? (names[g][v] || v) : v }); }); });
      return out;
    }
    function renderActive() {
      var items = activeItems();
      var n = document.getElementById('co-filter-count'); n.hidden = !items.length; n.textContent = items.length;
      document.getElementById('co-active').innerHTML = items.map(function (i) {
        return '<button type="button" class="cx-chip cx-chip--btn" data-k="' + i.k + '" data-v="' + e(i.v) + '" aria-label="Remove filter ' + e(i.t) + '">' + e(i.t) + ' <span aria-hidden="true">&times;</span></button>';
      }).join('');
      var title = state.sets.category.size === 1 ? (names.category[Array.from(state.sets.category)[0]] || 'Companies') : state.sets.collection.size === 1 ? (names.collection[Array.from(state.sets.collection)[0]] || 'Companies') : (state.q ? 'Search results' : 'All companies');
      document.getElementById('co-title').textContent = title;
      document.title = title + ' || Cuatro Tech Solutions';
    }
    function sync() {
      var show = isFiltered();
      landing.hidden = show; listView.hidden = !show;
      var p = params(true).toString();
      history.replaceState(null, '', location.pathname + (p ? '?' + p : ''));
      return show;
    }
    function load() {
      if (!sync()) return Promise.resolve();
      var p = params(false); p.set('page', state.page); p.set('pageSize', PAGE); p.set('facets', '1');
      var grid = document.getElementById('co-grid'); var count = document.getElementById('co-count');
      count.textContent = 'Loading companies...'; grid.classList.add('is-loading'); grid.setAttribute('aria-busy', 'true');
      renderActive();
      return CT.api('GET', '/api/companies?' + p.toString()).then(function (r) {
        facets = r.facets; renderFilters();
        count.textContent = r.total === 0 ? 'No companies match your filters.' : 'Showing ' + ((r.page - 1) * r.pageSize + 1) + '-' + Math.min(r.total, r.page * r.pageSize) + ' of ' + r.total + (r.total === 1 ? ' company' : ' companies');
        grid.innerHTML = r.companies.length ? r.companies.map(card).join('') : empty('No companies found', activeItems().length > 0);
        var pages = Math.ceil(r.total / r.pageSize); var pager = document.getElementById('co-pager');
        if (pages <= 1) pager.innerHTML = ''; else {
          var h = '<button type="button" data-p="' + (r.page - 1) + '"' + (r.page === 1 ? ' disabled' : '') + ' aria-label="Previous page">&laquo;</button>';
          for (var i = 1; i <= pages; i++) h += '<button type="button" data-p="' + i + '" class="' + (i === r.page ? 'active' : '') + '"' + (i === r.page ? ' aria-current="page"' : '') + '>' + i + '</button>';
          pager.innerHTML = h + '<button type="button" data-p="' + (r.page + 1) + '"' + (r.page === pages ? ' disabled' : '') + ' aria-label="Next page">&raquo;</button>';
        }
      }).catch(function (er) { count.textContent = er.message; }).then(function () { grid.classList.remove('is-loading'); grid.removeAttribute('aria-busy'); });
    }
    function reload() { state.page = 1; clearTimeout(timer); timer = setTimeout(load, 120); }
    function clearAll() { GROUPS.forEach(function (g) { state.sets[g].clear(); }); state.q = ''; state.posted = ''; state.hiring = false; state.view = false; qInput.value = ''; searchBox = {}; state.page = 1; load(); }

    document.getElementById('co-search').addEventListener('submit', function (ev) { ev.preventDefault(); state.q = qInput.value.trim(); state.view = !state.q ? state.view : false; state.page = 1; if (!state.q && !isFiltered()) { load(); return; } load(); });
    document.getElementById('co-sort').addEventListener('change', function (ev) { state.sort = ev.target.value; reload(); });
    document.getElementById('co-clear').addEventListener('click', clearAll);
    document.getElementById('co-back').addEventListener('click', function (ev) { ev.preventDefault(); clearAll(); });
    document.getElementById('co-col-all').addEventListener('click', function (ev) { ev.preventDefault(); state.sets.collection.add(this.getAttribute('href').split('=')[1]); state.page = 1; load(); });
    document.getElementById('co-cats').addEventListener('click', function (ev) { var a = ev.target.closest('a'); if (!a) return; ev.preventDefault(); state.sets.category.add(a.getAttribute('href').split('=')[1]); state.page = 1; load(); });
    document.getElementById('co-overview').addEventListener('click', function (ev) { var a = ev.target.closest('a'); if (!a) return; ev.preventDefault(); state.sets.category.add(a.getAttribute('href').split('=')[1]); state.page = 1; load(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    var body = document.getElementById('co-filter-body');
    body.addEventListener('change', function (ev) {
      var i = ev.target;
      if (i.id === 'co-hiring') { state.hiring = i.checked; reload(); return; }
      if (i.name === 'posted') { state.posted = i.value; reload(); return; }
      var g = i.getAttribute('data-group'); if (!g) return;
      if (i.checked) state.sets[g].add(i.value); else state.sets[g].delete(i.value);
      reload();
    });
    body.addEventListener('input', function (ev) { var g = ev.target.getAttribute('data-search'); if (g) { searchBox[g] = ev.target.value; renderFilters(); } });
    body.addEventListener('click', function (ev) { var b = ev.target.closest('[data-more]'); if (b) { var g = b.getAttribute('data-more'); expanded[g] = !expanded[g]; renderFilters(); } });
    document.getElementById('co-active').addEventListener('click', function (ev) {
      var b = ev.target.closest('.cx-chip--btn'); if (!b) return;
      var k = b.getAttribute('data-k'); var v = b.getAttribute('data-v');
      if (k === 'q') { state.q = ''; qInput.value = ''; } else if (k === 'hiring') state.hiring = false; else if (k === 'posted') state.posted = ''; else state.sets[k].delete(v);
      if (!isFiltered()) { load(); return; } reload();
    });
    document.getElementById('co-grid').addEventListener('click', function (ev) { if (ev.target.closest('#co-empty-clear')) clearAll(); });
    document.getElementById('co-pager').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-p]'); if (!b || b.disabled) return; state.page = parseInt(b.getAttribute('data-p'), 10);
      load().then(function () { document.getElementById('co-title').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    });
    // mobile filter drawer
    var filters = document.getElementById('co-filters'); var overlay = document.getElementById('co-overlay');
    function drawer(open) { filters.classList.toggle('is-open', open); overlay.hidden = !open; document.body.classList.toggle('cx-noscroll', open); if (open) filters.focus(); }
    document.getElementById('co-filter-open').addEventListener('click', function () { drawer(true); });
    document.getElementById('co-filter-close').addEventListener('click', function () { drawer(false); });
    overlay.addEventListener('click', function () { drawer(false); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') drawer(false); });
    filters.setAttribute('tabindex', '-1');

    CT.api('GET', '/api/companies/meta').then(function (m) {
      meta = m;
      m.categories.forEach(function (c) { names.category[c.slug] = c.name; }); m.collections.forEach(function (c) { names.collection[c.slug] = c.name; });
      readUrl(); renderLanding(); return load();
    }).catch(function (er) { document.getElementById('co-cats').innerHTML = '<p class="cuatro-notice cuatro-notice--err">' + e(er.message) + '</p>'; });
  });

  /* ------------------------------------------------------------------ company profile */
  CT.on('company-details', function () {
    var box = document.getElementById('co-detail');
    var slug = CT.qs().get('slug');
    if (!slug) { box.innerHTML = '<div class="cuatro-notice cuatro-notice--err">No company was selected. <a href="companies.html">Back to companies</a></div>'; return; }
    Promise.all([CT.api('GET', '/api/companies/' + encodeURIComponent(slug)), CT.saved.init()]).then(function (r) {
      var c = r[0].company;
      document.title = c.name + ' || Cuatro Tech Solutions';
      var site = '';
      try { var u = new URL(c.website); if (/^https?:$/.test(u.protocol)) site = '<a href="' + e(u.href) + '" target="_blank" rel="noopener noreferrer nofollow">' + e(u.hostname) + '</a>'; } catch (x) { site = ''; }
      var latest = c.jobs.length ? c.jobs.map(function (j) { return j.posted_at; }).sort().pop() : null;
      var jobs = c.jobs.length ? '<div class="row gutter-y-30">' + c.jobs.map(function (j) {
        return '<div class="col-md-6"><article class="cuatro-job"><div class="cx-job-top"><div class="cx-job-top__text"><p class="cuatro-job__cat">' + e(j.category) + '</p></div>' + CT.saveBtn(j.id) + '</div>' +
          '<h3 class="cuatro-job__title"><a href="job-details.html?id=' + j.id + '">' + e(j.title) + '</a></h3><ul class="cuatro-job__meta"><li><i class="fas fa-map-marker-alt"></i> ' + e(j.location) + '</li><li><i class="fas fa-briefcase"></i> ' + e(j.employment_type) + ' &middot; ' + e(j.work_mode) + '</li>' +
          (j.salary ? '<li><i class="fas fa-rupee-sign"></i> ' + e(j.salary) + '</li>' : '') + '<li><i class="far fa-calendar-alt"></i> Posted ' + CT.fmtDate(j.posted_at) + '</li></ul>' + (j.skills.length ? CT.skillTags(j.skills.slice(0, 4)) : '') +
          '<div class="cuatro-job__actions"><a class="ostech-btn ostech-btn--secondary" href="job-details.html?id=' + j.id + '">View Details</a><a class="ostech-btn" href="/student-portal/apply?job=' + j.id + '">Apply Now</a></div></article></div>';
      }).join('') + '</div>' : '<div class="cuatro-box cuatro-empty"><h3>No open positions right now</h3><p>' + (c.hiring ? 'This company is marked as hiring. Positions will appear here when they are published.' : 'Check back later for new openings.') + '</p></div>';
      var facts = [['Industry', c.industry], ['Company type', c.company_type], ['Company size', c.company_size ? c.company_size + ' employees' : ''], ['Headquarters', c.headquarters],
        ['Other offices', (c.locations || []).join(', ')], ['Nature of business', (c.nature_of_business || []).join(', ')], ['Website', site]].filter(function (x) { return x[1]; });
      box.innerHTML =
        '<div class="cx-prof"><div class="cx-prof__head">' + logo(c, true) + '<div class="cx-prof__title"><h2>' + e(c.name) + '</h2>' + (c.tagline ? '<p>' + e(c.tagline) + '</p>' : '') +
        '<div class="cx-ccard__badges">' + rating(c) + (c.hiring ? '<span class="cuatro-badge cx-hiring">Actively hiring' + (c.open_jobs ? ' \u00B7 ' + c.open_jobs + ' open ' + (c.open_jobs === 1 ? 'job' : 'jobs') : '') + '</span>' : '') +
        (c.is_demo ? '<span class="cuatro-badge cuatro-badge--demo">Demonstration listing</span>' : '') + '</div></div></div>' +
        '<div class="row gutter-y-30"><div class="col-lg-8"><section class="cuatro-box"><h3>About the company</h3><p class="cuatro-muted">' + e(c.about || c.description || 'No description has been added yet.').replace(/\n/g, '<br>') + '</p>' +
        (c.tags.length ? CT.skillTags(c.tags) : '') +
        (c.categories.length || c.collections.length ? '<p class="cx-prof__links">' + c.categories.map(function (x) { return '<a class="cx-chip" href="companies.html?category=' + e(x.slug) + '">' + e(x.name) + '</a>'; }).join('') + c.collections.map(function (x) { return '<a class="cx-chip" href="companies.html?collection=' + e(x.slug) + '">' + e(x.name) + '</a>'; }).join('') + '</p>' : '') + '</section></div>' +
        '<div class="col-lg-4"><section class="cuatro-box"><h3>Company details</h3><dl class="cuatro-kv">' + facts.map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + (x[0] === 'Website' ? x[1] : e(x[1])) + '</dd>'; }).join('') + '</dl></section></div></div>' +
        '<section class="cx-prof__jobs"><h3>Open positions <small>(' + c.jobs.length + ')</small></h3>' + (latest ? '<p class="cuatro-muted">Latest job posted ' + CT.fmtDate(latest) + '.</p>' : '') + jobs + '</section>' +
        '<p class="cuatro-muted"><a href="companies.html">&larr; Back to all companies</a></p></div>';
      CT.saved.paint(box);
    }).catch(function (er) { box.innerHTML = '<div class="cuatro-notice cuatro-notice--err">' + e(er.message) + ' <a href="companies.html">Back to companies</a></div>'; });
    document.addEventListener('cx:saved-changed', function () { CT.saved.paint(box); });
  });
})();
