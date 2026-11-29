'use strict';
/**
 * Rule-based answer evaluation for the mock interview. NO AI, no network, no randomness: the same answer, question and
 * settings always give the same score.
 *
 * Score (0-100) = keywords + length + structure - filler penalty
 *   keywords  (weight_keywords)  share of the question's expected keywords found in the answer (simple normalisation:
 *                                 lower-case, punctuation removed, light suffix stripping, prefix match), scaled so that
 *                                 `keyword_full_ratio` of the keywords earns full marks.
 *   length    (weight_length)    word count bands: below very_short_words = 0; very_short..min_words rises to 50%;
 *                                 min_words..ideal_min_words rises to 100%; up to ideal_max_words = 100%; longer answers lose
 *                                 up to 40%. Answers that mostly repeat the same words are cut to 40%.
 *   structure (weight_structure) category cues:
 *                                 Behavioural: Situation / Task / Action / Result (STAR) cues and first-person ownership.
 *                                 Technical:   explanation connectors (because, so that...), an example or concrete detail,
 *                                              and an organised, multi-sentence answer.
 *                                 HR/General:  positive wording, clear sentences, first-person specifics; negative wording subtracts.
 *   filler penalty               up to filler_penalty_max points when many filler words (um, basically, like, stuff...) are used.
 *   very short answers           answers under very_short_words words can never score above short_answer_cap.
 * The weights and thresholds live in the interview_settings table and are editable by an administrator.
 */
const DEFAULTS = {
  weight_keywords: 50, weight_length: 20, weight_structure: 30,
  keyword_full_ratio: 0.7,
  very_short_words: 6, min_words: 20, ideal_min_words: 35, ideal_max_words: 200,
  filler_penalty_max: 10, short_answer_cap: 15,
  pass_mark: 60, strong_mark: 80,
  minutes_per_question: 3
};
/** key -> [label, min, max, integer?, help] used for validation and for the admin form. */
const SETTING_META = {
  weight_keywords: ['Keyword coverage weight', 0, 100, true, 'Points for covering the expected keywords.'],
  weight_length: ['Answer length weight', 0, 100, true, 'Points for an answer of adequate length.'],
  weight_structure: ['Answer structure weight', 0, 100, true, 'Points for STAR cues (behavioural), explanation and examples (technical) or clarity and positivity (HR / general).'],
  keyword_full_ratio: ['Keyword share for full marks', 0.3, 1, false, 'Share of the expected keywords (0.3 to 1) that earns the full keyword points.'],
  very_short_words: ['Very short answer (words)', 1, 30, true, 'Answers with fewer words than this are capped.'],
  min_words: ['Minimum adequate length (words)', 5, 200, true, 'Length score reaches 50% here.'],
  ideal_min_words: ['Ideal length starts at (words)', 10, 400, true, 'Length score reaches 100% here.'],
  ideal_max_words: ['Ideal length ends at (words)', 30, 1000, true, 'Longer answers slowly lose length points.'],
  filler_penalty_max: ['Maximum filler penalty (points)', 0, 30, true, 'Most points deducted for filler words.'],
  short_answer_cap: ['Score cap for very short answers', 0, 50, true, 'Highest score a very short answer can receive.'],
  pass_mark: ['Good-answer mark', 10, 95, true, 'Scores at or above this are counted as good.'],
  strong_mark: ['Strong-answer mark', 20, 100, true, 'Scores at or above this are counted as strong.'],
  minutes_per_question: ['Minutes allowed per question', 1, 15, true, 'The total interview time limit is this value times the number of questions.']
};
const STOP = new Set(['a', 'an', 'the', 'of', 'and', 'or', 'to', 'in', 'on', 'is', 'are']);
const FILLERS = ['um', 'uh', 'umm', 'uhh', 'hmm', 'basically', 'actually', 'literally', 'stuff', 'things', 'whatever', 'like', 'maybe', 'probably', 'somehow', 'sort of', 'kind of', 'you know', 'i guess', 'i think', 'etcetera', 'and so on'];
const tokenize = (text) => String(text || '').toLowerCase().replace(/[\u2019']/g, '').match(/[a-z0-9+#]+/g) || [];
function stem(w) {
  if (w.length <= 3) return w;
  let s = w;
  if (s.length > 4 && s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
  else if (s.endsWith('sses')) s = s.slice(0, -2);
  else if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith('es')) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  else if (s.length > 5 && s.endsWith('ly')) s = s.slice(0, -2);
  if (s.length > 4 && s.endsWith('e')) s = s.slice(0, -1);
  return s;
}
const stems = (text) => tokenize(text).map(stem);
function tokenHit(kw, tok) { return kw === tok || (kw.length >= 4 && tok.startsWith(kw) && tok.length - kw.length <= 4); }
/** a keyword is "alt1/alt2"; each alternative is a phrase whose words must all appear in the answer */
function keywordMatches(keyword, answerStems) {
  return String(keyword).split('/').some((alt) => {
    const parts = stems(alt).filter((t) => !STOP.has(t) || stems(alt).length === 1);
    if (!parts.length) return false;
    return parts.every((k) => answerStems.some((t) => tokenHit(k, t)));
  });
}
const keywordLabel = (k) => String(k).split('/')[0].trim();
const sentenceCount = (text) => (String(text).match(/[^.!?\n]+[.!?]?/g) || []).filter((s) => /[a-z0-9]/i.test(s)).length;
const has = (re, text) => re.test(text);
function countDistinct(patterns, text) { return patterns.filter((p) => p.test(text)).length; }
const CONNECT = [/\bbecause\b/, /\bso that\b/, /\btherefore\b|\bhence\b|\bthus\b/, /\bwhich means\b|\bthis means\b|\bmeans\b/, /\ballows?\b|\benables?\b|\bhelps?\b|\bensures?\b/, /\bused to\b|\bused for\b|\bin order to\b/, /\bwhile\b|\bwhereas\b|\bunlike\b|\bhowever\b/, /\bwhen\b|\bif\b|\bonce\b|\bthen\b/, /\bis a\b|\bis the\b|\brefers to\b|\bdefines?\b|\bstores?\b|\bcreates?\b/, /\binstead\b|\bby using\b|\busing\b/];
const EXAMPLE = /\b(for example|for instance|e\.g|such as|consider|suppose|imagine|in my project|in my last|i used|i built|i have worked|my project)\b|\d|[(){}=<>_]/;
const ENUM = /\b(first|firstly|second|secondly|third|finally|next|also|additionally|another)\b|(^|\n)\s*(\d+[.)]|[-*\u2022])/;
const POSITIVE = [/\b(enjoy|enjoys|love|passion\w*|excited|motivated|interested|curious)\b/, /\b(learn\w*|grow\w*|improv\w*|develop\w*)\b/, /\b(team\w*|collaborat\w*|together|support\w*)\b/, /\b(contribut\w*|value|goals?|achiev\w*|deliver\w*|results?)\b/, /\b(strengths?|skills?|experience|ability|dedicated|committed|responsib\w*)\b/, /\b(opportunit\w*|challeng\w*|positive|honest\w*|reliable|respect\w*)\b/];
const NEGATIVE = [/\b(hate|hated|boring|stupid|worst|useless|lazy|idiot\w*|sucks?)\b/, /\bcan'?t stand\b|\bcannot stand\b/, /\b(my|the) (boss|manager|colleagues?|team) (was|were|is|are) (bad|terrible|horrible|incompetent|stupid)\b/, /\bi (don'?t|do not) (care|know|want to work)\b/];
const STAR = {
  situation: /\b(situation|when i|while i|once|at my|in my (previous|last|college|internship|project)|during|project|client|deadline|challenge|team)\b/,
  task: /\b(task|responsib\w*|goal|objective|my role|needed to|had to|was asked|assigned|expected)\b/,
  action: /\b(i (decided|created|built|led|organi[sz]ed|implemented|spoke|talked|worked|planned|analy[sz]ed|developed|took|started|set up|proposed|asked|coordinated|helped|listened|prioriti[sz]ed|broke|discussed|explained|wrote)|action|steps?|approach(ed)?)\b/,
  result: /\b(result|outcome|achieved|as a result|resulted|improved|reduced|increased|delivered|learn(ed|t)?|lesson|successful(ly)?|on time|saved)\b|\d+\s*%/
};
const STAR_LABEL = { situation: 'Situation', task: 'Task', action: 'Action', result: 'Result' };
/** structure score 0..1 plus the cues that were found / missing */
function structureScore(text, category, words) {
  const t = String(text || '').toLowerCase();
  const sentences = sentenceCount(text);
  const firstPerson = (t.match(/\b(i|my|me|i'm|i've|i'd)\b/g) || []).length;
  const found = []; const missing = [];
  let score = 0;
  if (category === 'Behavioural') {
    Object.keys(STAR).forEach((k) => { if (STAR[k].test(t)) found.push(STAR_LABEL[k]); else missing.push(STAR_LABEL[k]); });
    score = (found.length / 4) * 0.85 + (firstPerson >= 2 ? 0.15 : firstPerson === 1 ? 0.07 : 0);
  } else if (category === 'Technical') {
    const conn = countDistinct(CONNECT, t);
    const explain = Math.min(1, conn / 3);
    const example = has(EXAMPLE, t) ? 1 : 0;
    const organised = (sentences >= 2 ? 0.5 : 0) + (has(ENUM, t) || (t.match(/,/g) || []).length >= 3 ? 0.5 : 0);
    if (explain >= 0.67) found.push('Explanation'); else missing.push('Explanation (why / how, e.g. because, so that)');
    if (example) found.push('Example or detail'); else missing.push('Example or concrete detail');
    if (organised >= 0.5) found.push('Organised answer'); else missing.push('Organised, multi-sentence answer');
    score = explain * 0.4 + example * 0.3 + organised * 0.3;
  } else {
    const pos = Math.min(1, countDistinct(POSITIVE, t) / 3);
    const avg = sentences ? words / sentences : 0;
    const clarity = sentences >= 2 && avg >= 6 && avg <= 32 ? 1 : sentences >= 1 && avg >= 4 && avg <= 40 ? 0.5 : 0;
    const specifics = (firstPerson ? 0.5 : 0) + (has(EXAMPLE, t) ? 0.5 : 0);
    const neg = Math.min(2, countDistinct(NEGATIVE, t));
    if (pos >= 0.67) found.push('Positive wording'); else missing.push('Positive, confident wording');
    if (clarity >= 1) found.push('Clear sentences'); else missing.push('Clear, complete sentences');
    if (specifics >= 0.5) found.push('Personal example'); else missing.push('Personal example or specifics');
    if (neg) missing.push('Avoid negative wording');
    score = pos * 0.4 + clarity * 0.35 + specifics * 0.25 - neg * 0.25;
  }
  return { score: Math.max(0, Math.min(1, score)), found, missing };
}
function lengthScore(words, uniqueRatio, s) {
  let v;
  if (words < s.very_short_words) v = 0;
  else if (words < s.min_words) v = 0.5 * ((words - s.very_short_words) / Math.max(1, s.min_words - s.very_short_words));
  else if (words < s.ideal_min_words) v = 0.5 + 0.5 * ((words - s.min_words) / Math.max(1, s.ideal_min_words - s.min_words));
  else if (words <= s.ideal_max_words) v = 1;
  else v = Math.max(0.6, 1 - 0.4 * ((words - s.ideal_max_words) / s.ideal_max_words));
  if (words >= 15 && uniqueRatio < 0.35) v *= 0.4; // padding by repeating the same words
  return v;
}
function fillerRatio(text, words) {
  if (!words) return 0;
  const t = ` ${tokenize(text).join(' ')} `;
  let n = 0;
  FILLERS.forEach((f) => { const m = t.match(new RegExp(` ${f} `, 'g')); if (m) n += m.length; });
  return n / words;
}
const round1 = (n) => Math.round(n * 10) / 10;
/**
 * @param {string} answer       the candidate's answer
 * @param {{keywords:string[], category:string}} q   expected keywords and the question category
 * @param {object} settings     merged settings (see DEFAULTS)
 */
function evaluateAnswer(answer, q, settings = DEFAULTS) {
  const s = { ...DEFAULTS, ...settings };
  const text = String(answer || '');
  const toks = tokenize(text);
  const words = toks.length;
  const uniqueRatio = words ? new Set(toks).size / words : 1;
  const answerStems = toks.map(stem);
  const keywords = (q.keywords || []).filter(Boolean);
  const matched = []; const missing = [];
  keywords.forEach((k) => { (keywordMatches(k, answerStems) ? matched : missing).push(keywordLabel(k)); });
  const ratio = keywords.length ? matched.length / keywords.length : 1;
  const kw = Math.min(1, ratio / s.keyword_full_ratio);
  const len = lengthScore(words, uniqueRatio, s);
  let st = structureScore(text, q.category, words);
  if (words >= 15 && uniqueRatio < 0.35) st = { ...st, score: st.score * 0.5 };
  if (words < s.very_short_words) st = { ...st, score: 0 };
  const fr = fillerRatio(text, words);
  const penalty = words >= s.very_short_words ? Math.min(s.filler_penalty_max, Math.round(fr * 100 * 0.6)) : 0;
  const parts = {
    keywords: { points: round1(s.weight_keywords * kw), max: s.weight_keywords },
    length: { points: round1(s.weight_length * len), max: s.weight_length },
    structure: { points: round1(s.weight_structure * st.score), max: s.weight_structure }
  };
  let total = parts.keywords.points + parts.length.points + parts.structure.points - penalty;
  if (words < s.very_short_words) total = Math.min(total, s.short_answer_cap);
  const score = Math.max(0, Math.min(100, Math.round(total)));
  const tips = [];
  if (words < s.very_short_words) tips.push('Your answer is too short to evaluate. Write full sentences that explain your point.');
  else if (words < s.min_words) tips.push(`Add more detail: aim for at least ${s.ideal_min_words} words.`);
  else if (words > s.ideal_max_words) tips.push(`Tighten the answer: more than ${s.ideal_max_words} words loses clarity.`);
  if (missing.length && ratio < s.keyword_full_ratio) tips.push(`Cover more of the key points, for example: ${missing.slice(0, 3).join(', ')}.`);
  if (q.category === 'Behavioural' && st.missing.length) tips.push(`Use the STAR method. Add: ${st.missing.join(', ')}.`);
  else if (st.missing.length && words >= s.very_short_words) tips.push(`Improve the structure: ${st.missing.slice(0, 2).join('; ')}.`);
  if (penalty > 0) tips.push('Reduce filler words (like, basically, stuff, maybe) and be specific.');
  if (words >= 15 && uniqueRatio < 0.35) tips.push('The answer repeats the same words. Say something new in each sentence.');
  const rating = score >= s.strong_mark ? 'Strong' : score >= s.pass_mark ? 'Good' : score >= s.pass_mark * 0.6 ? 'Fair' : 'Needs work';
  return {
    score, rating, wordCount: words, parts, penalty, matched, missing,
    keywordRatio: Math.round(ratio * 100) / 100, structure: { found: st.found, missing: st.missing }, tips
  };
}
/** Builds the final summary of a finished interview from its answer rows ({category, question, score, feedback, answered, missing}). */
function summarise(rows, settings, timeUsedSec, timeLimitSec) {
  const s = { ...DEFAULTS, ...settings };
  const n = rows.length;
  const total = rows.reduce((a, r) => a + (r.answered ? r.score : 0), 0);
  const overall = n ? Math.round(total / n) : 0;
  const byCat = {};
  rows.forEach((r) => { const c = (byCat[r.category] = byCat[r.category] || { category: r.category, questions: 0, answered: 0, total: 0 }); c.questions += 1; c.total += r.answered ? r.score : 0; if (r.answered) c.answered += 1; });
  const categories = Object.values(byCat).map((c) => ({ category: c.category, questions: c.questions, answered: c.answered, score: Math.round(c.total / c.questions) }));
  const answered = rows.filter((r) => r.answered);
  const strengths = []; const improvements = [];
  categories.filter((c) => c.score >= s.pass_mark).forEach((c) => strengths.push(`${c.category} questions: average ${c.score}%.`));
  answered.filter((r) => r.score >= s.strong_mark).slice(0, 3).forEach((r) => strengths.push(`Strong answer: "${r.question.slice(0, 70)}${r.question.length > 70 ? '...' : ''}" (${r.score}%).`));
  categories.filter((c) => c.score < s.pass_mark).forEach((c) => improvements.push(`Practise ${c.category} questions (average ${c.score}%).`));
  const miss = {};
  answered.forEach((r) => (r.missing || []).forEach((k) => { miss[k] = (miss[k] || 0) + 1; }));
  const topMissing = Object.entries(miss).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map((x) => x[0]);
  if (topMissing.length) improvements.push(`Key points often missed: ${topMissing.join(', ')}.`);
  const skipped = n - answered.length;
  if (skipped) improvements.push(`${skipped} question${skipped === 1 ? ' was' : 's were'} not answered. Unanswered questions score 0.`);
  const weak = answered.filter((r) => r.score < s.pass_mark).length;
  if (weak) improvements.push(`${weak} answer${weak === 1 ? ' needs' : 's need'} more depth. Read the model answers and retry similar questions in the Q&A bank.`);
  if (!strengths.length) strengths.push('You completed the interview. Keep practising to build up strengths.');
  if (!improvements.length) improvements.push('Keep practising with higher experience levels to stay sharp.');
  const rating = overall >= s.strong_mark ? 'Strong' : overall >= s.pass_mark ? 'Good' : overall >= s.pass_mark * 0.6 ? 'Fair' : 'Needs work';
  return { overall, rating, categories, strengths, improvements, answered: answered.length, total: n, timeUsedSec, timeLimitSec };
}
module.exports = { DEFAULTS, SETTING_META, evaluateAnswer, summarise, tokenize, stem, keywordMatches, structureScore };
