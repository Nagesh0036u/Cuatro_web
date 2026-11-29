'use strict';
/** Admin company management (mounted at /api/admin/companies, after sec.requireAdmin). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const db = require('../db');
const sec = require('../security');
const data = require('../companyData');
const opts = require('../profileOptions');
const { Validator, wrap, HttpError, likeEscape } = require('../util');
const publicRoutes = require('./companies');

const router = express.Router();
const MAX_LOGO = 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_LOGO, files: 1, fields: 3 } });

const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'company';
const parse = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch (_) { return []; } };

function uniqueSlug(name, exceptId) {
  const base = slugify(name); let slug = base; let i = 2;
  while (db.get('SELECT 1 AS x FROM companies WHERE slug = ? AND id <> ?', slug, exceptId || 0)) { slug = `${base}-${i}`; i += 1; }
  return slug;
}

function adminView(c) {
  const slugs = (table, map, col) => db.all(`SELECT t.slug FROM ${map} m JOIN ${table} t ON t.id = m.${col} WHERE m.company_id = ?`, c.id).map((r) => r.slug);
  return {
    id: c.id, name: c.name, slug: c.slug, tagline: c.tagline, description: c.description, about: c.about, industry: c.industry,
    company_type: c.company_type, company_size: c.company_size, headquarters: c.headquarters, locations: parse(c.locations), website: c.website,
    nature_of_business: parse(c.nature_of_business), tags: parse(c.tags), rating: c.rating, active_hiring: !!c.active_hiring, status: c.status,
    is_demo: !!c.is_demo, has_logo: !!c.logo_file, logo: c.logo_file ? `/api/companies/${c.slug}/logo` : null,
    categories: slugs('company_categories', 'company_category_map', 'category_id'), collections: slugs('company_collections', 'company_collection_map', 'collection_id'),
    open_jobs: db.get("SELECT COUNT(*) AS n FROM jobs WHERE company_name = ? AND status = 'published'", c.name).n,
    total_jobs: db.get('SELECT COUNT(*) AS n FROM jobs WHERE company_name = ?', c.name).n
  };
}

function subset(body, key, label, allowed, errors, max) {
  const raw = body[key];
  if (raw === undefined || raw === null || raw === '') return [];
  if (!Array.isArray(raw)) { errors[key] = `${label} is not valid.`; return []; }
  const out = [...new Set(raw.map((x) => String(x).trim()).filter(Boolean))];
  if (max && out.length > max) errors[key] = `Choose at most ${max} for ${label.toLowerCase()}.`;
  else if (allowed && out.some((x) => !allowed.includes(x))) errors[key] = `${label} contains an option that is not valid.`;
  return out;
}

function validate(body, id) {
  const errors = {};
  const b = body || {};
  const v = new Validator(b)
    .str('name', 'Company name', { min: 2, max: 150 })
    .str('tagline', 'Tagline', { max: 160, required: false })
    .str('description', 'Description', { max: 1500, required: false })
    .str('about', 'About the company', { max: 5000, required: false })
    .oneOf('industry', 'Industry', opts.INDUSTRIES)
    .oneOf('company_type', 'Company type', data.COMPANY_TYPES)
    .oneOf('company_size', 'Company size', data.COMPANY_SIZES, { required: false })
    .oneOf('headquarters', 'Headquarters', opts.ALL_CITIES, { required: false })
    .str('website', 'Website', { max: 200, required: false })
    .oneOf('status', 'Status', ['draft', 'published'], { required: false })
    .num('rating', 'Rating', { min: 0, max: 5 })
    .bool('active_hiring');
  const w = v.values;
  if (w.website) {
    let ok = false;
    try { const u = new URL(w.website); ok = ['http:', 'https:'].includes(u.protocol) && u.hostname.includes('.'); } catch (_) { ok = false; }
    if (!ok) v.errors.website = 'Enter a full website address starting with http:// or https://.';
  }
  const locations = subset(b, 'locations', 'Locations', opts.ALL_CITIES, errors, 15);
  const nature = subset(b, 'nature_of_business', 'Nature of business', data.NATURE_OF_BUSINESS, errors);
  const tagsRaw = Array.isArray(b.tags) ? b.tags.map((t) => String(t).trim()).filter(Boolean) : [];
  if (tagsRaw.length > 10 || tagsRaw.some((t) => t.length > 30)) errors.tags = 'Add up to 10 tags of at most 30 characters.';
  const cats = subset(b, 'categories', 'Categories', data.COMPANY_CATEGORIES.map((x) => x.slug), errors);
  const cols = subset(b, 'collections', 'Collections', data.COMPANY_COLLECTIONS.map((x) => x.slug), errors);
  const dupe = w.name && db.get('SELECT id FROM companies WHERE name = ? AND id <> ?', w.name, id || 0);
  if (dupe) errors.name = 'A company with this name already exists.';
  const out = v.done(errors);
  return { ...out, locations, nature_of_business: nature, tags: tagsRaw, categories: cats, collections: cols, status: out.status || 'published' };
}

function saveMaps(companyId, cats, cols) {
  db.run('DELETE FROM company_category_map WHERE company_id = ?', companyId);
  db.run('DELETE FROM company_collection_map WHERE company_id = ?', companyId);
  cats.forEach((s) => db.run('INSERT OR IGNORE INTO company_category_map (company_id, category_id) SELECT ?, id FROM company_categories WHERE slug = ?', companyId, s));
  cols.forEach((s) => db.run('INSERT OR IGNORE INTO company_collection_map (company_id, collection_id) SELECT ?, id FROM company_collections WHERE slug = ?', companyId, s));
}

router.get('/meta', (_req, res) => {
  res.json({
    types: data.COMPANY_TYPES, nature: data.NATURE_OF_BUSINESS, sizes: data.COMPANY_SIZES, industries: opts.INDUSTRIES, cities: opts.ALL_CITIES,
    categories: data.COMPANY_CATEGORIES.map((c) => ({ slug: c.slug, name: c.name })), collections: data.COMPANY_COLLECTIONS.map((c) => ({ slug: c.slug, name: c.name }))
  });
});

router.get('/', (req, res) => {
  const where = []; const params = [];
  if (req.query.q) { where.push("(name LIKE ? ESCAPE '\\' OR industry LIKE ? ESCAPE '\\')"); const k = `%${likeEscape(req.query.q)}%`; params.push(k, k); }
  if (['draft', 'published'].includes(req.query.status)) { where.push('status = ?'); params.push(req.query.status); }
  const rows = db.all(`SELECT * FROM companies ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY name COLLATE NOCASE`, ...params);
  res.json({ companies: rows.map(adminView) });
});

router.get('/:id', (req, res) => {
  const c = db.get('SELECT * FROM companies WHERE id = ?', parseInt(req.params.id, 10) || 0);
  if (!c) throw new HttpError(404, 'Company not found.');
  res.json({ company: adminView(c) });
});

router.post('/', wrap((req, res) => {
  const v = validate(req.body, 0);
  let id;
  db.transaction(() => {
    const r = db.run(
      `INSERT INTO companies (name, slug, tagline, description, about, industry, company_type, company_size, headquarters, locations, website,
         nature_of_business, tags, rating, active_hiring, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      v.name, uniqueSlug(v.name), v.tagline || null, v.description || '', v.about || null, v.industry, v.company_type, v.company_size || null,
      v.headquarters || null, JSON.stringify(v.locations), v.website || null, JSON.stringify(v.nature_of_business), JSON.stringify(v.tags),
      v.rating, v.active_hiring ? 1 : 0, v.status);
    id = Number(r.lastInsertRowid);
    saveMaps(id, v.categories, v.collections);
  });
  sec.audit(req, 'company.create', 'company', id, { name: v.name });
  res.status(201).json({ ok: true, id });
}));

router.put('/:id', wrap((req, res) => {
  const id = parseInt(req.params.id, 10) || 0;
  const old = db.get('SELECT * FROM companies WHERE id = ?', id);
  if (!old) throw new HttpError(404, 'Company not found.');
  const v = validate(req.body, id);
  db.transaction(() => {
    db.run(
      `UPDATE companies SET name=?, slug=?, tagline=?, description=?, about=?, industry=?, company_type=?, company_size=?, headquarters=?, locations=?,
         website=?, nature_of_business=?, tags=?, rating=?, active_hiring=?, status=?, updated_at=datetime('now') WHERE id = ?`,
      v.name, old.slug /* the page address stays stable when a company is renamed */, v.tagline || null, v.description || '', v.about || null, v.industry, v.company_type,
      v.company_size || null, v.headquarters || null, JSON.stringify(v.locations), v.website || null, JSON.stringify(v.nature_of_business),
      JSON.stringify(v.tags), v.rating, v.active_hiring ? 1 : 0, v.status, id);
    // jobs are linked to a company by its name, so a rename moves them along
    if (v.name !== old.name) db.run('UPDATE jobs SET company_name = ? WHERE company_name = ?', v.name, old.name);
    saveMaps(id, v.categories, v.collections);
  });
  sec.audit(req, 'company.update', 'company', id, { name: v.name });
  res.json({ ok: true });
}));

router.delete('/:id', wrap((req, res) => {
  const id = parseInt(req.params.id, 10) || 0;
  const c = db.get('SELECT * FROM companies WHERE id = ?', id);
  if (!c) throw new HttpError(404, 'Company not found.');
  if (c.name === 'Cuatro Tech Solutions') throw new HttpError(409, 'The Cuatro Tech Solutions company cannot be deleted. Set it to draft to hide it.');
  const jobs = db.get('SELECT COUNT(*) AS n FROM jobs WHERE company_name = ?', c.name).n;
  if (jobs > 0 && req.query.force !== 'true') throw new HttpError(409, `This company has ${jobs} job(s). They will stay on the site without a company profile. Confirm to delete anyway.`);
  if (c.logo_file) fs.rm(path.join(publicRoutes.logoDir(), path.basename(c.logo_file)), { force: true }, () => {});
  db.run('DELETE FROM companies WHERE id = ?', id);
  sec.audit(req, 'company.delete', 'company', id, { name: c.name });
  res.json({ ok: true });
}));

function sniffImage(buf) {
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length > 12 && buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return '.webp';
  return null;
}

router.post('/:id/logo', (req, res, next) => {
  upload.single('logo')(req, res, (err) => {
    try {
      if (err) throw new HttpError(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400, err.code === 'LIMIT_FILE_SIZE' ? 'The logo is too large. The maximum size is 1 MB.' : 'The upload could not be read.');
      const c = db.get('SELECT * FROM companies WHERE id = ?', parseInt(req.params.id, 10) || 0);
      if (!c) throw new HttpError(404, 'Company not found.');
      if (!req.file) throw new HttpError(422, 'Choose a logo image first.', { logo: 'Choose an image.' });
      const ext = sniffImage(req.file.buffer);
      if (!ext) throw new HttpError(422, 'The logo must be a PNG, JPG or WebP image.', { logo: 'Use a PNG, JPG or WebP image.' });
      const dir = publicRoutes.logoDir(); fs.mkdirSync(dir, { recursive: true });
      const name = `${crypto.randomBytes(16).toString('hex')}${ext}`;
      fs.writeFileSync(path.join(dir, name), req.file.buffer);
      if (c.logo_file) fs.rm(path.join(dir, path.basename(c.logo_file)), { force: true }, () => {});
      db.run("UPDATE companies SET logo_file = ?, updated_at = datetime('now') WHERE id = ?", name, c.id);
      sec.audit(req, 'company.logo', 'company', c.id, {});
      res.json({ ok: true, logo: `/api/companies/${c.slug}/logo?v=${Date.now()}` });
    } catch (e) { next(e); }
  });
});

router.delete('/:id/logo', wrap((req, res) => {
  const c = db.get('SELECT * FROM companies WHERE id = ?', parseInt(req.params.id, 10) || 0);
  if (!c) throw new HttpError(404, 'Company not found.');
  if (c.logo_file) fs.rm(path.join(publicRoutes.logoDir(), path.basename(c.logo_file)), { force: true }, () => {});
  db.run("UPDATE companies SET logo_file = NULL, updated_at = datetime('now') WHERE id = ?", c.id);
  res.json({ ok: true });
}));

module.exports = router;
