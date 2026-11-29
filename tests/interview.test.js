'use strict';
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, Client } = require('./helpers');
let ctx; let admin; let alice; let bob; let anon;
const ADMIN = { email: 'admin@test.local', password: 'AdminPass123!' };
const newClient = async () => { const c = new Client(ctx.base); await c.init(); return c; };
const mailbox = () => require('../server/mailer').outbox; // lazy: server modules must load after startServer()
async function registerStudent(name, email) {
  const c = await newClient();
  const s = await c.post('/api/auth/student/register/send-code', { email });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  const mail = mailbox()[mailbox().length - 1];
  const code = /\b(\d{6})\b/.exec(mail.text)[1];
  const v = await c.post('/api/auth/student/register/verify-code', { email, code });
  const r = await c.post('/api/auth/student/register', {
    verify_token: v.json.verifyToken, full_name: name, email, contact_number: '+91 9876543210', password: 'Student123', confirm_password: 'Student123',
    college: 'Test University', degree: "Bachelor's degree", specialisation: 'Computer Science', graduation_year: 2025, skills: 'Python, SQL', location: 'Bengaluru'
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  c.csrf = r.json.csrfToken;
  return c;
}
before(async () => {
  ctx = await startServer();
  const { createAdmin } = require('../server/bootstrap');
  await createAdmin({ ...ADMIN, name: 'Test Admin' });
  admin = await newClient();
  const r = await admin.post('/api/auth/admin/login', ADMIN);
  assert.equal(r.status, 200);
  admin.csrf = r.json.csrfToken;
  alice = await registerStudent('Alice Rao', 'alice@test.local');
  bob = await registerStudent('Bob Nair', 'bob@test.local');
  anon = await newClient();
});
after(async () => { await ctx.close(); });
const good = 'Encapsulation bundles data and methods together and hides internal state. Abstraction exposes only essential behaviour. Inheritance lets a class reuse another class, and polymorphism lets one interface have many implementations. For example, a Shape class can have Circle and Square objects that each implement draw().';
const start = (c, over = {}) => c.post('/api/interview/mock/sessions', { role: 'Software Developer', level: 'Fresher', category: 'Technical', count: 5, ...over });
async function finishAll(c) {
  const list = await c.get('/api/interview/mock/sessions');
  for (const s of list.json.sessions.filter((x) => x.status === 'in_progress')) await c.post(`/api/interview/mock/sessions/${s.id}/finish`, {});
}
describe('question bank seed', () => {
  test('has at least 220 published questions across the required roles, levels and categories', async () => {
    const m = (await anon.get('/api/interview/meta')).json;
    assert.ok(m.counts.total >= 220, `total ${m.counts.total}`);
    assert.ok(m.roles.length >= 23 && m.roles.includes('All roles'));
    assert.deepEqual(m.categories, ['Technical', 'HR', 'Behavioural', 'General']);
    assert.deepEqual(m.levels.map((l) => l.value), ['Fresher', 'Junior', 'Mid-level', 'Senior']);
    assert.match(m.note, /not AI/);
    for (const role of m.roles.filter((r) => r !== 'All roles')) {
      const r = await anon.get(`/api/interview/questions?role=${encodeURIComponent(role)}&category=Technical&page_size=50`);
      assert.ok(r.json.total >= 5, `${role} has ${r.json.total} technical questions`);
      assert.ok(new Set(r.json.questions.map((q) => q.experience_level)).size >= 3, `${role} covers several levels`);
    }
    for (const cat of ['HR', 'Behavioural', 'General']) assert.ok(m.counts.byCategory[cat] >= 10, cat);
    const generic = await anon.get('/api/interview/questions?role=All%20roles&category=HR&page_size=50');
    assert.ok(generic.json.total >= 10 && generic.json.questions.every((q) => q.role === 'All roles'));
  });
  test('every seeded question has an answer, 4 to 8 keywords, tags and a valid difficulty', async () => {
    const rows = ctx.db.all('SELECT * FROM interview_questions');
    assert.ok(rows.length >= 220);
    for (const r of rows) {
      const k = JSON.parse(r.keywords);
      assert.ok(k.length >= 4 && k.length <= 8, `${r.id} keywords ${k.length}`);
      assert.ok(r.answer.length > 40 && r.question.endsWith('?') || r.question.endsWith('.'), `${r.id}`);
      assert.ok(['Easy', 'Medium', 'Hard'].includes(r.difficulty));
      assert.ok(JSON.parse(r.tags).length >= 1);
    }
  });
  test('seeding is idempotent: migrating again does not duplicate questions', () => {
    const before1 = ctx.db.get('SELECT COUNT(*) AS n FROM interview_questions').n;
    require('../server/modules/interview/service').migrate(ctx.db.open());
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM interview_questions').n, before1);
  });
});
describe('browse, search, filter, pagination', () => {
  test('filters by role, level and category and paginates', async () => {
    const r = await anon.get('/api/interview/questions?role=Data%20Analyst&level=Fresher&category=Technical');
    assert.equal(r.status, 200);
    assert.ok(r.json.total >= 3);
    assert.ok(r.json.questions.every((q) => q.role === 'Data Analyst' && q.experience_level === 'Fresher' && q.category === 'Technical'));
    const p1 = await anon.get('/api/interview/questions?page_size=10&page=1'); const p2 = await anon.get('/api/interview/questions?page_size=10&page=2');
    assert.equal(p1.json.questions.length, 10);
    assert.equal(p1.json.pages, Math.ceil(p1.json.total / 10));
    assert.equal(p1.json.questions.filter((q) => p2.json.questions.some((x) => x.id === q.id)).length, 0);
    const last = await anon.get(`/api/interview/questions?page_size=10&page=${p1.json.pages}`);
    assert.ok(last.json.questions.length >= 1 && last.json.questions.length <= 10);
  });
  test('include_general adds "All roles" questions to a role', async () => {
    const a = await anon.get('/api/interview/questions?role=Teacher&category=HR');
    const b = await anon.get('/api/interview/questions?role=Teacher&category=HR&include_general=1&page_size=50');
    assert.equal(a.json.total, 0);
    assert.ok(b.json.total >= 10 && b.json.questions.every((q) => q.role === 'All roles'));
  });
  test('text search matches question, answer, keywords and every word must match', async () => {
    const r = await anon.get('/api/interview/questions?q=deadlock&page_size=50');
    assert.ok(r.json.total >= 1 && r.json.questions.some((q) => /deadlock/i.test(q.question)));
    const both = await anon.get('/api/interview/questions?q=deadlock%20mutual');
    assert.ok(both.json.total >= 1 && both.json.total <= r.json.total);
    const none = await anon.get('/api/interview/questions?q=zzzzqqqq');
    assert.equal(none.json.total, 0);
    const wildcard = await anon.get('/api/interview/questions?q=%25');
    assert.equal(wildcard.json.total, 0, 'percent sign is literal, not a wildcard');
  });
  test('invalid filters are rejected', async () => {
    assert.equal((await anon.get('/api/interview/questions?role=Astronaut')).status, 422);
    assert.equal((await anon.get('/api/interview/questions?category=Nope')).status, 422);
    assert.equal((await anon.get('/api/interview/questions?status=bookmarked')).status, 401);
  });
  test('unpublished questions are hidden from the public', async () => {
    const q = (await anon.get('/api/interview/questions?q=deadlock')).json.questions[0];
    await admin.post(`/api/interview/admin/questions/${q.id}/publish`, { published: false });
    assert.equal((await anon.get(`/api/interview/questions/${q.id}`)).status, 404);
    assert.ok(!(await anon.get('/api/interview/questions?q=deadlock&page_size=50')).json.questions.some((x) => x.id === q.id));
    await admin.post(`/api/interview/admin/questions/${q.id}/publish`, { published: true });
    assert.equal((await anon.get(`/api/interview/questions/${q.id}`)).status, 200);
  });
  test('related questions share role+category or tags, exclude the question itself and the unpublished', async () => {
    const q = (await anon.get('/api/interview/questions?role=Software%20Developer&category=Technical')).json.questions[0];
    const r = await anon.get(`/api/interview/questions/${q.id}/related?limit=5`);
    assert.equal(r.status, 200);
    assert.ok(r.json.related.length >= 3 && r.json.related.length <= 5);
    assert.ok(r.json.related.every((x) => x.id !== q.id && ((x.role === q.role && x.category === q.category) || x.tags.some((t) => q.tags.includes(t)))));
    const detail = await anon.get(`/api/interview/questions/${q.id}`);
    assert.ok(detail.json.related.length >= 3);
    assert.equal((await anon.get('/api/interview/questions/999999')).status, 404);
  });
});
describe('bookmarks and completion', () => {
  let qa; let qb;
  before(async () => { const l = (await anon.get('/api/interview/questions?role=Python%20Developer&page_size=5')).json.questions; qa = l[0]; qb = l[1]; });
  test('anonymous visitors and admins cannot bookmark or complete', async () => {
    assert.equal((await anon.post(`/api/interview/me/questions/${qa.id}/bookmark`, {})).status, 401);
    assert.equal((await anon.get('/api/interview/me/state')).status, 401);
    assert.equal((await admin.post(`/api/interview/me/questions/${qa.id}/complete`, {})).status, 403);
  });
  test('a student can bookmark, mark complete and see progress; duplicates are ignored', async () => {
    assert.equal((await alice.post(`/api/interview/me/questions/${qa.id}/bookmark`, {})).status, 200);
    assert.equal((await alice.post(`/api/interview/me/questions/${qa.id}/bookmark`, {})).status, 200);
    assert.equal((await alice.post(`/api/interview/me/questions/${qa.id}/complete`, {})).status, 200);
    assert.equal((await alice.post(`/api/interview/me/questions/${qa.id}/complete`, {})).status, 200);
    const s = (await alice.get('/api/interview/me/state')).json;
    assert.deepEqual(s.bookmarks, [qa.id]); assert.deepEqual(s.completed, [qa.id]);
    assert.equal(s.progress.completed, 1);
    assert.equal(s.progress.percent, Math.round(1000 / s.progress.total) / 10);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM interview_bookmarks WHERE user_id = (SELECT id FROM users WHERE email = ?)', 'alice@test.local').n, 1);
    const flagged = (await alice.get(`/api/interview/questions/${qa.id}`)).json.question;
    assert.equal(flagged.bookmarked, true); assert.equal(flagged.completed, true);
  });
  test('bookmarks and progress are per student', async () => {
    const s = (await bob.get('/api/interview/me/state')).json;
    assert.deepEqual(s.bookmarks, []); assert.deepEqual(s.completed, []); assert.equal(s.progress.percent, 0);
    assert.equal((await bob.get(`/api/interview/questions/${qa.id}`)).json.question.bookmarked, false);
    await bob.post(`/api/interview/me/questions/${qb.id}/bookmark`, {});
    assert.deepEqual((await alice.get('/api/interview/me/state')).json.bookmarks, [qa.id]);
  });
  test('list filters for bookmarked / completed / todo work', async () => {
    const b = (await alice.get('/api/interview/questions?status=bookmarked')).json;
    assert.deepEqual(b.questions.map((q) => q.id), [qa.id]);
    assert.deepEqual((await alice.get('/api/interview/questions?status=completed')).json.questions.map((q) => q.id), [qa.id]);
    const todo = (await alice.get('/api/interview/questions?role=Python%20Developer&status=todo&page_size=50')).json;
    assert.ok(todo.questions.length >= 7 && !todo.questions.some((q) => q.id === qa.id));
  });
  test('can remove a bookmark or completion; unknown or unpublished questions are rejected', async () => {
    await alice.del(`/api/interview/me/questions/${qa.id}/bookmark`); await alice.del(`/api/interview/me/questions/${qa.id}/complete`);
    const s = (await alice.get('/api/interview/me/state')).json;
    assert.deepEqual(s.bookmarks, []); assert.equal(s.progress.completed, 0);
    assert.equal((await alice.post('/api/interview/me/questions/999999/bookmark', {})).status, 404);
  });
  test('deleting a question removes its bookmarks (cascade)', async () => {
    const c = await admin.post('/api/interview/admin/questions', { role: 'Teacher', experience_level: 'Fresher', category: 'Technical', difficulty: 'Easy', question: 'Cascade test question for bookmarks?', answer: 'This answer is long enough to pass validation rules.', keywords: ['alpha', 'beta', 'gamma', 'delta'] });
    assert.equal(c.status, 201, JSON.stringify(c.json));
    const id = c.json.question.id;
    await alice.post(`/api/interview/me/questions/${id}/bookmark`, {});
    await admin.del(`/api/interview/admin/questions/${id}`);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM interview_bookmarks WHERE question_id = ?', id).n, 0);
  });
});
describe('admin question management', () => {
  const payload = (o = {}) => ({ role: 'Teacher', experience_level: 'Junior', category: 'Technical', difficulty: 'Medium', question: 'How do you assess group work fairly?', answer: 'Use a rubric that scores individual contribution and the final product, with peer feedback.', keywords: 'rubric, individual, peer feedback, contribution', tags: ['assessment'], is_published: true, ...o });
  test('requires an administrator', async () => {
    assert.equal((await anon.get('/api/interview/admin/questions')).status, 401);
    assert.equal((await alice.get('/api/interview/admin/questions')).status, 403);
    assert.equal((await alice.post('/api/interview/admin/questions', payload())).status, 403);
    assert.equal((await alice.put('/api/interview/admin/settings', {})).status, 403);
    assert.equal((await alice.del('/api/interview/admin/questions/1')).status, 403);
  });
  test('validates every field', async () => {
    const r = await admin.post('/api/interview/admin/questions', { role: 'Pilot', experience_level: 'Guru', category: 'X', difficulty: 'Insane', question: 'short', answer: 'tiny', keywords: ['a', 'b'] });
    assert.equal(r.status, 422);
    ['role', 'experience_level', 'category', 'difficulty', 'question', 'answer', 'keywords'].forEach((f) => assert.ok(r.json.fields[f], `error for ${f}`));
    assert.equal((await admin.post('/api/interview/admin/questions', payload({ keywords: Array.from({ length: 13 }, (_, i) => `k${i}`) }))).status, 422);
    assert.equal((await admin.post('/api/interview/admin/questions', payload({ question: 'x'.repeat(501) }))).status, 422);
  });
  test('create, read, update, publish toggle and delete with audit log entries', async () => {
    const c = await admin.post('/api/interview/admin/questions', payload());
    assert.equal(c.status, 201, JSON.stringify(c.json));
    const id = c.json.question.id;
    assert.deepEqual(c.json.question.keywords, ['rubric', 'individual', 'peer feedback', 'contribution']);
    assert.equal((await admin.post('/api/interview/admin/questions', payload())).status, 422, 'duplicate question for the same role');
    assert.equal((await admin.post('/api/interview/admin/questions', payload({ role: 'Civil Engineer' }))).status, 201, 'same text allowed for another role');
    const u = await admin.put(`/api/interview/admin/questions/${id}`, payload({ difficulty: 'Hard', is_published: false }));
    assert.equal(u.status, 200); assert.equal(u.json.question.difficulty, 'Hard'); assert.equal(u.json.question.is_published, false);
    assert.equal((await anon.get(`/api/interview/questions/${id}`)).status, 404);
    assert.equal((await admin.get(`/api/interview/admin/questions/${id}`)).json.question.is_published, false);
    const list = await admin.get('/api/interview/admin/questions?published=0&q=group%20work');
    assert.ok(list.json.questions.some((q) => q.id === id)); assert.ok(list.json.counts.unpublished >= 1);
    assert.equal((await admin.post(`/api/interview/admin/questions/${id}/publish`, { published: true })).json.question.is_published, true);
    assert.equal((await admin.del(`/api/interview/admin/questions/${id}`)).status, 200);
    assert.equal((await admin.get(`/api/interview/admin/questions/${id}`)).status, 404);
    assert.equal((await admin.put(`/api/interview/admin/questions/${id}`, payload())).status, 404);
    const actions = ctx.db.all("SELECT action FROM audit_logs WHERE action LIKE 'interview.%' AND entity_id = ?", String(id)).map((r) => r.action);
    ['interview.question.create', 'interview.question.update', 'interview.question.publish', 'interview.question.delete'].forEach((a) => assert.ok(actions.includes(a), a));
  });
  test('state-changing admin calls need a CSRF token', async () => {
    const r = await fetch(`${ctx.base}/api/interview/admin/questions`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: admin.cookie }, body: JSON.stringify(payload()) });
    assert.equal(r.status, 403);
  });
});
describe('rule-based scoring', () => {
  const S = () => require('../server/modules/interview/scoring');
  const q = { category: 'Technical', keywords: ['encapsulation', 'abstraction', 'inheritance', 'polymorphism', 'class', 'object'] };
  test('is deterministic', () => {
    const a = S().evaluateAnswer(good, q); const b = S().evaluateAnswer(good, q);
    assert.deepEqual(a, b);
  });
  test('a good answer scores clearly higher than poor ones', () => {
    const g = S().evaluateAnswer(good, q);
    const poor = S().evaluateAnswer('I do not know really', q);
    const filler = S().evaluateAnswer('um basically it is like stuff and things you know whatever maybe like stuff basically um things', q);
    const empty = S().evaluateAnswer('', q);
    assert.ok(g.score >= 80, `good ${g.score}`);
    assert.ok(poor.score <= 15 && filler.score <= 25 && empty.score === 0, `${poor.score} ${filler.score} ${empty.score}`);
    assert.ok(g.matched.length === 6 && g.missing.length === 0);
    assert.deepEqual(S().evaluateAnswer('Encapsulation and inheritance matter in a class.', q).matched, ['encapsulation', 'inheritance', 'class']);
  });
  test('keyword matching normalises case, punctuation and simple word endings', () => {
    const r = S().evaluateAnswer('CLASSES, Objects & INHERITING!', { category: 'Technical', keywords: ['class', 'object', 'inheritance/inherit'] });
    assert.deepEqual(r.matched, ['class', 'object', 'inheritance']);
  });
  test('keyword stuffing and repetition are not rewarded', () => {
    const stuffed = S().evaluateAnswer('encapsulation abstraction inheritance polymorphism class object', q);
    assert.ok(stuffed.score < S().evaluateAnswer(good, q).score - 15);
    const rep = S().evaluateAnswer(Array(40).fill('class object').join(' '), q);
    assert.ok(rep.score < 55, `repeated ${rep.score}`);
  });
  test('behavioural answers are scored on STAR cues', () => {
    const bq = { category: 'Behavioural', keywords: ['situation', 'task', 'action', 'result', 'team', 'deadline'] };
    const star = 'In my final year project, the situation was a tight deadline with a team of four. My task was to build the backend. I planned the work, organised daily meetings and helped a teammate debug. As a result we delivered on time and I learned the value of communication within the team.';
    const flat = 'I am a hard worker and I like working in teams and I always do my best in every project that I get given by anyone at all.';
    const a = S().evaluateAnswer(star, bq); const b = S().evaluateAnswer(flat, bq);
    assert.ok(a.score > b.score + 25, `${a.score} vs ${b.score}`);
    assert.deepEqual(a.structure.missing, []);
    assert.ok(b.structure.missing.length >= 2 && b.tips.some((t) => /STAR/.test(t)));
  });
  test('HR answers: positive and specific wording beats negative wording', () => {
    const hq = { category: 'HR', keywords: ['strength', 'example', 'team', 'learn'] };
    const pos = 'My main strength is learning quickly. For example, I learned a new tool in a week for a team project and I enjoy helping my team deliver good results.';
    const neg = 'I hate my boring job and my boss was terrible. Everyone is stupid and I cannot stand working there anymore at all.';
    assert.ok(S().evaluateAnswer(pos, hq).score > S().evaluateAnswer(neg, hq).score + 30);
  });
  test('every model answer in the bank scores well against its own keywords', () => {
    const rows = require('../server/modules/interview/bank').build();
    const scores = rows.map((r) => S().evaluateAnswer(r.answer, r).score);
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    assert.ok(avg >= 75, `average ${avg}`);
    assert.ok(scores.filter((s) => s < 55).length <= 3, `low: ${scores.filter((s) => s < 55).length}`);
  });
  test('weights and thresholds change the result', () => {
    const base = S().DEFAULTS;
    const kwHeavy = S().evaluateAnswer('Encapsulation, abstraction, inheritance, polymorphism, class, object.', q, { ...base, weight_keywords: 90, weight_length: 5, weight_structure: 5 });
    const kwLight = S().evaluateAnswer('Encapsulation, abstraction, inheritance, polymorphism, class, object.', q, { ...base, weight_keywords: 10, weight_length: 45, weight_structure: 45 });
    assert.ok(kwHeavy.score > kwLight.score + 30, `${kwHeavy.score} ${kwLight.score}`);
    const strict = S().evaluateAnswer(good, q, { ...base, ideal_min_words: 100, min_words: 80 });
    assert.ok(strict.score < S().evaluateAnswer(good, q, base).score);
  });
  test('settings API validates, persists and changes scoring', async () => {
    const s = await admin.get('/api/interview/admin/settings');
    assert.equal(s.status, 200); assert.equal(s.json.settings.weight_keywords, 50);
    const bad = await admin.put('/api/interview/admin/settings', { ...s.json.settings, weight_keywords: 60 });
    assert.equal(bad.status, 422); assert.match(bad.json.fields.weight_keywords, /100/);
    const badRange = await admin.put('/api/interview/admin/settings', { ...s.json.settings, keyword_full_ratio: 5, pass_mark: 90, strong_mark: 80, min_words: 2 });
    assert.equal(badRange.status, 422);
    ['keyword_full_ratio', 'strong_mark', 'min_words'].forEach((f) => assert.ok(badRange.json.fields[f], f));
    assert.equal((await admin.put('/api/interview/admin/settings', { ...s.json.settings, weight_keywords: 'abc' })).status, 422);
    const qid = (await anon.get('/api/interview/questions?q=encapsulation')).json.questions[0].id;
    const sample = 'Encapsulation, abstraction, inheritance and polymorphism are the four pillars used in object oriented design.';
    const before1 = (await admin.post('/api/interview/admin/evaluate', { question_id: qid, answer: sample })).json.result.score;
    const ok = await admin.put('/api/interview/admin/settings', { ...s.json.settings, weight_keywords: 80, weight_length: 10, weight_structure: 10 });
    assert.equal(ok.status, 200, JSON.stringify(ok.json)); assert.equal(ok.json.settings.weight_keywords, 80);
    const after1 = (await admin.post('/api/interview/admin/evaluate', { question_id: qid, answer: sample })).json.result.score;
    assert.ok(after1 > before1, `${before1} -> ${after1}`);
    assert.ok(ctx.db.get("SELECT 1 AS x FROM audit_logs WHERE action = 'interview.settings.update'"));
    assert.equal((await alice.get('/api/interview/admin/settings')).status, 403);
    const reset = await admin.post('/api/interview/admin/settings/reset', {});
    assert.equal(reset.json.settings.weight_keywords, 50);
  });
});
describe('mock interview', () => {
  let sid; let first;
  test('requires a signed-in student and validates the choices', async () => {
    assert.equal((await start(anon)).status, 401);
    assert.equal((await start(admin)).status, 403);
    const bad = await start(alice, { role: 'Pilot', level: 'x', category: 'y', count: 7 });
    assert.equal(bad.status, 422);
    ['role', 'level', 'category', 'count'].forEach((f) => assert.ok(bad.json.fields[f], f));
    assert.equal((await alice.get('/api/interview/mock/sessions/1')).status, 404);
  });
  test('starts an interview with distinct questions and hides answers until they are submitted', async () => {
    const r = await start(alice);
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const iv = r.json.interview; sid = iv.id; first = iv;
    assert.equal(iv.questions.length, 5); assert.equal(iv.num_questions, 5); assert.equal(iv.status, 'in_progress');
    assert.equal(iv.time_limit_sec, 5 * 3 * 60);
    assert.ok(iv.remaining_sec > 890 && iv.remaining_sec <= 900);
    assert.equal(new Set(iv.questions.map((x) => x.question)).size, 5);
    assert.ok(iv.questions.every((x) => x.category === 'Technical' && !x.answered && x.result === null));
    const text = JSON.stringify(iv);
    ctx.db.all('SELECT model_answer FROM mock_interview_answers WHERE session_id = ?', sid).forEach((a) => assert.ok(!text.includes(a.model_answer.slice(0, 40))));
    assert.ok(!/keywords/.test(text));
    assert.equal((await start(alice)).status, 409, 'only one interview in progress');
    assert.equal((await start(alice)).json.sessionId, sid);
  });
  test('answers are evaluated, locked and reveal the model answer; navigation state is kept', async () => {
    const bad = await alice.put(`/api/interview/mock/sessions/${sid}/answers/1`, { answer: '   ' });
    assert.equal(bad.status, 422);
    assert.equal((await alice.put(`/api/interview/mock/sessions/${sid}/answers/9`, { answer: 'x'.repeat(30) })).status, 404);
    const r = await alice.put(`/api/interview/mock/sessions/${sid}/answers/3`, { answer: 'I am not sure.' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(r.json.result.score <= 15 && r.json.result.model_answer && r.json.result.tips.length >= 1);
    assert.deepEqual(Object.keys(r.json.result).filter((k) => ['matched', 'missing', 'parts', 'rating'].includes(k)).sort(), ['matched', 'missing', 'parts', 'rating']);
    assert.equal(r.json.answered, 1);
    assert.equal((await alice.put(`/api/interview/mock/sessions/${sid}/answers/3`, { answer: 'Second try with a much better and longer answer.' })).status, 409);
    const view = (await alice.get(`/api/interview/mock/sessions/${sid}`)).json.interview;
    assert.equal(view.answered, 1);
    assert.deepEqual(view.questions.map((x) => x.answered), [false, false, true, false, false]);
    assert.equal(view.questions[2].answer_text, 'I am not sure.');
    assert.ok(view.questions[2].result.model_answer && view.questions[0].result === null);
  });
  test('other students cannot see, answer or finish the session (ownership)', async () => {
    assert.equal((await bob.get(`/api/interview/mock/sessions/${sid}`)).status, 404);
    assert.equal((await bob.put(`/api/interview/mock/sessions/${sid}/answers/1`, { answer: 'Trying to answer for someone else, for example.' })).status, 404);
    assert.equal((await bob.post(`/api/interview/mock/sessions/${sid}/finish`, {})).status, 404);
    assert.equal((await bob.get('/api/interview/mock/sessions')).json.sessions.length, 0);
    assert.equal(ctx.db.get('SELECT status FROM mock_interview_answers WHERE session_id = ? AND position = 1', sid).status, 'pending');
  });
  test('finishing gives an overall score, categories, strengths, improvements and time used; the session is then immutable', async () => {
    const ans = await alice.put(`/api/interview/mock/sessions/${sid}/answers/1`, { answer: good });
    assert.equal(ans.status, 200);
    const fin = await alice.post(`/api/interview/mock/sessions/${sid}/finish`, {});
    assert.equal(fin.status, 200);
    const iv = fin.json.interview;
    assert.equal(iv.status, 'finished');
    const sum = iv.summary;
    assert.equal(sum.total, 5); assert.equal(sum.answered, 2);
    const expected = Math.round((ans.json.result.score + ctx.db.get('SELECT score FROM mock_interview_answers WHERE session_id = ? AND position = 3', sid).score) / 5);
    assert.equal(sum.overall, expected); assert.equal(iv.overall_score, expected);
    assert.equal(sum.categories[0].category, 'Technical');
    assert.ok(Array.isArray(sum.strengths) && sum.strengths.length >= 1 && sum.improvements.some((x) => /not answered/.test(x)));
    assert.ok(iv.time_used_sec >= 0 && iv.time_used_sec <= iv.time_limit_sec);
    assert.ok(iv.questions.every((x) => x.result && x.result.model_answer), 'all model answers revealed after finishing');
    assert.equal((await alice.put(`/api/interview/mock/sessions/${sid}/answers/2`, { answer: 'Late answer for example because it is finished.' })).status, 409);
    const again = await alice.post(`/api/interview/mock/sessions/${sid}/finish`, {});
    assert.equal(again.json.interview.overall_score, expected);
    const get = (await alice.get(`/api/interview/mock/sessions/${sid}`)).json.interview;
    assert.equal(get.summary.overall, expected);
  });
  test('history lists the student\'s own sessions with scores', async () => {
    const h = (await alice.get('/api/interview/mock/sessions')).json.sessions;
    assert.equal(h.length, 1); assert.equal(h[0].id, sid); assert.equal(h[0].status, 'finished'); assert.equal(h[0].answered, 2);
    assert.equal(typeof h[0].overall_score, 'number'); assert.equal(h[0].role, 'Software Developer');
  });
  test('time limit is enforced on the server: late answers are rejected and the interview is expired', async () => {
    const r = await start(alice, { count: 5 });
    const id = r.json.interview.id;
    assert.equal((await alice.put(`/api/interview/mock/sessions/${id}/answers/1`, { answer: good })).status, 200);
    ctx.db.run('UPDATE mock_interview_sessions SET deadline_ms = ? WHERE id = ?', Date.now() - 60000, id);
    const late = await alice.put(`/api/interview/mock/sessions/${id}/answers/2`, { answer: good });
    assert.equal(late.status, 409); assert.match(late.json.error, /time limit/i);
    const row = ctx.db.get('SELECT status, time_used_sec, time_limit_sec, overall_score FROM mock_interview_sessions WHERE id = ?', id);
    assert.equal(row.status, 'expired'); assert.equal(row.time_used_sec, row.time_limit_sec); assert.ok(row.overall_score > 0);
    assert.equal(ctx.db.get('SELECT status FROM mock_interview_answers WHERE session_id = ? AND position = 2', id).status, 'pending');
    const view = (await alice.get(`/api/interview/mock/sessions/${id}`)).json.interview;
    assert.equal(view.status, 'expired'); assert.equal(view.remaining_sec, 0); assert.ok(view.summary);
    assert.ok((await alice.get('/api/interview/mock/sessions')).json.sessions.some((s) => s.id === id && s.status === 'expired'));
    assert.equal((await start(alice)).status, 201, 'an expired interview no longer blocks a new one');
    await finishAll(alice);
  });
  test('an overdue session is also expired when listing history, without any other request', async () => {
    const r = await start(alice); const id = r.json.interview.id;
    ctx.db.run('UPDATE mock_interview_sessions SET deadline_ms = ? WHERE id = ?', Date.now() - 60000, id);
    const h = (await alice.get('/api/interview/mock/sessions')).json.sessions.find((s) => s.id === id);
    assert.equal(h.status, 'expired');
  });
  test('question selection is seeded: same seed gives the same questions, different seeds differ, no duplicates', () => {
    const svc = require('../server/modules/interview/service');
    const a = svc.pickQuestions({ role: 'Data Analyst', level: 'Junior', category: 'Technical', n: 5, seed: 42 });
    const b = svc.pickQuestions({ role: 'Data Analyst', level: 'Junior', category: 'Technical', n: 5, seed: 42 });
    const c = svc.pickQuestions({ role: 'Data Analyst', level: 'Junior', category: 'Technical', n: 5, seed: 43 });
    assert.deepEqual(a.questions.map((q) => q.id), b.questions.map((q) => q.id));
    assert.notDeepEqual(a.questions.map((q) => q.id), c.questions.map((q) => q.id));
    assert.equal(new Set(a.questions.map((q) => q.id)).size, 5);
    assert.ok(a.questions.every((q) => q.role === 'Data Analyst'));
    assert.ok(a.questions.filter((q) => q.experience_level === 'Junior').length >= 2, 'prefers the chosen level');
  });
  test('falls back to "All roles" questions when a role has too few, and reports it', async () => {
    const r = await start(alice, { role: 'Teacher', level: 'Senior', category: 'HR', count: 10 });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.json.interview.questions.length, 10);
    assert.ok(r.json.interview.questions.every((q) => q.category === 'HR'));
    assert.ok(r.json.interview.notes.length >= 1);
    await finishAll(alice);
    const g = await start(alice, { role: 'All roles', category: 'Technical', count: 5 });
    assert.equal(g.status, 201); assert.equal(g.json.interview.questions.length, 5);
    assert.ok(g.json.interview.notes.some((n) => /available/.test(n)));
    await finishAll(alice);
  });
  test('mixed interviews combine categories; 15 questions are possible; no duplicates', async () => {
    const r = await start(alice, { role: 'Python Developer', category: 'Mixed', count: 15, level: 'Fresher' });
    assert.equal(r.status, 201);
    const qs = r.json.interview.questions;
    assert.equal(qs.length, 15); assert.equal(new Set(qs.map((x) => x.question)).size, 15);
    assert.ok(new Set(qs.map((x) => x.category)).size >= 3);
    assert.equal(r.json.interview.time_limit_sec, 15 * 3 * 60);
    await finishAll(alice);
  });
  test('the time allowed per question comes from the admin settings', async () => {
    const s = (await admin.get('/api/interview/admin/settings')).json.settings;
    await admin.put('/api/interview/admin/settings', { ...s, minutes_per_question: 2 });
    const r = await start(alice, { count: 5 });
    assert.equal(r.json.interview.time_limit_sec, 5 * 2 * 60);
    await finishAll(alice);
    await admin.post('/api/interview/admin/settings/reset', {});
  });
  test('stored results keep the question text even if an admin edits or deletes the question', async () => {
    const r = await start(alice, { role: 'Civil Engineer', level: 'Fresher', count: 5 });
    const id = r.json.interview.id; const text = r.json.interview.questions[0].question;
    const qid = ctx.db.get('SELECT question_id FROM mock_interview_answers WHERE session_id = ? AND position = 1', id).question_id;
    await admin.del(`/api/interview/admin/questions/${qid}`);
    const v = (await alice.get(`/api/interview/mock/sessions/${id}`)).json.interview;
    assert.equal(v.questions[0].question, text);
    assert.equal((await alice.put(`/api/interview/mock/sessions/${id}/answers/1`, { answer: good })).status, 200);
    await finishAll(alice);
  });
  test('deleting a student removes the interview data (cascade)', () => {
    const uid = ctx.db.get("SELECT id FROM users WHERE email = 'bob@test.local'").id;
    ctx.db.run('INSERT INTO mock_interview_sessions (user_id, role, experience_level, category, num_questions, seed, time_limit_sec, deadline_ms) VALUES (?,?,?,?,?,?,?,?)', uid, 'Teacher', 'Fresher', 'HR', 1, 1, 60, 1);
    ctx.db.run('DELETE FROM users WHERE id = ?', uid);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM mock_interview_sessions WHERE user_id = ?', uid).n, 0);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM interview_bookmarks WHERE user_id = ?', uid).n, 0);
  });
});
