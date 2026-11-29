'use strict';
/** Admin page for reported jobs (the public report form is added to job-details by assets/js/cuatro-job-reports.js). */
module.exports = (kit) => {
  kit.portalPage({ area: 'admin', file: 'job-reports', title: 'Reported Jobs', current: 'job-reports', dataPage: 'job-reports', scripts: ['cuatro-job-reports.js'] });
};
