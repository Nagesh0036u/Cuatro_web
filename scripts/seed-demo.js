'use strict';

const db = require('../server/db');
const demo = require('../server/demoJobs');
const demoCompanies = require('../server/demoCompanies');
const { CATEGORY_DEPARTMENT } = require('../server/companyData');

function seedDemoJobs() {
  const existing = db.get('SELECT COUNT(*) AS n FROM jobs WHERE is_demo = 1').n;
  if (existing > 0) return 0;
  const deadline = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  let n = 0;
  demo.forEach((j) => {
    const cat = db.get('SELECT id FROM categories WHERE name = ?', j.category);
    if (!cat) throw new Error(`Unknown category: ${j.category}`);
    db.run(
      `INSERT INTO jobs (title, category_id, department, description, short_description, responsibilities, skills, qualifications, experience_level,
         experience_years_min, location, employment_type, work_mode, salary_min, salary_max, salary_text, status, is_demo, posted_at, deadline)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'published', 1, datetime('now'), ?)`,
      j.title, cat.id, CATEGORY_DEPARTMENT[j.category] || 'Other', j.description, j.short_description, j.responsibilities, j.skills, j.qualifications, j.experience_level,
      j.experience_years_min, j.location, j.employment_type, j.work_mode, j.salary_min || null, j.salary_max || null, j.salary_text || null, deadline);
    n += 1;
  });
  return n;
}

const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Fictional demonstration companies; some of the demonstration jobs are moved to them so company pages show open jobs. */
function seedDemoCompanies() {
  if (db.get('SELECT COUNT(*) AS n FROM companies WHERE is_demo = 1').n > 0) return 0;
  const catId = Object.fromEntries(db.all('SELECT slug, id FROM company_categories').map((r) => [r.slug, r.id]));
  const colId = Object.fromEntries(db.all('SELECT slug, id FROM company_collections').map((r) => [r.slug, r.id]));
  db.transaction(() => {
    demoCompanies.forEach((d) => {
      const r = db.run(
        `INSERT INTO companies (name, slug, tagline, description, about, industry, company_type, company_size, headquarters, locations, website,
           nature_of_business, tags, rating, active_hiring, status, is_demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'published', 1)`,
        d.name, slugify(d.name), d.tagline, d.description, d.description, d.industry, d.type, d.size, d.hq, JSON.stringify(d.locs), d.site,
        JSON.stringify(d.nature), JSON.stringify(d.tags), d.rating, d.hiring);
      const id = Number(r.lastInsertRowid);
      d.cats.forEach((s) => db.run('INSERT OR IGNORE INTO company_category_map (company_id, category_id) VALUES (?,?)', id, catId[s]));
      d.cols.forEach((s) => db.run('INSERT OR IGNORE INTO company_collection_map (company_id, collection_id) VALUES (?,?)', id, colId[s]));
    });
    // every other demonstration job moves to one of the hiring demonstration companies
    const hiring = demoCompanies.filter((d) => d.hiring).map((d) => d.name);
    const jobs = db.all("SELECT id FROM jobs WHERE is_demo = 1 AND company_name = 'Cuatro Tech Solutions' ORDER BY id");
    jobs.forEach((j, i) => { if (i % 2 === 1) db.run('UPDATE jobs SET company_name = ? WHERE id = ?', hiring[Math.floor(i / 2) % hiring.length], j.id); });
    // Cuatro itself appears under the IT companies collection and as a startup
    const cuatro = db.get("SELECT id FROM companies WHERE name = 'Cuatro Tech Solutions'");
    if (cuatro) {
      db.run('INSERT OR IGNORE INTO company_collection_map (company_id, collection_id) VALUES (?,?)', cuatro.id, colId['it-companies']);
      db.run('INSERT OR IGNORE INTO company_category_map (company_id, category_id) VALUES (?,?)', cuatro.id, catId.startups);
    }
  });
  return demoCompanies.length;
}

if (require.main === module) {
  db.open();
  const n = seedDemoJobs();
  const nc = seedDemoCompanies();
  console.log(nc ? `Seeded ${nc} fictional demonstration companies (labelled as demonstration listings).` : 'Demonstration companies already exist.');
  console.log(n ? `Seeded ${n} demonstration job records (clearly labelled as demonstration listings).` : 'Demonstration jobs already exist. Nothing to do.');
}

module.exports = { seedDemoJobs, seedDemoCompanies };
