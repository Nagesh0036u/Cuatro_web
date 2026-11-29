'use strict';
/** Database access for interview preparation: schema, seeding, settings, question queries, mock interview sessions. */
const crypto = require('crypto');
const db = require('../../db');
const { HttpError, Validator, likeEscape } = require('../../util');
const scoring = require('./scoring');
const O = require('./options');
const GRACE_MS = 3000; // network latency allowance when checking the interview time limit
// ------------------------------------------------------------------------------------------------ schema
function addMissing(conn, table, cols) {
  const have = new Set(conn.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  Object.entries(cols).forEach(([n, t]) => { if (!have.has(n)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${n} ${t}`); });
}
function migrate(conn) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS interview_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL,
      experience_level TEXT NOT NULL,
      category TEXT NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '[]',
      difficulty TEXT NOT NULL DEFAULT 'Medium',
      tags TEXT NOT NULL DEFAULT '[]',
      is_published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_iq_role_question ON interview_questions (role, question COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS ix_iq_filter ON interview_questions (is_published, role, category, experience_level);
    CREATE TABLE IF NOT EXISTS interview_bookmarks (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES interview_questions(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, question_id)
    );
    CREATE TABLE IF NOT EXISTS interview_progress (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES interview_questions(id) ON DELETE CASCADE,
      completed_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, question_id)
    );
    CREATE TABLE IF NOT EXISTS interview_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS mock_interview_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      experience_level TEXT NOT NULL,
      category TEXT NOT NULL,
      num_questions INTEGER NOT NULL,
      seed INTEGER NOT NULL,
      time_limit_sec INTEGER NOT NULL,
      deadline_ms INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','finished','expired')),
      overall_score INTEGER,
      results TEXT,
      time_used_sec INTEGER,
      notes TEXT,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_mis_user ON mock_interview_sessions (user_id, id DESC);
    CREATE TABLE IF NOT EXISTS mock_interview_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES mock_interview_sessions(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      question_id INTEGER REFERENCES interview_questions(id) ON DELETE SET NULL,
      category TEXT NOT NULL,
      question TEXT NOT NULL,
      model_answer TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '[]',
      answer_text TEXT,
      score INTEGER NOT NULL DEFAULT 0,
      feedback TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','answered')),
      answered_at TEXT,
      UNIQUE (session_id, position)
    );
  `);
  addMissing(conn, 'mock_interview_sessions', { notes: 'TEXT' });
  seed(conn);
}
/** Seeds the question bank once: only when the table is empty and the bank has never been seeded before. */
function seed(conn) {
  const count = conn.prepare('SELECT COUNT(*) AS n FROM interview_questions').get().n;
  const flagged = conn.prepare("SELECT 1 AS x FROM interview_settings WHERE key = '_seeded'").get();
  if (count > 0 || flagged) return;
  const rows = require('./bank').build();
  const ins = conn.prepare('INSERT OR IGNORE INTO interview_questions (role, experience_level, category, question, answer, keywords, difficulty, tags) VALUES (?,?,?,?,?,?,?,?)');
  conn.exec('BEGIN');
  try {
    rows.forEach((r) => ins.run(r.role, r.experience_level, r.category, r.question, r.answer, JSON.stringify(r.keywords), r.difficulty, JSON.stringify(r.tags)));
    conn.prepare("INSERT OR REPLACE INTO interview_settings (key, value) VALUES ('_seeded', ?)").run(String(rows.length));
    conn.exec('COMMIT');
  } catch (e) { try { conn.exec('ROLLBACK'); } catch (_) { /* ignore */ } throw e; }
}
// ------------------------------------------------------------------------------------------------ settings
function getSettings() {
  const out = { ...scoring.DEFAULTS };
  db.all("SELECT key, value FROM interview_settings WHERE key NOT LIKE '\\_%' ESCAPE '\\'").forEach((r) => {
    if (r.key in out) { const n = Number(r.value); if (Number.isFinite(n)) out[r.key] = n; }
  });
  return out;
}
/** Validates a settings body. Weights must sum to 100 and the length thresholds must be in increasing order. */
function validateSettings(body) {
  const v = new Validator(body);
  Object.entries(scoring.SETTING_META).forEach(([k, [label, min, max, integer]]) => {
    if (integer) v.int(k, label, { min, max, required: true }); else v.num(k, label, { min, max, required: true });
  });
  const x = v.values; const extra = {};
  if (!v.errors.weight_keywords && !v.errors.weight_length && !v.errors.weight_structure
    && x.weight_keywords + x.weight_length + x.weight_structure !== 100) {
    extra.weight_keywords = `The three weights must add up to 100 (currently ${x.weight_keywords + x.weight_length + x.weight_structure}).`;
  }
  if (!v.errors.very_short_words && !v.errors.min_words && x.very_short_words >= x.min_words) extra.min_words = 'Must be larger than the very short answer limit.';
  if (!v.errors.min_words && !v.errors.ideal_min_words && x.min_words > x.ideal_min_words) extra.ideal_min_words = 'Must be at least the minimum adequate length.';
  if (!v.errors.ideal_min_words && !v.errors.ideal_max_words && x.ideal_min_words > x.ideal_max_words) extra.ideal_max_words = 'Must be at least the ideal length start.';
  if (!v.errors.pass_mark && !v.errors.strong_mark && x.pass_mark >= x.strong_mark) extra.strong_mark = 'Must be higher than the good-answer mark.';
  return v.done(extra);
}
function saveSettings(values) {
  db.transaction(() => {
    Object.keys(scoring.SETTING_META).forEach((k) => {
      db.run("INSERT INTO interview_settings (key, value, updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", k, String(values[k]));
    });
  });
}
function resetSettings() { db.run("DELETE FROM interview_settings WHERE key NOT LIKE '\\_%' ESCAPE '\\'"); }
// ------------------------------------------------------------------------------------------------ questions
const parseJson = (s, d = []) => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : d; } catch (_) { return d; } };
function shape(r, userState) {
  return {
    id: r.id, role: r.role, experience_level: r.experience_level, category: r.category, question: r.question, answer: r.answer,
    keywords: parseJson(r.keywords), difficulty: r.difficulty, tags: parseJson(r.tags), is_published: !!r.is_published,
    created_at: r.created_at, updated_at: r.updated_at,
    ...(userState ? { bookmarked: !!r.bookmarked, completed: !!r.completed } : {})
  };
}
const LEVEL_ORDER = "CASE q.experience_level WHEN 'Fresher' THEN 1 WHEN 'Junior' THEN 2 WHEN 'Mid-level' THEN 3 ELSE 4 END";
/** Builds the WHERE clause for question lists. opts: q, role, level, category, difficulty, includeGeneral, status, published (1|0|undefined), userId */
function filterSql(opts) {
  const where = []; const params = [];
  if (opts.published !== undefined) { where.push('q.is_published = ?'); params.push(opts.published); }
  if (opts.role) {
    if (opts.includeGeneral && opts.role !== O.ALL_ROLES) { where.push('q.role IN (?, ?)'); params.push(opts.role, O.ALL_ROLES); } else { where.push('q.role = ?'); params.push(opts.role); }
  }
  if (opts.level) { where.push('q.experience_level = ?'); params.push(opts.level); }
  if (opts.category) { where.push('q.category = ?'); params.push(opts.category); }
  if (opts.difficulty) { where.push('q.difficulty = ?'); params.push(opts.difficulty); }
  String(opts.q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6).forEach((w) => {
    const like = `%${likeEscape(w)}%`;
    where.push("(lower(q.question) LIKE ? ESCAPE '\\' OR lower(q.answer) LIKE ? ESCAPE '\\' OR lower(q.keywords) LIKE ? ESCAPE '\\' OR lower(q.tags) LIKE ? ESCAPE '\\' OR lower(q.role) LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like, like);
  });
  if (opts.status === 'bookmarked') { where.push('EXISTS (SELECT 1 FROM interview_bookmarks b WHERE b.question_id = q.id AND b.user_id = ?)'); params.push(opts.userId); }
  if (opts.status === 'completed') { where.push('EXISTS (SELECT 1 FROM interview_progress p WHERE p.question_id = q.id AND p.user_id = ?)'); params.push(opts.userId); }
  if (opts.status === 'todo') { where.push('NOT EXISTS (SELECT 1 FROM interview_progress p WHERE p.question_id = q.id AND p.user_id = ?)'); params.push(opts.userId); }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}
function listQuestions(opts) {
  const f = filterSql(opts);
  const page = Math.max(1, opts.page || 1); const size = Math.min(50, Math.max(1, opts.pageSize || 10));
  const total = db.get(`SELECT COUNT(*) AS n FROM interview_questions q ${f.sql}`, ...f.params).n;
  const userSel = opts.userId
    ? ', EXISTS (SELECT 1 FROM interview_bookmarks b WHERE b.question_id = q.id AND b.user_id = ?) AS bookmarked, EXISTS (SELECT 1 FROM interview_progress p WHERE p.question_id = q.id AND p.user_id = ?) AS completed' : '';
  const userParams = opts.userId ? [opts.userId, opts.userId] : [];
  const order = opts.order === 'newest' ? 'q.id DESC' : `(q.role = 'All roles'), q.role, ${LEVEL_ORDER}, q.id`;
  const rows = db.all(`SELECT q.*${userSel} FROM interview_questions q ${f.sql} ORDER BY ${order} LIMIT ? OFFSET ?`, ...userParams, ...f.params, size, (page - 1) * size);
  return { questions: rows.map((r) => shape(r, !!opts.userId)), total, page, pageSize: size, pages: Math.max(1, Math.ceil(total / size)) };
}
function getQuestion(id, { userId, publishedOnly = true } = {}) {
  const userSel = userId ? ', EXISTS (SELECT 1 FROM interview_bookmarks b WHERE b.question_id = q.id AND b.user_id = ?) AS bookmarked, EXISTS (SELECT 1 FROM interview_progress p WHERE p.question_id = q.id AND p.user_id = ?) AS completed' : '';
  const r = db.get(`SELECT q.*${userSel} FROM interview_questions q WHERE q.id = ? ${publishedOnly ? 'AND q.is_published = 1' : ''}`, ...(userId ? [userId, userId] : []), id);
  return r ? shape(r, !!userId) : null;
}
/** Related questions: same role and category, or shared tags. Ranked by relevance, no AI. */
function related(q, limit = 5) {
  const rows = db.all(
    `SELECT * FROM (
       SELECT x.*, (CASE WHEN x.role = ? AND x.category = ? THEN 2 ELSE 0 END)
         + (SELECT COUNT(*) FROM json_each(x.tags) t WHERE t.value IN (SELECT value FROM json_each(?))) * 3
         + (CASE WHEN x.experience_level = ? THEN 1 ELSE 0 END) AS rel
       FROM interview_questions x WHERE x.id <> ? AND x.is_published = 1
     ) WHERE rel >= 2 ORDER BY rel DESC, id LIMIT ?`,
    q.role, q.category, JSON.stringify(q.tags || []), q.experience_level, q.id, limit
  );
  return rows.map((r) => shape(r, false));
}
function counts() {
  const base = "FROM interview_questions WHERE is_published = 1";
  return {
    total: db.get(`SELECT COUNT(*) AS n ${base}`).n,
    byRole: Object.fromEntries(db.all(`SELECT role, COUNT(*) AS n ${base} GROUP BY role`).map((r) => [r.role, r.n])),
    byCategory: Object.fromEntries(db.all(`SELECT category, COUNT(*) AS n ${base} GROUP BY category`).map((r) => [r.category, r.n])),
    byLevel: Object.fromEntries(db.all(`SELECT experience_level, COUNT(*) AS n ${base} GROUP BY experience_level`).map((r) => [r.experience_level, r.n]))
  };
}
/** Validates an admin question body. Returns clean values; throws 422 with per-field messages. */
function validateQuestion(body, ignoreId) {
  const v = new Validator(body);
  v.oneOf('role', 'Role', [O.ALL_ROLES, ...O.ROLES]).oneOf('experience_level', 'Experience level', O.LEVEL_VALUES)
    .oneOf('category', 'Category', O.CATEGORIES).oneOf('difficulty', 'Difficulty', O.DIFFICULTIES)
    .str('question', 'Question', { min: 10, max: 500 }).str('answer', 'Model answer', { min: 20, max: 3000 }).bool('is_published');
  const extra = {};
  const list = (name, label, max, minCount, maxCount, itemMax) => {
    let raw = body && body[name] !== undefined && body[name] !== null ? body[name] : [];
    if (typeof raw === 'string') raw = raw.split(/[\n,|]/);
    if (!Array.isArray(raw)) { extra[name] = `${label} must be a list.`; return []; }
    const seen = new Set(); const out = [];
    raw.forEach((x) => {
      const t = String(x === null || x === undefined ? '' : x).replace(/\|/g, ' ').trim();
      if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
    });
    if (out.length < minCount) extra[name] = `Add at least ${minCount} ${label.toLowerCase()}.`;
    else if (out.length > maxCount) extra[name] = `Use at most ${maxCount} ${label.toLowerCase()}.`;
    else if (out.some((t) => t.length > itemMax)) extra[name] = `Each item must be at most ${itemMax} characters.`;
    return out;
  };
  const keywords = list('keywords', 'Keywords', 0, 3, 12, 60);
  const tags = list('tags', 'Tags', 0, 0, 8, 30).map((t) => t.toLowerCase());
  if (!v.errors.role && !v.errors.question) {
    const dup = db.get('SELECT id FROM interview_questions WHERE role = ? AND question = ? COLLATE NOCASE AND id <> ?', v.values.role, v.values.question, ignoreId || 0);
    if (dup) extra.question = 'This question already exists for the selected role.';
  }
  const vals = v.done(extra);
  return { ...vals, keywords, tags };
}
// ------------------------------------------------------------------------------------------------ mock interview
function mulberry32(a) {
  let t = a >>> 0;
  return () => { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
}
function shuffle(list, rnd) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/**
 * Picks `n` distinct published questions. Deterministic for a given seed.
 * Tiers (best first): role + level, role (other level), All roles + level, All roles (other level).
 * For a single category the pool is that category; if it is too small the pool is widened to other categories.
 * "Mixed" takes about 50% technical, 20% HR, 20% behavioural, 10% general.
 */
function pickQuestions({ role, level, category, n, seed }) {
  const rnd = mulberry32(seed);
  const all = db.all('SELECT * FROM interview_questions WHERE is_published = 1 AND (role = ? OR role = ?)', role, O.ALL_ROLES).map((r) => shape(r, false));
  const tier = (q) => (q.role === role ? 0 : 2) + (q.experience_level === level ? 0 : 1);
  const ordered = (list) => {
    const byTier = [[], [], [], []];
    list.forEach((q) => byTier[tier(q)].push(q));
    return byTier.flatMap((t) => shuffle(t.sort((a, b) => a.id - b.id), rnd));
  };
  const chosen = []; const used = new Set(); const notes = [];
  const take = (list, count) => { for (const q of list) { if (count <= 0) break; if (!used.has(q.id)) { used.add(q.id); chosen.push(q); count -= 1; } } return count; };
  if (category === 'Mixed') {
    const quota = { Technical: Math.ceil(n * 0.5), HR: Math.round(n * 0.2), Behavioural: Math.round(n * 0.2) };
    quota.General = Math.max(0, n - quota.Technical - quota.HR - quota.Behavioural);
    O.CATEGORIES.forEach((c) => take(ordered(all.filter((q) => q.category === c)), quota[c]));
    if (chosen.length < n) take(ordered(all), n - chosen.length);
  } else {
    const left = take(ordered(all.filter((q) => q.category === category)), n);
    if (left > 0) { take(ordered(all), left); notes.push(`Only ${n - left} ${category} questions are available for this role, so other question types were added.`); }
  }
  if (role !== O.ALL_ROLES && chosen.some((q) => q.role === O.ALL_ROLES)) notes.push('General (All roles) questions were added because this role has too few questions for the chosen level and category.');
  // interleave nothing: keep the pick order but group by category so the interview feels coherent
  const catOrder = O.CATEGORIES;
  const final = category === 'Mixed' ? chosen.slice().sort((a, b) => catOrder.indexOf(a.category) - catOrder.indexOf(b.category)) : chosen;
  return { questions: final, notes };
}
const nowMs = () => Date.now();
const secondsLeft = (s) => Math.max(0, Math.ceil((s.deadline_ms - nowMs()) / 1000));
function answerRows(sessionId) { return db.all('SELECT * FROM mock_interview_answers WHERE session_id = ? ORDER BY position', sessionId); }
function finalise(session, status) {
  const rows = answerRows(session.id).map((r) => {
    const fb = r.feedback ? JSON.parse(r.feedback) : null;
    return { category: r.category, question: r.question, score: r.score, answered: r.status === 'answered', missing: fb ? fb.missing : [] };
  });
  const settings = getSettings();
  const finishedAt = Math.min(nowMs(), session.deadline_ms);
  const used = Math.max(0, Math.min(session.time_limit_sec, Math.round((finishedAt - (session.deadline_ms - session.time_limit_sec * 1000)) / 1000)));
  const timeUsed = status === 'expired' ? session.time_limit_sec : used;
  const summary = scoring.summarise(rows, settings, timeUsed, session.time_limit_sec);
  db.run("UPDATE mock_interview_sessions SET status = ?, overall_score = ?, results = ?, time_used_sec = ?, finished_at = datetime('now') WHERE id = ? AND status = 'in_progress'",
    status, summary.overall, JSON.stringify(summary), timeUsed, session.id);
  return summary;
}
/** Loads a session owned by the user (404 otherwise) and settles it as expired when the time limit has passed. */
function loadSession(id, userId) {
  let s = db.get('SELECT * FROM mock_interview_sessions WHERE id = ? AND user_id = ?', id, userId);
  if (!s) throw new HttpError(404, 'Interview not found.');
  if (s.status === 'in_progress' && nowMs() > s.deadline_ms + GRACE_MS) {
    finalise(s, 'expired');
    s = db.get('SELECT * FROM mock_interview_sessions WHERE id = ? AND user_id = ?', id, userId);
  }
  return s;
}
function feedbackFor(r, reveal) {
  const fb = r.feedback ? JSON.parse(r.feedback) : null;
  if (r.status !== 'answered' && !reveal) return null;
  return {
    score: r.score, ...(fb || { rating: 'Not answered', matched: [], missing: parseJson(r.keywords).map((k) => String(k).split('/')[0].trim()), tips: [], parts: null, wordCount: 0 }),
    model_answer: r.model_answer
  };
}
function sessionView(s) {
  const reveal = s.status !== 'in_progress';
  const rows = answerRows(s.id);
  const view = {
    id: s.id, role: s.role, experience_level: s.experience_level, category: s.category, num_questions: s.num_questions,
    status: s.status, time_limit_sec: s.time_limit_sec, remaining_sec: s.status === 'in_progress' ? secondsLeft(s) : 0,
    started_at: s.started_at, finished_at: s.finished_at, overall_score: s.overall_score, time_used_sec: s.time_used_sec,
    notes: s.notes ? JSON.parse(s.notes) : [],
    answered: rows.filter((r) => r.status === 'answered').length,
    questions: rows.map((r) => ({
      position: r.position, category: r.category, question: r.question, answered: r.status === 'answered',
      answer_text: r.status === 'answered' ? r.answer_text : null, result: feedbackFor(r, reveal)
    }))
  };
  if (reveal && s.results) view.summary = JSON.parse(s.results);
  return view;
}
function startSession(userId, { role, level, category, count }) {
  const minutes = getSettings().minutes_per_question;
  const seed = crypto.randomInt(1, 2147483647);
  const picked = pickQuestions({ role, level, category, n: count, seed });
  if (!picked.questions.length) throw new HttpError(409, 'There are no published questions for this selection yet. Please try another role or category.');
  const limit = picked.questions.length * minutes * 60;
  return db.transaction(() => {
    const active = db.get("SELECT id, deadline_ms FROM mock_interview_sessions WHERE user_id = ? AND status = 'in_progress' AND deadline_ms + ? > ?", userId, GRACE_MS, nowMs());
    if (active) { const e = new HttpError(409, 'You already have an interview in progress. Finish it before starting a new one.'); e.sessionId = active.id; throw e; }
    const r = db.run('INSERT INTO mock_interview_sessions (user_id, role, experience_level, category, num_questions, seed, time_limit_sec, deadline_ms, notes) VALUES (?,?,?,?,?,?,?,?,?)',
      userId, role, level, category, picked.questions.length, seed, limit, nowMs() + limit * 1000, JSON.stringify(picked.notes));
    const id = Number(r.lastInsertRowid);
    picked.questions.forEach((q, i) => db.run('INSERT INTO mock_interview_answers (session_id, position, question_id, category, question, model_answer, keywords) VALUES (?,?,?,?,?,?,?)',
      id, i + 1, q.id, q.category, q.question, q.answer, JSON.stringify(q.keywords)));
    return id;
  });
}
/** Evaluates and stores one answer. Each question can be answered once (so the model answer shown afterwards cannot be copied). */
function submitAnswer(userId, sessionId, position, text) {
  let s = loadSession(sessionId, userId);
  if (s.status !== 'in_progress') throw new HttpError(409, s.status === 'expired' ? 'The time limit for this interview has passed.' : 'This interview is already finished.');
  const row = db.get('SELECT * FROM mock_interview_answers WHERE session_id = ? AND position = ?', sessionId, position);
  if (!row) throw new HttpError(404, 'Question not found in this interview.');
  if (row.status === 'answered') throw new HttpError(409, 'This question has already been answered.');
  const result = scoring.evaluateAnswer(text, { keywords: parseJson(row.keywords), category: row.category }, getSettings());
  db.run("UPDATE mock_interview_answers SET answer_text = ?, score = ?, feedback = ?, status = 'answered', answered_at = datetime('now') WHERE id = ? AND status = 'pending'", text, result.score, JSON.stringify(result), row.id);
  s = db.get('SELECT * FROM mock_interview_sessions WHERE id = ?', sessionId);
  return { result: { ...result, model_answer: row.model_answer }, remaining_sec: secondsLeft(s), answered: db.get("SELECT COUNT(*) AS n FROM mock_interview_answers WHERE session_id = ? AND status = 'answered'", sessionId).n };
}
function finishSession(userId, sessionId) {
  const s = loadSession(sessionId, userId);
  if (s.status === 'in_progress') finalise(s, 'finished');
  return sessionView(db.get('SELECT * FROM mock_interview_sessions WHERE id = ?', sessionId));
}
function history(userId, limit = 50) {
  return db.all(
    `SELECT s.id, s.role, s.experience_level, s.category, s.num_questions, s.status, s.overall_score, s.time_used_sec, s.time_limit_sec, s.deadline_ms, s.started_at, s.finished_at,
       (SELECT COUNT(*) FROM mock_interview_answers a WHERE a.session_id = s.id AND a.status = 'answered') AS answered
     FROM mock_interview_sessions s WHERE s.user_id = ? ORDER BY s.id DESC LIMIT ?`, userId, Math.min(100, limit)
  ).map((r) => {
    const overdue = r.status === 'in_progress' && nowMs() > r.deadline_ms + GRACE_MS;
    if (overdue) { const s = loadSession(r.id, userId); return { ...r, status: s.status, overall_score: s.overall_score, time_used_sec: s.time_used_sec, deadline_ms: undefined }; }
    return { ...r, deadline_ms: undefined };
  });
}
module.exports = {
  migrate, getSettings, validateSettings, saveSettings, resetSettings, listQuestions, getQuestion, related, counts, validateQuestion,
  pickQuestions, startSession, submitAnswer, finishSession, loadSession, sessionView, history, GRACE_MS, parseJson, shape
};
