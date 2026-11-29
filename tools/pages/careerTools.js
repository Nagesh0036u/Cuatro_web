'use strict';
/** Career Tools hub: one page that lists every tool honestly (all of them are rule based; none uses an AI service). */
module.exports = (kit) => {
  const { page, pageHeader } = kit;
  const tools = [
    { href: '/resume-score.html', icon: 'M9 12l2 2 4-4M5 4h14v16H5z', title: 'Resume Score Checker', text: 'Upload your resume and get a score out of 100, section by section, with specific suggestions. Calculated from the text in your file.', tag: 'No login needed' },
    { href: '/student-portal/resume-builder', icon: 'M4 4h10l6 6v10H4zM14 4v6h6M8 14h8M8 17h5', title: 'Resume Maker', text: 'Build a resume from 10 professional templates, reorder sections, preview it live and save it as a PDF.', tag: 'Job Seeker login' },
    { href: '/interview-qa.html', icon: 'M12 17h.01M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0', title: 'Interview Q&A', text: 'Browse a bank of interview questions with model answers by job role, experience level and category. Bookmark questions and track what you have practised.', tag: 'Free to browse' },
    { href: '/mock-interview.html', icon: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3', title: 'Mock Interview', text: 'Practise a timed interview, answer in your own words and get feedback and a score based on keywords and answer structure.', tag: 'Job Seeker login' },
    { href: '/resume-samples.html', icon: 'M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6', title: 'Free Resume Samples', text: 'Preview and download sample resumes in different formats and for different careers.', tag: 'Free download' }
  ];
  const cards = tools.map((t) => `<div class="col-md-6 col-xl-4"><a class="cx-tool" href="${t.href}"><span class="cx-tool__ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${t.icon}"/></svg></span><h3>${t.title}</h3><p>${t.text}</p><span class="cx-tool__foot"><em>${t.tag}</em><b>Open &rarr;</b></span></a></div>`).join('\n');
  page({
    file: 'career-tools.html', title: 'Career Tools', desc: 'Free career tools: resume score checker, resume maker, interview questions, mock interview and resume samples.', p: '/',
    body: `${pageHeader('Career Tools', [{ label: 'Career Tools' }], '/')}
        <section class="cuatro-section">
            <div class="container">
                <div class="sec-title"><div class="d-flex align-items-center justify-content-start"><img src="/assets/images/shapes/sec-title-s-1.png" alt="" class="sec-title__img"><h6 class="sec-title__tagline">Free tools</h6></div><h3 class="sec-title__title">Get Ready for Your Next Role</h3></div>
                <p class="cuatro-lead">Practical tools to improve your resume and prepare for interviews. They run on fixed rules and a stored question bank: the results come from your own text and answers, not from an AI service.</p>
                <div class="row gutter-y-30">
${cards}
                </div>
            </div>
        </section>
`, scripts: []
  });
};
