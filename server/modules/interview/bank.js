'use strict';
/** Turns the seed files into flat question rows. */
const { ALL_ROLES } = require('./options');
const LEVEL = { F: 'Fresher', J: 'Junior', M: 'Mid-level', S: 'Senior' };
const DIFFICULTY = { F: 'Easy', J: 'Medium', M: 'Medium', S: 'Hard' };
const splitKeywords = (s) => s.split('|').map((k) => k.trim()).filter(Boolean);
const tagsFrom = (keywords) => [...new Set(keywords.slice(0, 3).map((k) => k.split('/')[0].trim().toLowerCase()))];
function build() {
  const rows = [];
  ['bank-it1', 'bank-it2', 'bank-biz', 'bank-eng'].forEach((f) => {
    const bank = require(`./${f}`);
    Object.entries(bank).forEach(([role, list]) => list.forEach(([lv, question, answer, kws]) => {
      const keywords = splitKeywords(kws);
      rows.push({ role, experience_level: LEVEL[lv], category: 'Technical', question, answer, keywords, difficulty: DIFFICULTY[lv], tags: tagsFrom(keywords) });
    }));
  });
  require('./bank-general').forEach(([category, lv, question, answer, kws]) => {
    const keywords = splitKeywords(kws);
    rows.push({ role: ALL_ROLES, experience_level: LEVEL[lv], category, question, answer, keywords, difficulty: DIFFICULTY[lv], tags: tagsFrom(keywords) });
  });
  return rows;
}
module.exports = { build };
