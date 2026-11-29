'use strict';
/**
 * npm run setup-google : saves your Google OAuth "Client ID" in .env so the "Continue with Google" button appears.
 * You create the Client ID yourself (free) in Google Cloud Console; see the steps printed below.
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const ENV = path.resolve(__dirname, '..', '.env');
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log(`
Google sign-in setup (about 5 minutes, free)
  1. Open https://console.cloud.google.com/ and create a project (or pick one).
  2. APIs & Services > OAuth consent screen: choose External, fill the app name (Cuatro Tech Solutions) and your email, save.
  3. APIs & Services > Credentials > Create credentials > OAuth client ID > Application type: Web application.
  4. Under "Authorized JavaScript origins" add:  http://localhost:3001   (and your real https address when you host the site).
  5. Create, then copy the "Client ID" (it ends with .apps.googleusercontent.com).
`);
rl.question('Paste the Google Client ID: ', (answer) => {
  rl.close();
  const id = answer.trim();
  if (!/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i.test(id)) {
    console.error('\nThat does not look like a Google Client ID (it should end with .apps.googleusercontent.com). Nothing was saved.');
    process.exitCode = 1; return;
  }
  let text = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  text = /^GOOGLE_CLIENT_ID=.*$/m.test(text) ? text.replace(/^GOOGLE_CLIENT_ID=.*$/m, () => `GOOGLE_CLIENT_ID=${id}`) : `${text.replace(/\s*$/, '')}\nGOOGLE_CLIENT_ID=${id}\n`;
  fs.writeFileSync(ENV, text);
  console.log('\nSaved. Restart the site (Ctrl+C, then npm start). The "Continue with Google" button will appear on the Job Seeker page.');
});
