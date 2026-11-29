'use strict';
/**
 * Employers module: employer registration, admin approval, manual payment status, invitation-based accounts,
 * single-session sign-in and a modular dashboard shell.
 *   API   /api/employer/*            (employer-facing)       -> publicRoutes.js
 *         /api/admin/employers/*     (administrators only)   -> adminRoutes.js
 *   Pages /employer-portal/*         (gated here on the server)
 */
const fs = require('fs');
const path = require('path');

const PUBLIC_PAGES = ['register', 'login', 'set-password', 'forgot-password', 'reset-password'];

function migrate(conn) { require('./schema')(conn); }

function mountApi(api) {
  api.use('/employer', require('./publicRoutes'));
  api.use('/admin/employers', require('./adminRoutes'));
}

function mountApp(app, { root }) {
  const L = require('./lib');
  const dir = path.join(root, 'employer-portal');
  const prefix = '/employer-portal';
  const send = (res, page) => {
    const file = path.join(dir, `${page}.html`);
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    res.sendFile(file, { dotfiles: 'deny' });
  };
  app.get(prefix, (_req, res) => res.redirect(`${prefix}/dashboard`));
  app.get(`${prefix}/:page`, (req, res, next) => {
    const page = req.params.page.replace(/\.html$/, '');
    if (!/^[a-z0-9-]+$/.test(page) || !fs.existsSync(path.join(dir, `${page}.html`))) return next();
    // validated on the server for every request: the browser cannot grant itself access
    const auth = L.authenticate(req);
    if (page === 'dashboard') {
      if (!auth.account) {
        if (auth.reason !== 'none') L.clearCookie(res);
        return res.redirect(`${prefix}/login${auth.reason === 'none' ? '' : '?ended=1'}`);
      }
      return send(res, page);
    }
    if (!PUBLIC_PAGES.includes(page)) return next();
    if (auth.account && ['login', 'register'].includes(page)) return res.redirect(`${prefix}/dashboard`);
    send(res, page);
  });
}

module.exports = { migrate, mountApi, mountApp };
