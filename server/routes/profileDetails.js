'use strict';
/**
 * Job Seeker profile details: the registration wizard (steps 2 and 3) and the same fields on the My Profile page.
 * Every value is checked against server/profileOptions.js, so only listed options can be stored.
 * Mounted inside routes/student.js (after sec.requireStudent).
 */
const express = require('express');
const db = require('../db');
const opts = require('../profileOptions');
const { Validator, HttpError, wrap } = require('../util');

const router = express.Router();

const parseList = (s) => { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } };
const LOWER_QUALIFICATIONS = ['Below 10th', '10th Pass', '12th Pass', 'ITI'];

function profileRow(userId) {
  const p = db.get('SELECT * FROM student_profiles WHERE user_id = ?', userId);
  if (!p) throw new HttpError(404, 'Student profile not found.');
  return p;
}

/** Wizard / profile fields as sent to the browser. */
function detailsView(p) {
  return {
    gender: p.gender, country_code: p.country_code || '+91', updates_opt_in: !!p.updates_opt_in,
    current_city: p.current_city, locality: p.locality, functional_area: p.functional_area, preferred_role: p.preferred_role,
    total_experience: p.total_experience, highest_qualification: p.highest_qualification, has_no_resume: !!p.has_no_resume,
    resume_headline: p.resume_headline, date_of_birth: p.date_of_birth, industry: p.industry,
    pg_degree: p.pg_degree, pg_specialisation: p.pg_specialisation, doctorate: p.doctorate,
    certifications: parseList(p.certifications), preferred_locations: parseList(p.preferred_locations),
    preferred_employment_types: parseList(p.preferred_employment_types), preferred_work_modes: parseList(p.preferred_work_modes),
    preferred_category_id: p.preferred_category_id, expected_salary: p.expected_salary, notice_period: p.notice_period,
    onboarding_step: p.onboarding_step || 1
  };
}

function arrayOf(body, name, label, allowed, { max = 10 } = {}) {
  const raw = body[name];
  if (raw === undefined || raw === null || raw === '') return { value: [] };
  if (!Array.isArray(raw)) return { error: `${label} is not valid.` };
  const clean = [...new Set(raw.map((x) => String(x).trim()).filter(Boolean))];
  if (clean.length > max) return { error: `Choose at most ${max} options for ${label.toLowerCase()}.` };
  if (allowed && clean.some((x) => !allowed.includes(x))) return { error: `${label} contains an option that is not valid.` };
  return { value: clean };
}

function ageOk(dob) {
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return false;
  const age = (Date.now() - d.getTime()) / (365.25 * 24 * 3600 * 1000);
  return age >= 14 && age <= 80;
}

/**
 * Validates the wizard fields. `step` 2 or 3 makes that step's required fields mandatory;
 * step 0 (profile editing) validates whatever is sent and requires nothing.
 */
function validate(body, step) {
  const req2 = step === 2; const req3 = step === 3;
  const errors = {};
  const b = body || {};
  const v = new Validator(b);
  const cityList = opts.ALL_CITIES;

  v.oneOf('gender', 'Gender', opts.GENDERS, { required: false })
    .oneOf('current_city', 'Current city', cityList, { required: req2 })
    .str('locality', 'Current locality', { max: 100, required: req2 })
    .oneOf('functional_area', 'Functional area', Object.keys(opts.FUNCTIONAL_AREAS), { required: req2 })
    .oneOf('total_experience', 'Total experience', opts.TOTAL_EXPERIENCE, { required: req2 })
    .oneOf('highest_qualification', 'Highest qualification', opts.HIGHEST_QUALIFICATIONS, { required: req2 })
    .str('skills', 'Key skills', { max: 1000, required: req2 })
    .bool('has_no_resume')
    .str('resume_headline', 'Resume headline', { max: 150, required: req3 })
    .oneOf('industry', 'Industry', opts.INDUSTRIES, { required: req3 })
    .str('college', 'College / University', { max: 150, required: false })
    .int('graduation_year', 'Graduation year', { min: 1970, max: new Date().getFullYear() + 6, required: false })
    .str('doctorate', 'Doctorate', { max: 60, required: false })
    .oneOf('notice_period', 'Notice period', opts.NOTICE_PERIODS, { required: false })
    .date('date_of_birth', 'Date of birth', { required: req3 });

  // preferred role must belong to the chosen functional area
  const area = v.values.functional_area;
  const roleRaw = String(b.preferred_role || '').trim();
  if (roleRaw) {
    if (!area || !opts.FUNCTIONAL_AREAS[area] || !opts.FUNCTIONAL_AREAS[area].includes(roleRaw)) errors.preferred_role = 'Preferred role is not valid for this functional area.';
  } else if (req2) errors.preferred_role = 'Preferred role is required.';
  v.values.preferred_role = roleRaw;

  if (v.values.doctorate && !opts.DOCTORATES.includes(v.values.doctorate)) errors.doctorate = 'Doctorate is not valid.';
  if (v.values.date_of_birth && !ageOk(v.values.date_of_birth)) errors.date_of_birth = 'Enter a valid date of birth.';

  // education: basic degree + specialisation, post graduation + specialisation
  const needsDegree = req3 && !LOWER_QUALIFICATIONS.includes(String(b.highest_qualification || ''));
  const degree = String(b.degree || '').trim();
  if (degree) {
    if (!opts.UG_DEGREES[degree]) errors.degree = 'Basic education is not valid.';
  } else if (needsDegree) errors.degree = 'Basic education is required.';
  const spec = String(b.specialisation || '').trim();
  if (spec && (!opts.UG_DEGREES[degree] || !opts.UG_DEGREES[degree].includes(spec))) errors.specialisation = 'Specialisation is not valid for this degree.';
  const pg = String(b.pg_degree || '').trim();
  if (pg && !opts.PG_DEGREES[pg]) errors.pg_degree = 'Master degree is not valid.';
  const pgSpec = String(b.pg_specialisation || '').trim();
  if (pgSpec && (!opts.PG_DEGREES[pg] || !opts.PG_DEGREES[pg].includes(pgSpec))) errors.pg_specialisation = 'Specialisation is not valid for this degree.';
  Object.assign(v.values, { degree, specialisation: spec, pg_degree: pg, pg_specialisation: pgSpec });

  // certificate courses: free text, up to 10
  const certs = Array.isArray(b.certifications) ? b.certifications.map((x) => String(x).trim()).filter(Boolean) : [];
  if (certs.length > 10) errors.certifications = 'Add at most 10 certificate courses.';
  else if (certs.some((c) => c.length > 120)) errors.certifications = 'Each certificate course must be at most 120 characters.';
  v.values.certifications = certs;

  // job preferences
  const loc = arrayOf(b, 'preferred_locations', 'Preferred locations', cityList, { max: 5 });
  const emp = arrayOf(b, 'preferred_employment_types', 'Employment types', require('../categories').EMPLOYMENT_TYPES);
  const mode = arrayOf(b, 'preferred_work_modes', 'Work modes', require('../categories').WORK_MODES);
  if (loc.error) errors.preferred_locations = loc.error;
  if (emp.error) errors.preferred_employment_types = emp.error;
  if (mode.error) errors.preferred_work_modes = mode.error;
  v.values.preferred_locations = loc.value || []; v.values.preferred_employment_types = emp.value || []; v.values.preferred_work_modes = mode.value || [];
  const cat = b.preferred_category_id;
  if (cat !== undefined && cat !== null && cat !== '') {
    const row = db.get('SELECT id FROM categories WHERE id = ?', parseInt(cat, 10) || 0);
    if (!row) errors.preferred_category_id = 'Preferred category is not valid.'; else v.values.preferred_category_id = row.id;
  } else v.values.preferred_category_id = null;
  const sal = b.expected_salary;
  if (sal !== undefined && sal !== null && sal !== '') {
    if (!opts.EXPECTED_SALARY.some((s) => s.value === Number(sal))) errors.expected_salary = 'Expected salary is not valid.'; else v.values.expected_salary = Number(sal);
  } else v.values.expected_salary = null;

  return v.done(errors);
}

/** Saves validated values. Only keys present in `body` are overwritten, so a step never wipes other steps. */
function save(userId, body, values, markStep) {
  const p = profileRow(userId);
  const has = (k) => Object.prototype.hasOwnProperty.call(body || {}, k);
  const set = {};
  const text = ['gender', 'current_city', 'locality', 'functional_area', 'preferred_role', 'total_experience', 'highest_qualification', 'resume_headline',
    'date_of_birth', 'industry', 'pg_degree', 'pg_specialisation', 'doctorate', 'notice_period', 'college', 'degree', 'specialisation', 'skills'];
  text.forEach((k) => { if (has(k)) set[k] = values[k] || null; });
  if (has('skills')) set.skills = values.skills || '';
  if (has('graduation_year')) set.graduation_year = values.graduation_year;
  if (has('has_no_resume')) set.has_no_resume = values.has_no_resume ? 1 : 0;
  ['certifications', 'preferred_locations', 'preferred_employment_types', 'preferred_work_modes'].forEach((k) => { if (has(k)) set[k] = JSON.stringify(values[k]); });
  if (has('preferred_category_id')) set.preferred_category_id = values.preferred_category_id;
  if (has('expected_salary')) set.expected_salary = values.expected_salary;
  // keep the original columns used by job matching in step
  if (has('total_experience') && values.total_experience) set.experience_years = opts.EXPERIENCE_YEARS[values.total_experience];
  if (has('current_city') && values.current_city) set.location = values.current_city;
  if (markStep) set.onboarding_step = Math.max(p.onboarding_step || 1, markStep);
  const keys = Object.keys(set);
  if (!keys.length) return;
  db.run(`UPDATE student_profiles SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`, ...keys.map((k) => set[k]), p.id);
}

// Wizard step 2 (experience) and step 3 (education, employment, preferences)
router.put('/onboarding/:step', wrap((req, res) => {
  const step = parseInt(req.params.step, 10);
  if (step !== 2 && step !== 3) throw new HttpError(404, 'Unknown step.');
  const p = profileRow(req.user.id);
  if (step === 3 && (p.onboarding_step || 1) < 3) throw new HttpError(409, 'Please complete the experience details first.');
  const values = validate(req.body, step);
  save(req.user.id, req.body, values, step + 1);
  res.json({ ok: true, details: detailsView(profileRow(req.user.id)) });
}));

// Editing on the My Profile page: same validation, nothing mandatory
router.put('/profile/details', wrap((req, res) => {
  const values = validate(req.body, 0);
  save(req.user.id, req.body, values, 0);
  res.json({ ok: true, details: detailsView(profileRow(req.user.id)) });
}));

module.exports = { router, detailsView, validate };
