'use strict';
/**
 * Employer module tables. Employers have their own tables, cookie and session store: the shared users/sessions
 * tables only allow the roles admin and student. Every statement is idempotent.
 */
const SQL = `
CREATE TABLE IF NOT EXISTS employer_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_email TEXT NOT NULL,
  company_name TEXT NOT NULL,
  company_key TEXT NOT NULL,
  website TEXT NOT NULL,
  website_domain TEXT NOT NULL,
  industry TEXT NOT NULL,
  company_size TEXT NOT NULL,
  city TEXT NOT NULL,
  recruiter_name TEXT NOT NULL,
  designation TEXT NOT NULL,
  designation_other TEXT,
  country_code TEXT NOT NULL,
  phone TEXT NOT NULL,
  domain_mismatch INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected')),
  rejection_reason TEXT,
  decided_at TEXT,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  consent_at TEXT NOT NULL DEFAULT (datetime('now')),
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_emp_reg_email_open ON employer_registrations(work_email) WHERE status <> 'Rejected';
CREATE UNIQUE INDEX IF NOT EXISTS ux_emp_reg_company_open ON employer_registrations(company_key, website_domain) WHERE status <> 'Rejected';
CREATE INDEX IF NOT EXISTS ix_emp_reg_status ON employer_registrations(status, created_at);

CREATE TABLE IF NOT EXISTS employer_approval_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id INTEGER NOT NULL REFERENCES employer_registrations(id) ON DELETE CASCADE,
  admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  admin_name TEXT,
  action TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_emp_hist_reg ON employer_approval_history(registration_id, id);

CREATE TABLE IF NOT EXISTS employer_payments (
  registration_id INTEGER PRIMARY KEY REFERENCES employer_registrations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Paid','Failed')),
  amount REAL,
  currency TEXT NOT NULL DEFAULT 'INR',
  reference TEXT,
  note TEXT,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by_name TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS employer_payment_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id INTEGER NOT NULL REFERENCES employer_registrations(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  amount REAL,
  currency TEXT,
  reference TEXT,
  note TEXT,
  admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  admin_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_emp_pay_hist_reg ON employer_payment_history(registration_id, id);

CREATE TABLE IF NOT EXISTS employer_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id INTEGER NOT NULL UNIQUE REFERENCES employer_registrations(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'Pending Activation' CHECK (status IN ('Pending Activation','Active','Suspended')),
  activation_override INTEGER NOT NULL DEFAULT 0,
  override_note TEXT,
  suspension_reason TEXT,
  suspended_at TEXT,
  activated_at TEXT,
  last_login_at TEXT,
  password_changed_at TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS employer_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES employer_accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('invite','reset')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_emp_tokens_account ON employer_tokens(account_id, id);

-- one row per account at most: a second simultaneous login is impossible by construction
CREATE TABLE IF NOT EXISTS employer_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  account_id INTEGER NOT NULL UNIQUE REFERENCES employer_accounts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
`;
/** Second step of employer sign-in: a challenge created after the password (or Google) step, completed with the SMS code. */
const SQL_2 = `
CREATE TABLE IF NOT EXISTS employer_login_challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES employer_accounts(id) ON DELETE CASCADE,
  challenge_hash TEXT NOT NULL UNIQUE,   -- HMAC of the random token; the token itself is never stored
  method TEXT NOT NULL CHECK (method IN ('password','google')),
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  ip TEXT,
  consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_emp_login_chal_account ON employer_login_challenges(account_id, id);
`;

module.exports = (conn) => {
  conn.exec(SQL);
  // phone verification columns (existing rows stay NULL = registered before phone verification existed)
  const have = new Set(conn.prepare('PRAGMA table_info(employer_registrations)').all().map((c) => c.name));
  if (!have.has('phone_e164')) conn.exec('ALTER TABLE employer_registrations ADD COLUMN phone_e164 TEXT');
  if (!have.has('phone_verified_at')) conn.exec('ALTER TABLE employer_registrations ADD COLUMN phone_verified_at TEXT');
  conn.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_emp_reg_phone_open ON employer_registrations(phone_e164) WHERE status <> 'Rejected' AND phone_e164 IS NOT NULL");
  conn.exec(SQL_2);
  const mark = conn.prepare('INSERT OR IGNORE INTO schema_migrations (name) VALUES (?)');
  mark.run('employers_001_init');
  mark.run('employers_002_phone_otp');
};
