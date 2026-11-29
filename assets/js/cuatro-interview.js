/* Interview preparation: public Q&A bank (bookmarks, progress) and the timed mock interview with rule-based feedback. */
(function () {
  'use strict';
  var CT = window.CT; var e = CT.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var DIFF = { Easy: 'easy', Medium: 'medium', Hard: 'hard' };
  var metaPromise = null;
  function meta() { if (!metaPromise) metaPromise = CT.api('GET', '/api/interview/meta'); return metaPromise; }
  function sqlIso(s) { return s ? String(s).replace(' ', 'T') + 'Z' : ''; }
  function fillSelect(sel, items, placeholder) {
    sel.innerHTML = (placeholder === null ? '' : '<option value="">' + e(placeholder) + '</option>') + items.map(function (i) {
      var v = typeof i === 'object' ? i.value : i; var l = typeof i === 'object' ? i.label : i;
      return '<option value="' + e(v) + '">' + e(l) + '</option>';
    }).join('');
  }
  function levelLabel(m, v) { var f = m.levels.filter(function (l) { return l.value === v; })[0]; return f ? f.label : v; }
  function mmss(sec) { sec = Math.max(0, Math.round(sec)); var m = Math.floor(sec / 60); var s = sec % 60; return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s; }
  function usedText(sec) { sec = Math.max(0, Math.round(sec || 0)); var m = Math.floor(sec / 60); return (m ? m + ' min ' : '') + (sec % 60) + ' sec'; }
  function chips(list, cls) { return list && list.length ? '<ul class="cx-iv-chips">' + list.map(function (k) { return '<li class="cuatro-tag ' + cls + '">' + e(k) + '</li>'; }).join('') + '</ul>' : '<p class="cuatro-muted">None</p>'; }
  function loginRedirect(msg) {
    CT.toast(msg || 'Please log in as a Job Seeker to use this feature.', true);
    setTimeout(function () { location.href = '/student-portal/login?next=' + encodeURIComponent(location.pathname + location.search); }, 1400);
  }
  /* ------------------------------------------------------------------------------ Q&A page */
  CT.on('interview-qa', function () {
    var form = $('#iv-filters'); var list = $('#iv-list'); var count = $('#iv-count'); var pager = $('#iv-pager'); var progressBox = $('#iv-progress');
    var state = { q: '', role: '', level: '', category: '', status: '', general: false, page: 1, focus: 0 };
    var mine = { loggedIn: false, bookmarks: {}, completed: {}, progress: null };
    var M; var timer = null; var token = 0;
    function url() {
      var p = new URLSearchParams();
      ['q', 'role', 'level', 'category', 'status'].forEach(function (k) { if (state[k]) p.set(k, state[k]); });
      if (state.general) p.set('include_general', '1');
      if (state.page > 1) p.set('page', state.page);
      if (state.focus) p.set('question', state.focus);
      return p;
    }
    function sync() { var s = url().toString(); history.replaceState(null, '', location.pathname + (s ? '?' + s : '')); }
    function readUrl() {
      var p = CT.qs();
      ['q', 'role', 'level', 'category', 'status'].forEach(function (k) { state[k] = p.get(k) || ''; });
      state.general = p.get('include_general') === '1'; state.page = Math.max(1, parseInt(p.get('page'), 10) || 1); state.focus = parseInt(p.get('question'), 10) || 0;
      form.q.value = state.q; form.role.value = state.role; form.level.value = state.level; form.category.value = state.category;
      if (form.status) form.status.value = state.status; form.include_general.checked = state.general;
      if (form.role.value !== state.role) state.role = form.role.value; if (form.level.value !== state.level) state.level = form.level.value; if (form.category.value !== state.category) state.category = form.category.value;
    }
    function tagRow(q) {
      return '<div class="cx-iv-card__meta"><span class="cx-iv-tag cx-iv-tag--role">' + e(q.role) + '</span><span class="cx-iv-tag">' + e(levelLabel(M, q.experience_level)) + '</span><span class="cx-iv-tag">' + e(q.category) + '</span>' +
        '<span class="cx-iv-diff cx-iv-diff--' + (DIFF[q.difficulty] || 'medium') + '">' + e(q.difficulty) + '</span>' + (mine.completed[q.id] ? '<span class="cx-iv-done"><i class="fas fa-check" aria-hidden="true"></i> Completed</span>' : '') + '</div>';
    }
    function card(q, open) {
      var bm = !!mine.bookmarks[q.id]; var done = !!mine.completed[q.id];
      return '<article class="cx-iv-card" data-id="' + q.id + '">' + tagRow(q) +
        '<h3 class="cx-iv-q">' + e(q.question) + '</h3>' +
        '<div class="cx-iv-card__actions">' +
        '<button type="button" class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-act="toggle" aria-expanded="' + (open ? 'true' : 'false') + '" aria-controls="iv-ans-' + q.id + '"><span>' + (open ? 'Hide answer' : 'Show answer') + '</span></button>' +
        '<button type="button" class="cx-iv-btn' + (bm ? ' is-on' : '') + '" data-act="bookmark" aria-pressed="' + bm + '"><i class="fas fa-bookmark" aria-hidden="true"></i> <span>' + (bm ? 'Bookmarked' : 'Bookmark') + '</span></button>' +
        '<button type="button" class="cx-iv-btn' + (done ? ' is-on' : '') + '" data-act="complete" aria-pressed="' + done + '"><i class="fas fa-check-circle" aria-hidden="true"></i> <span>' + (done ? 'Completed' : 'Mark as completed') + '</span></button></div>' +
        '<div class="cx-iv-answer" id="iv-ans-' + q.id + '"' + (open ? '' : ' hidden') + '>' +
        '<h4>Model answer</h4><p>' + e(q.answer) + '</p>' +
        '<h4>Key points to mention</h4>' + chips(q.keywords.map(function (k) { return k.split('/')[0]; }), 'cuatro-tag--ok') +
        '<div class="cx-iv-related" data-related></div></div></article>';
    }
    function paintProgress() {
      if (!mine.loggedIn || !mine.progress) { progressBox.hidden = true; return; }
      var p = mine.progress; var nb = Object.keys(mine.bookmarks).length;
      progressBox.hidden = false;
      progressBox.innerHTML = '<div class="cx-iv-progress__row"><strong>Your progress</strong><span>' + p.completed + ' of ' + p.total + ' questions completed (' + p.percent + '%)</span>' +
        '<button type="button" class="cx-iv-link" id="iv-mybm">My bookmarks (' + nb + ')</button></div>' +
        '<div class="cx-iv-bar" role="progressbar" aria-label="Questions completed" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + p.percent + '"><span style="width:' + p.percent + '%"></span></div>';
    }
    function refreshState() {
      if (!mine.loggedIn) return Promise.resolve();
      return CT.api('GET', '/api/interview/me/state').then(function (s) {
        mine.bookmarks = {}; s.bookmarks.forEach(function (i) { mine.bookmarks[i] = 1; });
        mine.completed = {}; s.completed.forEach(function (i) { mine.completed[i] = 1; });
        mine.progress = s.progress; paintProgress();
      });
    }
    function pagerHtml(d) {
      if (d.pages <= 1) return '';
      var out = '<button type="button" data-page="' + (d.page - 1) + '" ' + (d.page <= 1 ? 'disabled' : '') + ' aria-label="Previous page">&lsaquo;</button>';
      var from = Math.max(1, d.page - 2); var to = Math.min(d.pages, from + 4); from = Math.max(1, to - 4);
      for (var i = from; i <= to; i++) out += '<button type="button" data-page="' + i + '"' + (i === d.page ? ' class="active" aria-current="page"' : '') + ' aria-label="Page ' + i + '">' + i + '</button>';
      return out + '<button type="button" data-page="' + (d.page + 1) + '" ' + (d.page >= d.pages ? 'disabled' : '') + ' aria-label="Next page">&rsaquo;</button>';
    }
    function empty(msg, hint) { return '<div class="cuatro-box cuatro-empty"><h3>' + e(msg) + '</h3><p>' + e(hint) + '</p></div>'; }
    function load(keepScroll) {
      var my = ++token; sync();
      var gw = $('#iv-general-wrap'); gw.hidden = !state.role || state.role === M.allRoles;
      pager.innerHTML = ''; list.setAttribute('aria-busy', 'true');
      if (state.focus) {
        count.textContent = 'Loading question...';
        return CT.api('GET', '/api/interview/questions/' + state.focus).then(function (d) {
          if (my !== token) return; remember(d);
          list.innerHTML = '<p><button type="button" class="cx-iv-link" data-act="back">&larr; Back to all questions</button></p>' + card(d.question, true);
          count.textContent = 'Showing one question.'; showRelated($('[data-id]', list), d.related); list.setAttribute('aria-busy', 'false');
        }).catch(function (err) { if (my !== token) return; list.innerHTML = '<p><button type="button" class="cx-iv-link" data-act="back">&larr; Back to all questions</button></p>' + empty('Question not found', err.message); count.textContent = ''; list.setAttribute('aria-busy', 'false'); });
      }
      count.textContent = 'Loading questions...';
      var p = url(); p.delete('question');
      return CT.api('GET', '/api/interview/questions?' + p.toString()).then(function (d) {
        if (my !== token) return; remember(d);
        list.setAttribute('aria-busy', 'false');
        if (!d.total) {
          count.textContent = 'No questions found.';
          list.innerHTML = empty(state.status === 'bookmarked' ? 'No bookmarks yet' : 'No questions match your filters', state.status === 'bookmarked' ? 'Use the Bookmark button on a question to save it here.' : 'Try fewer filters or different words.');
          return;
        }
        var start = (d.page - 1) * d.pageSize + 1;
        count.textContent = 'Showing ' + start + '-' + (start + d.questions.length - 1) + ' of ' + d.total + ' questions';
        list.innerHTML = d.questions.map(function (q) { return card(q, false); }).join('');
        pager.innerHTML = pagerHtml(d);
        if (!keepScroll && window.scrollY > 500) $('#iv-filters').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }).catch(function (err) {
        if (my !== token) return;
        list.setAttribute('aria-busy', 'false'); count.textContent = '';
        list.innerHTML = '<div class="cuatro-notice cuatro-notice--err" role="alert">' + e(err.message) + ' <button type="button" class="cuatro-btn-link" data-act="retry">Try again</button></div>';
      });
    }
    function showRelated(cardEl, rel) {
      var box = $('[data-related]', cardEl); if (!box) return;
      box.innerHTML = rel && rel.length ? '<h4>Related questions</h4><ul>' + rel.map(function (r) { return '<li><button type="button" class="cx-iv-link" data-focus="' + r.id + '">' + e(r.question) + '</button> <span class="cuatro-muted">' + e(r.role) + ' &middot; ' + e(r.category) + '</span></li>'; }).join('') + '</ul>' : '';
      box.setAttribute('data-loaded', '1');
    }
    function setFocus(id) { state.focus = id; load(); window.scrollTo({ top: Math.max(0, $('#iv-filters').getBoundingClientRect().top + window.scrollY - 120), behavior: 'smooth' }); }
    function changed() { state.page = 1; state.focus = 0; clearTimeout(timer); load(); }
    form.addEventListener('submit', function (ev) { ev.preventDefault(); });
    form.q.addEventListener('input', function () { state.q = form.q.value.trim(); clearTimeout(timer); timer = setTimeout(changed, 300); });
    ['role', 'level', 'category'].forEach(function (k) { form[k].addEventListener('change', function () { state[k] = form[k].value; if (k === 'role' && !state.role) { state.general = false; form.include_general.checked = false; } changed(); }); });
    if (form.status) form.status.addEventListener('change', function () { state.status = form.status.value; changed(); });
    form.include_general.addEventListener('change', function () { state.general = form.include_general.checked; changed(); });
    $('#iv-clear').addEventListener('click', function () { state = { q: '', role: '', level: '', category: '', status: '', general: false, page: 1, focus: 0 }; form.reset(); changed(); });
    pager.addEventListener('click', function (ev) { var b = ev.target.closest('button[data-page]'); if (!b || b.disabled) return; state.page = Number(b.getAttribute('data-page')); load(); });
    progressBox.addEventListener('click', function (ev) { if (ev.target.id === 'iv-mybm') { state.status = 'bookmarked'; form.status.value = 'bookmarked'; changed(); } });
    list.addEventListener('click', function (ev) {
      var f = ev.target.closest('[data-focus]'); if (f) { setFocus(Number(f.getAttribute('data-focus'))); return; }
      var b = ev.target.closest('[data-act]'); if (!b) return;
      var act = b.getAttribute('data-act');
      if (act === 'back') { state.focus = 0; load(); return; }
      if (act === 'retry') { load(); return; }
      var cardEl = b.closest('.cx-iv-card'); if (!cardEl) return; var id = Number(cardEl.getAttribute('data-id'));
      if (act === 'toggle') {
        var panel = $('#iv-ans-' + id); var open = panel.hidden;
        panel.hidden = !open; b.setAttribute('aria-expanded', String(open)); b.querySelector('span').textContent = open ? 'Hide answer' : 'Show answer';
        var rel = $('[data-related]', cardEl);
        if (open && rel && !rel.getAttribute('data-loaded')) CT.api('GET', '/api/interview/questions/' + id + '/related?limit=4').then(function (d) { showRelated(cardEl, d.related); }).catch(function () { /* related questions are optional */ });
        return;
      }
      if (!mine.loggedIn) { loginRedirect('Please log in as a Job Seeker to bookmark questions and track your progress.'); return; }
      var key = act === 'bookmark' ? 'bookmarks' : 'completed'; var was = !!mine[key][id];
      b.disabled = true;
      CT.api(was ? 'DELETE' : 'POST', '/api/interview/me/questions/' + id + '/' + act).then(function () {
        return refreshState();
      }).then(function () {
        CT.toast(act === 'bookmark' ? (was ? 'Bookmark removed' : 'Question bookmarked') : (was ? 'Marked as not completed' : 'Marked as completed'));
        if (state.status && !state.focus) return load(true);
        var open = !$('#iv-ans-' + id).hidden; var fresh = document.createElement('div'); fresh.innerHTML = cardHtmlFor(cardEl, id, open);
        var related = $('[data-related]', cardEl);
        cardEl.replaceWith(fresh.firstChild);
        var again = $('[data-id="' + id + '"]', list); var nb = $('[data-related]', again); if (related && nb && related.innerHTML) { nb.innerHTML = related.innerHTML; nb.setAttribute('data-loaded', '1'); }
        var nbtn = $('[data-act="' + act + '"]', again); if (nbtn) nbtn.focus();
      }).catch(function (err) { if (err.status === 401) return loginRedirect(); CT.toast(err.message, true); b.disabled = false; });
    });
    var cache = {};
    function cardHtmlFor(cardEl, id, open) { return card(cache[id], open); }
    // keep the loaded questions so a card can be redrawn after bookmarking
    function remember(d) { (d.questions || (d.question ? [d.question] : [])).forEach(function (q) { cache[q.id] = q; }); }
    Promise.all([meta(), CT.session()]).then(function (r) {
      M = r[0]; var s = r[1];
      fillSelect(form.role, M.roles, 'All job roles'); fillSelect(form.level, M.levels, 'All levels'); fillSelect(form.category, M.categories, 'All categories');
      mine.loggedIn = !!(s.user && s.user.role === 'student');
      $('#iv-status-wrap').hidden = !mine.loggedIn;
      readUrl();
      return refreshState();
    }).then(function () { return load(true); }).catch(function (err) {
      count.textContent = ''; list.innerHTML = '<div class="cuatro-notice cuatro-notice--err" role="alert">' + e(err.message) + '</div>';
    });
  });
  /* ------------------------------------------------------------------------------ Mock interview page */
  CT.on('mock-interview', function () {
    var app = $('#mi-app'); var M; var user; var iv = null; var cur = 0; var drafts = {}; var tick = null; var endAt = 0; var lastAnnounce = -1;
    var draftKey = function (pos) { return 'iv-draft-' + iv.id + '-' + pos; };
    function saveDraft(pos, v) { drafts[pos] = v; try { sessionStorage.setItem(draftKey(pos), v); } catch (x) { /* storage unavailable */ } }
    function loadDraft(pos) { if (drafts[pos] !== undefined) return drafts[pos]; try { return sessionStorage.getItem(draftKey(pos)) || ''; } catch (x) { return ''; } }
    function stopTimer() { if (tick) { clearInterval(tick); tick = null; } }
    function setUrl(id) { history.replaceState(null, '', location.pathname + (id ? '?session=' + id : '')); }
    function fail(err) { app.innerHTML = '<div class="cuatro-notice cuatro-notice--err" role="alert">' + e(err.message || 'Something went wrong.') + '</div><p><a class="ostech-btn ostech-btn--secondary" href="mock-interview.html"><span>Back to mock interviews</span></a></p>'; }
    /* ---- sign in prompt */
    function renderSignIn(isAdmin) {
      app.innerHTML = '<div class="cuatro-box cx-iv-signin"><h3>' + (isAdmin ? 'Mock interviews are for Job Seeker accounts' : 'Sign in to start a mock interview') + '</h3>' +
        '<p class="cuatro-muted">' + (isAdmin ? 'Please sign out of the administrator account and use a Job Seeker account.' : 'Your results and history are saved to your Job Seeker account so you can review them later. You can still browse model answers without signing in.') + '</p>' +
        '<div class="cx-iv-actions-row">' + (isAdmin ? '' : '<a class="ostech-btn" href="' + '/student-portal/login?next=' + encodeURIComponent(location.pathname + location.search) + '"><span>Log in</span></a><a class="ostech-btn ostech-btn--secondary" href="/student-portal/register"><span>Create a free account</span></a>') + '<a class="ostech-btn ostech-btn--secondary" href="interview-qa.html"><span>Browse Q&amp;A</span></a></div></div>';
    }
    /* ---- setup + history */
    function renderSetup(msg) {
      stopTimer(); iv = null; setUrl(0);
      app.innerHTML = '<div class="row gutter-y-30"><div class="col-lg-5"><form class="cuatro-box cuatro-form cx-iv-setup" id="mi-form" novalidate><h3>Start a mock interview</h3>' +
        (msg ? '<div class="cuatro-notice" role="status">' + msg + '</div>' : '') +
        '<div class="cf-group"><label for="mi-role">Job role</label><select id="mi-role" name="role"></select><div class="cf-error" data-error-for="role"></div></div>' +
        '<div class="cf-group"><label for="mi-level">Experience level</label><select id="mi-level" name="level"></select><div class="cf-error" data-error-for="level"></div></div>' +
        '<div class="cf-group"><label for="mi-category">Interview type</label><select id="mi-category" name="category"></select><div class="cf-error" data-error-for="category"></div></div>' +
        '<fieldset class="cf-group cx-iv-countset"><legend class="cf-label">Number of questions</legend><div class="cx-iv-pills">' + M.mockCounts.map(function (n, i) { return '<label class="cx-pill"><input type="radio" name="count" value="' + n + '"' + (i === 0 ? ' checked' : '') + '><span>' + n + ' questions</span></label>'; }).join('') + '</div><div class="cf-error" data-error-for="count"></div></fieldset>' +
        '<p class="cuatro-muted" id="mi-time" aria-live="polite"></p>' +
        '<div class="cf-status" role="status" aria-live="polite"></div>' +
        '<button type="submit" class="ostech-btn"><span>Start interview</span></button></form></div>' +
        '<div class="col-lg-7"><div class="cuatro-box"><div class="cuatro-box__head"><h3>Your interview history</h3></div><div id="mi-history"><p class="cuatro-muted">Loading history...</p></div></div></div></div>';
      var f = $('#mi-form');
      fillSelect(f.role, M.roles, null); fillSelect(f.level, M.levels, null); fillSelect(f.category, M.mockCategories, null);
      f.role.value = M.roles[0]; f.level.value = 'Fresher'; f.category.value = 'Mixed';
      var pr = CT.qs().get('role'); if (pr && M.roles.indexOf(pr) >= 0) f.role.value = pr;
      var timeNote = function () { var n = Number(f.count.value || 5); $('#mi-time').textContent = 'Time limit: ' + (n * M.settings.minutes_per_question) + ' minutes (' + M.settings.minutes_per_question + ' minutes per question). The timer starts when you press Start.'; };
      f.addEventListener('change', timeNote); timeNote();
      CT.bindForm(f, function (v) {
        return CT.api('POST', '/api/interview/mock/sessions', { role: v.role, level: v.level, category: v.category, count: Number(f.count.value) }).catch(function (err) {
          if (err.status === 409 && err.message && /in progress/.test(err.message)) { return CT.api('GET', '/api/interview/mock/sessions').then(function (h) { var a = h.sessions.filter(function (s) { return s.status === 'in_progress'; })[0]; if (a) { err.message += ' Use the Resume button in your history.'; } throw err; }); }
          throw err;
        });
      }, function (r) { openSession(r.interview); });
      loadHistory();
    }
    function loadHistory() {
      CT.api('GET', '/api/interview/mock/sessions').then(function (d) {
        var box = $('#mi-history'); if (!box) return;
        if (!d.sessions.length) { box.innerHTML = '<div class="cuatro-empty"><h3>No interviews yet</h3><p>Your finished interviews appear here with scores and full feedback.</p></div>'; return; }
        box.innerHTML = '<div class="cuatro-table-wrap"><table class="cuatro-table cx-iv-table"><caption class="cx-sr">Your mock interviews</caption><thead><tr><th scope="col">Date</th><th scope="col">Role</th><th scope="col">Type</th><th scope="col">Score</th><th scope="col">Status</th><th scope="col"><span class="cx-sr">Action</span></th></tr></thead><tbody>' +
          d.sessions.map(function (s) {
            var label = s.status === 'in_progress' ? 'In progress' : s.status === 'expired' ? 'Time ran out' : 'Finished';
            return '<tr><td>' + e(CT.fmtDate(sqlIso(s.started_at), true)) + '</td><td>' + e(s.role) + '<br><span class="cuatro-muted">' + e(s.experience_level) + ' &middot; ' + s.num_questions + ' questions</span></td><td>' + e(s.category) + '</td>' +
              '<td>' + (s.status === 'in_progress' ? '&ndash;' : '<strong>' + (s.overall_score === null ? 0 : s.overall_score) + '%</strong>') + '</td><td><span class="cuatro-badge cuatro-badge--' + (s.status === 'in_progress' ? 'draft' : 'published') + '">' + label + '</span></td>' +
              '<td><a class="cx-link" href="mock-interview.html?session=' + s.id + '" data-open="' + s.id + '">' + (s.status === 'in_progress' ? 'Resume' : 'View result') + '</a></td></tr>';
          }).join('') + '</tbody></table></div>';
      }).catch(function (err) { var box = $('#mi-history'); if (box) box.innerHTML = '<div class="cuatro-notice cuatro-notice--err" role="alert">' + e(err.message) + '</div>'; });
    }
    app.addEventListener('click', function (ev) {
      var a = ev.target.closest('a[data-open]');
      if (a) { ev.preventDefault(); app.innerHTML = '<p class="cuatro-muted">Loading interview...</p>'; CT.api('GET', '/api/interview/mock/sessions/' + a.getAttribute('data-open')).then(function (r) { openSession(r.interview); }).catch(fail); }
    });
    /* ---- running interview */
    function openSession(s) {
      iv = s; setUrl(s.id); drafts = {};
      if (s.status !== 'in_progress') { renderResults(); return; }
      cur = 0; for (var i = 0; i < s.questions.length; i++) { if (!s.questions[i].answered) { cur = i; break; } }
      endAt = Date.now() + s.remaining_sec * 1000; lastAnnounce = -1;
      stopTimer(); tick = setInterval(onTick, 500);
      renderRun();
    }
    function remaining() { return Math.max(0, Math.ceil((endAt - Date.now()) / 1000)); }
    function onTick() {
      var left = remaining(); var t = $('#mi-timer');
      if (t) { t.textContent = mmss(left); t.parentNode.classList.toggle('is-low', left <= 60); }
      var mark = left <= 60 ? (left === 60 || left === 30 || left === 10 || left === 0 ? left : -1) : (left % 60 === 0 ? left : -1);
      if (mark >= 0 && mark !== lastAnnounce) { lastAnnounce = mark; var a = $('#mi-announce'); if (a) a.textContent = left === 0 ? 'Time is up.' : (left >= 60 ? (left / 60) + ' minutes remaining.' : left + ' seconds remaining.'); }
      if (left <= 0) { stopTimer(); timeUp(); }
    }
    function timeUp() {
      var ta = $('#mi-answer'); var pending = ta && !iv.questions[cur].answered && ta.value.trim() ? ta.value.trim() : '';
      var finish = function () { return CT.api('POST', '/api/interview/mock/sessions/' + iv.id + '/finish', {}); };
      // an answer that is still being written is submitted once (the server allows a few seconds of network delay)
      (pending ? CT.api('PUT', '/api/interview/mock/sessions/' + iv.id + '/answers/' + iv.questions[cur].position, { answer: pending }).catch(function () { return null; }) : Promise.resolve())
        .then(finish).then(function (r) { iv = r.interview; renderResults(); CT.toast('Time is up. Your interview was submitted.'); }).catch(fail);
    }
    function jumpList() {
      return '<nav class="cx-iv-jump" aria-label="Question navigator"><ol>' + iv.questions.map(function (q, i) {
        return '<li><button type="button" data-jump="' + i + '" class="' + (q.answered ? 'is-done ' : '') + (i === cur ? 'is-cur' : '') + '"' + (i === cur ? ' aria-current="step"' : '') + ' aria-label="Question ' + (i + 1) + ', ' + (q.answered ? 'answered' : 'not answered') + (i === cur ? ', current' : '') + '">' + (i + 1) + '</button></li>';
      }).join('') + '</ol><p class="cx-iv-legend"><span class="is-done"></span> Answered <span></span> Not answered</p></nav>';
    }
    function bars(r) {
      if (!r.parts) return '';
      var row = function (label, p) { var pc = p.max ? Math.round(p.points * 100 / p.max) : 0; return '<li><span>' + label + '</span><div class="cx-iv-bar cx-iv-bar--sm" role="img" aria-label="' + label + ' ' + p.points + ' of ' + p.max + '"><span style="width:' + pc + '%"></span></div><b>' + p.points + ' / ' + p.max + '</b></li>'; };
      return '<ul class="cx-iv-parts">' + row('Keywords', r.parts.keywords) + row('Length', r.parts.length) + row('Structure', r.parts.structure) + '</ul>' + (r.penalty ? '<p class="cuatro-muted">Filler-word penalty: -' + r.penalty + ' points.</p>' : '');
    }
    function feedback(r, withModel) {
      return '<div class="cx-iv-fb"><div class="cx-iv-fb__top"><div class="cx-iv-score cx-iv-score--sm" style="--p:' + r.score + '"><b>' + r.score + '%</b></div><div><strong>' + e(r.rating) + '</strong><p class="cuatro-muted">' + r.wordCount + ' words &middot; rule-based score</p></div></div>' + bars(r) +
        '<h4>Key points you covered</h4>' + chips(r.matched, 'cuatro-tag--ok') + '<h4>Key points missing</h4>' + chips(r.missing, 'cuatro-tag--miss') +
        (r.structure && r.structure.missing && r.structure.missing.length ? '<h4>Structure to improve</h4>' + chips(r.structure.missing, 'cuatro-tag--extra') : '') +
        (r.tips && r.tips.length ? '<h4>How to improve</h4><ul class="cx-iv-tips">' + r.tips.map(function (t) { return '<li>' + e(t) + '</li>'; }).join('') + '</ul>' : '') +
        (withModel !== false ? '<h4>Model answer</h4><p class="cx-iv-model">' + e(r.model_answer) + '</p>' : '') + '</div>';
    }
    function renderRun() {
      var q = iv.questions[cur]; var n = iv.questions.length; var locked = q.answered; var text = locked ? q.answer_text : loadDraft(q.position);
      app.innerHTML = '<div class="cx-iv-run"><div class="cx-iv-bar-top"><div><strong>' + e(iv.role) + '</strong> <span class="cuatro-muted">&middot; ' + e(iv.experience_level) + ' &middot; ' + e(iv.category) + '</span></div>' +
        '<div class="cx-iv-timer" role="timer" aria-label="Time remaining"><i class="far fa-clock" aria-hidden="true"></i> <span id="mi-timer">' + mmss(remaining()) + '</span></div></div>' +
        '<p class="cx-sr" id="mi-announce" role="status" aria-live="polite"></p>' +
        '<div class="cx-iv-progress__row"><span>Question ' + (cur + 1) + ' of ' + n + '</span><span>' + iv.questions.filter(function (x) { return x.answered; }).length + ' answered</span></div>' +
        '<div class="cx-iv-bar" role="progressbar" aria-label="Interview progress" aria-valuemin="0" aria-valuemax="' + n + '" aria-valuenow="' + iv.questions.filter(function (x) { return x.answered; }).length + '"><span style="width:' + (iv.questions.filter(function (x) { return x.answered; }).length * 100 / n) + '%"></span></div>' +
        (iv.notes && iv.notes.length ? '<p class="cuatro-muted cx-iv-notes"><i class="fas fa-info-circle" aria-hidden="true"></i> ' + e(iv.notes.join(' ')) + '</p>' : '') +
        '<div class="row gutter-y-30"><div class="col-lg-8"><section class="cuatro-box cx-iv-qbox" aria-labelledby="mi-q"><span class="cx-iv-tag">' + e(q.category) + '</span><h3 id="mi-q" tabindex="-1">' + e(q.question) + '</h3>' +
        '<div class="cf-group"><label for="mi-answer">Your answer</label><textarea id="mi-answer" rows="9" maxlength="5000" ' + (locked ? 'readonly' : '') + ' aria-describedby="mi-words" placeholder="Type your answer here. Explain your points in full sentences.">' + e(text) + '</textarea>' +
        '<div class="cx-iv-words" id="mi-words" aria-live="off"></div><div class="cf-error" id="mi-err" role="alert"></div></div>' +
        '<div class="cx-iv-nav"><button type="button" class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-nav="-1" ' + (cur === 0 ? 'disabled' : '') + '><span>&larr; Previous</span></button>' +
        (locked ? '<span class="cuatro-badge cuatro-badge--published">Answer submitted</span>' : '<button type="button" class="ostech-btn cuatro-btn-sm" id="mi-submit"><span>Submit answer</span></button>') +
        '<button type="button" class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-nav="1" ' + (cur === n - 1 ? 'disabled' : '') + '><span>Next &rarr;</span></button></div>' +
        (locked ? feedback(q.result) : '<p class="cuatro-muted cx-iv-hint">Once you submit an answer it is scored and locked, and the model answer is shown. Press Ctrl+Enter to submit.</p>') + '</section></div>' +
        '<div class="col-lg-4">' + jumpList() + '<button type="button" class="ostech-btn cx-iv-finish" id="mi-finish"><span>Finish interview</span></button></div></div></div>';
      var ta = $('#mi-answer'); var words = function () { var c = (ta.value.trim().match(/\S+/g) || []).length; $('#mi-words').textContent = c + (c === 1 ? ' word' : ' words') + ' \u00B7 ' + ta.value.length + ' / 5000 characters'; };
      words();
      ta.addEventListener('input', function () { words(); if (!locked) saveDraft(q.position, ta.value); $('#mi-err').textContent = ''; });
      ta.addEventListener('keydown', function (ev) { if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && !locked) { ev.preventDefault(); submit(); } });
      var sb = $('#mi-submit'); if (sb) sb.addEventListener('click', submit);
      $('#mi-finish').addEventListener('click', finish);
      if (!ta.readOnly && !app.hasAttribute('data-first')) { /* focus stays on the page heading for screen readers */ }
      onTick();
    }
    app.addEventListener('click', function (ev) {
      if (!iv || iv.status !== 'in_progress') return;
      var j = ev.target.closest('[data-jump]'); var nv = ev.target.closest('[data-nav]');
      var go = j ? Number(j.getAttribute('data-jump')) : nv ? cur + Number(nv.getAttribute('data-nav')) : null;
      if (go === null || go < 0 || go >= iv.questions.length) return;
      var ta = $('#mi-answer'); if (ta && !ta.readOnly) saveDraft(iv.questions[cur].position, ta.value);
      cur = go; renderRun(); var h = $('#mi-q'); if (h) h.focus();
    });
    function submit() {
      var q = iv.questions[cur]; var ta = $('#mi-answer'); var err = $('#mi-err'); var btn = $('#mi-submit');
      if (!ta.value.trim()) { err.textContent = 'Write an answer before submitting.'; ta.focus(); return; }
      btn.disabled = true; btn.firstChild.textContent = 'Scoring...';
      CT.api('PUT', '/api/interview/mock/sessions/' + iv.id + '/answers/' + q.position, { answer: ta.value.trim() }).then(function (r) {
        q.answered = true; q.answer_text = ta.value.trim(); q.result = r.result;
        try { sessionStorage.removeItem(draftKey(q.position)); } catch (x) { /* ignore */ }
        renderRun(); var fb = $('.cx-iv-fb'); if (fb) { fb.setAttribute('tabindex', '-1'); fb.focus({ preventScroll: true }); fb.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
        var a = $('#mi-announce'); if (a) a.textContent = 'Answer scored: ' + r.result.score + ' percent, ' + r.result.rating + '.';
      }).catch(function (e2) {
        if (e2.status === 409) { return CT.api('GET', '/api/interview/mock/sessions/' + iv.id).then(function (r) { iv = r.interview; if (iv.status !== 'in_progress') { stopTimer(); renderResults(); CT.toast(e2.message, true); } else { renderRun(); $('#mi-err').textContent = e2.message; } }); }
        err.textContent = e2.message; if (e2.fields && e2.fields.answer) err.textContent = e2.fields.answer; btn.disabled = false; btn.firstChild.textContent = 'Submit answer';
      }).catch(fail);
    }
    function finish() {
      var left = iv.questions.filter(function (x) { return !x.answered; }).length;
      if (!window.confirm(left ? 'You have ' + left + ' unanswered question' + (left === 1 ? '' : 's') + '. Unanswered questions score 0. Finish the interview now?' : 'Finish the interview and see your results?')) return;
      stopTimer();
      CT.api('POST', '/api/interview/mock/sessions/' + iv.id + '/finish', {}).then(function (r) { iv = r.interview; renderResults(); }).catch(fail);
    }
    /* ---- results */
    function renderResults() {
      stopTimer(); var s = iv.summary; setUrl(iv.id);
      if (!s) { fail({ message: 'The results for this interview are not available.' }); return; }
      app.innerHTML = '<div class="cx-iv-results" aria-live="polite"><div class="cuatro-box cx-iv-hero"><div class="cx-iv-score" style="--p:' + s.overall + '" role="img" aria-label="Overall score ' + s.overall + ' percent"><b>' + s.overall + '%</b><span>' + e(s.rating) + '</span></div>' +
        '<div><h3>' + (iv.status === 'expired' ? 'Time ran out: interview results' : 'Interview results') + '</h3><p>' + e(iv.role) + ' &middot; ' + e(iv.experience_level) + ' &middot; ' + e(iv.category) + '</p>' +
        '<ul class="cx-iv-facts"><li><b>' + s.answered + ' of ' + s.total + '</b> questions answered</li><li><b>' + e(usedText(s.timeUsedSec)) + '</b> used of ' + e(usedText(s.timeLimitSec)) + '</li><li>Completed ' + e(CT.fmtDate(sqlIso(iv.finished_at), true)) + '</li></ul>' +
        '<p class="cuatro-muted">Scores come from rule-based checks (keywords, length and answer structure). They are a practice guide, not AI and not a hiring decision.</p></div></div>' +
        '<div class="row gutter-y-30"><div class="col-lg-6"><div class="cuatro-box"><h3>Score by category</h3>' + s.categories.map(function (c) { return '<div class="cx-iv-cat"><div class="cx-iv-cat__row"><span>' + e(c.category) + ' <span class="cuatro-muted">(' + c.answered + '/' + c.questions + ' answered)</span></span><b>' + c.score + '%</b></div><div class="cx-iv-bar cx-iv-bar--sm" role="img" aria-label="' + e(c.category) + ' ' + c.score + ' percent"><span style="width:' + c.score + '%"></span></div></div>'; }).join('') + '</div></div>' +
        '<div class="col-lg-6"><div class="cuatro-box"><h3>Strengths</h3><ul class="cx-iv-tips cx-iv-tips--ok">' + s.strengths.map(function (t) { return '<li>' + e(t) + '</li>'; }).join('') + '</ul><h3>What to improve</h3><ul class="cx-iv-tips">' + s.improvements.map(function (t) { return '<li>' + e(t) + '</li>'; }).join('') + '</ul></div></div></div>' +
        '<div class="cuatro-box"><h3>Question by question</h3>' + iv.questions.map(function (q) {
          var r = q.result; var sc = q.answered ? r.score : 0;
          return '<details class="cx-iv-det"><summary><span class="cx-iv-det__n">Q' + q.position + '</span><span class="cx-iv-det__q">' + e(q.question) + '</span><span class="cx-iv-tag">' + e(q.category) + '</span><b class="cx-iv-det__s' + (q.answered ? '' : ' is-none') + '">' + (q.answered ? sc + '%' : 'Not answered') + '</b></summary><div class="cx-iv-det__body">' +
            (q.answered ? '<h4>Your answer</h4><p class="cx-iv-yours">' + e(q.answer_text) + '</p>' + feedback(r) : '<p class="cuatro-muted">You did not answer this question. Model answer:</p><p class="cx-iv-model">' + e(r.model_answer) + '</p>' + (r.missing && r.missing.length ? '<h4>Key points to cover</h4>' + chips(r.missing, 'cuatro-tag--miss') : '')) + '</div></details>';
        }).join('') + '</div>' +
        '<div class="cx-iv-actions-row"><button type="button" class="ostech-btn" id="mi-again"><span>Start another interview</span></button><a class="ostech-btn ostech-btn--secondary" href="interview-qa.html?role=' + encodeURIComponent(iv.role) + '"><span>Practise ' + e(iv.role) + ' questions</span></a></div></div>';
      $('#mi-again').addEventListener('click', function () { renderSetup(); });
      var hd = $('.cx-iv-hero h3'); if (hd) { hd.setAttribute('tabindex', '-1'); hd.focus({ preventScroll: true }); }
    }
    /* ---- boot */
    Promise.all([meta(), CT.session()]).then(function (r) {
      M = r[0]; user = r[1].user;
      if (!user) return renderSignIn(false);
      if (user.role !== 'student') return renderSignIn(true);
      var sid = parseInt(CT.qs().get('session'), 10);
      if (sid) return CT.api('GET', '/api/interview/mock/sessions/' + sid).then(function (d) { openSession(d.interview); }).catch(function (err) { renderSetup('<span>' + e(err.message) + '</span>'); });
      renderSetup();
    }).catch(fail);
  });
})();
