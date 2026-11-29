'use strict';
/** Public company discovery API: categories, collections, search with combined filters, filter counts and profiles. */
const fs = require('fs');
const path = require('path');
const express = require('express');
const db = require('../db');
const config = require('../config');
const { wrap, HttpError } = require('../util');
const cs = require('../companyService');
const data = require('../companyData');
const opts = require('../profileOptions');

const router = express.Router();
const LOGO_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const logoDir = () => path.join(path.dirname(config.resumeDir), 'logos');

router.get('/meta', (_req, res) => {
  const list = cs.loadAll();
  res.json({
    categories: cs.categoryOverview(list), collections: cs.collectionOverview(list),
    types: data.COMPANY_TYPES, nature: data.NATURE_OF_BUSINESS, sizes: data.COMPANY_SIZES, total: list.length
  });
});

router.get('/', (req, res) => {
  const list = cs.loadAll();
  const filtered = cs.applyFilters(list, req.query);
  const sorted = cs.sortList(filtered, req.query.sort);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(48, Math.max(1, parseInt(req.query.pageSize, 10) || 12));
  const body = { total: sorted.length, page, pageSize, companies: sorted.slice((page - 1) * pageSize, page * pageSize).map(cs.view) };
  if (req.query.facets === '1') body.facets = cs.facets(list, req.query);
  res.json(body);
});

router.get('/:slug/logo', (req, res) => {
  const row = /^[a-z0-9-]+$/.test(req.params.slug) ? db.get("SELECT logo_file FROM companies WHERE slug = ? AND status = 'published'", req.params.slug) : null;
  const type = row && row.logo_file ? LOGO_TYPES[path.extname(row.logo_file).toLowerCase()] : null;
  const file = row && row.logo_file ? path.join(logoDir(), path.basename(row.logo_file)) : null;
  if (!type || !fs.existsSync(file)) throw new HttpError(404, 'No logo.');
  res.set({ 'Content-Type': type, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
  res.sendFile(file, { dotfiles: 'deny' });
});

router.get('/:slug', wrap((req, res) => {
  const slug = String(req.params.slug || '');
  const c = /^[a-z0-9-]+$/.test(slug) ? cs.loadAll().find((x) => x.slug === slug) : null;
  if (!c) throw new HttpError(404, 'This company could not be found.');
  const names = (slugs, table) => (slugs.length ? db.all(`SELECT slug, name FROM ${table} WHERE slug IN (${slugs.map(() => '?').join(',')})`, ...slugs) : []);
  res.json({
    company: {
      ...cs.view(c), description: c.description, about: c.about, website: c.website, locations: c.locationsArr,
      categories: names(c.categories, 'company_categories'), collections: names(c.collections, 'company_collections'),
      jobs: cs.openJobs(c.name)
    }
  });
}));

module.exports = router;
module.exports.logoDir = logoDir;
