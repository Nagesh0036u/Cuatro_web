'use strict';
/** File handling for resume samples: content validation, random stored names, safe paths (never built from user input). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../../config');

const CATEGORIES = ['Fresher', 'IT & Software', 'Data & Analytics', 'Marketing & Sales', 'Finance & Accounting', 'Design & Creative',
  'Human Resources', 'Operations & Management', 'Engineering', 'Healthcare', 'Education', 'Other'];
const STYLES = ['Chronological', 'Functional', 'Combined', 'Creative', 'ATS-friendly', 'One-page'];
const MAX_FILE = () => config.maxResumeBytes;
const MAX_PREVIEW = 1024 * 1024;

const FILE_MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
};
const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

/** storage/resume-samples next to the resumes folder (outside the public web root) */
const dir = () => path.join(path.dirname(config.resumeDir), 'resume-samples');

const isStoredName = (n) => typeof n === 'string' && /^[a-f0-9]{32}\.(?:pdf|docx|png|jpg|webp)$/.test(n);
/** Resolves a stored file name to an absolute path inside the sample folder, or null when the name is not one we generated. */
function pathFor(name) {
  if (!isStoredName(name)) return null;
  const full = path.join(dir(), name);
  return path.dirname(full) === dir() ? full : null;
}
const randomName = (ext) => `${crypto.randomBytes(16).toString('hex')}${ext}`;

function save(buffer, ext) {
  fs.mkdirSync(dir(), { recursive: true });
  const name = randomName(ext);
  fs.writeFileSync(path.join(dir(), name), buffer, { mode: 0o600 });
  return name;
}
function remove(name) {
  const p = pathFor(name);
  if (p) fs.rmSync(p, { force: true });
}

/** Original file name for display only: no path parts, no control or unusual characters. */
function cleanOriginalName(name) {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[^\w.\- ()]/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  return base || 'resume';
}
/** Download name built from the title: ASCII letters, digits and dashes only. */
function downloadName(title, ext) {
  const slug = String(title || 'resume-sample').normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'resume-sample';
  return `${slug}.${ext}`;
}
const disposition = (kind, name) => `${kind}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`;

/** Checks the real content of an uploaded resume sample. Returns { type } or { error }. */
async function validateDocument(originalName, buffer) {
  const ext = path.extname(originalName || '').toLowerCase();
  if (!['.pdf', '.docx'].includes(ext)) return { error: 'Upload a PDF or DOCX file.' };
  if (!buffer || !buffer.length) return { error: 'The uploaded file is empty.' };
  if (buffer.length > MAX_FILE()) return { error: `The file is too large. The maximum size is ${Math.round(MAX_FILE() / 1048576)} MB.` };
  if (ext === '.pdf') {
    const head = buffer.subarray(0, 8).toString('latin1');
    const tail = buffer.subarray(Math.max(0, buffer.length - 1536)).toString('latin1');
    if (!head.startsWith('%PDF-') || !tail.includes('%%EOF') || !buffer.includes(Buffer.from('endobj'))) return { error: 'This file is not a valid PDF document.' };
    return { type: 'pdf' };
  }
  if (!(buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)) return { error: 'This file is not a valid DOCX document.' };
  try {
    await require('mammoth').extractRawText({ buffer });
  } catch (_) { return { error: 'This file is not a valid DOCX document.' }; }
  return { type: 'docx' };
}

/** Sniffs PNG / JPEG / WebP by content. */
function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return '.webp';
  return null;
}
function validatePreview(buffer) {
  if (!buffer || !buffer.length) return { error: 'The preview image is empty.' };
  if (buffer.length > MAX_PREVIEW) return { error: 'The preview image is too large. The maximum size is 1 MB.' };
  const ext = sniffImage(buffer);
  if (!ext) return { error: 'The preview must be a PNG, JPG or WebP image.' };
  return { ext };
}

module.exports = { CATEGORIES, STYLES, FILE_MIME, IMAGE_MIME, MAX_PREVIEW, dir, pathFor, isStoredName, save, remove, cleanOriginalName, downloadName, disposition, validateDocument, validatePreview };
