'use strict';
const express = require('express');
const db = require('../../db');
const sec = require('../../security');
const { HttpError, Validator, wrap } = require('../../util');
const scoring = require('./scoring');
const O = require('./options');
const svc = require('./service');
const router = express.Router();
const idOf = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new HttpError(404, 'Not found.'); return n; };
const trim = (v, max = 100) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));
function oneOfOrBlank(v, list, label) {
  const s = trim(v);
  if (s && !list.includes(s)) throw new HttpError(422, `${label} is not valid.`, { [label.toLowerCase()]: `${label} is not valid.` });
  return s;
}
function listOptions(req, { admin = false } = {}) {
  const q = req.query;
  const status = trim(q.status, 20);
  if (status && !['bookmarked', 'completed', 'todo'].includes(status)) throw new HttpError(422, 'Status filter is not valid.');
  if (status && !req.user) throw new HttpError(401, 'Please sign in to use this filter.');
  const o = {
    q: trim(q.q, 80), role: oneOfOrBlank(q.role, [O.ALL_ROLES, ...O.ROLES], 'Role'), level: oneOfOrBlank(q.level, O.LEVEL_VALUES, 'Level'),
    category: oneOfOrBlank(q.category, O.CATEGORIES, 'Category'), difficulty: oneOfOrBlank(q.difficulty, O.DIFFICULTIES, 'Difficulty'),
    includeGeneral: q.include_general === '1' || q.include_general === 'true', status,
    page: Math.max(1, parseInt(q.page, 10) || 1), pageSize: Math.min(50, Math.max(1, parseInt(q.page_size, 10) || 10)),
    userId: req.user && req.user.role === 'student' ? req.user.id : null, order: q.order === 'newest' ? 'newest' : ''
  };
  if (admin) {
    const p = trim(q.published, 5);
    if (p === '1' || p === '0') o.published = Number(p);
    o.userId = null;
  } else o.published = 1;
  if (!admin && o.status && !o.userId) throw new HttpError(403, 'Only students can use this filter.');
  return o;
}
// ------------------------------------------------------------------------------------------------ public
router.get('/meta', (req, res) => {
  res.json({
    roles: [O.ALL_ROLES, ...O.ROLES], allRoles: O.ALL_ROLES, levels: O.LEVELS, categories: O.CATEGORIES, difficulties: O.DIFFICULTIES,
    mockCategories: O.MOCK_CATEGORIES, mockCounts: O.MOCK_COUNTS, counts: svc.counts(), note: O.NOTE, settings: svc.getSettings()
  });
});
router.get('/questions', wrap((req, res) => res.json(svc.listQuestions(listOptions(req)))));
router.get('/questions/:id(\\d+)', wrap((req, res) => {
  const q = svc.getQuestion(idOf(req.params.id), { userId: req.user && req.user.role === 'student' ? req.user.id : null });
  if (!q) throw new HttpError(404, 'Question not found.');
  res.json({ question: q, related: svc.related(q, 5) });
}));
router.get('/questions/:id(\\d+)/related', wrap((req, res) => {
  const q = svc.getQuestion(idOf(req.params.id));
  if (!q) throw new HttpError(404, 'Question not found.');
  res.json({ related: svc.related(q, Math.min(10, parseInt(req.query.limit, 10) || 5)) });
}));
// ------------------------------------------------------------------------------------------------ student: bookmarks and progress
const student = express.Router();
student.use(sec.requireStudent);
const published = (id) => { if (!db.get('SELECT 1 AS x FROM interview_questions WHERE id = ? AND is_published = 1', id)) throw new HttpError(404, 'Question not found.'); };
function state(userId, role) {
  const roleSql = role ? ' AND q.role = ?' : '';
  const rp = role ? [role] : [];
  const total = db.get(`SELECT COUNT(*) AS n FROM interview_questions q WHERE q.is_published = 1${roleSql}`, ...rp).n;
  const completed = db.get(`SELECT COUNT(*) AS n FROM interview_progress p JOIN interview_questions q ON q.id = p.question_id WHERE p.user_id = ? AND q.is_published = 1${roleSql}`, userId, ...rp).n;
  return {
    bookmarks: db.all('SELECT question_id FROM interview_bookmarks WHERE user_id = ?', userId).map((r) => r.question_id),
    completed: db.all('SELECT question_id FROM interview_progress WHERE user_id = ?', userId).map((r) => r.question_id),
    progress: { completed, total, percent: total ? Math.round((completed * 1000) / total) / 10 : 0 }
  };
}
student.get('/state', wrap((req, res) => res.json(state(req.user.id, oneOfOrBlank(req.query.role, [O.ALL_ROLES, ...O.ROLES], 'Role')))));
student.post('/questions/:id(\\d+)/bookmark', wrap((req, res) => {
  const id = idOf(req.params.id); published(id);
  db.run('INSERT OR IGNORE INTO interview_bookmarks (user_id, question_id) VALUES (?,?)', req.user.id, id);
  res.json({ bookmarked: true });
}));
student.delete('/questions/:id(\\d+)/bookmark', wrap((req, res) => {
  db.run('DELETE FROM interview_bookmarks WHERE user_id = ? AND question_id = ?', req.user.id, idOf(req.params.id));
  res.json({ bookmarked: false });
}));
student.post('/questions/:id(\\d+)/complete', wrap((req, res) => {
  const id = idOf(req.params.id); published(id);
  db.run('INSERT OR IGNORE INTO interview_progress (user_id, question_id) VALUES (?,?)', req.user.id, id);
  res.json({ completed: true });
}));
student.delete('/questions/:id(\\d+)/complete', wrap((req, res) => {
  db.run('DELETE FROM interview_progress WHERE user_id = ? AND question_id = ?', req.user.id, idOf(req.params.id));
  res.json({ completed: false });
}));
router.use('/me', student);
// ------------------------------------------------------------------------------------------------ student: mock interview
const mock = express.Router();
mock.use(sec.requireStudent);
mock.get('/sessions', wrap((req, res) => res.json({ sessions: svc.history(req.user.id, parseInt(req.query.limit, 10) || 50) })));
mock.post('/sessions', sec.rateLimit('iv-start', 40, 3600), wrap((req, res) => {
  const v = new Validator(req.body);
  v.oneOf('role', 'Role', [O.ALL_ROLES, ...O.ROLES]).oneOf('level', 'Experience level', O.LEVEL_VALUES).oneOf('category', 'Interview type', O.MOCK_CATEGORIES)
    .int('count', 'Number of questions', { required: true });
  const x = v.done(O.MOCK_COUNTS.includes(v.values.count) || v.errors.count ? {} : { count: `Choose ${O.MOCK_COUNTS.join(', ')} questions.` });
  let id;
  try { id = svc.startSession(req.user.id, x); } catch (e) {
    if (e.sessionId) return res.status(409).json({ error: e.message, sessionId: e.sessionId });
    throw e;
  }
  res.status(201).json({ interview: svc.sessionView(svc.loadSession(id, req.user.id)) });
}));
mock.get('/sessions/:id(\\d+)', wrap((req, res) => res.json({ interview: svc.sessionView(svc.loadSession(idOf(req.params.id), req.user.id)) })));
mock.put('/sessions/:id(\\d+)/answers/:pos(\\d+)', sec.rateLimit('iv-answer', 600, 3600), wrap((req, res) => {
  const v = new Validator(req.body).str('answer', 'Answer', { min: 1, max: 5000 }).done();
  res.json(svc.submitAnswer(req.user.id, idOf(req.params.id), idOf(req.params.pos), v.answer));
}));
mock.post('/sessions/:id(\\d+)/finish', wrap((req, res) => res.json({ interview: svc.finishSession(req.user.id, idOf(req.params.id)) })));
router.use('/mock', mock);
// ------------------------------------------------------------------------------------------------ admin
const admin = express.Router();
admin.use(sec.requireAdmin);
admin.get('/questions', wrap((req, res) => res.json({ ...svc.listQuestions(listOptions(req, { admin: true })), counts: adminCounts() })));
function adminCounts() {
  const r = db.get('SELECT COUNT(*) AS total, COALESCE(SUM(is_published),0) AS published FROM interview_questions');
  return { total: r.total, published: r.published, unpublished: r.total - r.published };
}
admin.get('/questions/:id(\\d+)', wrap((req, res) => {
  const q = svc.getQuestion(idOf(req.params.id), { publishedOnly: false });
  if (!q) throw new HttpError(404, 'Question not found.');
  res.json({ question: q });
}));
const prep = (body) => ({ ...body, is_published: body && body.is_published === undefined ? true : body && body.is_published });
admin.post('/questions', wrap((req, res) => {
  const v = svc.validateQuestion(prep(req.body));
  const r = db.run('INSERT INTO interview_questions (role, experience_level, category, question, answer, keywords, difficulty, tags, is_published) VALUES (?,?,?,?,?,?,?,?,?)',
    v.role, v.experience_level, v.category, v.question, v.answer, JSON.stringify(v.keywords), v.difficulty, JSON.stringify(v.tags), v.is_published ? 1 : 0);
  const id = Number(r.lastInsertRowid);
  sec.audit(req, 'interview.question.create', 'interview_question', id, { role: v.role, category: v.category });
  res.status(201).json({ question: svc.getQuestion(id, { publishedOnly: false }) });
}));
admin.put('/questions/:id(\\d+)', wrap((req, res) => {
  const id = idOf(req.params.id);
  if (!svc.getQuestion(id, { publishedOnly: false })) throw new HttpError(404, 'Question not found.');
  const v = svc.validateQuestion(prep(req.body), id);
  db.run("UPDATE interview_questions SET role=?, experience_level=?, category=?, question=?, answer=?, keywords=?, difficulty=?, tags=?, is_published=?, updated_at=datetime('now') WHERE id=?",
    v.role, v.experience_level, v.category, v.question, v.answer, JSON.stringify(v.keywords), v.difficulty, JSON.stringify(v.tags), v.is_published ? 1 : 0, id);
  sec.audit(req, 'interview.question.update', 'interview_question', id, { role: v.role, category: v.category });
  res.json({ question: svc.getQuestion(id, { publishedOnly: false }) });
}));
admin.post('/questions/:id(\\d+)/publish', wrap((req, res) => {
  const id = idOf(req.params.id);
  if (!svc.getQuestion(id, { publishedOnly: false })) throw new HttpError(404, 'Question not found.');
  const on = req.body && (req.body.published === true || req.body.published === 'true' || req.body.published === 1);
  db.run("UPDATE interview_questions SET is_published = ?, updated_at = datetime('now') WHERE id = ?", on ? 1 : 0, id);
  sec.audit(req, on ? 'interview.question.publish' : 'interview.question.unpublish', 'interview_question', id);
  res.json({ question: svc.getQuestion(id, { publishedOnly: false }) });
}));
admin.delete('/questions/:id(\\d+)', wrap((req, res) => {
  const id = idOf(req.params.id);
  const q = svc.getQuestion(id, { publishedOnly: false });
  if (!q) throw new HttpError(404, 'Question not found.');
  db.run('DELETE FROM interview_questions WHERE id = ?', id);
  sec.audit(req, 'interview.question.delete', 'interview_question', id, { role: q.role, question: q.question.slice(0, 120) });
  res.json({ ok: true });
}));
admin.get('/settings', wrap((req, res) => res.json({
  settings: svc.getSettings(), defaults: scoring.DEFAULTS,
  meta: Object.fromEntries(Object.entries(scoring.SETTING_META).map(([k, [label, min, max, integer, help]]) => [k, { label, min, max, integer, help }])),
  note: O.NOTE
})));
admin.put('/settings', wrap((req, res) => {
  svc.saveSettings(svc.validateSettings(req.body));
  sec.audit(req, 'interview.settings.update', 'interview_settings', null, svc.getSettings());
  res.json({ settings: svc.getSettings() });
}));
admin.post('/settings/reset', wrap((req, res) => {
  svc.resetSettings();
  sec.audit(req, 'interview.settings.reset', 'interview_settings', null);
  res.json({ settings: svc.getSettings() });
}));
/** Lets an administrator see how the current rules would score a sample answer. */
admin.post('/evaluate', wrap((req, res) => {
  const v = new Validator(req.body).int('question_id', 'Question', { required: true, min: 1 }).str('answer', 'Answer', { max: 5000, required: false }).done();
  const q = svc.getQuestion(v.question_id, { publishedOnly: false });
  if (!q) throw new HttpError(404, 'Question not found.');
  res.json({ result: scoring.evaluateAnswer(v.answer, q, svc.getSettings()) });
}));
router.use('/admin', admin);
module.exports = router;
