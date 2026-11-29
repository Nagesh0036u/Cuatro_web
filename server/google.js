'use strict';
/**
 * Google sign-in ("Continue with Google"). The browser gets a signed ID token from Google Identity Services;
 * the server asks Google to verify it and then checks the token was issued for THIS site (audience) and that
 * the e-mail address is verified by Google. No client secret is needed. Requires GOOGLE_CLIENT_ID in .env.
 * Exported as an object so tests can replace verifyIdToken without calling Google.
 */
const config = require('./config');
const { HttpError } = require('./util');

const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

const google = {
  enabled() { return !!config.googleClientId; },
  async verifyIdToken(credential) {
    if (!config.googleClientId) throw new HttpError(503, 'Google sign-in is not set up on this site yet.');
    const token = String(credential || '');
    if (token.length < 100 || token.length > 6000) throw new HttpError(400, 'The Google sign-in response was not valid. Please try again.');
    let claims;
    try {
      const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`tokeninfo ${r.status}`);
      claims = await r.json();
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(401, 'Google sign-in could not be verified. Please try again.');
    }
    if (claims.aud !== config.googleClientId) throw new HttpError(401, 'This Google sign-in was not issued for this website.');
    if (!ISSUERS.includes(claims.iss)) throw new HttpError(401, 'Google sign-in could not be verified.');
    if (Number(claims.exp) * 1000 < Date.now()) throw new HttpError(401, 'The Google sign-in expired. Please try again.');
    if (String(claims.email_verified) !== 'true' || !claims.email) throw new HttpError(401, 'Your Google account email is not verified.');
    return { email: String(claims.email).toLowerCase(), name: String(claims.name || claims.given_name || String(claims.email).split('@')[0]).slice(0, 100), sub: claims.sub };
  }
};

module.exports = google;
