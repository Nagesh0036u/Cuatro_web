'use strict';
/**
 * Interactive SMS setup: npm run setup-sms
 * Connects the site to a real SMS service so employer mobile codes reach phones.
 *   1) Twilio    - numbers in any country
 *   2) Fast2SMS  - Indian mobile numbers only
 * A real test text is sent first; the keys are written to .env (never committed) only if it works.
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ENV = path.join(path.resolve(__dirname, '..'), '.env');

function ask(q, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); else if (s !== '\r\n' && s !== '\n') rl.output.write('*'); };
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); });
  });
}
function writeEnv(values) {
  let text = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  for (const [k, v] of Object.entries(values)) {
    const line = `${k}=${v}`;
    const re = new RegExp(`^${k}=.*$`, 'm');
    text = re.test(text) ? text.replace(re, () => line) : `${text.replace(/\s*$/, '')}\n${line}\n`;
  }
  fs.writeFileSync(ENV, text);
}

(async () => {
  console.log('Cuatro website - SMS setup (employer mobile codes)');
  const choice = await ask('Use 1) Twilio  or  2) Fast2SMS (India only) ?  [1]: ');
  try {
    const sms = require('../server/sms');
    const { toE164 } = sms;
    let values;
    if (choice === '2') {
      console.log('\nFast2SMS: create an API key in the dashboard (Dev API) and a Smart OTP template; copy its OTP ID.');
      const key = await ask('API key (hidden): ', { hidden: true });
      const otpId = await ask('OTP ID: ');
      if (!key || !otpId) throw new Error('Both the API key and the OTP ID are needed.');
      values = { SMS_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: key, FAST2SMS_OTP_ID: otpId };
    } else {
      console.log('\nTwilio: copy the Account SID and Auth Token from the console, and a Twilio phone number (or Messaging Service SID).');
      const sid = await ask('Account SID: ');
      const token = await ask('Auth Token (hidden): ', { hidden: true });
      const from = await ask('From number (+1415...) or Messaging Service SID (MG...): ');
      if (!/^AC[0-9a-f]{32}$/i.test(sid)) throw new Error('The Account SID should start with AC and have 34 characters.');
      if (!token || !from) throw new Error('The Auth Token and the From number are needed.');
      values = { SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM: from };
    }
    const cc = (await ask('Country code for the test phone [+91]: ')) || '+91';
    const num = await ask('Mobile number to send a test text to: ');
    const phone = toE164(cc, num);
    if (phone.error) throw new Error(phone.error);
    Object.assign(process.env, values, { MAIL_TRANSPORT: '', SMS_TRANSPORT: '' });
    console.log('\nSending the test text...');
    await sms.sendOtp({ to: phone.e164, code: '123456', purpose: 'test' });
    writeEnv(values);
    console.log(`\nTest text sent to ${sms.mask(phone.e164)}. Saved to .env. Restart the website (Ctrl+C, then npm start).`);
  } catch (e) {
    console.error('\nSMS setup failed: ' + e.message + '\nNothing was saved. Run "npm run setup-sms" to try again.');
    process.exitCode = 1;
  }
})();
