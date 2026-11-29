'use strict';
/** Free resume samples: public browsing / preview / download and admin management. */
const express = require('express');
const multer = require('multer');
const db = require('../../db');
const sec = require('../../security');
const config = require('../../config');
const { Validator, wrap, HttpError, likeEscape, iso } = require('../../util');
const store = require('./storage');

const pub = express.Router();
const admin = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxResumeBytes, files: 2, fields: 8, fieldSize: 4000 }
}).fields([{ name: 'file', maxCount: 1 }, { name: 'preview', maxCount: 1 }]);

/** Runs multer and turns its errors into friendly HttpErrors. */
function readUpload(req, res) {
  return new Promise((resolve, reject) => {
    upload(req, res, (err) => {
      if (!err) return resolve({ file: (req.files && req.files.file && req.files.file[0]) || null, preview: (req.files && req.files.preview && req.files.preview[0]) || null });
      if (err.code === 'LIMIT_FILE_SIZE') return reject(new HttpError(413, `A file is too large. Resume files can be up to ${Math.round(config.maxResumeBytes / 1048576)} MB and preview images up to 1 MB.`, { file: 'The file is too large.' }));
      if (err.code === 'LIMIT_UNEXPECTED_FILE') return reject(new HttpError(422, 'Unexpected file field.', { file: 'Upload the resume as "file" and the image as "preview".' }));
      return reject(new HttpError(400, 'The upload could not be read.'));
    });
  });
}

const parseId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 2147483647 ? n : 0; };

function publicView(r) {
  return {
    id: r.id, title: r.title, category: r.category, style: r.style, description: r.description, file_type: r.file_type,
    file_size: r.file_size, download_count: r.download_count, updated_at: iso(r.updated_at),
    preview_url: r.preview_file ? `/api/resume-tools/samples/${r.id}/preview` : null,
    view_url: r.file_type === 'pdf' ? `/api/resume-tools/samples/${r.id}/view` : null,
    download_url: `/api/resume-tools/samples/${r.id}/download`
  };
}
function adminView(r) {
  return {
    id: r.id, title: r.title, category: r.category, style: r.style, description: r.description, file_type: r.file_type, file_size: r.file_size,
    original_name: r.original_name, is_published: !!r.is_published, download_count: r.download_count, has_preview: !!r.preview_file,
    preview_url: r.preview_file ? `/api/resume-tools/admin/samples/${r.id}/preview` : null,
    file_url: `/api/resume-tools/admin/samples/${r.id}/file`,
    created_at: iso(r.created_at), updated_at: iso(r.updated_at)
  };
}

function sendStored(res, name, mime, disp) {
  const file = store.pathFor(name);
  if (!file || !require('fs').existsSync(file)) throw new HttpError(404, 'This file is no longer available.');
  res.set({
    'Content-Type': mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': disp,
    'Cache-Control': 'private, no-cache'
  });
  res.sendFile(file, { dotfiles: 'deny', headers: { 'Content-Type': mime } });
}

function listQuery(q, { publishedOnly }) {
  const where = []; const params = [];
  if (publishedOnly) where.push('is_published = 1');
  else if (q.status === 'published') where.push('is_published = 1');
  else if (q.status === 'draft') where.push('is_published = 0');
  if (q.category) { where.push('category = ?'); params.push(String(q.category)); }
  if (q.style) { where.push('style = ?'); params.push(String(q.style)); }
  const text = String(q.q || '').trim().slice(0, 80);
  if (text) {
    const k = `%${likeEscape(text)}%`;
    where.push("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\' OR style LIKE ? ESCAPE '\\')");
    params.push(k, k, k, k);
  }
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const pageSize = Math.min(48, Math.max(1, parseInt(q.pageSize, 10) || (publishedOnly ? 9 : 20)));
  const order = q.sort === 'popular' ? 'download_count DESC, id DESC' : q.sort === 'title' ? 'title COLLATE NOCASE ASC' : 'created_at DESC, id DESC';
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.get(`SELECT COUNT(*) AS n FROM resume_samples ${w}`, ...params).n;
  const rows = db.all(`SELECT * FROM resume_samples ${w} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize);
  return { total, page, pageSize, rows };
}

// ---------------------------------------------------------------------------------------------
// public
// ---------------------------------------------------------------------------------------------
pub.get('/meta', (_req, res) => {
  const counts = db.all('SELECT category, COUNT(*) AS n FROM resume_samples WHERE is_published = 1 GROUP BY category');
  res.json({ categories: store.CATEGORIES, styles: store.STYLES, counts: Object.fromEntries(counts.map((c) => [c.category, c.n])), total: counts.reduce((a, c) => a + c.n, 0) });
});

pub.get('/', (req, res) => {
  const r = listQuery(req.query || {}, { publishedOnly: true });
  res.json({ total: r.total, page: r.page, pageSize: r.pageSize, samples: r.rows.map(publicView) });
});

function publishedRow(id) {
  const r = db.get('SELECT * FROM resume_samples WHERE id = ? AND is_published = 1', parseId(id));
  if (!r) throw new HttpError(404, 'This resume sample could not be found.');
  return r;
}

pub.get('/:id/preview', (req, res) => {
  const r = publishedRow(req.params.id);
  if (!r.preview_file) throw new HttpError(404, 'No preview image for this sample.');
  const ext = r.preview_file.slice(r.preview_file.lastIndexOf('.'));
  sendStored(res, r.preview_file, store.IMAGE_MIME[ext], 'inline');
});

pub.get('/:id/view', (req, res) => {
  const r = publishedRow(req.params.id);
  if (r.file_type !== 'pdf') throw new HttpError(415, 'Only PDF samples can be previewed in the browser. Download this sample instead.');
  sendStored(res, r.file_name, store.FILE_MIME.pdf, store.disposition('inline', store.downloadName(r.title, 'pdf')));
});

pub.get('/:id/download', sec.rateLimit('sample-download', 120, 3600), (req, res) => {
  const r = publishedRow(req.params.id);
  const file = store.pathFor(r.file_name);
  if (!file || !require('fs').existsSync(file)) throw new HttpError(404, 'This file is no longer available.');
  if (req.method === 'GET') db.run('UPDATE resume_samples SET download_count = download_count + 1 WHERE id = ?', r.id);
  sendStored(res, r.file_name, store.FILE_MIME[r.file_type], store.disposition('attachment', store.downloadName(r.title, r.file_type)));
});

// ---------------------------------------------------------------------------------------------
// admin (mounted behind sec.requireAdmin)
// ---------------------------------------------------------------------------------------------
admin.get('/meta', (_req, res) => {
  res.json({ categories: store.CATEGORIES, styles: store.STYLES, maxFileMb: Math.round(config.maxResumeBytes / 1048576), maxPreviewMb: 1 });
});

admin.get('/', (req, res) => {
  const r = listQuery(req.query || {}, { publishedOnly: false });
  res.json({ total: r.total, page: r.page, pageSize: r.pageSize, samples: r.rows.map(adminView) });
});

function ownRow(id) {
  const r = db.get('SELECT * FROM resume_samples WHERE id = ?', parseId(id));
  if (!r) throw new HttpError(404, 'Resume sample not found.');
  return r;
}

admin.get('/:id', (req, res) => res.json({ sample: adminView(ownRow(req.params.id)) }));

admin.get('/:id/file', (req, res) => {
  const r = ownRow(req.params.id);
  sendStored(res, r.file_name, store.FILE_MIME[r.file_type], store.disposition(req.query.inline === '1' && r.file_type === 'pdf' ? 'inline' : 'attachment', store.downloadName(r.title, r.file_type)));
});
admin.get('/:id/preview', (req, res) => {
  const r = ownRow(req.params.id);
  if (!r.preview_file) throw new HttpError(404, 'No preview image.');
  sendStored(res, r.preview_file, store.IMAGE_MIME[r.preview_file.slice(r.preview_file.lastIndexOf('.'))], 'inline');
});

function validateMeta(body) {
  const v = new Validator(body)
    .str('title', 'Title', { min: 3, max: 120 })
    .oneOf('category', 'Category', store.CATEGORIES)
    .oneOf('style', 'Format / style', store.STYLES)
    .str('description', 'Description', { min: 10, max: 600 })
    .bool('is_published');
  const t = v.values.title;
  if (t && /[\u0000-\u001f<>]/.test(t)) v.errors.title = 'Title contains characters that are not allowed.';
  return v;
}

/** Validates uploaded files; returns what should be saved. Files are only written after every check passed. */
async function checkFiles(files, { fileRequired, errors }) {
  const out = {};
  if (files.file) {
    const d = await store.validateDocument(files.file.originalname, files.file.buffer);
    if (d.error) errors.file = d.error; else out.doc = { type: d.type, buffer: files.file.buffer, name: store.cleanOriginalName(files.file.originalname) };
  } else if (fileRequired) errors.file = 'Choose a PDF or DOCX file.';
  if (files.preview) {
    const p = store.validatePreview(files.preview.buffer);
    if (p.error) errors.preview = p.error; else out.preview = { ext: p.ext, buffer: files.preview.buffer };
  }
  return out;
}

admin.post('/', wrap(async (req, res) => {
  const files = await readUpload(req, res);
  const v = validateMeta(req.body);
  const errors = {};
  const checked = await checkFiles(files, { fileRequired: true, errors });
  if (!errors.title && v.values.title && db.get('SELECT 1 AS x FROM resume_samples WHERE title = ? COLLATE NOCASE', v.values.title)) errors.title = 'A sample with this title already exists.';
  const val = v.done(errors);
  let fileName; let previewName = null;
  try {
    fileName = store.save(checked.doc.buffer, `.${checked.doc.type}`);
    if (checked.preview) previewName = store.save(checked.preview.buffer, checked.preview.ext);
    const r = db.run(
      `INSERT INTO resume_samples (title, category, style, description, file_name, file_type, original_name, file_size, preview_file, is_published)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      val.title, val.category, val.style, val.description, fileName, checked.doc.type, checked.doc.name, checked.doc.buffer.length, previewName, val.is_published ? 1 : 0);
    const id = Number(r.lastInsertRowid);
    sec.audit(req, 'resume_sample.create', 'resume_sample', id, { title: val.title, published: !!val.is_published });
    res.status(201).json({ ok: true, id });
  } catch (e) {
    store.remove(fileName); store.remove(previewName);
    throw e;
  }
}));

admin.put('/:id', wrap(async (req, res) => {
  const old = ownRow(req.params.id);
  const files = await readUpload(req, res);
  const v = validateMeta(req.body);
  const errors = {};
  const checked = await checkFiles(files, { fileRequired: false, errors });
  if (!errors.title && v.values.title && db.get('SELECT 1 AS x FROM resume_samples WHERE title = ? COLLATE NOCASE AND id <> ?', v.values.title, old.id)) errors.title = 'A sample with this title already exists.';
  const val = v.done(errors);
  const removePreview = req.body && (req.body.remove_preview === 'true' || req.body.remove_preview === true);
  let newFile = null; let newPreview = null;
  try {
    if (checked.doc) newFile = store.save(checked.doc.buffer, `.${checked.doc.type}`);
    if (checked.preview) newPreview = store.save(checked.preview.buffer, checked.preview.ext);
    const preview = newPreview || (removePreview ? null : old.preview_file);
    db.run(
      `UPDATE resume_samples SET title=?, category=?, style=?, description=?, is_published=?, file_name=?, file_type=?, original_name=?, file_size=?, preview_file=?,
         updated_at=datetime('now') WHERE id = ?`,
      val.title, val.category, val.style, val.description, val.is_published ? 1 : 0,
      newFile || old.file_name, checked.doc ? checked.doc.type : old.file_type, checked.doc ? checked.doc.name : old.original_name,
      checked.doc ? checked.doc.buffer.length : old.file_size, preview, old.id);
    if (newFile) store.remove(old.file_name);
    if (old.preview_file && old.preview_file !== preview) store.remove(old.preview_file);
    sec.audit(req, 'resume_sample.update', 'resume_sample', old.id, { title: val.title, file_replaced: !!newFile, preview_replaced: !!newPreview, preview_removed: !!removePreview && !newPreview });
    res.json({ ok: true });
  } catch (e) {
    store.remove(newFile); store.remove(newPreview);
    throw e;
  }
}));

admin.post('/:id/publish', wrap((req, res) => {
  const r = ownRow(req.params.id);
  const flag = req.body && req.body.published;
  if (typeof flag !== 'boolean') throw new HttpError(422, 'Send published as true or false.', { published: 'Send true or false.' });
  db.run("UPDATE resume_samples SET is_published = ?, updated_at = datetime('now') WHERE id = ?", flag ? 1 : 0, r.id);
  sec.audit(req, flag ? 'resume_sample.publish' : 'resume_sample.unpublish', 'resume_sample', r.id, { title: r.title });
  res.json({ ok: true, is_published: flag });
}));

admin.delete('/:id', wrap((req, res) => {
  const r = ownRow(req.params.id);
  db.run('DELETE FROM resume_samples WHERE id = ?', r.id);
  store.remove(r.file_name); store.remove(r.preview_file);
  sec.audit(req, 'resume_sample.delete', 'resume_sample', r.id, { title: r.title });
  res.json({ ok: true });
}));

module.exports = { pub, admin };
