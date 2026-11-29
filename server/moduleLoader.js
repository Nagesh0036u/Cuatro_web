'use strict';
/**
 * Feature modules. Every folder in server/modules/<name>/ with an index.js is loaded automatically. index.js may export:
 *   migrate(conn)      create / alter that module's database tables (idempotent: CREATE TABLE IF NOT EXISTS, add missing columns)
 *   mountApi(api)      attach routers to the /api router, e.g. api.use('/interview', require('./routes'))
 *   mountApp(app, ctx) attach page routes (ctx = { root, sendPage }) before the 404 handler
 * Generated pages for a module live in tools/pages/<name>.js (see tools/build-site.js).
 */
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, 'modules');
let cache = null;
function list() {
  if (cache) return cache;
  cache = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'index.js'))).sort().map((d) => ({ name: d, mod: require(path.join(dir, d, 'index.js')) }))
    : [];
  return cache;
}
const migrate = (conn) => list().forEach(({ mod }) => { if (mod.migrate) mod.migrate(conn); });
const mountApi = (api) => list().forEach(({ mod }) => { if (mod.mountApi) mod.mountApi(api); });
const mountApp = (app, ctx) => list().forEach(({ mod }) => { if (mod.mountApp) mod.mountApp(app, ctx); });

module.exports = { migrate, mountApi, mountApp, list };
