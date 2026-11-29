'use strict';
const service = require('./service');
/** Interview preparation: Q&A bank, bookmarks / progress, rule-based mock interviews, admin question management. */
module.exports = {
  migrate: (conn) => service.migrate(conn),
  mountApi(api) { api.use('/interview', require('./routes')); }
};
