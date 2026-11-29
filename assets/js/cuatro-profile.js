/* Job Seeker profile forms: the sign-up wizard (steps 2 and 3) and the My Profile page share these builders.
   Every choice is a selectable option that comes from /api/meta/profile-options (validated again on the server). */
(function () {
  'use strict';
  var CT = window.CT;
  var e = CT.esc;
  var pf = (CT.pf = {});
  var optsPromise = null;

  pf.options = function () { return optsPromise || (optsPromise = CT.api('GET', '/api/meta/profile-options')); };

  function opt(value, label, selected) { return '<option value="' + e(value) + '"' + (selected ? ' selected' : '') + '>' + e(label === undefined ? value : label) + '</option>'; }
  function req(on) { return on ? ' <span class="cf-req" aria-hidden="true">*</span>' : ''; }
  function shell(name, label, required, control, col, help) {
    return '<div class="cf-group ' + (col || 'cf-col-6') + '"><label for="f-' + name + '">' + label + req(required) + '</label>' + control +
      (help ? '<small class="cf-help">' + help + '</small>' : '') + '<div class="cf-error" data-error-for="' + name + '"></div></div>';
  }
  function select(name, label, required, optionsHtml, placeholder, col, help) {
    return shell(name, label, required, '<select id="f-' + name + '" name="' + name + '"><option value="">' + e(placeholder || 'Select') + '</option>' + optionsHtml + '</select>', col, help);
  }
  function list(values, selected) { return values.map(function (v) { return opt(v, v, v === selected); }).join(''); }
  function cityOptions(o, selected) {
    return '<optgroup label="Top Cities">' + list(o.topCities, selected) + '</optgroup><optgroup label="Other Cities">' + list(o.otherCities, selected) + '</optgroup>';
  }
  function field(name, label, required, value, col, extra) {
    return shell(name, label, required, '<input id="f-' + name + '" name="' + name + '" type="text" value="' + e(value || '') + '" ' + (extra || '') + '>', col);
  }

  /* ---------------------------------------------------------------- step 2: experience */
  pf.experienceHtml = function (o, d, resume, options) {
    options = options || {};
    var areas = Object.keys(o.functionalAreas);
    var roles = d.functional_area && o.functionalAreas[d.functional_area] ? o.functionalAreas[d.functional_area] : [];
    var resumeBox =
      '<div class="cf-group cf-col-6"><label>Upload Resume</label><div class="cx-upload">' +
      '<label class="cx-upload__btn" for="f-resume"><span class="cx-upload__ico" aria-hidden="true">&#8679;</span><span id="resume-label">' +
      (resume ? e(resume.original_name) : 'Upload Resume') + '</span></label>' +
      '<input id="f-resume" name="resume" type="file" accept=".pdf,.docx,.txt" class="cx-sr">' +
      '<label class="cx-upload__none"><input type="checkbox" name="has_no_resume"' + (d.has_no_resume ? ' checked' : '') + '> <span>I don\'t have Resume</span></label></div>' +
      '<small class="cf-help">PDF, DOCX or TXT, up to 5 MB. Your skills are read from it to match you with jobs.</small>' +
      '<div class="cf-error" data-error-for="resume"></div></div>';
    return '<div class="cf-row">' +
      select('current_city', 'Current City', true, cityOptions(o, d.current_city), 'Select City') +
      field('locality', 'Current Locality', true, d.locality, 'cf-col-6', 'maxlength="100" autocomplete="address-level3" placeholder="e.g. Whitefield"') +
      select('functional_area', 'Functional Area', true, list(areas, d.functional_area), 'Select Functional Area') +
      select('total_experience', 'Total Experience', true, list(o.totalExperience, d.total_experience), 'Select Experience') +
      select('highest_qualification', 'Highest Qualification', true, list(o.highestQualifications, d.highest_qualification), 'Select Highest Qualification') +
      (options.noResume ? '' : resumeBox) +
      select('preferred_role', 'Preferred Role', true, list(roles, d.preferred_role), d.functional_area ? 'Select Role' : 'Select Functional Area first') +
      shell('skills', 'Key Skills', true, tagInput(o, d.skills), 'cf-col-6', 'Type a skill and press Enter, or pick from the suggestions. Example: HTML5, CSS3') +
      '</div>';
  };

  function tagInput(o, current) {
    var chips = String(current || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    return '<div class="cx-tags" data-tags><div class="cx-tags__chips">' + chips.map(chip).join('') + '</div>' +
      '<input type="text" id="f-skills-input" list="skill-options" autocomplete="off" placeholder="Add a skill" maxlength="40">' +
      '<datalist id="skill-options">' + o.skills.map(function (s) { return '<option value="' + e(s) + '"></option>'; }).join('') + '</datalist>' +
      '<input type="hidden" id="f-skills" name="skills" value="' + e(chips.join(', ')) + '"></div>';
  }
  function chip(s) { return '<span class="cx-chip" data-v="' + e(s) + '">' + e(s) + '<button type="button" aria-label="Remove ' + e(s) + '">&times;</button></span>'; }

  /* ---------------------------------------------------------------- step 3: education, employment, preferences */
  function dobParts(v) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? { y: +m[1], m: +m[2], d: +m[3] } : { y: 0, m: 0, d: 0 }; }

  pf.educationHtml = function (o, d, p) {
    var dob = dobParts(d.date_of_birth);
    var nowY = new Date().getFullYear();
    var days = ''; for (var i = 1; i <= 31; i++) days += opt(i, i, i === dob.d);
    var months = o.months.map(function (m, idx) { return opt(idx + 1, m, idx + 1 === dob.m); }).join('');
    var years = ''; for (var y = nowY - 14; y >= nowY - 70; y--) years += opt(y, y, y === dob.y);
    var gradYears = o.graduationYears.map(function (y2) { return opt(y2, y2, y2 === p.graduation_year); }).join('');
    var ug = Object.keys(o.ugDegrees); var pg = Object.keys(o.pgDegrees);
    var specs = d.degree && o.ugDegrees[d.degree] ? o.ugDegrees[d.degree] : [];
    var pgSpecs = d.pg_degree && o.pgDegrees[d.pg_degree] ? o.pgDegrees[d.pg_degree] : [];
    var certs = (d.certifications && d.certifications.length ? d.certifications : ['']);
    return '' +
      '<fieldset class="cx-fs"><legend>Profile Information</legend><div class="cf-row">' +
      field('resume_headline', 'Resume Headline', true, d.resume_headline, 'cf-col-12', 'maxlength="150" placeholder="e.g. B.E fresher in Computer Science, skilled in Python and SQL"') +
      '<div class="cf-group cf-col-12"><label>Date of Birth' + req(true) + '</label><div class="cx-dob">' +
      '<select id="dob-d" aria-label="Day"><option value="">Day</option>' + days + '</select>' +
      '<select id="dob-m" aria-label="Month"><option value="">Month</option>' + months + '</select>' +
      '<select id="dob-y" aria-label="Year"><option value="">Year</option>' + years + '</select></div>' +
      '<input type="hidden" name="date_of_birth" id="f-date_of_birth" value="' + e(d.date_of_birth || '') + '"><div class="cf-error" data-error-for="date_of_birth"></div></div>' +
      select('industry', 'Industry', true, list(o.industries, d.industry), 'Select Industry', 'cf-col-12') +
      '</div></fieldset>' +
      '<fieldset class="cx-fs"><legend>Education Details</legend><div class="cf-row">' +
      select('degree', 'Basic Education', true, list(ug, d.degree), '-- Select Basic Education --') +
      select('specialisation', 'Specialization', false, list(specs, d.specialisation), d.degree ? '-- Select Specialization --' : 'Select Basic Education first') +
      field('college', 'College / University', false, p.college, 'cf-col-6', 'maxlength="150" autocomplete="organization" placeholder="Name of your college or university"') +
      select('graduation_year', 'Year of Passing', false, gradYears, 'Select Year') +
      select('pg_degree', 'Master Degree / Post Graduation', false, list(pg, d.pg_degree), 'Select One') +
      select('pg_specialisation', 'Post Graduation Specialization', false, list(pgSpecs, d.pg_specialisation), d.pg_degree ? 'Select Specialization' : 'Select Master Degree first') +
      select('doctorate', 'Add Doctorate / PhD Education', false, list(o.doctorates, d.doctorate), 'Select One', 'cf-col-12') +
      '<div class="cf-group cf-col-12"><div id="certs">' + certs.map(function (c, i) { return certRow(c, i); }).join('') + '</div>' +
      '<div class="cf-error" data-error-for="certifications"></div>' +
      '<button type="button" class="cx-add" id="add-cert">+ Add More Certificate Courses</button></div>' +
      '</div></fieldset>' +
      '<fieldset class="cx-fs"><legend>Job Preferences</legend><p class="cuatro-muted cx-fs__note">These choices are used to recommend jobs that suit you. You can change them any time.</p><div class="cf-row">' +
      '<div class="cf-group cf-col-12"><label>Preferred Job Locations <small>(up to 5)</small></label>' + locationPicker(o, d.preferred_locations || []) +
      '<div class="cf-error" data-error-for="preferred_locations"></div></div>' +
      '<div class="cf-group cf-col-6"><label>Employment Type</label>' + multi('preferred_employment_types', o.employmentTypes, d.preferred_employment_types || []) +
      '<div class="cf-error" data-error-for="preferred_employment_types"></div></div>' +
      '<div class="cf-group cf-col-6"><label>Work Mode</label>' + multi('preferred_work_modes', o.workModes, d.preferred_work_modes || []) +
      '<div class="cf-error" data-error-for="preferred_work_modes"></div></div>' +
      select('preferred_category_id', 'Preferred Job Category', false, o.categories.map(function (c) { return opt(c.id, c.name, c.id === d.preferred_category_id); }).join(''), 'Any category') +
      select('expected_salary', 'Expected Salary (per year)', false, o.expectedSalary.map(function (s) { return opt(s.value, s.label, s.value === d.expected_salary); }).join(''), 'Select expected salary') +
      select('notice_period', 'Availability / Notice Period', false, list(o.noticePeriods, d.notice_period), 'Select', 'cf-col-12') +
      '</div></fieldset>';
  };

  function certRow(value, i) {
    return '<div class="cx-cert"><label class="cx-sr" for="cert-' + i + '">Certificate course</label><input type="text" class="cx-cert__input" id="cert-' + i + '" maxlength="120" value="' + e(value) +
      '" placeholder="Enter Certificate Course ' + (i + 1) + '"><button type="button" class="cx-cert__rm" aria-label="Remove certificate course">&times;</button></div>';
  }
  function multi(name, values, selected) {
    return '<div class="cx-multi" data-multi="' + name + '">' + values.map(function (v, i) {
      var id = name + '-' + i;
      return '<label class="cx-pill" for="' + id + '"><input type="checkbox" id="' + id + '" value="' + e(v) + '"' + (selected.indexOf(v) !== -1 ? ' checked' : '') + '><span>' + e(v) + '</span></label>';
    }).join('') + '</div>';
  }
  function locationPicker(o, selected) {
    var all = o.topCities.concat(o.otherCities);
    return '<div class="cx-loc" data-loc data-max="5"><div class="cx-tags__chips cx-loc__chips">' + selected.map(chip).join('') + '</div>' +
      '<input type="search" class="cx-loc__search" placeholder="Search a city to add" autocomplete="off" aria-label="Search cities">' +
      '<div class="cx-loc__list" role="listbox" hidden>' + all.map(function (c) { return '<button type="button" role="option" data-v="' + e(c) + '">' + e(c) + '</button>'; }).join('') + '</div></div>';
  }

  /* ---------------------------------------------------------------- behaviour */
  pf.bind = function (root, o) {
    function bySel(n) { return root.querySelector('[name="' + n + '"]'); }
    function fill(selectEl, values, placeholder, selected) {
      if (!selectEl) return;
      selectEl.innerHTML = '<option value="">' + e(placeholder) + '</option>' + values.map(function (v) { return opt(v, v, v === selected); }).join('');
    }
    var area = bySel('functional_area');
    if (area) area.addEventListener('change', function () {
      var roles = o.functionalAreas[area.value] || [];
      fill(bySel('preferred_role'), roles, area.value ? 'Select Role' : 'Select Functional Area first', '');
    });
    var deg = bySel('degree');
    if (deg) deg.addEventListener('change', function () {
      fill(bySel('specialisation'), o.ugDegrees[deg.value] || [], deg.value ? '-- Select Specialization --' : 'Select Basic Education first', '');
    });
    var pg = bySel('pg_degree');
    if (pg) pg.addEventListener('change', function () {
      fill(bySel('pg_specialisation'), o.pgDegrees[pg.value] || [], pg.value ? 'Select Specialization' : 'Select Master Degree first', '');
    });

    // resume file label
    var file = root.querySelector('#f-resume');
    if (file) file.addEventListener('change', function () {
      var lbl = root.querySelector('#resume-label');
      if (lbl) lbl.textContent = file.files[0] ? file.files[0].name : 'Upload Resume';
      var none = bySel('has_no_resume'); if (none && file.files[0]) none.checked = false;
    });
    var none = bySel('has_no_resume');
    if (none) none.addEventListener('change', function () { if (none.checked && file) { file.value = ''; var l = root.querySelector('#resume-label'); if (l) l.textContent = 'Upload Resume'; } });

    // skills as chips
    var tags = root.querySelector('[data-tags]');
    if (tags) {
      var chipsBox = tags.querySelector('.cx-tags__chips'); var input = tags.querySelector('#f-skills-input'); var hidden = tags.querySelector('#f-skills');
      var sync = function () { hidden.value = Array.prototype.map.call(chipsBox.querySelectorAll('.cx-chip'), function (c) { return c.getAttribute('data-v'); }).join(', '); };
      var add = function (raw) {
        var v = String(raw || '').replace(/,/g, ' ').trim(); if (!v) return;
        var known = o.skills.filter(function (s) { return s.toLowerCase() === v.toLowerCase(); })[0];
        v = known || v;
        var dup = Array.prototype.some.call(chipsBox.querySelectorAll('.cx-chip'), function (c) { return c.getAttribute('data-v').toLowerCase() === v.toLowerCase(); });
        if (!dup && chipsBox.children.length < 40) chipsBox.insertAdjacentHTML('beforeend', chip(v));
        input.value = ''; sync();
      };
      input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ',') { ev.preventDefault(); add(input.value); } else if (ev.key === 'Backspace' && !input.value && chipsBox.lastElementChild) { chipsBox.lastElementChild.remove(); sync(); } });
      input.addEventListener('change', function () { add(input.value); });
      input.addEventListener('blur', function () { add(input.value); });
      chipsBox.addEventListener('click', function (ev) { var b = ev.target.closest('button'); if (b) { b.parentNode.remove(); sync(); } });
    }

    // date of birth -> hidden YYYY-MM-DD
    var dd = root.querySelector('#dob-d'); var dm = root.querySelector('#dob-m'); var dy = root.querySelector('#dob-y'); var dh = root.querySelector('#f-date_of_birth');
    if (dd && dm && dy && dh) {
      var pad = function (n) { return (n < 10 ? '0' : '') + n; };
      var upd = function () {
        if (!dd.value || !dm.value || !dy.value) { dh.value = ''; return; }
        var last = new Date(+dy.value, +dm.value, 0).getDate();
        if (+dd.value > last) dd.value = String(last);
        dh.value = dy.value + '-' + pad(+dm.value) + '-' + pad(+dd.value);
      };
      [dd, dm, dy].forEach(function (s) { s.addEventListener('change', upd); });
    }

    // certificate courses
    var certs = root.querySelector('#certs'); var addCert = root.querySelector('#add-cert');
    if (certs && addCert) {
      var refresh = function () { addCert.disabled = certs.children.length >= 10; };
      addCert.addEventListener('click', function () { certs.insertAdjacentHTML('beforeend', certRow('', certs.children.length)); refresh(); certs.lastElementChild.querySelector('input').focus(); });
      certs.addEventListener('click', function (ev) {
        if (!ev.target.closest('.cx-cert__rm')) return;
        var row = ev.target.closest('.cx-cert');
        if (certs.children.length > 1) row.remove(); else row.querySelector('input').value = '';
        refresh();
      });
    }

    // preferred locations (search + pick, max 5)
    var loc = root.querySelector('[data-loc]');
    if (loc) {
      var max = +loc.getAttribute('data-max'); var lc = loc.querySelector('.cx-loc__chips'); var q = loc.querySelector('.cx-loc__search'); var lst = loc.querySelector('.cx-loc__list');
      var chosen = function () { return Array.prototype.map.call(lc.querySelectorAll('.cx-chip'), function (c) { return c.getAttribute('data-v'); }); };
      var filter = function () {
        var term = q.value.trim().toLowerCase(); var have = chosen();
        Array.prototype.forEach.call(lst.children, function (b) {
          var v = b.getAttribute('data-v');
          b.hidden = have.indexOf(v) !== -1 || (term && v.toLowerCase().indexOf(term) === -1);
        });
      };
      q.addEventListener('focus', function () { lst.hidden = false; filter(); });
      q.addEventListener('input', function () { lst.hidden = false; filter(); });
      q.addEventListener('click', function () { lst.hidden = false; filter(); });
      q.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') lst.hidden = true; });
      document.addEventListener('click', function (ev) { if (!loc.contains(ev.target)) lst.hidden = true; });
      lst.addEventListener('click', function (ev) {
        var b = ev.target.closest('button[data-v]'); if (!b) return;
        if (chosen().length >= max) { CT.toast('You can choose up to ' + max + ' locations.', true); return; }
        lc.insertAdjacentHTML('beforeend', chip(b.getAttribute('data-v'))); q.value = ''; filter(); lst.hidden = true; // close so it never covers the fields below
      });
      lc.addEventListener('click', function (ev) { var b = ev.target.closest('button'); if (b) { b.parentNode.remove(); filter(); } });
    }
  };

  /** Reads the values of every field inside root (only those present), ready for the API. */
  pf.collect = function (root) {
    var out = {};
    Array.prototype.forEach.call(root.querySelectorAll('select[name], input[name]:not([type=file])'), function (el) {
      if (el.type === 'checkbox') out[el.name] = el.checked; else out[el.name] = el.value;
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-multi]'), function (box) {
      out[box.getAttribute('data-multi')] = Array.prototype.filter.call(box.querySelectorAll('input:checked'), function () { return true; }).map(function (i) { return i.value; });
    });
    var loc = root.querySelector('[data-loc]');
    if (loc) out.preferred_locations = Array.prototype.map.call(loc.querySelectorAll('.cx-chip'), function (c) { return c.getAttribute('data-v'); });
    var certs = root.querySelector('#certs');
    if (certs) out.certifications = Array.prototype.map.call(certs.querySelectorAll('.cx-cert__input'), function (i) { return i.value.trim(); }).filter(Boolean);
    return out;
  };
})();
