'use strict';
/**
 * Server secret ("pepper") for hashing short codes. One-time codes have only 1,000,000 possible values, so a plain hash
 * could be reversed in seconds if the database leaked. They are hashed with HMAC-SHA256 using this secret instead, which
 * is never stored in the database. Source, in order: APP_SECRET in .env, then a file next to the database that is created
 * automatically the first time (data/app-secret). Keep that file private and back it up with the database.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('./config');

let cached = null;
function secret() {
  if (cached) return cached;
  const fromEnv = (process.env.APP_SECRET || '').trim();
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error('APP_SECRET must be at least 32 characters long.');
    cached = fromEnv; return cached;
  }
  if (!config.dbPath || config.dbPath === ':memory:') { cached = crypto.randomBytes(32).toString('hex'); return cached; }
  const file = path.join(path.dirname(config.dbPath), 'app-secret');
  try {
    cached = fs.readFileSync(file, 'utf8').trim();
    if (cached.length >= 32) return cached;
  } catch (_) { /* created below */ }
  cached = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, cached, { mode: 0o600 });
  return cached;
}

/** Keyed hash of a value for a purpose, e.g. hmac('otp', 'phone|+919876543210|123456'). */
const hmac = (label, value) => crypto.createHmac('sha256', secret()).update(`${label}\u0000${value}`).digest('hex');
const equal = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** Test helper: forget the cached secret (a new database folder means a new secret file). */
const reset = () => { cached = null; };

module.exports = { hmac, equal, reset };
