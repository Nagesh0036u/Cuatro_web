'use strict';
/** Interview preparation pages: Q&A bank, mock interview and the two admin pages. Build with: node tools/build-site.js --only=interview */
const NOTE = 'Answers are evaluated with transparent, rule-based scoring (keywords and answer structure). This is not AI.';
module.exports = (kit) => {
  const { page, pageHeader, portalPage } = kit;
  const css = ['cx-interview.css'];
  const select = (id, label, first) => `<div class="cx-iv-field"><label for="${id}">${label}</label><select id="${id}" name="${id.replace('iv-', '')}"><option value="">${first}</option></select></div>`;
  page({
    file: 'interview-qa.html', title: 'Interview Q&A', desc: 'Practise interview questions with model answers for 22 job roles: technical, HR and behavioural questions for freshers to senior professionals.', p: '',
    scripts: ['cuatro-interview.js'], dataPage: 'interview-qa', extraCss: css,
    body: `${pageHeader('Interview Q&amp;A', [{ label: 'Interview Q&amp;A' }], '')}
        <section class="cuatro-section cx-iv">
            <div class="container">
                <div class="cx-iv-intro">
                    <p class="cuatro-muted">Browse model answers by job role and experience level. Sign in as a Job Seeker to bookmark questions and track your progress, then test yourself in a <a class="cx-link" href="mock-interview.html">mock interview</a>.</p>
                    <p class="cx-iv-note"><i class="fas fa-info-circle" aria-hidden="true"></i> ${NOTE}</p>
                </div>
                <div class="cx-iv-progress" id="iv-progress" hidden></div>
                <form class="cx-iv-filters" id="iv-filters" role="search" aria-label="Filter interview questions">
                    <div class="cx-iv-field cx-iv-field--wide"><label for="iv-q">Search questions</label><input type="search" id="iv-q" name="q" placeholder="Search a question, topic or keyword" autocomplete="off" maxlength="80"></div>
                    ${select('iv-role', 'Job role', 'All job roles')}
                    ${select('iv-level', 'Experience level', 'All levels')}
                    ${select('iv-category', 'Category', 'All categories')}
                    <div class="cx-iv-field" id="iv-status-wrap" hidden><label for="iv-status">My questions</label><select id="iv-status" name="status"><option value="">All questions</option><option value="bookmarked">My bookmarks</option><option value="completed">Completed</option><option value="todo">Not completed yet</option></select></div>
                    <label class="cx-check2 cx-iv-general" id="iv-general-wrap" hidden><input type="checkbox" id="iv-general" name="include_general"> Include general questions (All roles)</label>
                    <div class="cx-iv-actions"><button type="button" class="ostech-btn ostech-btn--secondary cuatro-btn-sm" id="iv-clear"><span>Clear filters</span></button></div>
                </form>
                <p class="cuatro-muted cx-iv-count" id="iv-count" role="status" aria-live="polite">Loading questions...</p>
                <div class="cx-iv-list" id="iv-list"></div>
                <nav class="cuatro-pagination" id="iv-pager" aria-label="Question pages"></nav>
            </div>
        </section>`
  });
  page({
    file: 'mock-interview.html', title: 'Mock Interview', desc: 'Practise a timed mock interview for your job role and get rule-based feedback on every answer.', p: '', noindex: true,
    scripts: ['cuatro-interview.js'], dataPage: 'mock-interview', extraCss: css,
    body: `${pageHeader('Mock Interview', [{ label: 'Mock Interview' }], '')}
        <section class="cuatro-section cx-iv">
            <div class="container">
                <div id="mi-app" class="cx-iv-app"><p class="cuatro-muted">Loading...</p></div>
                <p class="cx-iv-note"><i class="fas fa-info-circle" aria-hidden="true"></i> ${NOTE}</p>
            </div>
        </section>`
  });
  portalPage({ area: 'admin', file: 'interview-questions', title: 'Interview Questions', current: 'interview-questions', dataPage: 'interview-questions', scripts: ['cuatro-interview-admin.js'], extraCss: css });
  portalPage({ area: 'admin', file: 'interview-question-edit', title: 'Interview Question', current: 'interview-questions', dataPage: 'interview-question-edit', crumb: 'Question', scripts: ['cuatro-interview-admin.js'], extraCss: css });
};
