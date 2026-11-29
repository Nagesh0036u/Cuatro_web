'use strict';
/**
 * Seeds six clearly labelled SAMPLE resumes (fictional people) into the Free Resources > Resume Samples library.
 * Real files are generated here: valid DOCX (small ZIP writer) and valid PDF (hand-written, standard fonts), plus PNG previews.
 * Idempotent: a sample is created only if no sample with the same title exists. Usage:  node scripts/seed-resume-samples.js
 * No npm dependency is used. The database and storage folder follow DATABASE_PATH / RESUME_DIR like the server does.
 */
const zlib = require('zlib');

// ------------------------------------------------------------------------------------------------
// content (all people, companies and contact details are fictional; example.com addresses only)
// ------------------------------------------------------------------------------------------------
const NOTE = 'SAMPLE RESUME - fictional person, for illustration only';
const SAMPLES = [
  {
    title: 'SAMPLE - Fresher Graduate Resume (One-page)', category: 'Fresher', style: 'One-page', type: 'pdf', preview: true, accent: [0.91, 0.45, 0.23], font: 'sans',
    description: 'A one-page resume for a recent graduate with no full-time experience. Leads with education, projects and skills. Fictional example.',
    name: 'Aanya Verma', headline: 'B.Sc. Computer Science Graduate',
    contact: 'aanya.verma@example.com | +91 90000 00001 | Pune, India | linkedin.com/in/aanya-verma-sample | github.com/aanya-sample',
    sections: [
      { h: 'Career Objective', text: 'Recent Computer Science graduate with hands-on project experience in Python, SQL and web development. Looking for an entry-level software role where I can apply my skills, learn from experienced engineers and contribute to real products.' },
      { h: 'Education', lines: ['B.Sc. Computer Science, Sample City College, Pune | 2022 - 2025', 'CGPA 8.6 / 10. Dean\'s list in 2 semesters', 'Higher Secondary (Science), Sample Junior College | 2020 - 2022 | 91%'] },
      { h: 'Projects', bullets: ['Built Library Manager (Python, SQLite), a book-lending app used by 120 students that cut manual register entries by 60%', 'Created Weather Dashboard (JavaScript, REST APIs), a responsive page showing 5-day forecasts for 30 cities', 'Designed Expense Tracker (HTML, CSS, JavaScript) with 4 chart types and CSV export for personal budgeting'] },
      { h: 'Skills', lines: ['Languages: Python, Java, JavaScript, SQL, HTML, CSS', 'Tools: Git, GitHub, VS Code, MySQL, Excel, Figma'] },
      { h: 'Internship', bullets: ['Web Development Intern, Sample Labs Pvt Ltd | Jun 2024 - Aug 2024', 'Developed 6 responsive web pages and fixed 25 interface bugs for an internal portal', 'Wrote 40 test cases and improved page load time by 30%'] },
      { h: 'Certifications', lines: ['Python for Everybody, Sample Online Academy, 2023', 'SQL Fundamentals, Sample Online Academy, 2024'] },
      { h: 'Achievements', bullets: ['Winner, Sample College Hackathon 2024 (team of 4, 120 participants)', 'Secured 1st rank in the college coding contest, 2023'] },
      { h: 'Languages', text: 'English, Hindi, Marathi' }
    ]
  },
  {
    title: 'SAMPLE - Software Developer Resume (ATS-friendly)', category: 'IT & Software', style: 'ATS-friendly', type: 'docx', preview: false,
    description: 'A plain, single-column Word resume for a software developer. No tables or graphics, so applicant tracking systems read it easily. Fictional example.',
    name: 'Rohan Mehta', headline: 'Software Developer',
    contact: 'rohan.mehta@example.com | +91 90000 00002 | Bengaluru, India | linkedin.com/in/rohan-mehta-sample | github.com/rohan-sample',
    sections: [
      { h: 'Professional Summary', text: 'Software developer with 3 years of experience building web services and internal tools in Node.js, Python and SQL. Comfortable owning features from design to deployment, writing tests and working with product teams in agile sprints.' },
      { h: 'Skills', lines: ['Languages: JavaScript, TypeScript, Python, SQL', 'Frameworks: Node.js, Express.js, React, Django', 'Tools: Git, Docker, AWS, PostgreSQL, MongoDB, Jenkins, REST APIs'] },
      { h: 'Professional Experience', bullets: ['Software Developer, Sample Systems Pvt Ltd, Bengaluru | Jul 2022 - Present', 'Built 14 REST APIs in Node.js serving 25,000 daily requests with 99.9% uptime', 'Reduced database query time by 45% by adding indexes and rewriting 8 slow SQL queries', 'Automated deployments with Docker and Jenkins, cutting release time from 2 hours to 20 minutes', 'Mentored 3 junior developers and led code reviews for a team of 6', 'Associate Developer, Sample Apps LLP, Bengaluru | Jul 2021 - Jun 2022', 'Developed 10 React components used across 4 products', 'Fixed 60+ production defects and wrote 120 unit tests, raising coverage from 40% to 78%'] },
      { h: 'Education', lines: ['B.Tech in Computer Science, Sample Institute of Technology | 2017 - 2021 | CGPA 8.2 / 10'] },
      { h: 'Projects', bullets: ['Built Inventory Tracker (Node.js, PostgreSQL, React), a stock management app for 3 warehouses with low-stock alerts and a weekly report', 'Wrote Log Analyser (Python), a script that summarises 2 GB of server logs in under 5 minutes and flags repeated errors'] },
      { h: 'Certifications', lines: ['AWS Certified Cloud Practitioner, 2023', 'Docker Fundamentals, Sample Online Academy, 2022'] },
      { h: 'Achievements', bullets: ['Employee of the Quarter, Q3 2023', 'Finalist, Sample National Coding Challenge 2020'] },
      { h: 'Languages', text: 'English, Hindi, Kannada' }
    ]
  },
  {
    title: 'SAMPLE - Data Analyst Resume (Chronological)', category: 'Data & Analytics', style: 'Chronological', type: 'pdf', preview: true, accent: [0.08, 0.22, 0.45], font: 'serif',
    description: 'A classic reverse-chronological resume for a data analyst, with measurable results in every role. Fictional example.',
    name: 'Meera Iyer', headline: 'Data Analyst',
    contact: 'meera.iyer@example.com | +91 90000 00003 | Chennai, India | linkedin.com/in/meera-iyer-sample',
    sections: [
      { h: 'Professional Summary', text: 'Data analyst with 4 years of experience turning raw data into clear dashboards and decisions for retail and finance teams. Skilled in SQL, Python, Power BI and Excel, with a record of automating reports and improving data quality.' },
      { h: 'Skills', lines: ['Analysis: SQL, Python, Pandas, Excel, Statistics, Data Cleaning', 'Visualisation: Power BI, Tableau, Data Visualization', 'Other: Git, ETL, A/B Testing, Machine Learning basics'] },
      { h: 'Experience', bullets: ['Senior Data Analyst, Sample Retail Analytics, Chennai | Mar 2023 - Present', 'Built 12 Power BI dashboards used by 40 store managers, reducing manual reporting by 35%', 'Automated a weekly ETL pipeline in Python, saving 10 hours of work every week', 'Cut data errors by 22% by adding SQL validation checks to 6 source tables', 'Data Analyst, Sample Finance Services, Chennai | Jun 2020 - Feb 2023', 'Analysed 2 million sales records to find 5 growth segments, lifting quarterly revenue by 8%', 'Produced monthly reports for 8 stakeholders and trained 15 colleagues on Excel and SQL'] },
      { h: 'Education', lines: ['M.Sc. Statistics, Sample University, Chennai | 2018 - 2020 | 9.0 / 10', 'B.Sc. Mathematics, Sample College, Chennai | 2015 - 2018 | 85%'] },
      { h: 'Projects', bullets: ['Built Customer Churn Model (Python, scikit-learn) that predicted churn with 87% accuracy on 50,000 customers and guided retention offers', 'Created Sales Forecast Dashboard (Power BI, SQL) that forecasted demand for 150 products with a 12% error rate'] },
      { h: 'Certifications', lines: ['Google Data Analytics Certificate, 2021', 'Microsoft Power BI Data Analyst, 2022'] },
      { h: 'Achievements', bullets: ['Analytics Excellence Award, Sample Retail Analytics, 2024', 'Speaker, Sample Data Meetup 2023, audience of 200'] },
      { h: 'Languages', text: 'English, Tamil, Hindi' }
    ]
  },
  {
    title: 'SAMPLE - Digital Marketing Executive Resume (Combined)', category: 'Marketing & Sales', style: 'Combined', type: 'docx', preview: false,
    description: 'A combined (hybrid) Word resume that highlights marketing skills first and then work history with campaign results. Fictional example.',
    name: 'Karan Malhotra', headline: 'Digital Marketing Executive',
    contact: 'karan.malhotra@example.com | +91 90000 00004 | Mumbai, India | linkedin.com/in/karan-malhotra-sample | karanmalhotra-portfolio.example.com',
    sections: [
      { h: 'Professional Summary', text: 'Digital marketing executive with 4 years of experience running SEO, paid search and social media campaigns for consumer brands. Known for growing organic traffic, lowering acquisition costs and reporting results clearly to non-technical teams.' },
      { h: 'Skills', lines: ['Channels: SEO, Google Ads, Social Media Marketing, Email Marketing, Content Marketing', 'Tools: Google Analytics, HubSpot, Canva, Excel, Mailchimp', 'Strengths: Campaign Planning, A/B Testing, Reporting, Copywriting'] },
      { h: 'Experience', bullets: ['Digital Marketing Executive, Sample Brands Pvt Ltd, Mumbai | Feb 2022 - Present', 'Grew organic traffic by 120% in 12 months through a content plan of 60 articles', 'Managed a monthly ad budget of 5 lakh rupees and lowered cost per lead by 28%', 'Launched an email series for 40,000 subscribers with a 31% open rate', 'Marketing Associate, Sample Media House, Mumbai | Jun 2020 - Jan 2022', 'Created social media calendars for 5 brands and increased followers by 18,000', 'Reported campaign results weekly to 3 account managers'] },
      { h: 'Education', lines: ['MBA in Marketing, Sample Business School, Mumbai | 2018 - 2020 | 8.1 / 10', 'B.Com, Sample College of Commerce, Mumbai | 2015 - 2018'] },
      { h: 'Projects', bullets: ['Planned a Local Business Campaign for 4 small shops over 3 months that raised footfall by 22% and online enquiries by 40%', 'Rebuilt the Brand Blog content strategy and doubled monthly readers to 30,000 within 6 months'] },
      { h: 'Certifications', lines: ['Google Ads Search Certification, 2022', 'HubSpot Content Marketing Certification, 2021'] },
      { h: 'Achievements', bullets: ['Best Campaign Award, Sample Brands Pvt Ltd, 2023', 'Top 3 finisher, Sample Marketing Case Competition 2019'] },
      { h: 'Languages', text: 'English, Hindi, Marathi, Gujarati' }
    ]
  },
  {
    title: 'SAMPLE - Accountant Resume (Functional)', category: 'Finance & Accounting', style: 'Functional', type: 'pdf', preview: false, accent: [0.1, 0.4, 0.3], font: 'sans',
    description: 'A functional resume that groups achievements by skill area. Useful for career changers or people with gaps. Fictional example.',
    name: 'Sneha Kulkarni', headline: 'Accountant',
    contact: 'sneha.kulkarni@example.com | +91 90000 00005 | Nagpur, India | linkedin.com/in/sneha-kulkarni-sample',
    sections: [
      { h: 'Professional Summary', text: 'Accountant with 5 years of experience in bookkeeping, GST filing and month-end reporting for small and mid-size companies. Careful, deadline-driven and experienced with Tally and Excel.' },
      { h: 'Skills', lines: ['Accounting: Bookkeeping, GST, TDS, Reconciliation, Financial Reporting, Budgeting', 'Software: Tally, Excel, QuickBooks, SAP basics'] },
      { h: 'Key Achievements', bullets: ['Maintained accounts for 14 clients with zero audit objections in 3 years', 'Filed 60 GST returns on time and reduced penalties to nil', 'Cut month-end close from 9 days to 5 days by standardising 12 schedules', 'Found 4 lakh rupees of duplicate payments through vendor reconciliation'] },
      { h: 'Work History', bullets: ['Senior Accountant, Sample Traders Pvt Ltd, Nagpur | Apr 2022 - Present', 'Managed books for 14 clients and prepared monthly profit and loss statements for 9 of them', 'Trained 4 junior staff on Tally Prime and GST filing', 'Accounts Executive, Sample Associates, Nagpur | Jun 2019 - Mar 2022', 'Processed 300 vendor invoices a month with a 99% accuracy rate', 'Reconciled 12 bank accounts every month and resolved 40 open items'] },
      { h: 'Education', lines: ['M.Com, Sample University, Nagpur | 2017 - 2019 | 8.4 / 10', 'B.Com, Sample College, Nagpur | 2014 - 2017'] },
      { h: 'Projects', bullets: ['Migrated 3 clients from spreadsheets to Tally and matched 100% of opening balances at the first attempt', 'Built an Excel budget tracker used by 6 departments to plan quarterly spending and track variances'] },
      { h: 'Certifications', lines: ['Tally Prime Certification, 2020', 'GST Practitioner Course, Sample Institute, 2021'] },
      { h: 'Awards', bullets: ['Best Employee Award, Sample Traders Pvt Ltd, 2023'] },
      { h: 'Languages', text: 'English, Hindi, Marathi' }
    ]
  },
  {
    title: 'SAMPLE - UI/UX Designer Resume (Creative)', category: 'Design & Creative', style: 'Creative', type: 'pdf', preview: true, accent: [0.91, 0.45, 0.23], font: 'sans', band: true,
    description: 'A creative resume with a bold header band for a UI/UX designer, with a clear structure that still reads well in screening tools. Fictional example.',
    name: 'Dev Arora', headline: 'UI/UX Designer',
    contact: 'dev.arora@example.com | +91 90000 00006 | Hyderabad, India | linkedin.com/in/dev-arora-sample | devarora-design.example.com',
    sections: [
      { h: 'Professional Summary', text: 'UI/UX designer with 3 years of experience designing mobile and web products for fintech and education startups. Combines user research, wireframing and visual design to deliver interfaces that people finish tasks in quickly.' },
      { h: 'Skills', lines: ['Design: UI Design, UX Research, Wireframing, Prototyping, Design Systems, Figma', 'Tools: Figma, Adobe Illustrator, Photoshop, Miro, HTML, CSS'] },
      { h: 'Experience', bullets: ['UI/UX Designer, Sample Fintech Pvt Ltd, Hyderabad | Aug 2022 - Present', 'Redesigned the onboarding flow and raised sign-up completion from 52% to 71%', 'Created a design system with 80 components used by 5 product squads', 'Ran 24 user interviews and 6 usability tests that shaped the 2023 roadmap', 'Junior Designer, Sample Studio, Hyderabad | Jun 2021 - Jul 2022', 'Designed 30 landing pages and 4 mobile apps for 9 clients', 'Cut design hand-off time by 40% with annotated Figma files'] },
      { h: 'Education', lines: ['B.Des in Interaction Design, Sample School of Design | 2017 - 2021 | CGPA 8.8 / 10'] },
      { h: 'Projects', bullets: ['Designed the Study Buddy App prototype in Figma, tested with 18 students and rated 4.6 / 5 for satisfaction', 'Simplified 9 screens in a Bank Dashboard Redesign and lowered task time by 35% in usability testing'] },
      { h: 'Certifications', lines: ['Google UX Design Certificate, 2021', 'Interaction Design Foundation: User Research, 2022'] },
      { h: 'Achievements', bullets: ['Winner, Sample Design Jam 2022 (60 teams)', 'Featured project on the Sample Design Gallery, 2023'] },
      { h: 'Languages', text: 'English, Hindi, Telugu' }
    ]
  }
];

// ------------------------------------------------------------------------------------------------
// ZIP + DOCX
// ------------------------------------------------------------------------------------------------
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** Writes a ZIP archive (deflate-compressed entries). files: [[name, Buffer], ...] */
function zip(files) {
  const locals = []; const centrals = []; let offset = 0;
  files.forEach(([name, data]) => {
    const nameBuf = Buffer.from(name, 'utf8'); const crc = crc32(data); const comp = zlib.deflateRawSync(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  });
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

const isRole = (l) => /\s\|\s/.test(l);
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const hex = (c) => c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase();

function docx(s) {
  const accent = hex(s.accent || [0.08, 0.22, 0.45]);
  const run = (t, { b, size = 21, color, i } = {}) => `<w:r><w:rPr>${b ? '<w:b/>' : ''}${i ? '<w:i/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xmlEsc(t)}</w:t></w:r>`;
  const para = (inner, { after = 60, before = 0, border } = {}) => `<w:p><w:pPr><w:spacing w:before="${before}" w:after="${after}"/>${border ? `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="${accent}"/></w:pBdr>` : ''}</w:pPr>${inner}</w:p>`;
  const body = [
    para(run(NOTE, { size: 16, color: '8A8A8A', i: true }), { after: 80 }),
    para(run(s.name, { b: true, size: 40 }), { after: 20 }),
    para(run(s.headline, { size: 24, color: accent }), { after: 40 }),
    para(run(s.contact, { size: 19 }), { after: 120 })
  ];
  s.sections.forEach((sec) => {
    body.push(para(run(sec.h.toUpperCase(), { b: true, size: 22, color: accent }), { before: 160, after: 80, border: true }));
    if (sec.text) body.push(para(run(sec.text)));
    (sec.lines || []).forEach((l) => body.push(para(run(l))));
    (sec.bullets || []).forEach((l) => body.push(isRole(l) ? para(run(l, { b: true }), { before: 80 }) : para(run(`\u2022 ${l}`))));
  });
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zip([
    ['[Content_Types].xml', Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')],
    ['_rels/.rels', Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')],
    ['word/document.xml', Buffer.from(documentXml, 'utf8')]
  ]);
}

// ------------------------------------------------------------------------------------------------
// PDF (hand-written: standard Helvetica / Times fonts, WinAnsi encoding)
// ------------------------------------------------------------------------------------------------
function pdf(s) {
  const serif = s.font === 'serif';
  const REG = serif ? 'F3' : 'F1'; const BOLD = serif ? 'F4' : 'F2';
  const accent = s.accent || [0.08, 0.22, 0.45];
  const W = 595; const H = 842; const M = 48; const maxX = W - M;
  const pages = []; let ops = []; let y = H - M;
  const rg = (c) => `${c.map((v) => v.toFixed(3)).join(' ')} rg`;
  const encSafe = (t) => { // escape parentheses and backslashes first, then map the special bullet
    const bullet = '@@BULLET@@';
    return String(t).replace(/\u2022/g, bullet).replace(/[\\()]/g, (m) => `\\${m}`).replace(/[^\x20-\x7e]/g, '?').replace(new RegExp(bullet, 'g'), '\\225');
  };
  const newPage = () => { pages.push(ops.join('\n')); ops = []; y = H - M; };
  const text = (t, x, size, font, color) => { ops.push(`BT /${font} ${size} Tf ${color ? rg(color) : '0.1 0.1 0.1 rg'} ${x} ${y.toFixed(1)} Td (${encSafe(t)}) Tj ET`); };
  const wrap = (t, size, width, bold) => {
    const cw = size * (serif ? (bold ? 0.5 : 0.46) : (bold ? 0.56 : 0.52)); const max = Math.max(10, Math.floor(width / cw));
    const out = []; let line = '';
    String(t).split(/\s+/).forEach((w) => { if ((line + ' ' + w).trim().length > max) { out.push(line); line = w; } else line = (line + ' ' + w).trim(); });
    if (line) out.push(line);
    return out;
  };
  const need = (h) => { if (y - h < M) newPage(); };
  const para = (t, { size = 10, font = REG, x = M, width = maxX - M, lead = 13.5, color, bullet } = {}) => {
    const lines = wrap(t, size, width - (bullet ? 12 : 0), font === BOLD);
    lines.forEach((l, i) => { need(lead); y -= lead; if (bullet && i === 0) text('\u2022', x, size, font, color); text(l, x + (bullet ? 12 : 0), size, font, color); });
  };

  if (s.band) { ops.push(`${rg([0.04, 0.06, 0.12])}\n0 ${H - 118} ${W} 118 re f\n${rg(accent)}\n0 ${H - 122} ${W} 4 re f`); y = H - 44; text(s.name, M, 24, BOLD, [0.95, 0.93, 0.9]); y -= 20; text(s.headline, M, 12, REG, accent); y -= 18; text(NOTE, M, 8, REG, [0.6, 0.65, 0.78]); y -= 16; text(s.contact.length > 105 ? s.contact.slice(0, s.contact.lastIndexOf(' | ', 105)) : s.contact, M, 8.5, REG, [0.8, 0.85, 0.95]); y = H - 118 - 24; }
  else {
    y -= 8; text(NOTE, M, 8, REG, [0.5, 0.5, 0.5]); y -= 26; text(s.name, M, 24, BOLD); y -= 18; text(s.headline, M, 12, REG, accent); y -= 8;
    wrap(s.contact, 9, maxX - M, false).forEach((l) => { y -= 13; text(l, M, 9, REG, [0.25, 0.25, 0.25]); });
    y -= 6;
  }
  s.sections.forEach((sec) => {
    need(46); y -= 10; y -= 14; text(sec.h.toUpperCase(), M, 11, BOLD, accent);
    ops.push(`${rg(accent)}\n${M} ${(y - 4).toFixed(1)} ${maxX - M} 0.8 re f`); y -= 4;
    y -= 2;
    if (sec.text) para(sec.text);
    (sec.lines || []).forEach((l) => para(l));
    (sec.bullets || []).forEach((l) => { if (isRole(l)) { y -= 4; para(l, { font: BOLD }); } else para(l, { bullet: true }); });
  });
  pages.push(ops.join('\n'));

  const objs = []; // 1 catalog, 2 pages, 3..6 fonts, then (page, content) pairs
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  const fonts = { F1: 'Helvetica', F2: 'Helvetica-Bold', F3: 'Times-Roman', F4: 'Times-Bold' };
  Object.keys(fonts).forEach((k, i) => { objs[3 + i] = `<< /Type /Font /Subtype /Type1 /BaseFont /${fonts[k]} /Encoding /WinAnsiEncoding >>`; });
  const kids = [];
  pages.forEach((content, i) => {
    const pageNo = 7 + i * 2; const contentNo = pageNo + 1;
    kids.push(`${pageNo} 0 R`);
    objs[pageNo] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${contentNo} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> >>`;
    objs[contentNo] = `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  let out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'; const offsets = [];
  for (let i = 1; i < objs.length; i += 1) { offsets[i] = Buffer.byteLength(out, 'latin1'); out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// ------------------------------------------------------------------------------------------------
// PNG preview: a stylised thumbnail of the page (header block, section bars, text lines)
// ------------------------------------------------------------------------------------------------
function png(s) {
  const w = 360; const h = 480; const px = Buffer.alloc(w * h * 3, 255);
  const accent = (s.accent || [0.08, 0.22, 0.45]).map((v) => Math.round(v * 255));
  const rect = (x, y, rw, rh, c) => { for (let j = y; j < Math.min(h, y + rh); j += 1) for (let i = x; i < Math.min(w, x + rw); i += 1) { const o = (j * w + i) * 3; px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; } };
  let seed = s.title.length * 7919;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  if (s.band) rect(0, 0, w, 70, [10, 15, 30]); else rect(28, 26, 150, 14, [40, 40, 40]);
  rect(s.band ? 28 : 28, s.band ? 28 : 46, 90, 8, accent);
  rect(28, s.band ? 52 : 62, 230, 4, [150, 150, 150]);
  let y = s.band ? 92 : 84;
  s.sections.forEach((sec) => {
    if (y > h - 50) return;
    rect(28, y, 80, 7, accent); rect(28, y + 10, w - 56, 1, accent); y += 20;
    const n = Math.min(4, (sec.bullets || sec.lines || [sec.text]).length + 1);
    for (let k = 0; k < n && y < h - 30; k += 1) { rect(sec.bullets ? 38 : 28, y, Math.round((w - 70) * (0.55 + rnd() * 0.45)), 4, [185, 185, 185]); if (sec.bullets) rect(28, y, 4, 4, accent); y += 11; }
    y += 8;
  });
  rect(0, 0, w, 1, [200, 200, 200]); rect(0, h - 1, w, 1, [200, 200, 200]); rect(0, 0, 1, h, [200, 200, 200]); rect(w - 1, 0, 1, h, [200, 200, 200]);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let j = 0; j < h; j += 1) { raw[j * (w * 3 + 1)] = 0; px.copy(raw, j * (w * 3 + 1) + 1, j * w * 3, (j + 1) * w * 3); }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ------------------------------------------------------------------------------------------------
/** Creates the missing samples. Returns { created, existing }. Safe to run repeatedly. */
function seed() {
  const db = require('../server/db');
  const store = require('../server/modules/resumeTools/storage');
  const fs = require('fs');
  db.open();
  let created = 0; let existing = 0;
  SAMPLES.forEach((s) => {
    const row = db.get('SELECT * FROM resume_samples WHERE title = ?', s.title);
    const buffer = s.type === 'pdf' ? pdf(s) : docx(s);
    const fileOk = row && store.pathFor(row.file_name) && fs.existsSync(store.pathFor(row.file_name));
    if (row && fileOk) { existing += 1; return; }
    const fileName = store.save(buffer, `.${s.type}`);
    const previewName = s.preview ? store.save(png(s), '.png') : null;
    const original = `${store.downloadName(s.title, s.type)}`;
    if (row) {
      db.run("UPDATE resume_samples SET file_name = ?, file_type = ?, original_name = ?, file_size = ?, preview_file = ?, updated_at = datetime('now') WHERE id = ?", fileName, s.type, original, buffer.length, previewName, row.id);
      existing += 1; return;
    }
    db.run(
      `INSERT INTO resume_samples (title, category, style, description, file_name, file_type, original_name, file_size, preview_file, is_published) VALUES (?,?,?,?,?,?,?,?,?,1)`,
      s.title, s.category, s.style, s.description, fileName, s.type, original, buffer.length, previewName);
    created += 1;
  });
  return { created, existing, total: SAMPLES.length };
}

module.exports = { seed, SAMPLES, pdf, docx, png, zip };

if (require.main === module) {
  const r = seed();
  console.log(`Resume samples: ${r.created} created, ${r.existing} already present (${r.total} total).`);
  require('../server/db').close();
}
