/* Admin Portal: Resume Samples management (list, add, edit, replace files, publish / unpublish, delete). */
(function () {
  'use strict';
  var CT = window.CT;
  var e = CT.esc;
  var API = '/api/resume-tools/admin/samples';

  CT.on('admin-resume-samples', function () {
    return CT.portalView(function (app) {
      var meta = null; var state = { q: '', status: '', category: '', page: 1 }; var timer = null;

      function opts(list, sel, any) { return (any ? '<option value="">' + any + '</option>' : '') + list.map(function (v) { return '<option value="' + e(v) + '"' + (v === sel ? ' selected' : '') + '>' + e(v) + '</option>'; }).join(''); }

      function field(name, label, input, help) {
        return '<div class="cf-group"><label for="rs-f-' + name + '">' + label + '</label>' + input + (help ? '<small class="cf-help">' + help + '</small>' : '') + '<div class="cf-error" data-error-for="' + name + '"></div></div>';
      }

      /* ------------------------------------------------------------------ list */
      function list() {
        app.innerHTML = '<h2 class="cuatro-app__title">Resume Samples</h2><p class="cuatro-app__lead">Upload free sample resumes (PDF or DOCX) for the public Free Resources page. Only published samples are visible to visitors.</p>' +
          '<div class="cuatro-box"><div class="cuatro-box__head"><h3>All samples</h3><button type="button" class="ostech-btn cuatro-btn-sm" id="rs-add"><span>Add sample</span></button></div>' +
          '<form class="cuatro-form cx-rt-admin-tools" id="rs-tools" role="search">' +
          '<div class="cf-group"><label for="rs-s-q">Search</label><input type="text" id="rs-s-q" value="' + e(state.q) + '" placeholder="Title or description" maxlength="80"></div>' +
          '<div class="cf-group"><label for="rs-s-status">Status</label><select id="rs-s-status"><option value="">All</option><option value="published"' + (state.status === 'published' ? ' selected' : '') + '>Published</option><option value="draft"' + (state.status === 'draft' ? ' selected' : '') + '>Unpublished</option></select></div>' +
          '<div class="cf-group"><label for="rs-s-cat">Category</label><select id="rs-s-cat">' + opts(meta.categories, state.category, 'All categories') + '</select></div></form>' +
          '<div id="rs-list" aria-live="polite"><p class="cuatro-muted">Loading...</p></div></div>';
        document.getElementById('rs-add').addEventListener('click', function () { edit(null); });
        var q = document.getElementById('rs-s-q');
        q.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { state.q = q.value.trim(); state.page = 1; load(); }, 300); });
        document.getElementById('rs-s-status').addEventListener('change', function (ev) { state.status = ev.target.value; state.page = 1; load(); });
        document.getElementById('rs-s-cat').addEventListener('change', function (ev) { state.category = ev.target.value; state.page = 1; load(); });
        document.getElementById('rs-tools').addEventListener('submit', function (ev) { ev.preventDefault(); });
        return load();
      }

      function load() {
        var p = new URLSearchParams({ page: state.page, pageSize: 20 });
        ['q', 'status', 'category'].forEach(function (k) { if (state[k]) p.set(k, state[k]); });
        var box = document.getElementById('rs-list');
        return CT.api('GET', API + '?' + p.toString()).then(function (r) {
          if (!r.samples.length) { box.innerHTML = '<div class="cuatro-empty">' + (state.q || state.status || state.category ? 'No samples match these filters.' : 'No samples yet. Click "Add sample" to upload the first one.') + '</div>'; return; }
          var pages = Math.ceil(r.total / r.pageSize);
          box.innerHTML = '<div class="cuatro-table-wrap"><table class="cuatro-table"><thead><tr><th scope="col">Sample</th><th scope="col">Category / format</th><th scope="col">File</th><th scope="col">Status</th><th scope="col">Downloads</th><th scope="col">Updated</th><th scope="col">Actions</th></tr></thead><tbody>' +
            r.samples.map(function (s) {
              return '<tr data-id="' + s.id + '"><td><div class="cx-rt-admin-row">' + (s.preview_url ? '<img class="cx-rt-admin-thumb" src="' + e(s.preview_url) + '" alt="">' : '<span class="cx-rt-admin-thumb" aria-hidden="true">' + e(s.file_type.toUpperCase()) + '</span>') + '<strong>' + e(s.title) + '</strong></div></td>' +
                '<td>' + e(s.category) + '<br><span class="cuatro-muted">' + e(s.style) + '</span></td>' +
                '<td>' + e(s.file_type.toUpperCase()) + ' &middot; ' + CT.fmtSize(s.file_size) + '</td>' +
                '<td>' + CT.badge(s.is_published ? 'Published' : 'Draft') + '</td><td>' + s.download_count + '</td><td>' + CT.fmtDate(s.updated_at) + '</td>' +
                '<td><div class="cx-rt-admin-actions"><button type="button" class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-act="edit" data-id="' + s.id + '" aria-label="Edit ' + e(s.title) + '"><span>Edit</span></button>' +
                '<button type="button" class="ostech-btn ostech-btn--secondary cuatro-btn-sm" data-act="toggle" data-id="' + s.id + '" data-pub="' + (s.is_published ? '1' : '0') + '" aria-label="' + (s.is_published ? 'Unpublish ' : 'Publish ') + e(s.title) + '"><span>' + (s.is_published ? 'Unpublish' : 'Publish') + '</span></button>' +
                '<a class="ostech-btn ostech-btn--secondary cuatro-btn-sm" href="' + e(s.file_url) + '" aria-label="Download ' + e(s.title) + '"><span>File</span></a>' +
                '<button type="button" class="cuatro-btn-link" data-act="del" data-id="' + s.id + '" data-title="' + e(s.title) + '" aria-label="Delete ' + e(s.title) + '">Delete</button></div></td></tr>';
            }).join('') + '</tbody></table></div>' +
            (pages > 1 ? '<nav class="cuatro-pagination" aria-label="Pages">' + Array.apply(null, Array(pages)).map(function (_, i) { return '<button type="button" data-p="' + (i + 1) + '"' + (i + 1 === r.page ? ' class="active" aria-current="page"' : '') + '>' + (i + 1) + '</button>'; }).join('') + '</nav>' : '') +
            '<p class="cuatro-muted" style="margin-top:12px">' + r.total + ' sample' + (r.total === 1 ? '' : 's') + '</p>';
          box.querySelectorAll('[data-act]').forEach(function (b) { b.addEventListener('click', function () { act(b); }); });
          box.querySelectorAll('[data-p]').forEach(function (b) { b.addEventListener('click', function () { state.page = parseInt(b.getAttribute('data-p'), 10); load(); }); });
        }).catch(function (err) { box.innerHTML = '<div class="cuatro-notice cuatro-notice--err">' + e(err.message) + '</div>'; });
      }

      function act(b) {
        var id = b.getAttribute('data-id'); var a = b.getAttribute('data-act');
        if (a === 'edit') return CT.api('GET', API + '/' + id).then(function (r) { edit(r.sample); }).catch(function (err) { CT.toast(err.message, true); });
        if (a === 'toggle') {
          var pub = b.getAttribute('data-pub') !== '1';
          return CT.api('POST', API + '/' + id + '/publish', { published: pub }).then(function () { CT.toast(pub ? 'Sample published' : 'Sample unpublished'); return load(); }).catch(function (err) { CT.toast(err.message, true); });
        }
        if (a === 'del') {
          if (!window.confirm('Delete "' + b.getAttribute('data-title') + '" permanently? Its files will be removed.')) return;
          return CT.api('DELETE', API + '/' + id).then(function () { CT.toast('Sample deleted'); return load(); }).catch(function (err) { CT.toast(err.message, true); });
        }
      }

      /* ------------------------------------------------------------------ add / edit */
      function edit(s) {
        var isNew = !s; s = s || { title: '', category: '', style: '', description: '', is_published: false };
        app.innerHTML = '<h2 class="cuatro-app__title">' + (isNew ? 'Add resume sample' : 'Edit resume sample') + '</h2>' +
          '<div class="cuatro-box"><form class="cuatro-form" id="rs-form" novalidate><div class="cx-rt-form-grid">' +
          '<div class="cx-rt-wide">' + field('title', 'Title <span class="cf-req" aria-hidden="true">*</span>', '<input id="rs-f-title" name="title" type="text" maxlength="120" required value="' + e(s.title) + '">') + '</div>' +
          field('category', 'Category <span class="cf-req" aria-hidden="true">*</span>', '<select id="rs-f-category" name="category" required>' + opts(meta.categories, s.category, 'Choose a category') + '</select>') +
          field('style', 'Format / style <span class="cf-req" aria-hidden="true">*</span>', '<select id="rs-f-style" name="style" required>' + opts(meta.styles, s.style, 'Choose a format') + '</select>') +
          '<div class="cx-rt-wide">' + field('description', 'Description <span class="cf-req" aria-hidden="true">*</span>', '<textarea id="rs-f-description" name="description" maxlength="600" required style="height:110px">' + e(s.description) + '</textarea>', '10 to 600 characters. Shown on the card and in the preview.') + '</div>' +
          '<div class="cx-rt-wide">' + field('file', 'Resume file (PDF or DOCX, up to ' + meta.maxFileMb + ' MB)' + (isNew ? ' <span class="cf-req" aria-hidden="true">*</span>' : ''), '<input id="rs-f-file" name="file" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document">',
            isNew ? '' : '<span class="cx-rt-curfile">Current file: ' + e(s.original_name) + ' (' + e(s.file_type.toUpperCase()) + ', ' + CT.fmtSize(s.file_size) + '). Choose a new file only to replace it.</span>') + '</div>' +
          '<div class="cx-rt-wide">' + field('preview', 'Preview image (optional, PNG, JPG or WebP, up to 1 MB)', '<input id="rs-f-preview" name="preview" type="file" accept="image/png,image/jpeg,image/webp">',
            s.has_preview ? '<span class="cx-rt-curfile">A preview image is set. <label class="cx-check2" style="display:inline-flex"><input type="checkbox" name="remove_preview" value="true"> <span>Remove it</span></label></span>' : '') + '</div>' +
          '<div class="cx-rt-wide"><label class="cx-check2"><input type="checkbox" name="is_published" value="true"' + (s.is_published ? ' checked' : '') + '> <span>Published (visible on the public Resume Samples page)</span></label></div>' +
          '</div><div class="cf-status" role="status" aria-live="polite"></div>' +
          '<div class="cuatro-inline" style="margin-top:14px"><button type="submit" class="ostech-btn"><span>' + (isNew ? 'Upload sample' : 'Save changes') + '</span></button><button type="button" class="ostech-btn ostech-btn--secondary" id="rs-cancel"><span>Cancel</span></button></div></form></div>';
        var form = document.getElementById('rs-form');
        document.getElementById('rs-cancel').addEventListener('click', function () { list(); });
        CT.bindForm(form, function () {
          var fd = new FormData();
          ['title', 'category', 'style', 'description'].forEach(function (k) { fd.append(k, form.elements[k].value); });
          fd.append('is_published', form.elements.is_published.checked ? 'true' : 'false');
          if (form.elements.remove_preview && form.elements.remove_preview.checked) fd.append('remove_preview', 'true');
          var f = form.elements.file.files[0]; var p = form.elements.preview.files[0];
          if (f) fd.append('file', f); if (p) fd.append('preview', p);
          return CT.api(isNew ? 'POST' : 'PUT', isNew ? API : API + '/' + s.id, undefined, { formData: fd });
        }, function () { CT.toast(isNew ? 'Sample uploaded' : 'Changes saved'); list(); });
        form.elements.title.focus();
      }

      return CT.api('GET', API + '/meta').then(function (m) { meta = m; return list(); });
    });
  });
})();
