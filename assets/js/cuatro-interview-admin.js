/* Admin: interview question bank (list, filters, publish, delete), question editor and rule-based scoring settings. */
(function () {
  'use strict';
  var CT = window.CT; var e = CT.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var API = '/api/interview/admin';
  function opts(list, sel, first) {
    return (first ? '<option value="">' + e(first) + '</option>' : '') + list.map(function (i) {
      var v = typeof i === 'object' ? i.value : i; var l = typeof i === 'object' ? i.label : i;
      return '<option value="' + e(v) + '"' + (String(v) === String(sel) ? ' selected' : '') + '>' + e(l) + '</option>';
    }).join('');
  }
  var metaP = null;
  function meta() { if (!metaP) metaP = CT.api('GET', '/api/interview/meta'); return metaP; }
  /* ------------------------------------------------------------------------------ list + settings */
  CT.on('admin-interview-questions', function () {
    CT.portalView(function (app) {
      return meta().then(function (M) {
        var tab = CT.qs().get('tab') === 'settings' ? 'settings' : 'questions';
        var st = { q: '', role: '', level: '', category: '', published: '', page: 1 };
        app.innerHTML = '<div class="cuatro-box__head"><h3>Interview questions</h3><a class="ostech-btn cuatro-btn-sm" href="/admin-portal/interview-question-edit"><span>Add question</span></a></div>' +
          '<div class="cx-iv-admin-tabs" role="tablist" aria-label="Interview administration"><button type="button" role="tab" id="tab-questions" aria-selected="false" aria-controls="iv-pane">Questions</button><button type="button" role="tab" id="tab-settings" aria-selected="false" aria-controls="iv-pane">Scoring settings</button></div>' +
          '<div id="iv-pane" role="tabpanel" aria-live="polite"></div>';
        var pane = $('#iv-pane');
        function setTab(t) {
          tab = t; ['questions', 'settings'].forEach(function (k) { $('#tab-' + k).setAttribute('aria-selected', String(k === t)); });
          history.replaceState(null, '', location.pathname + (t === 'settings' ? '?tab=settings' : ''));
          if (t === 'settings') renderSettings(); else renderQuestions();
        }
        $('#tab-questions').addEventListener('click', function () { setTab('questions'); });
        $('#tab-settings').addEventListener('click', function () { setTab('settings'); });
        /* ---- questions */
        function renderQuestions() {
          pane.innerHTML = '<div id="iv-stats" class="cuatro-stats"></div>' +
            '<form class="cuatro-toolbar" id="iv-f" role="search"><input type="search" name="q" placeholder="Search question, answer or keyword" aria-label="Search" value="' + e(st.q) + '">' +
            '<select name="role" aria-label="Role">' + opts(M.roles, st.role, 'All roles') + '</select><select name="level" aria-label="Experience level">' + opts(M.levels, st.level, 'All levels') + '</select>' +
            '<select name="category" aria-label="Category">' + opts(M.categories, st.category, 'All categories') + '</select>' +
            '<select name="published" aria-label="Status"><option value="">Any status</option><option value="1"' + (st.published === '1' ? ' selected' : '') + '>Published</option><option value="0"' + (st.published === '0' ? ' selected' : '') + '>Unpublished</option></select>' +
            '<button type="submit" class="ostech-btn cuatro-btn-sm"><span>Search</span></button></form><div id="iv-table"><p class="cuatro-muted">Loading...</p></div>';
          var f = $('#iv-f');
          f.addEventListener('submit', function (ev) { ev.preventDefault(); read(); st.page = 1; loadList(); });
          ['role', 'level', 'category', 'published'].forEach(function (n) { f[n].addEventListener('change', function () { read(); st.page = 1; loadList(); }); });
          function read() { st.q = f.q.value.trim(); st.role = f.role.value; st.level = f.level.value; st.category = f.category.value; st.published = f.published.value; }
          loadList();
        }
        function loadList() {
          var p = new URLSearchParams(); ['q', 'role', 'level', 'category', 'published'].forEach(function (k) { if (st[k]) p.set(k, st[k]); }); p.set('page', st.page); p.set('page_size', 15); p.set('order', 'newest');
          CT.api('GET', API + '/questions?' + p.toString()).then(function (d) {
            var box = $('#iv-table'); if (!box) return;
            $('#iv-stats').innerHTML = [['Total questions', d.counts.total], ['Published', d.counts.published], ['Unpublished', d.counts.unpublished]].map(function (s) { return '<div class="cuatro-stat"><strong>' + s[1] + '</strong><span>' + s[0] + '</span></div>'; }).join('');
            if (!d.total) { box.innerHTML = '<div class="cuatro-box cuatro-empty"><h3>No questions found</h3><p>Change the filters or add a new question.</p></div>'; return; }
            box.innerHTML = '<div class="cuatro-table-wrap"><table class="cuatro-table"><caption class="cx-sr">Interview questions</caption><thead><tr><th scope="col">ID</th><th scope="col">Question</th><th scope="col">Role</th><th scope="col">Level</th><th scope="col">Category</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead><tbody>' +
              d.questions.map(function (q) {
                return '<tr data-id="' + q.id + '"><td>' + q.id + '</td><td class="cx-iv-table-q"><a href="/admin-portal/interview-question-edit?id=' + q.id + '">' + e(q.question) + '</a><br><span class="cuatro-muted">' + e(q.difficulty) + ' &middot; ' + q.keywords.length + ' keywords</span></td><td>' + e(q.role) + '</td><td>' + e(q.experience_level) + '</td><td>' + e(q.category) + '</td>' +
                  '<td>' + CT.badge(q.is_published ? 'Published' : 'Draft').replace('>Draft<', '>Unpublished<') + '</td><td><div class="cx-iv-rowbtns"><a class="cuatro-btn-link" href="/admin-portal/interview-question-edit?id=' + q.id + '">Edit</a>' +
                  '<button type="button" class="cuatro-btn-link" data-act="publish" data-on="' + (q.is_published ? 0 : 1) + '">' + (q.is_published ? 'Unpublish' : 'Publish') + '</button>' +
                  '<button type="button" class="cuatro-btn-link cx-iv-danger" data-act="delete">Delete</button></div></td></tr>';
              }).join('') + '</tbody></table></div><p class="cuatro-muted" role="status">Showing page ' + d.page + ' of ' + d.pages + ' (' + d.total + ' questions)</p>' +
              (d.pages > 1 ? '<nav class="cuatro-pagination" aria-label="Question pages"><button type="button" data-page="' + (d.page - 1) + '"' + (d.page <= 1 ? ' disabled' : '') + '>&lsaquo;</button><button type="button" class="active" aria-current="page" disabled>' + d.page + '</button><button type="button" data-page="' + (d.page + 1) + '"' + (d.page >= d.pages ? ' disabled' : '') + '>&rsaquo;</button></nav>' : '');
          }).catch(function (err) { var box = $('#iv-table'); if (box) box.innerHTML = '<div class="cuatro-notice cuatro-notice--err" role="alert">' + e(err.message) + '</div>'; });
        }
        pane.addEventListener('click', function (ev) {
          var pg = ev.target.closest('button[data-page]'); if (pg && !pg.disabled) { st.page = Number(pg.getAttribute('data-page')); loadList(); return; }
          var b = ev.target.closest('button[data-act]'); if (!b) return; var tr = b.closest('tr'); var id = tr.getAttribute('data-id');
          if (b.getAttribute('data-act') === 'publish') {
            b.disabled = true;
            CT.api('POST', API + '/questions/' + id + '/publish', { published: b.getAttribute('data-on') === '1' }).then(function () { CT.toast('Question updated'); loadList(); }).catch(function (err) { CT.toast(err.message, true); b.disabled = false; });
          } else if (b.getAttribute('data-act') === 'delete') {
            if (!window.confirm('Delete question #' + id + ' permanently? Student bookmarks and progress for it are removed too. Saved interview results keep their own copy.')) return;
            CT.api('DELETE', API + '/questions/' + id).then(function () { CT.toast('Question deleted'); loadList(); }).catch(function (err) { CT.toast(err.message, true); });
          }
        });
        /* ---- settings */
        function renderSettings() {
          pane.innerHTML = '<p class="cuatro-muted">Loading settings...</p>';
          CT.api('GET', API + '/settings').then(function (d) {
            var groups = [['Score weights (must add up to 100)', ['weight_keywords', 'weight_length', 'weight_structure']], ['Keyword rule', ['keyword_full_ratio']], ['Length rules (words)', ['very_short_words', 'min_words', 'ideal_min_words', 'ideal_max_words']], ['Penalties, caps and marks', ['filler_penalty_max', 'short_answer_cap', 'pass_mark', 'strong_mark']], ['Timing', ['minutes_per_question']]];
            var field = function (k) {
              var m = d.meta[k];
              return '<div class="cf-group"><label for="s-' + k + '">' + e(m.label) + '</label><input id="s-' + k + '" name="' + k + '" type="number" inputmode="decimal" min="' + m.min + '" max="' + m.max + '" step="' + (m.integer ? 1 : 0.05) + '" value="' + e(d.settings[k]) + '" aria-describedby="h-' + k + '"><small class="cf-help" id="h-' + k + '">' + e(m.help) + ' Default ' + d.defaults[k] + '.</small><div class="cf-error" data-error-for="' + k + '"></div></div>';
            };
            pane.innerHTML = '<div class="cuatro-box"><h3>Rule-based scoring settings</h3><p class="cuatro-muted">' + e(d.note) + ' The same answer always gets the same score under the same settings. Changes apply to answers scored after you save.</p>' +
              '<form class="cuatro-form" id="iv-set" novalidate><div class="cx-iv-sum" id="iv-sum" role="status"></div>' +
              groups.map(function (g) { return '<h4 class="cx-iv-h4">' + e(g[0]) + '</h4><div class="cx-iv-set-grid">' + g[1].map(field).join('') + '</div>'; }).join('') +
              '<div class="cf-status" role="status" aria-live="polite"></div><div class="cx-iv-actions-row" style="justify-content:flex-start"><button type="submit" class="ostech-btn"><span>Save settings</span></button><button type="button" class="ostech-btn ostech-btn--secondary" id="iv-reset"><span>Reset to defaults</span></button></div></form></div>' +
              '<div class="cuatro-box cx-iv-test"><h3>Test the scoring</h3><p class="cuatro-muted">Enter a question ID from the Questions tab and a sample answer to see how the saved rules score it.</p>' +
              '<form class="cuatro-form" id="iv-eval" novalidate><div class="cf-group"><label for="ev-id">Question ID</label><input id="ev-id" name="question_id" type="number" min="1" required><div class="cf-error" data-error-for="question_id"></div></div>' +
              '<div class="cf-group"><label for="ev-answer">Sample answer</label><textarea id="ev-answer" name="answer" maxlength="5000"></textarea><div class="cf-error" data-error-for="answer"></div></div><div class="cf-status" role="status"></div>' +
              '<button type="submit" class="ostech-btn cuatro-btn-sm"><span>Evaluate</span></button></form><div id="iv-eval-out" aria-live="polite"></div></div>';
            var form = $('#iv-set');
            var sum = function () { var s = ['weight_keywords', 'weight_length', 'weight_structure'].reduce(function (a, k) { return a + (Number(form[k].value) || 0); }, 0); var el = $('#iv-sum'); el.textContent = 'Weights add up to ' + s + (s === 100 ? ' (valid).' : ' (must be 100).'); el.classList.toggle('is-bad', s !== 100); };
            form.addEventListener('input', sum); sum();
            CT.bindForm(form, function (v) { return CT.api('PUT', API + '/settings', v); }, function () { var s = form.querySelector('.cf-status'); s.textContent = 'Settings saved.'; s.className = 'cf-status ok'; CT.toast('Scoring settings saved'); });
            $('#iv-reset').addEventListener('click', function () {
              if (!window.confirm('Reset all scoring settings to their default values?')) return;
              CT.api('POST', API + '/settings/reset', {}).then(function () { CT.toast('Defaults restored'); renderSettings(); }).catch(function (err) { CT.toast(err.message, true); });
            });
            CT.bindForm($('#iv-eval'), function (v) { return CT.api('POST', API + '/evaluate', { question_id: v.question_id, answer: v.answer }); }, function (r) {
              var x = r.result;
              $('#iv-eval-out').innerHTML = '<div class="cx-iv-fb"><strong>Score ' + x.score + '% (' + e(x.rating) + ')</strong>, ' + x.wordCount + ' words. Keywords ' + x.parts.keywords.points + '/' + x.parts.keywords.max + ', length ' + x.parts.length.points + '/' + x.parts.length.max + ', structure ' + x.parts.structure.points + '/' + x.parts.structure.max + (x.penalty ? ', filler penalty -' + x.penalty : '') + '.' +
                '<h4>Matched</h4><p>' + e(x.matched.join(', ') || 'none') + '</p><h4>Missing</h4><p>' + e(x.missing.join(', ') || 'none') + '</p>' + (x.tips.length ? '<h4>Tips</h4><ul class="cx-iv-tips">' + x.tips.map(function (t) { return '<li>' + e(t) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
            });
          }).catch(function (err) { pane.innerHTML = '<div class="cuatro-notice cuatro-notice--err" role="alert">' + e(err.message) + '</div>'; });
        }
        setTab(tab);
      });
    });
  });
  /* ------------------------------------------------------------------------------ editor */
  CT.on('admin-interview-question-edit', function () {
    CT.portalView(function (app) {
      var id = parseInt(CT.qs().get('id'), 10) || 0;
      return Promise.all([meta(), id ? CT.api('GET', API + '/questions/' + id) : Promise.resolve(null)]).then(function (r) {
        var M = r[0]; var q = r[1] ? r[1].question : { role: M.roles[0], experience_level: 'Fresher', category: 'Technical', difficulty: 'Medium', question: '', answer: '', keywords: [], tags: [], is_published: true };
        var row = function (name, label, control, help) { return '<div class="cf-group"><label for="q-' + name + '">' + label + '</label>' + control + (help ? '<small class="cf-help">' + help + '</small>' : '') + '<div class="cf-error" data-error-for="' + name + '"></div></div>'; };
        var sel = function (name, list, val) { return '<select id="q-' + name + '" name="' + name + '">' + opts(list, val) + '</select>'; };
        app.innerHTML = '<div class="cuatro-box"><div class="cuatro-box__head"><h3>' + (id ? 'Edit question #' + id : 'Add interview question') + '</h3><a class="cx-link" href="/admin-portal/interview-questions">&larr; Back to questions</a></div>' +
          '<form class="cuatro-form" id="q-form" novalidate><div class="cf-row">' +
          '<div class="cf-col-6">' + row('role', 'Job role', sel('role', M.roles, q.role)) + '</div><div class="cf-col-6">' + row('experience_level', 'Experience level', sel('experience_level', M.levels, q.experience_level)) + '</div>' +
          '<div class="cf-col-6">' + row('category', 'Category', sel('category', M.categories, q.category)) + '</div><div class="cf-col-6">' + row('difficulty', 'Difficulty', sel('difficulty', M.difficulties, q.difficulty)) + '</div>' +
          '<div class="cf-col-12">' + row('question', 'Question', '<textarea id="q-question" name="question" rows="2" maxlength="500" style="height:90px">' + e(q.question) + '</textarea>', '10 to 500 characters.') + '</div>' +
          '<div class="cf-col-12">' + row('answer', 'Model answer', '<textarea id="q-answer" name="answer" rows="6" maxlength="3000">' + e(q.answer) + '</textarea>', '20 to 3000 characters. Students see this answer, so keep it accurate and concise.') + '</div>' +
          '<div class="cf-col-12">' + row('keywords', 'Evaluation keywords', '<textarea id="q-keywords" name="keywords" rows="3" style="height:100px">' + e(q.keywords.join('\n')) + '</textarea>', 'One per line or comma-separated, 3 to 12. Answers are scored on how many appear. Use <code>a/b</code> for alternatives that count the same, for example <code>hash/hashing</code>.') + '</div>' +
          '<div class="cf-col-12">' + row('tags', 'Tags (optional)', '<input id="q-tags" name="tags" type="text" value="' + e(q.tags.join(', ')) + '">', 'Comma-separated, up to 8. Questions that share tags appear as related questions.') + '</div>' +
          '<div class="cf-col-12"><label class="cf-check"><input type="checkbox" name="is_published" ' + (q.is_published ? 'checked' : '') + '> Published (visible to the public and used in mock interviews)</label></div></div>' +
          '<div class="cf-status" role="status" aria-live="polite"></div><div class="cx-iv-actions-row" style="justify-content:flex-start"><button type="submit" class="ostech-btn"><span>' + (id ? 'Save changes' : 'Add question') + '</span></button><a class="ostech-btn ostech-btn--secondary" href="/admin-portal/interview-questions"><span>Cancel</span></a>' +
          (id ? '<button type="button" class="ostech-btn ostech-btn--secondary cx-iv-danger" id="q-del"><span>Delete</span></button>' : '') + '</div></form></div>';
        var form = $('#q-form');
        CT.bindForm(form, function (v) {
          var body = { role: v.role, experience_level: v.experience_level, category: v.category, difficulty: v.difficulty, question: v.question, answer: v.answer, keywords: v.keywords, tags: v.tags.split(','), is_published: v.is_published };
          return id ? CT.api('PUT', API + '/questions/' + id, body) : CT.api('POST', API + '/questions', body);
        }, function () { CT.toast(id ? 'Question saved' : 'Question added'); setTimeout(function () { location.href = '/admin-portal/interview-questions'; }, 700); });
        var del = $('#q-del');
        if (del) del.addEventListener('click', function () {
          if (!window.confirm('Delete this question permanently?')) return;
          CT.api('DELETE', API + '/questions/' + id).then(function () { location.href = '/admin-portal/interview-questions'; }).catch(function (err) { CT.toast(err.message, true); });
        });
      });
    });
  });
})();
