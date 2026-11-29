'use strict';
/**
 * Automated resume quality assessment (rule-based).
 * Pure, deterministic functions: the same text always gives the same score. No external service is used.
 */
const { extractSkills, canonicalise, skillCategories } = require('../../skills');

// ---------------------------------------------------------------------------------------------
// Documented weights (they add up to 100). The API returns this object and the `method` text built from it.
// ---------------------------------------------------------------------------------------------
const WEIGHTS = {
  contact: 10,        // email 4, phone 3, one professional link (LinkedIn / GitHub / portfolio) 3
  summary: 8,         // a labelled summary or objective of 20-120 words
  education: 10,      // degree / course 5, institution 2.5, year 2.5
  skills: 15,         // up to 10 recognised skills (12 points) + a skills section (3 points)
  experience: 20,     // experience section 6, dated roles 6, bullet points 8
  projects: 6,        // projects section with detail
  certifications: 4,  // certifications section (or mentions)
  achievements: 4,    // achievements / awards section (or mentions)
  formatting: 10,     // length, headings, bullet usage, date consistency, paragraph length (2 points each)
  impact: 13          // action verbs at the start of bullets (6.5) and quantified results (6.5)
};
const TOTAL = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);

const LABELS = {
  contact: 'Contact information', summary: 'Professional summary', education: 'Education', skills: 'Technical skills',
  experience: 'Work experience', projects: 'Projects', certifications: 'Certifications', achievements: 'Achievements and awards',
  formatting: 'Formatting and completeness', impact: 'Action verbs and measurable results'
};
const STATUS_GOOD = 0.7; const STATUS_FAIR = 0.25; // ratio thresholds: Good >= 70%, Needs work >= 25%, otherwise Missing

const METHOD = 'Automated resume quality assessment (rule-based). The score is calculated from fixed rules applied to the text extracted from your file: '
  + Object.keys(WEIGHTS).map((k) => `${LABELS[k]} ${WEIGHTS[k]}`).join(', ')
  + ` (total ${TOTAL} points). The same file always gives the same score. Role keyword coverage is reported separately and does not change the score. `
  + 'It does not judge your career, it only checks how complete and clear the document is, and it is not a prediction of any employer\'s decision. Your file is processed in memory and is not stored.';

// ---------------------------------------------------------------------------------------------
// text helpers
// ---------------------------------------------------------------------------------------------
const MARKER = /^\s*(?:[\u2022\u25CF\u25AA\u25E6\u2023\u2043\u2219\u00B7\u25BA\u27A2\u2713\u2714\u25A0]\s*|[-\u2013\u2014*>]+\s+)/;
const MONTHS = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const TOK = `(?:${MONTHS}\\.?,?\\s+(?:19|20)\\d{2}|(?:0?[1-9]|1[0-2])[\\/.](?:19|20)\\d{2}|(?:19|20)\\d{2})`;
const RANGE = new RegExp(`(${TOK})\\s*(?:-|\\u2013|\\u2014|to)\\s*(${TOK}|present|current|now|till date|ongoing)`, 'gi');

const FILLER = new Set(['and', '&', 'key', 'professional', 'work', 'technical', 'core', 'academic', 'personal', 'other', 'additional', 'relevant', 'my', 'career', 'of', 'areas', 'area', 'the', 'in', 'educational']);
const HEAD_WORD = {
  summary: ['summary', 'objective', 'profile', 'about', 'me', 'overview'],
  education: ['education', 'qualification', 'qualifications', 'academics', 'academic'],
  skills: ['skills', 'competencies', 'expertise', 'technologies', 'tools', 'proficiencies'],
  experience: ['experience', 'employment', 'history', 'internship', 'internships', 'experiences'],
  projects: ['projects', 'project'],
  certifications: ['certifications', 'certification', 'certificates', 'certificate', 'licenses', 'licences', 'courses', 'training', 'trainings'],
  achievements: ['achievements', 'awards', 'honours', 'honors', 'accomplishments', 'achievement', 'recognition', 'recognitions'],
  languages: ['languages', 'language'],
  contact: ['contact', 'details', 'information', 'info']
};
const WORD_TO_SECTION = {};
Object.entries(HEAD_WORD).forEach(([sec, words]) => words.forEach((w) => { WORD_TO_SECTION[w] = sec; }));

/** Returns the section key if the line is a section heading, otherwise null. */
function headingOf(line) {
  const raw = line.replace(MARKER, '').trim();
  if (!raw || raw.length > 48 || /[.,;@]|https?:/i.test(raw.replace(/\.$/, ''))) return null;
  const words = raw.toLowerCase().replace(/:$/, '').split(/[^a-z&]+/).filter(Boolean);
  if (!words.length || words.length > 6) return null;
  const core = words.filter((w) => !FILLER.has(w));
  if (!core.length) return null;
  const keys = core.map((w) => WORD_TO_SECTION[w]);
  if (keys.some((k) => !k) || new Set(keys).size !== 1) return null;
  return keys[0];
}

const wordsOf = (s) => (s.match(/[A-Za-z0-9\u00C0-\u024F][A-Za-z0-9\u00C0-\u024F'+#./-]*/g) || []);

const ACTION_VERBS = new Set(('achieved administered analysed analyzed architected assisted authored automated boosted built coached collaborated completed conducted configured contributed '
  + 'coordinated created customised customized debugged decreased delivered deployed designed developed directed documented drove earned engineered enhanced established evaluated '
  + 'executed expanded facilitated finalised finalized generated guided handled identified implemented improved increased initiated integrated introduced launched led maintained '
  + 'managed mentored migrated modernised modernized monitored negotiated optimised optimized orchestrated organised organized oversaw partnered performed planned prepared presented '
  + 'processed produced programmed published raised recruited redesigned reduced refactored released researched resolved restructured reviewed scaled scheduled secured served '
  + 'shipped simplified solved spearheaded standardised standardized streamlined strengthened supervised supported taught tested trained transformed translated tuned upgraded '
  + 'validated verified won wrote visualised visualized sourced closed cut saved grew onboarded audited reconciled forecasted budgeted').split(' '));
const WEAK_START = /^(?:responsible for|worked on|worked with|helped|duties included|involved in|assisted with|tasked with|participated in)\b/i;

const hasNumber = (s) => /\d/.test(s.replace(/\b(?:19|20)\d{2}\b/g, ''));

function tokenStyle(tok) {
  if (new RegExp(`^${MONTHS}`, 'i').test(tok)) return 'Month YYYY';
  if (/^\d{1,2}[/.]\d{4}$/.test(tok)) return 'MM/YYYY';
  return 'YYYY';
}

function findPhone(text) {
  const re = /(?<![\w.])(?:\+\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s.-]?){2,4}\d{2,5}(?![\w])/g;
  let m;
  while ((m = re.exec(text))) {
    const cand = m[0].trim(); const digits = cand.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 13) continue;
    const groups = cand.split(/[^\d]+/).filter(Boolean);
    if (groups.every((g) => /^(?:19|20)\d{2}$/.test(g))) continue;
    return cand;
  }
  return '';
}

// ---------------------------------------------------------------------------------------------
// parsing
// ---------------------------------------------------------------------------------------------
function parse(text) {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const sections = {}; // key -> { heading line index, lines: [] }
  let current = null; const preamble = [];
  lines.forEach((line, idx) => {
    const key = headingOf(line);
    if (key) { current = key; if (!sections[key]) sections[key] = { index: idx, heading: line, lines: [] }; return; }
    if (current) sections[current].lines.push(line); else preamble.push(line);
  });
  return { lines, sections, preamble };
}

const hasRange = (l) => { RANGE.lastIndex = 0; return RANGE.test(l); };

/** Lines that read as achievement bullets: lines with a bullet marker, or sentence-like lines inside experience / project sections. */
function bulletLines(parsed) {
  const out = [];
  const take = (arr, loose) => arr.forEach((l) => {
    if (MARKER.test(l)) { out.push(l.replace(MARKER, '').trim()); return; }
    if (loose) {
      const w = wordsOf(l).length;
      if (w >= 7 && w <= 60 && !hasRange(l) && !/\|/.test(l)) out.push(l);
    }
  });
  const scoped = ['experience', 'projects'].filter((k) => parsed.sections[k]);
  if (scoped.length) scoped.forEach((k) => take(parsed.sections[k].lines, true));
  else take(parsed.lines, false);
  // marker bullets elsewhere (education details, achievements) are counted for the formatting check only
  return out;
}

// ---------------------------------------------------------------------------------------------
// the checks. Each returns { ratio 0..1, evidence: [], issues: [{ text }] }
// ---------------------------------------------------------------------------------------------
function checkContact(text) {
  const email = (text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) || [''])[0];
  const noEmail = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ');
  const phone = findPhone(noEmail);
  const linkedin = (noEmail.match(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/(?:in|pub)\/[\w%.-]+/i) || [''])[0];
  const github = (noEmail.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[\w.-]+/i) || [''])[0];
  const other = (noEmail.replace(/linkedin\.com\S*|github\.com\S*/gi, ' ').match(/(?:https?:\/\/|www\.)[^\s,;)]+|\b[a-z0-9][a-z0-9-]{2,}\.(?:dev|io|me|design|site|app|xyz)\b(?:\/[^\s,;)]*)?/i) || [''])[0];
  const link = linkedin || github || other;
  const ratio = ((email ? 4 : 0) + (phone ? 3 : 0) + (link ? 3 : 0)) / 10;
  const evidence = [];
  const issues = [];
  evidence.push(email ? `Email found: ${email}` : 'No email address found');
  evidence.push(phone ? `Phone found: ${phone}` : 'No phone number found');
  evidence.push(link ? `Professional link found: ${link.replace(/^https?:\/\//i, '')}` : 'No LinkedIn, GitHub or portfolio link found');
  if (!email) issues.push({ lost: 4, text: 'No email address was found. Add a professional email address at the top of the resume so recruiters can contact you.' });
  if (!phone) issues.push({ lost: 3, text: 'No phone number was found. Add a mobile number with your country code near your name.' });
  if (!link) issues.push({ lost: 3, text: 'No LinkedIn, GitHub or portfolio link was found. Add at least one profile link that shows your work.' });
  return { ratio, evidence, issues, data: { email, phone, linkedin, github, portfolio: other } };
}

function checkSummary(parsed) {
  const s = parsed.sections.summary;
  const evidence = []; const issues = []; let ratio = 0;
  if (s) {
    const n = wordsOf(s.lines.join(' ')).length;
    if (n >= 20 && n <= 120) { ratio = 1; evidence.push(`Summary section found (${n} words)`); }
    else if (n < 20) { ratio = 0.5; evidence.push(`Summary section found but only ${n} words`); issues.push({ lost: 4, text: `Your summary has only ${n} words. Expand it to 2 to 4 lines (about 30 to 80 words) covering your role, key skills and goal.` }); }
    else { ratio = 0.7; evidence.push(`Summary section found but long (${n} words)`); issues.push({ lost: 2.4, text: `Your summary has ${n} words. Shorten it to under 120 words so it can be read in a few seconds.` }); }
  } else {
    const para = parsed.preamble.slice(0, 12).find((l) => wordsOf(l).length >= 25 && !MARKER.test(l));
    if (para) { ratio = 0.5; evidence.push('A summary-like paragraph was found near the top, but it has no heading'); issues.push({ lost: 4, text: 'Add a heading such as "Professional Summary" above your opening paragraph so automated systems recognise it.' }); }
    else { evidence.push('No summary or objective found'); issues.push({ lost: 8, text: 'No professional summary or career objective was found. Add a 2 to 4 line "Professional Summary" under your contact details.' }); }
  }
  return { ratio, evidence, issues };
}

const DEGREE_RE = /\b(?:b\.?\s?tech|b\.?\s?e\b|b\.?\s?sc|b\.?\s?com|b\.?\s?a\b|b\.?\s?b\.?\s?a|bca|bachelor(?:'s)?|m\.?\s?tech|m\.?\s?sc|m\.?\s?com|m\.?\s?b\.?\s?a|mca|master(?:'s)?|ph\.?\s?d|doctorate|diploma|b\.?\s?des|m\.?\s?des|b\.?\s?arch|m\.?\s?arch|b\.?\s?pharm|mbbs|llb|12th|10th|hsc|ssc|higher secondary|secondary school|intermediate|associate degree|certificate course)\b/i;
const INSTITUTION_RE = /\b(?:university|college|institute|institution|school|academy|polytechnic|iit|nit|iiit|vidyalaya)\b/i;
function checkEducation(parsed, text) {
  const s = parsed.sections.education;
  const body = s ? s.lines.join('\n') : '';
  const scope = s ? body : text;
  const degree = (scope.match(DEGREE_RE) || [''])[0];
  const inst = (scope.match(INSTITUTION_RE) || [''])[0];
  const year = (scope.match(/\b(?:19|20)\d{2}\b/) || [''])[0];
  const found = !!(s || degree);
  const ratio = found ? ((degree ? 5 : 0) + (inst ? 2.5 : 0) + (year ? 2.5 : 0)) / 10 + (s && !degree ? 0.1 : 0) : 0;
  const evidence = []; const issues = [];
  if (!found) { evidence.push('No education section or degree found'); issues.push({ lost: 10, text: 'No education details were found. Add an "Education" section with your degree, institution and graduation year.' }); }
  else {
    evidence.push(s ? 'Education section found' : 'Degree mentioned, but there is no "Education" heading');
    evidence.push(degree ? `Degree / course: ${degree.trim()}` : 'No degree or course name recognised');
    evidence.push(inst ? 'Institution named' : 'No college / university name recognised');
    evidence.push(year ? `Year found: ${year}` : 'No year found');
    if (!s) issues.push({ lost: 2, text: 'Add an "Education" heading so the degree is easy to find.' });
    if (!degree) issues.push({ lost: 5, text: 'Name your degree or course clearly, for example "B.Tech in Computer Science".' });
    if (!inst) issues.push({ lost: 2.5, text: 'Name your college or university in the Education section.' });
    if (!year) issues.push({ lost: 2.5, text: 'Add the year of graduation (or expected year) to your education entry.' });
  }
  return { ratio: Math.min(1, ratio), evidence, issues };
}

function checkSkills(parsed, skills) {
  const n = skills.length;
  const s = parsed.sections.skills;
  const ratio = (Math.min(n, 10) / 10) * 0.8 + (s ? 0.2 : 0);
  const cats = {};
  skills.forEach((k) => skillCategories(k).forEach((c) => { cats[c] = (cats[c] || 0) + 1; }));
  const topCats = Object.entries(cats).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([c]) => c);
  const evidence = [`${n} recognised skill${n === 1 ? '' : 's'}${n ? `: ${skills.slice(0, 12).join(', ')}${n > 12 ? ', ...' : ''}` : ''}`];
  evidence.push(s ? 'Skills section found' : 'No separate skills section found');
  if (topCats.length) evidence.push(`Main skill areas: ${topCats.join('; ')}`);
  const issues = [];
  if (n < 10) issues.push({ lost: ((10 - n) / 10) * 12, text: n === 0 ? 'No recognisable skills were found. Add a "Skills" section listing the tools, technologies and methods you use.' : `Only ${n} recognised skill${n === 1 ? ' was' : 's were'} found. List at least 10 relevant skills (tools, technologies, methods) that match the jobs you want.` });
  if (!s) issues.push({ lost: 3, text: 'Add a clearly labelled "Skills" section so applicant tracking systems can find your skills quickly.' });
  return { ratio, evidence, issues, data: { skills, categories: topCats } };
}

function checkExperience(parsed, text, bullets) {
  const s = parsed.sections.experience;
  const ranges = []; RANGE.lastIndex = 0; let m;
  while ((m = RANGE.exec(text))) ranges.push(m);
  const expRanges = s ? s.lines.filter(hasRange).length : 0;
  const dated = s ? expRanges : 0;
  const ratio = ((s ? 6 : 0) + (dated ? 6 : (ranges.length && s ? 3 : 0)) + (Math.min(bullets.length, 5) / 5) * 8) / 20;
  const evidence = []; const issues = [];
  evidence.push(s ? 'Experience section found' : 'No experience section found');
  evidence.push(`${dated} dated role${dated === 1 ? '' : 's'} in the experience section`);
  evidence.push(`${bullets.length} bullet point${bullets.length === 1 ? '' : 's'} describing work`);
  if (!s) issues.push({ lost: 6, text: 'No "Experience" section was found. Add jobs, internships or freelance work. If you are a fresher, add internships, training or projects under a clearly named heading.' });
  if (s && !dated) issues.push({ lost: 6, text: 'No dates were found on your roles. Add a start and end date (for example "Jan 2023 - Present") to each position.' });
  if (bullets.length < 5) issues.push({ lost: ((5 - bullets.length) / 5) * 8, text: bullets.length === 0 ? 'No bullet points were found. Describe each role with 3 to 5 short bullet points.' : `Only ${bullets.length} bullet point${bullets.length === 1 ? '' : 's'} found. Describe each role with 3 to 5 short bullet points.` });
  return { ratio: Math.min(1, ratio), evidence, issues };
}

function checkProjects(parsed, text) {
  const s = parsed.sections.projects;
  const evidence = []; const issues = []; let ratio = 0;
  if (s) {
    const n = wordsOf(s.lines.join(' ')).length;
    ratio = n >= 25 ? 1 : 0.6;
    evidence.push(`Projects section found (${n} words)`);
    if (n < 25) issues.push({ lost: 2.4, text: `Your Projects section has only ${n} words. For each project add what it does, the technologies used and the result.` });
  } else if ((text.match(/\bprojects?\b/gi) || []).length >= 2) {
    ratio = 0.3; evidence.push('Projects are mentioned but there is no "Projects" heading');
    issues.push({ lost: 4.2, text: 'Add a "Projects" heading and list each project with technologies and outcome.' });
  } else { evidence.push('No projects found'); issues.push({ lost: 6, text: 'No projects were found. Add 2 or 3 projects (academic or personal) with the technologies you used and the outcome.' }); }
  return { ratio, evidence, issues };
}

function checkCerts(parsed, text) {
  const s = parsed.sections.certifications;
  const kw = (text.match(/\b(?:certified|certification|certificate|coursera|udemy|nptel|edx|google career|aws certified)\b/i) || [''])[0];
  const evidence = []; const issues = []; let ratio = 0;
  if (s && s.lines.length) { ratio = 1; evidence.push(`Certifications section found (${s.lines.length} line${s.lines.length === 1 ? '' : 's'})`); }
  else if (kw) { ratio = 0.5; evidence.push(`Certification mentioned ("${kw}") without a heading`); issues.push({ lost: 2, text: 'Add a "Certifications" heading and list each certificate with the issuer and year.' }); }
  else { evidence.push('No certifications found'); issues.push({ lost: 4, text: 'No certifications were found. List relevant courses or certificates with the issuer and year, if you have any.' }); }
  return { ratio, evidence, issues };
}

function checkAchievements(parsed, text) {
  const s = parsed.sections.achievements;
  const kw = (text.match(/\b(?:award|awarded|winner|won|rank(?:ed)?|prize|scholarship|hackathon|first place|topper|gold medal|recognition)\b/i) || [''])[0];
  const evidence = []; const issues = []; let ratio = 0;
  if (s && s.lines.length) { ratio = 1; evidence.push(`Achievements section found (${s.lines.length} line${s.lines.length === 1 ? '' : 's'})`); }
  else if (kw) { ratio = 0.5; evidence.push(`Achievement wording found ("${kw}") without a heading`); issues.push({ lost: 2, text: 'Add an "Achievements" or "Awards" heading to make your accomplishments easy to spot.' }); }
  else { evidence.push('No achievements or awards found'); issues.push({ lost: 4, text: 'No achievements or awards were found. Add awards, rankings, scholarships or competitions you took part in.' }); }
  return { ratio, evidence, issues };
}

function checkFormatting(parsed, text, wordCount, markerBullets) {
  const evidence = []; const issues = [];
  let pts = 0;
  // length (2)
  let lenPts = 0;
  if (wordCount >= 200 && wordCount <= 900) lenPts = 2; else if ((wordCount >= 120 && wordCount < 200) || (wordCount > 900 && wordCount <= 1200)) lenPts = 1; else if (wordCount > 1200) lenPts = 0.4;
  pts += lenPts;
  evidence.push(`Length: ${wordCount} words`);
  if (wordCount < 200) issues.push({ lost: 2 - lenPts, text: `The resume has ${wordCount} words, which is short. Aim for 200 to 900 words (one to two pages) with enough detail on your experience and skills.` });
  else if (wordCount > 900) issues.push({ lost: 2 - lenPts, text: `The resume has ${wordCount} words. Keep it to 900 words or fewer (two pages) by removing older or less relevant detail.` });
  // headings (2)
  const known = Object.keys(parsed.sections).filter((k) => k !== 'contact');
  const headPts = Math.min(known.length, 6) / 6 * 2;
  pts += headPts;
  evidence.push(`${known.length} section heading${known.length === 1 ? '' : 's'} recognised${known.length ? `: ${known.join(', ')}` : ''}`);
  if (known.length < 6) issues.push({ lost: 2 - headPts, text: `Only ${known.length} standard section heading${known.length === 1 ? ' was' : 's were'} recognised. Use clear headings such as Summary, Skills, Experience, Education, Projects and Certifications.` });
  // bullets (2)
  const bPts = Math.min(markerBullets, 6) / 6 * 2;
  pts += bPts;
  evidence.push(`${markerBullets} bullet-marked line${markerBullets === 1 ? '' : 's'}`);
  if (markerBullets < 6) issues.push({ lost: 2 - bPts, text: markerBullets === 0 ? 'No bullet points (-, \u2022 or *) were found. Use bullets instead of long paragraphs so the resume is easy to scan.' : `Only ${markerBullets} bullet-marked line${markerBullets === 1 ? '' : 's'} found. Use bullets to list responsibilities and results.` });
  // date consistency (2)
  const styles = {}; let total = 0; RANGE.lastIndex = 0; let m;
  const dateText = (parsed.sections.experience ? parsed.sections.experience.lines : parsed.lines.filter((l) => !(parsed.sections.education && parsed.sections.education.lines.includes(l)))).join('\n');
  while ((m = RANGE.exec(dateText))) { [m[1], /^\d/.test(m[2]) || new RegExp(`^${MONTHS}`, 'i').test(m[2]) ? m[2] : null].forEach((t) => { if (t) { const st = tokenStyle(t); styles[st] = (styles[st] || 0) + 1; total += 1; } }); }
  let datePts;
  if (total < 2) { datePts = 1; evidence.push(total ? 'Only one date found, consistency could not be checked' : 'No dates found, consistency could not be checked'); }
  else {
    const top = Object.entries(styles).sort((a, b) => b[1] - a[1])[0];
    datePts = (top[1] / total) * 2;
    evidence.push(Object.keys(styles).length === 1 ? `Dates are consistent (${top[0]})` : `Mixed date formats: ${Object.entries(styles).map(([k, v]) => `${k} x${v}`).join(', ')}`);
    if (Object.keys(styles).length > 1) issues.push({ lost: 2 - datePts, text: `Dates use ${Object.keys(styles).length} different formats (${Object.keys(styles).join(', ')}). Pick one format, such as "Jan 2023", and use it everywhere.` });
  }
  pts += datePts;
  // long paragraphs (2)
  const longLines = parsed.lines.filter((l) => l.length > 350).length;
  const pPts = Math.max(0, 2 - longLines * 0.7);
  pts += pPts;
  evidence.push(longLines ? `${longLines} very long paragraph${longLines === 1 ? '' : 's'} (over 350 characters)` : 'No overly long paragraphs');
  if (longLines) issues.push({ lost: 2 - pPts, text: `${longLines} paragraph${longLines === 1 ? ' is' : 's are'} over 350 characters long. Break long text into short bullet points.` });
  return { ratio: pts / 10, evidence, issues };
}

function checkImpact(bullets) {
  const evidence = []; const issues = [];
  if (!bullets.length) {
    evidence.push('No bullet points to check');
    return { ratio: 0, evidence, issues: [{ lost: 13, text: 'No bullet points were found, so action verbs and measurable results could not be checked. Write each achievement as a bullet that starts with a verb and includes a number.' }], data: { bullets: 0 } };
  }
  const first = (b) => (b.toLowerCase().match(/^[a-z]+/) || [''])[0];
  const action = bullets.filter((b) => ACTION_VERBS.has(first(b)));
  const weak = bullets.filter((b) => WEAK_START.test(b));
  const quant = bullets.filter(hasNumber);
  const actionRatio = action.length / bullets.length;
  const quantRatio = quant.length / bullets.length;
  const aPts = Math.min(1, actionRatio / 0.6) * 6.5;
  const qPts = Math.min(1, quantRatio / 0.3) * 6.5;
  evidence.push(`${action.length} of ${bullets.length} bullets start with an action verb (${Math.round(actionRatio * 100)}%)`);
  evidence.push(`${quant.length} of ${bullets.length} bullets contain a number or percentage (${Math.round(quantRatio * 100)}%)`);
  if (weak.length) evidence.push(`${weak.length} bullet${weak.length === 1 ? '' : 's'} start with a weak phrase such as "Responsible for"`);
  if (actionRatio < 0.6) issues.push({ lost: 6.5 - aPts, text: `${bullets.length - action.length} of ${bullets.length} bullets do not start with an action verb. Begin bullets with verbs such as Built, Led, Reduced or Delivered${weak.length ? ` and replace phrases like "${(weak[0].match(WEAK_START) || [''])[0]}"` : ''}.` });
  if (quantRatio < 0.3) issues.push({ lost: 6.5 - qPts, text: `Only ${quant.length} of ${bullets.length} bullets include a number. Add measurable results such as percentages, amounts, team sizes or time saved (for example "reduced load time by 40%").` });
  return { ratio: (aPts + qPts) / 13, evidence, issues, data: { bullets: bullets.length, action: action.length, quantified: quant.length } };
}

// ---------------------------------------------------------------------------------------------
// role keyword coverage (reported separately from the score)
// ---------------------------------------------------------------------------------------------
function coverage(text, resumeSkills, target) {
  const keywords = Array.from(new Set((target.keywords || []).map((k) => canonicalise(k)).filter(Boolean)));
  if (!keywords.length) return null;
  const have = new Set(resumeSkills.map((s) => s.toLowerCase()));
  const lower = text.toLowerCase();
  const found = []; const missing = [];
  keywords.forEach((k) => {
    const hit = have.has(k.toLowerCase()) || new RegExp(`(?<![a-z0-9+#])${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9+#])`).test(lower);
    (hit ? found : missing).push(k);
  });
  return { target: { type: target.type, id: target.id, label: target.label }, percent: Math.round((found.length / keywords.length) * 100), total: keywords.length, found, missing };
}

// ---------------------------------------------------------------------------------------------
// main entry
// ---------------------------------------------------------------------------------------------
const MIN_WORDS = 10;

function assess(text, { target } = {}) {
  const wordCount = wordsOf(text).length;
  if (wordCount < MIN_WORDS) return { readable: false, wordCount };
  const parsed = parse(text);
  const skills = extractSkills(text);
  const bullets = bulletLines(parsed);
  const markerBullets = parsed.lines.filter((l) => MARKER.test(l)).length;

  const results = {
    contact: checkContact(text),
    summary: checkSummary(parsed),
    education: checkEducation(parsed, text),
    skills: checkSkills(parsed, skills),
    experience: checkExperience(parsed, text, bullets),
    projects: checkProjects(parsed, text),
    certifications: checkCerts(parsed, text),
    achievements: checkAchievements(parsed, text),
    formatting: checkFormatting(parsed, text, wordCount, markerBullets),
    impact: checkImpact(bullets)
  };

  const sections = Object.keys(WEIGHTS).map((key) => {
    const r = results[key];
    const ratio = Math.max(0, Math.min(1, r.ratio));
    const points = Math.round(WEIGHTS[key] * ratio * 10) / 10;
    const status = ratio >= STATUS_GOOD ? 'Good' : ratio >= STATUS_FAIR ? 'Needs work' : 'Missing';
    return { key, label: LABELS[key], weight: WEIGHTS[key], points, percent: Math.round(ratio * 100), status, evidence: r.evidence };
  });
  const overall = Math.max(0, Math.min(100, Math.round(sections.reduce((a, s) => a + s.points, 0))));

  const order = Object.keys(WEIGHTS);
  const suggestions = [];
  order.forEach((key) => results[key].issues.forEach((i) => suggestions.push({ section: key, label: LABELS[key], text: i.text, points: Math.round(i.lost * 10) / 10 })));
  suggestions.sort((a, b) => b.points - a.points || order.indexOf(a.section) - order.indexOf(b.section));
  const prioritised = suggestions.filter((s) => s.points >= 0.5).slice(0, 10)
    .map((s, i) => ({ rank: i + 1, priority: s.points >= 5 ? 'High' : s.points >= 2.5 ? 'Medium' : 'Low', section: s.section, label: s.label, text: s.text, potential_points: s.points }));

  const SECTION_CHECKS = [['summary', 'summary'], ['education', 'education'], ['skills', 'skills'], ['experience', 'experience'], ['projects', 'projects'], ['certifications', 'certifications'], ['achievements', 'achievements']];
  const missingSections = SECTION_CHECKS.filter(([key]) => sections.find((s) => s.key === key).status === 'Missing').map(([key]) => LABELS[key]);
  if (sections.find((s) => s.key === 'contact').status === 'Missing') missingSections.unshift(LABELS.contact);

  const out = {
    readable: true,
    score: overall,
    rating: overall >= 80 ? 'Strong' : overall >= 60 ? 'Good' : overall >= 40 ? 'Needs work' : 'Weak',
    sections, missing_sections: missingSections, suggestions: prioritised,
    stats: { words: wordCount, lines: parsed.lines.length, bullets: bullets.length, skills: skills.length, headings: Object.keys(parsed.sections).filter((k) => k !== 'contact') },
    skills: skills.slice(0, 40),
    contact: results.contact.data, languages: parsed.sections.languages ? parsed.sections.languages.lines.join(', ').slice(0, 200) : ''
  };
  if (target) out.coverage = coverage(text, skills, target);
  return out;
}

module.exports = { assess, WEIGHTS, LABELS, METHOD, TOTAL, MIN_WORDS, parse, headingOf };
