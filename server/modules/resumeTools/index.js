'use strict';
/**
 * Resume tools module:
 *   - Resume score checker (rule-based)       POST /api/resume-tools/score
 *   - Free resume samples (public + admin)    /api/resume-tools/samples, /api/resume-tools/admin/samples
 */
const sec = require('../../security');

function migrate(conn) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS resume_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      style TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL,
      file_type TEXT NOT NULL CHECK (file_type IN ('pdf','docx')),
      original_name TEXT NOT NULL DEFAULT '',
      file_size INTEGER NOT NULL DEFAULT 0,
      preview_file TEXT,
      is_published INTEGER NOT NULL DEFAULT 0,
      download_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_resume_samples_pub ON resume_samples(is_published, category, style);
  `);
  // columns added after the first release must be added here (checked against PRAGMA table_info)
  const have = new Set(conn.prepare('PRAGMA table_info(resume_samples)').all().map((c) => c.name));
  const wanted = { original_name: "TEXT NOT NULL DEFAULT ''", file_size: 'INTEGER NOT NULL DEFAULT 0', preview_file: 'TEXT', download_count: 'INTEGER NOT NULL DEFAULT 0' };
  Object.entries(wanted).forEach(([name, type]) => { if (!have.has(name)) conn.exec(`ALTER TABLE resume_samples ADD COLUMN ${name} ${type}`); });
}

function mountApi(api) {
  const score = require('./scoreRoutes');
  const samples = require('./sampleRoutes');
  api.use('/resume-tools', score);
  api.use('/resume-tools/samples', samples.pub);
  api.use('/resume-tools/admin/samples', sec.requireAdmin, samples.admin);
}

module.exports = { migrate, mountApi };
