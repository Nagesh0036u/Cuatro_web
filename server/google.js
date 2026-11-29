'use strict';
/**
 * Google sign-in ("Continue with Google"). The browser gets a signed ID token from Google Identity Services; the server asks
 * Google to verify it, then checks that it was issued for THIS site (audience), is not expired, comes from Google (issuer),
 * has a verified e-mail address, and carries the one-time NONCE this server gave that same browser session. The nonce stops a
 * stolen or copied token from being replayed (it works once, only in the browser it was issued to, only for 10 minutes).
 * No client secret is needed. Requires GOOGLE_CLIENT_ID. Set GOOGLE_REQUIRE_NONCE=false only for troubleshooting.
 * Exported as an object so tests can replace verifyIdToken without calling Google.
 */
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');
const { HttpError } = require('./util');

const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const nowSql = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const refused = (msg) => new HttpError(401, msg || 'Google sign-in could not be verified. Please reload the page and try again.');

const google = {
  enabled() { return !!config.googleClientId; },

  /** A new one-time nonce for this browser session (null when there is no session yet). */
  issueNonce(req) {
    if (!req || !req.session || !req.session.token_hash) return null;
    const nonce = crypto.randomBytes(24).toString('base64url');
    db.run('INSERT INTO google_nonces (nonce_hash, session_hash, expires_at) VALUES (?,?,?)', sha256(nonce), req.session.token_hash,
      new Date(Date.now() + 10 * 60000).toISOString().replace('T', ' ').slice(0, 19));
    if (Math.random() < 0.1) db.run("DELETE FROM google_nonces WHERE expires_at < datetime('now','-1 day')");
    return nonce;
  },

  async verifyIdToken(credential, req) {
    if (!config.googleClientId) throw new HttpError(503, 'Google sign-in is not set up on this site yet.');
    const token = String(credential || '');
    if (token.length < 100 || token.length > 6000 || token.split('.').length !== 3) throw new HttpError(400, 'The Google sign-in response was not valid. Please try again.');
    let claims;
    try {
      const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`tokeninfo ${r.status}`);
      claims = await r.json();
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw refused('Google sign-in could not be verified. Please try again.');
    }
    if (claims.aud !== config.googleClientId) throw refused('This Google sign-in was not issued for this website.');
    if (!ISSUERS.includes(claims.iss)) throw refused();
    if (Number(claims.exp) * 1000 < Date.now()) throw refused('The Google sign-in expired. Please try again.');
    if (String(claims.email_verified) !== 'true' || !claims.email) throw refused('Your Google account email is not verified.');
    if (process.env.GOOGLE_REQUIRE_NONCE !== 'false') {
      let nonce = claims.nonce;
      if (!nonce) { try { nonce = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).nonce; } catch (_) { nonce = null; } }
      if (!nonce || typeof nonce !== 'string' || !req || !req.session) throw refused();
      const used = db.run('UPDATE google_nonces SET used_at = ? WHERE nonce_hash = ? AND session_hash = ? AND used_at IS NULL AND expires_at > ?',
        nowSql(), sha256(nonce), req.session.token_hash, nowSql());
      if (used.changes !== 1) throw refused();
    }
    return { email: String(claims.email).toLowerCase(), name: String(claims.name || claims.given_name || String(claims.email).split('@')[0]).slice(0, 100), sub: claims.sub };
  }
};

module.exports = google;
