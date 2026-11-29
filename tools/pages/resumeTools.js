'use strict';
/** Pages of the resumeTools module. Build with: node tools/build-site.js --only=resumeTools */
module.exports = (kit) => {
  const { page, pageHeader, portalPage } = kit;
  const CSS = ['cx-resume-tools.css'];

  // ---- Resume Score Checker (public) -------------------------------------------------------------
  page({
    file: 'resume-score.html', title: 'Resume Score Checker',
    desc: 'Upload your resume and get a free automated, rule-based quality assessment with a score, section checks and prioritised suggestions.',
    p: '', extraCss: CSS, scripts: ['cuatro-resume-tools.js'], dataPage: 'resume-score',
    body: `${pageHeader('Resume Score Checker', [{ href: 'resume-samples.html', label: 'Free Resources' }, { label: 'Resume Score Checker' }], '')}
        <section class="cuatro-section cx-rt">
            <div class="container">
                <div class="cx-rt-intro">
                    <p class="cuatro-lead">Upload your resume to get an <strong>automated resume quality assessment (rule-based)</strong>. It reads the text of your file, checks every key section and tells you what to fix first. Your file is analysed in memory and is not stored.</p>
                    <p class="cuatro-muted">Need a starting point? Browse our <a class="cx-link" href="resume-samples.html">free resume samples</a>.</p>
                </div>
                <form class="cuatro-box cuatro-form cx-rt-form" id="rt-form" novalidate>
                    <div class="cf-group">
                        <label for="rt-file" class="cx-rt-droplabel">Resume file (PDF, DOCX or TXT, up to 5 MB)</label>
                        <div class="cx-rt-drop" id="rt-drop">
                            <input type="file" id="rt-file" name="resume" accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" class="cx-rt-fileinput" aria-describedby="rt-file-help rt-file-error">
                            <div class="cx-rt-drop__body" aria-hidden="true">
                                <svg viewBox="0 0 24 24" class="cx-rt-drop__icon"><path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
                                <strong>Drag and drop your resume here</strong>
                                <span>or</span>
                                <span class="ostech-btn ostech-btn--secondary cx-rt-pick">Choose file</span>
                            </div>
                        </div>
                        <div class="cx-rt-chosen" id="rt-chosen" hidden></div>
                        <small class="cf-help" id="rt-file-help">Text-based PDF, DOCX or TXT. Scanned images cannot be read.</small>
                        <div class="cf-error" id="rt-file-error" data-error-for="resume" role="alert"></div>
                    </div>
                    <div class="cf-group">
                        <label for="rt-target">Target role (optional)</label>
                        <select id="rt-target" name="target"><option value="">No target. Check the resume only</option></select>
                        <small class="cf-help">Pick a job category or a published job to see which of its keywords your resume covers.</small>
                        <div class="cf-error" data-error-for="target"></div>
                    </div>
                    <div class="cf-status" role="status" aria-live="polite" id="rt-status"></div>
                    <div class="cx-rt-actions">
                        <button type="submit" class="ostech-btn" id="rt-submit"><span>Check my resume</span></button>
                        <button type="button" class="ostech-btn ostech-btn--secondary" id="rt-reset" hidden><span>Check another resume</span></button>
                    </div>
                </form>
                <div id="rt-result" class="cx-rt-result" aria-live="polite" tabindex="-1"></div>
            </div>
        </section>
`
  });

  // ---- Free Resources: Resume Samples (public) ---------------------------------------------------
  page({
    file: 'resume-samples.html', title: 'Free Resume Samples',
    desc: 'Browse and download free resume samples by category and format. Fictional example resumes in PDF and DOCX.',
    p: '', extraCss: CSS, scripts: ['cuatro-resume-samples.js'], dataPage: 'resume-samples',
    body: `${pageHeader('Free Resume Samples', [{ href: 'resume-score.html', label: 'Free Resources' }, { label: 'Resume Samples' }], '')}
        <section class="cuatro-section cx-rt">
            <div class="container">
                <div class="cx-rt-intro">
                    <p class="cuatro-lead">Free example resumes for different careers and formats. All people in the samples are fictional. Use them for ideas, then check your own resume with the <a class="cx-link" href="resume-score.html">Resume Score Checker</a>.</p>
                </div>
                <form class="cuatro-form cx-rt-filters" id="rs-filters" role="search">
                    <div class="cf-group cx-rt-f-q"><label for="rs-q">Search samples</label><input type="text" id="rs-q" name="q" placeholder="Search by title or keyword" autocomplete="off" maxlength="80"></div>
                    <div class="cf-group"><label for="rs-category">Category</label><select id="rs-category" name="category"><option value="">All categories</option></select></div>
                    <div class="cf-group"><label for="rs-style">Format / style</label><select id="rs-style" name="style"><option value="">All formats</option></select></div>
                    <div class="cf-group"><label for="rs-sort">Sort by</label><select id="rs-sort" name="sort"><option value="">Newest</option><option value="popular">Most downloaded</option><option value="title">Title A-Z</option></select></div>
                    <div class="cx-rt-f-btn"><button type="button" class="ostech-btn ostech-btn--secondary" id="rs-clear"><span>Clear filters</span></button></div>
                </form>
                <p class="cuatro-muted" id="rs-count" aria-live="polite">Loading samples...</p>
                <div class="row gutter-y-30" id="rs-grid"></div>
                <nav class="cuatro-pagination" id="rs-pager" aria-label="Sample pages"></nav>
            </div>
        </section>
        <div class="cx-rt-modal" id="rs-modal" hidden>
            <div class="cx-rt-modal__box" role="dialog" aria-modal="true" aria-labelledby="rs-modal-title">
                <div class="cx-rt-modal__head"><h3 id="rs-modal-title">Preview</h3><button type="button" class="cx-rt-modal__close" id="rs-modal-close" aria-label="Close preview">&times;</button></div>
                <div class="cx-rt-modal__body" id="rs-modal-body"></div>
            </div>
        </div>
`
  });

  // ---- Admin: Resume Samples ---------------------------------------------------------------------
  portalPage({ area: 'admin', file: 'resume-samples', title: 'Resume Samples', current: 'resume-samples', dataPage: 'resume-samples', scripts: ['cuatro-resume-samples-admin.js'], extraCss: CSS });
};
