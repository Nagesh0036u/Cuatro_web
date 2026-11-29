/* Free Resume Samples (public page /resume-samples.html): filters, search, pagination, preview and download. */
(function () {
  'use strict';
  var CT = window.CT;
  var e = CT.esc;
  var DOC_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2h8l5 5v15H6z M14 2v5h5 M9 13h7 M9 17h7 M9 9h2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  CT.on('resume-samples', function () {
    var q = document.getElementById('rs-q'); var cat = document.getElementById('rs-category'); var sty = document.getElementById('rs-style'); var sort = document.getElementById('rs-sort');
    var grid = document.getElementById('rs-grid'); var count = document.getElementById('rs-count'); var pager = document.getElementById('rs-pager');
    var modal = document.getElementById('rs-modal'); var mBody = document.getElementById('rs-modal-body'); var mTitle = document.getElementById('rs-modal-title'); var mClose = document.getElementById('rs-modal-close');
    var state = { page: 1 }; var timer = null; var lastFocus = null; var items = {}; var reqId = 0;

    function readUrl() {
      var p = CT.qs();
      q.value = p.get('q') || ''; sort.value = p.get('sort') || '';
      state.category = p.get('category') || ''; state.style = p.get('style') || ''; state.page = Math.max(1, parseInt(p.get('page'), 10) || 1);
    }
    function params() {
      var p = new URLSearchParams();
      if (q.value.trim()) p.set('q', q.value.trim());
      if (cat.value) p.set('category', cat.value);
      if (sty.value) p.set('style', sty.value);
      if (sort.value) p.set('sort', sort.value);
      return p;
    }
    function pushUrl() {
      var p = params(); if (state.page > 1) p.set('page', state.page);
      var s = p.toString(); history.replaceState(null, '', location.pathname + (s ? '?' + s : ''));
    }

    function size(n) { return CT.fmtSize(n); }
    function card(s) {
      items[s.id] = s;
      var thumb = s.preview_url ? '<img src="' + e(s.preview_url) + '" alt="Preview of ' + e(s.title) + '" loading="lazy">' : '<div class="cx-rt-scard__doc">' + DOC_ICON + '<span>' + e(s.file_type.toUpperCase()) + '</span></div>';
      return '<div class="col-md-6 col-xl-4"><article class="cx-rt-scard" data-id="' + s.id + '"><div class="cx-rt-scard__thumb">' + thumb + '</div><div class="cx-rt-scard__body">' +
        '<div class="cx-rt-meta"><span class="cuatro-badge">' + e(s.category) + '</span><span class="cuatro-badge cuatro-badge--demo">' + e(s.style) + '</span></div>' +
        '<h4>' + e(s.title) + '</h4><p>' + e(s.description) + '</p>' +
        '<div class="cx-rt-count">' + e(s.file_type.toUpperCase()) + ' &middot; ' + size(s.file_size) + ' &middot; <span data-dl="' + s.id + '">' + s.download_count + '</span> download' + (s.download_count === 1 ? '' : 's') + '</div>' +
        '<div class="cx-rt-btns"><button type="button" class="ostech-btn ostech-btn--secondary" data-preview="' + s.id + '"><span>Preview</span></button>' +
        '<a class="ostech-btn" href="' + e(s.download_url) + '" data-download="' + s.id + '"><span>Download</span></a></div></div></article></div>';
    }

    function pagerHtml(r) {
      var pages = Math.ceil(r.total / r.pageSize);
      if (pages <= 1) return '';
      var h = '<button type="button" data-p="' + (r.page - 1) + '"' + (r.page === 1 ? ' disabled' : '') + ' aria-label="Previous page">&laquo;</button>';
      for (var i = 1; i <= pages; i++) h += '<button type="button" data-p="' + i + '"' + (i === r.page ? ' class="active" aria-current="page"' : '') + ' aria-label="Page ' + i + '">' + i + '</button>';
      return h + '<button type="button" data-p="' + (r.page + 1) + '"' + (r.page === pages ? ' disabled' : '') + ' aria-label="Next page">&raquo;</button>';
    }

    function load() {
      var id = ++reqId; var p = params(); p.set('page', state.page); p.set('pageSize', 9);
      count.textContent = 'Loading samples...'; grid.setAttribute('aria-busy', 'true');
      return CT.api('GET', '/api/resume-tools/samples?' + p.toString()).then(function (r) {
        if (id !== reqId) return;
        var pages = Math.ceil(r.total / r.pageSize);
        if (r.total && state.page > pages) { state.page = pages; return load(); }
        grid.innerHTML = r.samples.length ? r.samples.map(card).join('')
          : '<div class="col-12"><div class="cuatro-box cuatro-empty"><h3>No samples found</h3><p>Try a different search or clear the filters.</p></div></div>';
        var filtered = q.value.trim() || cat.value || sty.value;
        count.textContent = r.total ? 'Showing ' + ((r.page - 1) * r.pageSize + 1) + '-' + ((r.page - 1) * r.pageSize + r.samples.length) + ' of ' + r.total + ' sample' + (r.total === 1 ? '' : 's') + (filtered ? ' matching your filters' : '') : (filtered ? 'No samples match your filters.' : 'No samples have been published yet.');
        pager.innerHTML = pagerHtml(r);
        pushUrl();
      }).catch(function (err) {
        grid.innerHTML = '<div class="col-12"><div class="cuatro-notice cuatro-notice--err">' + e(err.message) + '</div></div>';
        count.textContent = '';
      }).then(function () { grid.removeAttribute('aria-busy'); });
    }

    // ---- preview modal
    function openModal(s, trigger) {
      lastFocus = trigger || document.activeElement;
      mTitle.textContent = s.title;
      var meta = '<p><span class="cuatro-badge">' + e(s.category) + '</span> <span class="cuatro-badge cuatro-badge--demo">' + e(s.style) + '</span></p><p>' + e(s.description) + '</p>';
      var actions = '<div class="cx-rt-modal__actions"><a class="ostech-btn" href="' + e(s.download_url) + '" data-download="' + s.id + '"><span>Download ' + e(s.file_type.toUpperCase()) + '</span></a><a class="ostech-btn ostech-btn--secondary" href="resume-score.html"><span>Check my own resume</span></a></div>';
      if (s.view_url) mBody.innerHTML = '<iframe src="' + e(s.view_url) + '" title="PDF preview of ' + e(s.title) + '"></iframe>' + meta + actions;
      else mBody.innerHTML = (s.preview_url ? '<img src="' + e(s.preview_url) + '" alt="Preview of ' + e(s.title) + '">' : '') + '<div class="cuatro-notice">This is a Word (DOCX) sample. It cannot be shown in the browser, so download it to open it in Word or Google Docs.</div>' + meta + actions;
      modal.hidden = false; document.body.classList.add('cx-rt-noscroll');
      mClose.focus();
    }
    function closeModal() {
      modal.hidden = true; mBody.innerHTML = ''; document.body.classList.remove('cx-rt-noscroll');
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    mClose.addEventListener('click', closeModal);
    modal.addEventListener('click', function (ev) { if (ev.target === modal) closeModal(); });
    document.addEventListener('keydown', function (ev) {
      if (modal.hidden) return;
      if (ev.key === 'Escape') { closeModal(); return; }
      if (ev.key === 'Tab') { // keep focus inside the dialog
        var f = modal.querySelectorAll('a[href], button:not([disabled])'); if (!f.length) return;
        var first = f[0]; var last = f[f.length - 1];
        if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); } else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
      }
    });

    document.addEventListener('click', function (ev) {
      var dl = ev.target.closest && ev.target.closest('[data-download]');
      if (dl) { var el = document.querySelector('[data-dl="' + dl.getAttribute('data-download') + '"]'); if (el) el.textContent = String(Number(el.textContent) + 1); return; }
      var pv = ev.target.closest && ev.target.closest('[data-preview]');
      if (pv) { ev.preventDefault(); var s = items[pv.getAttribute('data-preview')]; if (s) openModal(s, pv); }
    });

    pager.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-p]'); if (!b || b.disabled) return;
      state.page = parseInt(b.getAttribute('data-p'), 10);
      load().then(function () { var top = document.getElementById('rs-filters'); if (top) window.scrollTo({ top: top.getBoundingClientRect().top + window.pageYOffset - 110, behavior: 'smooth' }); });
    });
    function refilter() { state.page = 1; load(); }
    q.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(refilter, 300); });
    [cat, sty, sort].forEach(function (s) { s.addEventListener('change', refilter); });
    document.getElementById('rs-filters').addEventListener('submit', function (ev) { ev.preventDefault(); refilter(); });
    document.getElementById('rs-clear').addEventListener('click', function () { q.value = ''; cat.value = ''; sty.value = ''; sort.value = ''; refilter(); });

    readUrl();
    CT.api('GET', '/api/resume-tools/samples/meta').then(function (m) {
      CT.fillSelect(cat, m.categories.map(function (c) { return { id: c, name: c + (m.counts[c] ? ' (' + m.counts[c] + ')' : '') }; }), 'All categories');
      CT.fillSelect(sty, m.styles, 'All formats');
      cat.value = state.category; sty.value = state.style;
    }).catch(function () { /* filters stay empty */ }).then(load);
  });
})();
