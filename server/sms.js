'use strict';
/**
 * SMS delivery for one-time codes (employer phone verification and employer login).
 *
 *   SMS_PROVIDER=twilio    TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (a Twilio number such as +1415..., or a Messaging Service SID MG...)
 *                          Works for numbers in any country. https://www.twilio.com/docs/sms/send-messages
 *   SMS_PROVIDER=fast2sms  FAST2SMS_API_KEY, FAST2SMS_OTP_ID (the "OTP ID" of a Smart OTP template in the Fast2SMS panel)
 *                          Indian 10-digit mobile numbers only. https://docs.fast2sms.com/reference/send-otp
 *   SMS_PROVIDER=log       (or empty, outside production) the message is printed in the server terminal and not sent. For testing.
 *
 * In production nothing is ever "logged": when no real provider is configured, sending is refused with a clear message.
 * The code itself is created and checked by this site (server/otp.js); the provider only delivers the text.
 */
const config = require('./config');
const { HttpError } = require('./util');

const outbox = []; // last messages in log mode (used by tests)

const provider = () => {
  if (process.env.MAIL_TRANSPORT === 'log' || process.env.SMS_TRANSPORT === 'log') return 'log';
  return String(process.env.SMS_PROVIDER || '').trim().toLowerCase();
};
const configured = () => {
  const p = provider();
  if (p === 'twilio') return !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM);
  if (p === 'fast2sms') return !!(process.env.FAST2SMS_API_KEY && process.env.FAST2SMS_OTP_ID);
  return false; // log mode is not "configured": real people cannot receive it
};
/** True when a text can be produced at all: a real provider, or log mode outside production. */
const available = () => configured() || (!config.isProd && (provider() === 'log' || provider() === ''));
const describe = () => (configured() ? provider() : (available() ? 'terminal only (development)' : 'none'));

// ------------------------------------------------------------------------------------------------ phone numbers
/** Combines a country code and a national number into E.164 (+919876543210), or returns { error }. */
function toE164(countryCode, national) {
  const cc = String(countryCode || '').trim();
  if (!/^\+\d{1,4}$/.test(cc)) return { error: 'Choose a country code.' };
  let digits = String(national === undefined || national === null ? '' : national).replace(/[\s\-().]/g, '');
  if (digits.startsWith(cc)) digits = digits.slice(cc.length); // pasted with the country code
  if (!/^\d+$/.test(digits)) return { error: 'Enter digits only for the phone number.' };
  if (cc === '+91') {
    digits = digits.replace(/^0/, '');
    if (!/^[6-9]\d{9}$/.test(digits)) return { error: 'Enter a valid 10-digit Indian mobile number.' };
  } else {
    digits = digits.replace(/^0+/, '');
    if (digits.length < 6 || digits.length > 14) return { error: 'Enter a valid mobile number.' };
  }
  return { e164: `${cc}${digits}`, national: digits, countryCode: cc };
}
/** +919876543210 -> "+91 98****3210" (never shows the whole number). */
function mask(e164) {
  const s = String(e164 || '');
  if (!/^\+\d{7,18}$/.test(s)) return '';
  const known = require('./profileOptions').COUNTRY_CODES.map((x) => x.code).sort((a, b) => b.length - a.length);
  const cc = known.find((k) => s.startsWith(k)) || s.slice(0, 3);
  const d = s.slice(cc.length);
  return d.length <= 4 ? `${cc} ****` : `${cc} ${d.slice(0, 2)}${'*'.repeat(Math.max(2, d.length - 6))}${d.slice(-4)}`;
}

// ------------------------------------------------------------------------------------------------ providers
async function post(url, init) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
  let body = null;
  try { body = await r.json(); } catch (_) { body = null; }
  return { ok: r.ok, status: r.status, body };
}

async function viaTwilio(to, text) {
  const sid = process.env.TWILIO_ACCOUNT_SID; const token = process.env.TWILIO_AUTH_TOKEN; const from = process.env.TWILIO_FROM;
  const form = new URLSearchParams({ To: to, Body: text });
  if (/^MG[0-9a-f]{32}$/i.test(from)) form.set('MessagingServiceSid', from); else form.set('From', from);
  const r = await post(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString()
  });
  if (!r.ok) throw new Error(`Twilio ${r.status}: ${(r.body && (r.body.message || r.body.code)) || 'request failed'}`);
}

async function viaFast2sms(e164, code, text) {
  if (!e164.startsWith('+91')) throw new HttpError(422, 'This SMS service sends to Indian mobile numbers only. Use an Indian number, or ask the administrator to enable another SMS provider.');
  const r = await post('https://www.fast2sms.com/dev/otp/send', {
    method: 'POST',
    headers: { Authorization: process.env.FAST2SMS_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ mobile: e164.slice(3), otp_id: process.env.FAST2SMS_OTP_ID, otp: String(code), otp_length: String(code).length })
  });
  if (!r.ok || !r.body || r.body.return !== true) throw new Error(`Fast2SMS ${r.status}: ${(r.body && r.body.message) || 'request failed'}`);
}

/**
 * Sends a one-time code. `to` must be E.164. Throws HttpError(503) when no provider is set up in production,
 * HttpError(502) when the provider refuses, so callers can show a clear message and nothing sensitive leaks.
 */
async function sendOtp({ to, code, purpose = 'verification', minutes = 10 }) {
  if (!/^\+\d{7,18}$/.test(String(to || ''))) throw new HttpError(422, 'Enter a valid mobile number.');
  const text = `${code} is your Cuatro Tech Solutions ${purpose} code. It is valid for ${minutes} minutes. Do not share it with anyone.`;
  if (!configured()) {
    if (config.isProd || !available()) throw new HttpError(503, 'SMS verification is not set up on this server yet, so a code cannot be sent. Please contact the administrator.');
    outbox.push({ to, code: String(code), text, purpose }); if (outbox.length > 50) outbox.shift();
    console.log(`\n[sms:not-sent - no SMS provider configured]\nTo: ${to}\n${text}\n`);
    return { sent: false };
  }
  try {
    if (provider() === 'twilio') await viaTwilio(to, text); else await viaFast2sms(to, code, text);
    return { sent: true };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error('SMS failed:', e.message);
    throw new HttpError(502, 'We could not send the text message right now. Check the number and try again in a minute.');
  }
}

module.exports = { sendOtp, toE164, mask, configured, available, describe, provider, outbox };
