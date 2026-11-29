'use strict';
/**
 * One-time codes for phone verification (and any later channel). The site creates and checks the codes itself.
 *   const { code } = otp.issue({ purpose, subject, ip })      // then deliver `code` (sms.sendOtp)
 *   const { proof } = otp.verify({ purpose, subject, code })  // the person typed the code
 *   otp.consumeProof({ purpose, subject, proof })             // the later step (registration / login) uses the proof ONCE
 * Rules: 6 digits from a secure random generator; stored only as a keyed hash (HMAC with the server secret); valid 10 minutes;
 * 5 wrong tries lock that code; one new code per 60 seconds and at most 5 per hour per subject; a new code cancels older ones;
 * a verified code becomes a single-use proof token (valid 15 minutes) that is also stored hashed and bound to the same subject.
 */
const crypto = require('crypto');
const db = require('./db');
const secrets = require('./secrets');
const { HttpError } = require('./util');

function migrate(conn) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS otp_challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purpose TEXT NOT NULL,
      subject TEXT NOT NULL,                 -- what is being verified, e.g. +919876543210 or acct:12
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL,
      verified_at TEXT,
      proof_hash TEXT,
      proof_expires_at TEXT,
      consumed_at TEXT,
      ip TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_otp_subject ON otp_challenges(purpose, subject, id);
  `);
}

const nowSql = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const inSql = (ms) => new Date(Date.now() + ms).toISOString().replace('T', ' ').slice(0, 19);
const codeHash = (purpose, subject, code) => secrets.hmac('otp', `${purpose}|${subject}|${code}`);
const proofHash = (purpose, subject, proof) => secrets.hmac('otp-proof', `${purpose}|${subject}|${proof}`);

function issue({ purpose, subject, ttlMinutes = 10, cooldownSec = 60, maxPerHour = 5, maxAttempts = 5, ip = null }) {
  if (!purpose || !subject) throw new Error('otp.issue needs a purpose and a subject');
  const last = db.get('SELECT created_at FROM otp_challenges WHERE purpose = ? AND subject = ? ORDER BY id DESC LIMIT 1', purpose, subject);
  if (last) {
    const age = (Date.now() - Date.parse(`${last.created_at.replace(' ', 'T')}Z`)) / 1000;
    if (age < cooldownSec) throw new HttpError(429, `A code was sent a moment ago. Please wait ${Math.max(1, Math.ceil(cooldownSec - age))} seconds before asking for another.`);
  }
  const hourAgo = new Date(Date.now() - 3600000).toISOString().replace('T', ' ').slice(0, 19);
  const sent = db.get('SELECT COUNT(*) AS n FROM otp_challenges WHERE purpose = ? AND subject = ? AND created_at > ?', purpose, subject, hourAgo).n;
  if (sent >= maxPerHour) throw new HttpError(429, 'Too many codes were requested for this number. Please try again in an hour.');
  const code = String(crypto.randomInt(100000, 1000000));
  let id;
  db.transaction(() => {
    db.run('UPDATE otp_challenges SET consumed_at = ? WHERE purpose = ? AND subject = ? AND consumed_at IS NULL', nowSql(), purpose, subject);
    const r = db.run('INSERT INTO otp_challenges (purpose, subject, code_hash, max_attempts, expires_at, ip) VALUES (?,?,?,?,?,?)',
      purpose, subject, codeHash(purpose, subject, code), maxAttempts, inSql(ttlMinutes * 60000), ip);
    id = Number(r.lastInsertRowid);
  });
  if (Math.random() < 0.05) db.run("DELETE FROM otp_challenges WHERE created_at < datetime('now','-2 days')");
  return { id, code, expiresAt: inSql(ttlMinutes * 60000) };
}

/** Cancels a code that could not be delivered, so a failed send does not use up the hourly allowance. */
function cancel(id) { db.run('DELETE FROM otp_challenges WHERE id = ?', id); }

function verify({ purpose, subject, code }) {
  const row = db.get('SELECT * FROM otp_challenges WHERE purpose = ? AND subject = ? AND consumed_at IS NULL AND verified_at IS NULL ORDER BY id DESC LIMIT 1', purpose, subject);
  const fieldErr = (msg) => new HttpError(400, msg, { code: msg });
  const given = String(code === undefined || code === null ? '' : code).replace(/\s+/g, '');
  if (!/^\d{6}$/.test(given)) throw new HttpError(422, 'Enter the 6-digit code from the text message.', { code: 'Enter the 6-digit code.' });
  if (!row || row.expires_at <= nowSql()) throw fieldErr('This code has expired or was not requested. Please request a new code.');
  if (row.attempts >= row.max_attempts) throw new HttpError(429, 'Too many wrong attempts. Please request a new code.', { code: 'Too many attempts. Request a new code.' });
  if (!secrets.equal(codeHash(purpose, subject, given), row.code_hash)) {
    db.run('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = ?', row.id);
    const left = row.max_attempts - row.attempts - 1;
    throw fieldErr(left > 0 ? `That code is not correct. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code is not correct. Please request a new code.');
  }
  const proof = crypto.randomBytes(32).toString('base64url');
  const r = db.run('UPDATE otp_challenges SET verified_at = ?, proof_hash = ?, proof_expires_at = ? WHERE id = ? AND verified_at IS NULL', nowSql(), proofHash(purpose, subject, proof), inSql(15 * 60000), row.id);
  if (r.changes !== 1) throw fieldErr('This code was already used. Please request a new code.');
  return { proof, challengeId: row.id };
}

/** Uses up a proof. True only once, only for the same purpose and subject, only while it is still valid. */
function consumeProof({ purpose, subject, proof }) {
  if (!proof) return false;
  const r = db.run(
    'UPDATE otp_challenges SET consumed_at = ? WHERE purpose = ? AND subject = ? AND proof_hash = ? AND verified_at IS NOT NULL AND consumed_at IS NULL AND proof_expires_at > ?',
    nowSql(), purpose, subject, proofHash(purpose, subject, String(proof)), nowSql());
  return r.changes === 1;
}

/** Checks a proof without using it (for forms that validate before saving). */
function checkProof({ purpose, subject, proof }) {
  if (!proof) return false;
  return !!db.get('SELECT 1 AS x FROM otp_challenges WHERE purpose = ? AND subject = ? AND proof_hash = ? AND verified_at IS NOT NULL AND consumed_at IS NULL AND proof_expires_at > ?',
    purpose, subject, proofHash(purpose, subject, String(proof)), nowSql());
}

module.exports = { migrate, issue, cancel, verify, consumeProof, checkProof };
