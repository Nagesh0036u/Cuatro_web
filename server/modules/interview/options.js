'use strict';
/** Fixed option lists for interview preparation (roles, experience levels, categories). */
const ALL_ROLES = 'All roles';
const ROLES = [
  'Software Developer', 'Frontend Developer', 'Backend Developer (Java)', 'Python Developer', 'Full Stack Developer',
  'Data Analyst', 'Data Scientist', 'DevOps Engineer', 'QA / Test Engineer', 'UI/UX Designer', 'Business Analyst',
  'Digital Marketing Executive', 'Sales Executive', 'HR Executive / Recruiter', 'Accountant / Finance Executive',
  'Customer Support Executive', 'Project Manager', 'Content Writer', 'Mechanical Engineer', 'Civil Engineer',
  'Electrical Engineer', 'Teacher'
];
const LEVELS = [
  { value: 'Fresher', label: 'Fresher (0-1 yrs)' }, { value: 'Junior', label: 'Junior (1-3 yrs)' },
  { value: 'Mid-level', label: 'Mid-level (3-5 yrs)' }, { value: 'Senior', label: 'Senior (5+ yrs)' }
];
const LEVEL_VALUES = LEVELS.map((l) => l.value);
const CATEGORIES = ['Technical', 'HR', 'Behavioural', 'General'];
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const MOCK_CATEGORIES = [...CATEGORIES, 'Mixed'];
const MOCK_COUNTS = [5, 10, 15];
const NOTE = 'Answers are evaluated with transparent rules (keyword coverage, length and answer structure). This is rule-based scoring, not AI.';
module.exports = { ALL_ROLES, ROLES, LEVELS, LEVEL_VALUES, CATEGORIES, DIFFICULTIES, MOCK_CATEGORIES, MOCK_COUNTS, NOTE };
