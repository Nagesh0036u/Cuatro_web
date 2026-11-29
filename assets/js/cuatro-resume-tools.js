/* Resume Score Checker (public page /resume-score.html). Rule-based assessment: the file is analysed on the server in memory. */
(function () {
  'use strict';
  var CT = window.CT;
  var e = CT.esc;
  var EXT = /\.(pdf|docx|txt)$/i;

  CT.on('resume-score', function () {
    var form = document.getElementById('rt-form');
    var input = document.getElementById('rt-file');
    var drop = document.getElementById('rt-drop');
    var chosen = document.getElementById('rt-chosen');
    var fileErr = document.getElementById('rt-file-error');
    var status = document.getElementById('rt-status');
    var result = document.getElementById('rt-result');
    var target = document.getElementById('rt-target');
    var submit = document.getElementById('rt-submit');
    var resetBtn = document.getElementById('rt-reset');
    var maxBytes = 5 * 1024 * 1024;

    // target role options: categories and published jobs
    CT.api('GET', '/api/resume-tools/options').then(function (o) {
      maxBytes = (o.maxMb || 5) * 1024 * 1024;
      var html = '<option value="">No target. Check the resume only</option>';
      html += '<optgroup label="Job categories">' + o.categories.map(function (c) { return '<option value="category:' + c.id + '">' + e(c.name) + '</option>'; }).join('') + '</optgroup>';
      if (o.jobs.length) html += '<optgroup label="Published jobs">' + o.jobs.map(function (j) { return '<option value="job:' + j.id + '">' + e(j.title + ' (' + j.company_name + ')') + '</option>'; }).join('') + '</optgroup>';
      target.innerHTML = html;
    }).catch(function () { /* the target is optional */ });

    function setError(msg) { fileErr.textContent = msg || ''; input.setAttribute('aria-invalid', msg ? 'true' : 'false'); }
    function showChosen() {
      var f = input.files && input.files[0];
      if (!f) { chosen.hidden = true; chosen.innerHTML = ''; return; }
      chosen.hidden = false;
      chosen.innerHTML = '<span>' + e(f.name) + '</span> <small>' + CT.fmtSize(f.size) + '</small>';
    }
    function checkFile() {
      var f = input.files && input.files[0];
      if (!f) return 'Choose a PDF, DOCX or TXT file.';
      if (!EXT.test(f.name)) return 'This file type is not supported. Upload a PDF, DOCX or TXT file.';
      if (f.size === 0) return 'This file is empty.';
      if (f.size > maxBytes) return 'This file is too large. The maximum size is ' + Math.round(maxBytes / 1048576) + ' MB.';
      return '';
    }
    function onFile() { showChosen(); setError(input.files && input.files[0] ? checkFile() : ''); }

    input.addEventListener('change', onFile);
    ['dragenter', 'dragover'].forEach(function (n) { drop.addEventListener(n, function (ev) { ev.preventDefault(); drop.classList.add('is-over'); }); });
    ['dragleave', 'drop'].forEach(function (n) { drop.addEventListener(n, function (ev) { ev.preventDefault(); drop.classList.remove('is-over'); }); });
    drop.addEventListener('drop', function (ev) {
      var files = ev.dataTransfer && ev.dataTransfer.files;
      if (!files || !files.length) return;
      if (files.length > 1) { setError('Please drop one file at a time.'); return; }
      try { input.files = files; } catch (_) { /* older browsers: the button still works */ }
      onFile();
    });

    function say(msg, cls) { status.textContent = msg || ''; status.className = 'cf-status' + (cls ? ' ' + cls : ''); }

    function ring(score) {
      var c = 2 * Math.PI * 70;
      var cls = score >= 70 ? ' cx-rt-ring--good' : score < 40 ? ' cx-rt-ring--weak' : '';
      return '<div class="cx-rt-ring' + cls + '" role="img" aria-label="Resume score ' + score + ' out of 100"><svg viewBox="0 0 160 160" aria-hidden="true"><circle class="cx-rt-ring__bg" cx="80" cy="80" r="70"/>' +
        '<circle class="cx-rt-ring__fg" cx="80" cy="80" r="70" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + (c * (1 - score / 100)).toFixed(1) + '"/></svg>' +
        '<div class="cx-rt-ring__num"><strong>' + score + '</strong><span>out of 100</span></div></div>';
    }
    function barCls(s) { return s === 'Good' ? ' cx-rt-bar--good' : s === 'Missing' ? ' cx-rt-bar--missing' : ''; }

    function render(r) {
      var rows = r.sections.map(function (s) {
        return '<tr><td data-label="Section"><span class="cx-rt-sec">' + e(s.label) + '</span></td>' +
          '<td data-label="Score">' + s.points + ' / ' + s.weight + '<div class="cx-rt-bar' + barCls(s.status) + '" aria-hidden="true"><i style="width:' + s.percent + '%"></i></div></td>' +
          '<td data-label="Status"><span class="cx-rt-st cx-rt-st--' + CT.slug(s.status) + '">' + e(s.status) + '</span></td>' +
          '<td data-label="What we found"><ul>' + s.evidence.map(function (x) { return '<li>' + e(x) + '</li>'; }).join('') + '</ul></td></tr>';
      }).join('');
      var cov = '';
      if (r.coverage) {
        var c = r.coverage;
        cov = '<div class="cuatro-box"><h3>Keyword coverage for: ' + e(c.target.label) + '</h3>' +
          '<p class="cuatro-muted">Your resume mentions <strong>' + c.found.length + ' of ' + c.total + '</strong> keywords for this role (' + c.percent + '%). This is reported separately and does not change the score above.</p>' +
          '<h4 class="cuatro-subhead" style="margin-top:14px">Found</h4>' + (c.found.length ? '<div class="cuatro-tags">' + c.found.map(function (k) { return '<span class="cuatro-tag cuatro-tag--ok">' + e(k) + '</span>'; }).join('') + '</div>' : '<p class="cuatro-muted">None of the keywords were found.</p>') +
          '<h4 class="cuatro-subhead" style="margin-top:18px">Missing keywords</h4>' + (c.missing.length ? '<div class="cuatro-tags">' + c.missing.map(function (k) { return '<span class="cuatro-tag cuatro-tag--miss">' + e(k) + '</span>'; }).join('') + '</div><p class="cuatro-muted" style="margin-top:10px">Add these only where they are true for you, for example in your skills, projects or experience bullets.</p>' : '<p class="cuatro-muted">All keywords were found.</p>') + '</div>';
      }
      result.innerHTML =
        '<div class="cuatro-box"><div class="cx-rt-hero">' + ring(r.score) +
          '<div class="cx-rt-hero__text"><h3>' + e(r.rating) + ' resume: ' + r.score + ' / 100</h3>' +
          '<p>Automated resume quality assessment (rule-based) of your ' + e(r.file_type.toUpperCase()) + ' file.</p>' +
          '<div class="cx-rt-stats"><span class="cx-rt-stat">' + r.stats.words + ' words</span><span class="cx-rt-stat">' + r.stats.skills + ' skills detected</span><span class="cx-rt-stat">' + r.stats.bullets + ' bullet points</span><span class="cx-rt-stat">' + r.stats.headings.length + ' sections found</span></div></div></div></div>' +
        '<div class="cuatro-box"><h3>Section by section</h3><div class="cx-rt-table-wrap"><table class="cx-rt-table"><caption class="cx-sr">Resume score by section</caption><thead><tr><th scope="col">Section</th><th scope="col">Score</th><th scope="col">Status</th><th scope="col">What we found</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>' +
        '<div class="cuatro-box"><h3>Missing sections</h3>' + (r.missing_sections.length ? '<div class="cuatro-tags">' + r.missing_sections.map(function (m) { return '<span class="cuatro-tag cuatro-tag--miss">' + e(m) + '</span>'; }).join('') + '</div>' : '<p class="cuatro-muted">No core sections are missing.</p>') + '</div>' +
        '<div class="cuatro-box"><h3>What to improve first</h3>' + (r.suggestions.length ? '<ol class="cx-rt-sugg">' + r.suggestions.map(function (s) {
          return '<li><span class="cx-rt-sugg__p cx-rt-sugg__p--' + s.priority.toLowerCase() + '">' + e(s.priority) + '</span><div><p>' + e(s.text) + '</p><small>' + e(s.label) + ' &middot; up to +' + s.potential_points + ' points</small></div></li>';
        }).join('') + '</ol>' : '<p class="cuatro-muted">No improvements to suggest. Your resume meets all the checks.</p>') + '</div>' + cov +
        '<div class="cuatro-notice cx-rt-method"><strong>How this score works.</strong> ' + e(r.method) + '</div>' +
        '<p><a class="ostech-btn ostech-btn--secondary" href="resume-samples.html"><span>See free resume samples</span></a></p>';
      resetBtn.hidden = false;
      result.focus();
      if (result.scrollIntoView) result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      say(''); result.innerHTML = '';
      var problem = checkFile();
      setError(problem);
      if (problem) { input.focus(); return; }
      var fd = new FormData();
      fd.append('resume', input.files[0]);
      var t = target.value.split(':');
      if (t[0] === 'job') fd.append('job_id', t[1]); else if (t[0] === 'category') fd.append('category_id', t[1]);
      submit.disabled = true; submit.setAttribute('aria-busy', 'true');
      result.innerHTML = '<div class="cuatro-box cx-rt-loading" role="status"><span class="cx-rt-spin" aria-hidden="true"></span><span>Reading your resume and running the checks...</span></div>';
      CT.api('POST', '/api/resume-tools/score', undefined, { formData: fd }).then(function (r) {
        say('Your resume score is ready.', 'ok');
        render(r);
      }).catch(function (err) {
        result.innerHTML = '';
        say(err.message, 'err');
        if (err.fields && err.fields.resume) setError(err.fields.resume);
        input.focus();
      }).then(function () { submit.disabled = false; submit.removeAttribute('aria-busy'); });
    });

    resetBtn.addEventListener('click', function () {
      form.reset(); showChosen(); setError(''); say(''); result.innerHTML = ''; resetBtn.hidden = true; input.focus();
      window.scrollTo({ top: form.getBoundingClientRect().top + window.pageYOffset - 100, behavior: 'smooth' });
    });
  });
})();
