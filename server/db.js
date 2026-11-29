'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');
const { CATEGORIES } = require('./categories');

let db = null;

function open(dbPath = config.dbPath) {
  if (db) return db;
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

function migrate(conn) {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  conn.exec(schema);
  const insert = conn.prepare('INSERT OR IGNORE INTO categories (name, sort_order) VALUES (?, ?)');
  CATEGORIES.forEach((name, i) => insert.run(name, i + 1));
  conn.prepare('INSERT OR IGNORE INTO schema_migrations (name) VALUES (?)').run('001_init');
  addColumns(conn, 'student_profiles', PROFILE_COLUMNS, '002_profile_wizard');
  addColumns(conn, 'jobs', { department: 'TEXT' }, '003_company_discovery');
  seedCompanyReferenceData(conn);
  require('./otp').migrate(conn); // one-time codes (phone verification, employer login)
  require('./moduleLoader').migrate(conn); // feature modules (server/modules/*)
}

/** Fixed reference lists (company categories and collections), the official Cuatro company record and job departments. */
function seedCompanyReferenceData(conn) {
  const data = require('./companyData');
  const cat = conn.prepare('INSERT OR IGNORE INTO company_categories (slug, name, short_name, icon, description, sort_order) VALUES (?,?,?,?,?,?)');
  data.COMPANY_CATEGORIES.forEach((x, i) => cat.run(x.slug, x.name, x.short, x.icon, x.description, i + 1));
  const col = conn.prepare('INSERT OR IGNORE INTO company_collections (slug, name, description, sort_order) VALUES (?,?,?,?)');
  data.COMPANY_COLLECTIONS.forEach((x, i) => col.run(x.slug, x.name, x.description, i + 1));
  // the company that owns this site, so its own jobs have a profile page
  conn.prepare(`INSERT OR IGNORE INTO companies (name, slug, tagline, description, industry, company_type, website, nature_of_business, tags, status)
    VALUES ('Cuatro Tech Solutions', 'cuatro-tech-solutions', 'Empowering Growth Through People, Data & Digital Innovation.',
    'Cuatro Tech Solutions is a technology and business solutions company focused on helping organisations improve their operations and digital capabilities.',
    'IT Services & Consulting', 'Startup', 'https://cuatrotechsolutions.com', '["B2B"]', '["HR Services","Database Management","Digital Marketing","UI/UX Design","Product Development"]', 'published')`).run();
  // jobs created before departments existed get the default for their category
  const upd = conn.prepare('UPDATE jobs SET department = ? WHERE department IS NULL AND category_id = (SELECT id FROM categories WHERE name = ?)');
  Object.entries(data.CATEGORY_DEPARTMENT).forEach(([catName, dept]) => upd.run(dept, catName));
}

// 002: Job Seeker registration wizard fields. Added with ALTER TABLE so existing databases keep their data.
const PROFILE_COLUMNS = {
  gender: 'TEXT', country_code: "TEXT DEFAULT '+91'", updates_opt_in: 'INTEGER NOT NULL DEFAULT 0',
  current_city: 'TEXT', locality: 'TEXT', functional_area: 'TEXT', preferred_role: 'TEXT', total_experience: 'TEXT',
  highest_qualification: 'TEXT', has_no_resume: 'INTEGER NOT NULL DEFAULT 0',
  resume_headline: 'TEXT', date_of_birth: 'TEXT', industry: 'TEXT',
  pg_degree: 'TEXT', pg_specialisation: 'TEXT', doctorate: 'TEXT', certifications: "TEXT NOT NULL DEFAULT '[]'",
  preferred_locations: "TEXT NOT NULL DEFAULT '[]'", preferred_employment_types: "TEXT NOT NULL DEFAULT '[]'",
  preferred_work_modes: "TEXT NOT NULL DEFAULT '[]'", preferred_category_id: 'INTEGER', expected_salary: 'INTEGER',
  notice_period: 'TEXT', onboarding_step: 'INTEGER NOT NULL DEFAULT 1'
};

function addColumns(conn, table, columns, migrationName) {
  const have = new Set(conn.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, type] of Object.entries(columns)) {
    if (!have.has(name)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
  conn.prepare('INSERT OR IGNORE INTO schema_migrations (name) VALUES (?)').run(migrationName);
}

function clean(params) {
  return params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));
}

function get(sql, ...params) { return open().prepare(sql).get(...clean(params)); }
function all(sql, ...params) { return open().prepare(sql).all(...clean(params)); }
function run(sql, ...params) { return open().prepare(sql).run(...clean(params)); }

function transaction(fn) {
  const conn = open();
  conn.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    conn.exec('COMMIT');
    return result;
  } catch (err) {
    try { conn.exec('ROLLBACK'); } catch (_) { /* already rolled back */ }
    throw err;
  }
}

function close() {
  if (db) { db.close(); db = null; }
}

module.exports = { open, get, all, run, transaction, close };
