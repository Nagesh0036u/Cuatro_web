'use strict';
/**
 * Company discovery logic: loading companies with their open jobs, the combined filters, the filter counts,
 * profile views and the profile-based recommendations. Everything is calculated from the database.
 */
const db = require('./db');
const opts = require('./profileOptions');
const data = require('./companyData');
const matching = require('./matching');
const { JOB_SELECT, jobView, todayStr } = require('./services');

const parse = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch (_) { return []; } };
const csv = (v) => String(v === undefined || v === null ? '' : v).split(',').map((x) => x.trim()).filter(Boolean).slice(0, 40);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 19).replace('T', ' ');

/** All published companies with their open jobs, category slugs and collection slugs. */
function loadAll() {
  const jobs = db.all(
    `SELECT company_name, department, experience_years_min, experience_level, COALESCE(posted_at, created_at) AS posted
     FROM jobs WHERE status = 'published' AND (deadline IS NULL OR deadline >= ?)`, todayStr());
  const byName = new Map();
  jobs.forEach((j) => { const k = String(j.company_name).toLowerCase(); (byName.get(k) || byName.set(k, []).get(k)).push(j); });
  const group = (rows, key) => { const m = new Map(); rows.forEach((r) => { (m.get(r.company_id) || m.set(r.company_id, []).get(r.company_id)).push(r[key]); }); return m; };
  const cats = group(db.all('SELECT m.company_id, c.slug FROM company_category_map m JOIN company_categories c ON c.id = m.category_id'), 'slug');
  const cols = group(db.all('SELECT m.company_id, c.slug FROM company_collection_map m JOIN company_collections c ON c.id = m.collection_id'), 'slug');
  return db.all("SELECT * FROM companies WHERE status = 'published'").map((c) => {
    const locations = parse(c.locations);
    const cityNames = [c.headquarters, ...locations].filter(Boolean);
    return {
      ...c, locationsArr: locations, natureArr: parse(c.nature_of_business), tagsArr: parse(c.tags),
      jobs: byName.get(c.name.toLowerCase()) || [], categories: cats.get(c.id) || [], collections: cols.get(c.id) || [],
      cityKeys: new Set(cityNames.map((n) => opts.cityKey(n))),
      hiring: !!c.active_hiring || (byName.get(c.name.toLowerCase()) || []).length > 0
    };
  });
}

const isEntry = (j) => j.experience_years_min === null || j.experience_years_min === undefined || Number(j.experience_years_min) <= 0 || /^Fresher/i.test(j.experience_level || '');

/**
 * Applies the query filters. `skip` names a filter group to ignore (used to count the options of that group).
 * Job related filters (department, experience, posted) must all be satisfied by the SAME open job.
 */
function applyFilters(list, q, skip) {
  const f = {
    q: String(q.q || '').trim().toLowerCase(),
    category: csv(q.category), collection: csv(q.collection), type: csv(q.type), industry: csv(q.industry), nature: csv(q.nature),
    location: csv(q.location).map(opts.cityKey), department: csv(q.department), exp: csv(q.exp),
    postedWithin: parseInt(q.postedWithin, 10) || 0, hiring: q.hiring === '1' || q.hiring === 'true'
  };
  const off = (g) => skip === g;
  const since = f.postedWithin ? daysAgo(f.postedWithin) : null;
  return list.filter((c) => {
    if (f.q && !off('q')) {
      const hay = [c.name, c.tagline, c.description, c.industry, c.headquarters, ...c.tagsArr].join(' ').toLowerCase();
      if (!f.q.split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    if (f.category.length && !off('category') && !f.category.some((s) => c.categories.includes(s))) return false;
    if (f.collection.length && !off('collection') && !f.collection.some((s) => c.collections.includes(s))) return false;
    if (f.type.length && !off('type') && !f.type.includes(c.company_type)) return false;
    if (f.industry.length && !off('industry') && !f.industry.includes(c.industry)) return false;
    if (f.nature.length && !off('nature') && !f.nature.some((n) => c.natureArr.includes(n))) return false;
    if (f.location.length && !off('location') && !f.location.some((k) => c.cityKeys.has(k))) return false;
    if (f.hiring && !off('hiring') && !c.hiring) return false;
    const needDept = f.department.length && !off('department'); const needExp = f.exp.length && !off('exp'); const needDate = since && !off('posted');
    if (needDept || needExp || needDate) {
      const ok = c.jobs.some((j) =>
        (!needDept || f.department.includes(j.department)) &&
        (!needExp || (f.exp.includes('entry') && isEntry(j)) || (f.exp.includes('experienced') && !isEntry(j))) &&
        (!needDate || String(j.posted) >= since));
      if (!ok) return false;
    }
    return true;
  });
}

const tally = (items) => { const m = new Map(); items.forEach((v) => m.set(v, (m.get(v) || 0) + 1)); return m; };
const toList = (m, fixed) => {
  const out = new Map(); (fixed || []).forEach((v) => out.set(v, 0)); m.forEach((n, v) => out.set(v, n));
  return [...out.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)));
};

/** Counts per option of every filter, each calculated with all OTHER filters applied. */
function facets(list, q) {
  const f = (skip) => applyFilters(list, q, skip);
  const typeBase = f('type'); const indBase = f('industry'); const natBase = f('nature'); const locBase = f('location');
  const deptBase = f('department'); const expBase = f('exp'); const dateBase = f('posted');
  const cityNames = new Map(); // key -> display name
  list.forEach((c) => [c.headquarters, ...c.locationsArr].filter(Boolean).forEach((n) => { const k = opts.cityKey(n); if (!cityNames.has(k)) cityNames.set(k, n); }));
  const locCounts = tally(locBase.flatMap((c) => [...c.cityKeys]));
  const departments = tally(deptBase.flatMap((c) => [...new Set(c.jobs.map((j) => j.department).filter(Boolean))]));
  const since = (n) => daysAgo(n);
  // department counts must honour the experience / date filters too, so use the job-aware base
  return {
    type: toList(tally(typeBase.map((c) => c.company_type)), data.COMPANY_TYPES),
    industry: toList(tally(indBase.map((c) => c.industry).filter(Boolean))),
    nature: toList(tally(natBase.flatMap((c) => c.natureArr)), data.NATURE_OF_BUSINESS),
    location: [...locCounts.entries()].map(([k, count]) => ({ value: cityNames.get(k) || k, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
    department: toList(departments),
    exp: [
      { value: 'entry', label: 'Entry Level', count: expBase.filter((c) => c.jobs.some(isEntry)).length },
      { value: 'experienced', label: 'Experienced', count: expBase.filter((c) => c.jobs.some((j) => !isEntry(j))).length }
    ],
    posted: [7, 15].map((n) => ({ value: n, count: dateBase.filter((c) => c.jobs.some((j) => String(j.posted) >= since(n))).length })),
    hiring: f('hiring').filter((c) => c.hiring).length
  };
}

function sortList(list, sort) {
  const byName = (a, b) => a.name.localeCompare(b.name);
  const s = [...list];
  if (sort === 'name') return s.sort(byName);
  if (sort === 'rating') return s.sort((a, b) => (b.rating || 0) - (a.rating || 0) || byName(a, b));
  if (sort === 'jobs') return s.sort((a, b) => b.jobs.length - a.jobs.length || byName(a, b));
  return s.sort((a, b) => (b.hiring - a.hiring) || ((b.rating || 0) - (a.rating || 0)) || byName(a, b)); // default: hiring first
}

function logoUrl(c) { return c.logo_file ? `/api/companies/${c.slug}/logo` : null; }

function view(c) {
  const desc = c.description || '';
  return {
    id: c.id, slug: c.slug, name: c.name, logo: logoUrl(c), tagline: c.tagline, description: desc.length > 200 ? `${desc.slice(0, 197)}...` : desc,
    industry: c.industry, company_type: c.company_type, company_size: c.company_size, headquarters: c.headquarters,
    nature_of_business: c.natureArr, tags: c.tagsArr, rating: c.rating, hiring: c.hiring, open_jobs: c.jobs.length, is_demo: !!c.is_demo
  };
}

function categoryOverview(list) {
  return db.all('SELECT slug, name, short_name, icon, description FROM company_categories ORDER BY sort_order').map((cat) => ({
    slug: cat.slug, name: cat.name, short_name: cat.short_name, icon: cat.icon, description: cat.description,
    count: list.filter((c) => c.categories.includes(cat.slug)).length
  }));
}
function collectionOverview(list) {
  return db.all('SELECT slug, name, description FROM company_collections ORDER BY sort_order').map((col) => ({
    slug: col.slug, name: col.name, description: col.description, count: list.filter((c) => c.collections.includes(col.slug)).length
  }));
}

/** Companies that fit a student, scored from the student's profile and the companies' open jobs. */
function recommend(profile, resume, limit = 6) {
  const list = loadAll();
  const parseJ = parse;
  const prefLocs = [...parseJ(profile.preferred_locations), profile.current_city].filter(Boolean).map(opts.cityKey);
  const industry = profile.industry; const area = profile.functional_area;
  const candidate = matching.buildCandidate(profile, resume);
  const hasInfo = prefLocs.length || (industry && industry !== 'Fresher / Not applicable') || area || candidate.skills.length >= 2;
  if (!hasInfo) return { sufficient: false, message: 'Complete your profile (city, industry, functional area and skills) to get company recommendations.', results: [] };
  const jobsByCompany = new Map();
  db.all(`${JOB_SELECT} WHERE j.status = 'published' AND (j.deadline IS NULL OR j.deadline >= ?)`, todayStr())
    .forEach((j) => { const k = j.company_name.toLowerCase(); (jobsByCompany.get(k) || jobsByCompany.set(k, []).get(k)).push(j); });
  const results = list.map((c) => {
    const reasons = []; let score = 0;
    if (prefLocs.length && prefLocs.some((k) => c.cityKeys.has(k))) { score += 25; reasons.push('Has an office in a city you prefer.'); }
    if (industry && c.industry === industry) { score += 20; reasons.push(`Works in ${industry}, your chosen industry.`); }
    const jobs = jobsByCompany.get(c.name.toLowerCase()) || [];
    if (area && jobs.some((j) => j.department === area)) { score += 20; reasons.push(`Is hiring in ${area}.`); }
    if (jobs.length && candidate.skills.length) {
      const top = jobs.map((j) => matching.scoreJob(candidate, j).score).sort((a, b) => b - a).slice(0, 3);
      const avg = top.reduce((a, b) => a + b, 0) / top.length;
      if (avg >= 20) { score += Math.round((avg / 100) * 25); reasons.push(`Open jobs match your skills (best match ${top[0]}%).`); }
    }
    if (jobs.length && score > 0) { score += 10; reasons.push(`${jobs.length} open ${jobs.length === 1 ? 'job' : 'jobs'} right now.`); }
    return { c, score: Math.min(100, score), reasons };
  }).filter((r) => r.score >= 20).sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name)).slice(0, limit);
  return { sufficient: true, results: results.map((r) => ({ company: view(r.c), score: r.score, reasons: r.reasons })) };
}

function openJobs(companyName) {
  return db.all(`${JOB_SELECT} WHERE j.company_name = ? AND j.status = 'published' AND (j.deadline IS NULL OR j.deadline >= ?) ORDER BY COALESCE(j.posted_at, j.created_at) DESC`, companyName, todayStr())
    .map((j) => jobView(j));
}

module.exports = { loadAll, applyFilters, facets, sortList, view, categoryOverview, collectionOverview, recommend, openJobs, logoUrl, parse, csv };
