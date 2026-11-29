'use strict';
/** Resume score checker: POST /api/resume-tools/score (multipart "resume"). Files are processed in memory and never stored. */
const express = require('express');
const multer = require('multer');
const db = require('../../db');
const sec = require('../../security');
const config = require('../../config');
const { detectType, extractText } = require('../../resumeParser');
const { SKILLS, canonicalise } = require('../../skills');
const { Validator, HttpError } = require('../../util');
const scorer = require('./scorer');
const { pdfText } = require('./pdfText');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxResumeBytes, files: 1, fields: 4, fieldSize: 200 } }).single('resume');

const NO_TEXT = 'We could not read enough text from this file. It may be a scanned document or an image saved as PDF. Upload a text-based PDF, a DOCX or a TXT file and try again.';

/** PDFs use the module's own reader (see pdfText.js); DOCX and TXT use the shared parser. */
async function getText(type, buffer) {
  if (type !== 'pdf') return extractText(type, buffer);
  const raw = await pdfText(buffer);
  return raw.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 60000);
}

router.get('/options', (_req, res) => {
  res.json({
    categories: db.all('SELECT id, name FROM categories ORDER BY sort_order, id'),
    jobs: db.all("SELECT id, title, company_name FROM jobs WHERE status = 'published' ORDER BY posted_at DESC, id DESC LIMIT 200"),
    maxMb: Math.round(config.maxResumeBytes / 1048576), types: ['PDF', 'DOCX', 'TXT'],
    weights: scorer.WEIGHTS, method: scorer.METHOD
  });
});

const splitSkills = (s) => String(s || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);

/** Keywords for the chosen role: the skills of one published job, or the most requested skills in a job category. */
function resolveTarget(body) {
  const v = new Validator(body).int('job_id', 'Job', { min: 1, max: 2147483647 }).int('category_id', 'Job category', { min: 1, max: 2147483647 });
  const w = v.values;
  if (w.job_id && w.category_id) v.errors.job_id = 'Choose either a specific job or a job category, not both.';
  v.done();
  if (w.job_id) {
    const job = db.get("SELECT id, title, company_name, skills FROM jobs WHERE id = ? AND status = 'published'", w.job_id);
    if (!job) throw new HttpError(422, 'That job is not available.', { job_id: 'Choose a job from the list.' });
    const keywords = splitSkills(job.skills).slice(0, 30);
    return { type: 'job', id: job.id, label: `${job.title} (${job.company_name})`, keywords };
  }
  if (w.category_id) {
    const cat = db.get('SELECT id, name FROM categories WHERE id = ?', w.category_id);
    if (!cat) throw new HttpError(422, 'That job category is not available.', { category_id: 'Choose a category from the list.' });
    const freq = new Map();
    db.all("SELECT skills FROM jobs WHERE status = 'published' AND category_id = ?", cat.id).forEach((j) => {
      new Set(splitSkills(j.skills).map(canonicalise)).forEach((s) => { if (s) freq.set(s, (freq.get(s) || 0) + 1); });
    });
    const ranked = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s).slice(0, 12);
    const fallback = SKILLS.filter((s) => s.categories.includes(cat.name)).map((s) => s.name);
    const keywords = [...new Set([...ranked, ...fallback])].slice(0, 12);
    return { type: 'category', id: cat.id, label: cat.name, keywords };
  }
  return null;
}

router.post('/score', sec.rateLimit('resume-score', 20, 3600), (req, res, next) => {
  upload(req, res, async (err) => {
    try {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') throw new HttpError(413, `The file is too large. The maximum size is ${Math.round(config.maxResumeBytes / 1048576)} MB.`, { resume: 'The file is too large.' });
        throw new HttpError(400, 'The upload could not be read. Please try again.', { resume: 'The upload could not be read.' });
      }
      if (!req.file) throw new HttpError(422, 'Choose a resume file first.', { resume: 'Choose a PDF, DOCX or TXT file.' });
      const target = resolveTarget(req.body);
      const detected = detectType(req.file.originalname, req.file.buffer);
      if (detected.error) throw new HttpError(422, detected.error, { resume: detected.error });
      let text;
      try { text = await getText(detected.type, req.file.buffer); } catch (_) {
        throw new HttpError(422, 'We could not read this file. It may be damaged or password protected. Try saving it again as a PDF, DOCX or TXT file.', { resume: 'The file could not be read.' });
      }
      const result = scorer.assess(text, { target });
      if (!result.readable) return res.status(422).json({ error: NO_TEXT, code: 'no_text', score: null, fields: { resume: 'No readable text found.' } });
      delete result.readable;
      res.json({ ok: true, file_type: detected.type, ...result, weights: scorer.WEIGHTS, method: scorer.METHOD });
    } catch (e) { next(e); }
  });
});

module.exports = router;
