'use strict';
/** Reference data for company discovery. Counts are always calculated from the database; nothing here is a count. */

const COMPANY_TYPES = ['Startup', 'Corporate', 'Foreign MNC', 'Other'];
const NATURE_OF_BUSINESS = ['B2B', 'B2C', 'SaaS', 'PaaS', 'D2C'];
const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1001-5000', '5001-10000', '10000+'];

/** Explore categories (first five) and the extra overview categories. slug is used in URLs. */
const COMPANY_CATEGORIES = [
  { slug: 'unicorns', name: 'Unicorn Companies', short: 'Unicorns', icon: 'unicorn', description: 'Privately held companies valued at more than one billion US dollars.' },
  { slug: 'startups', name: 'Startups', short: 'Startups', icon: 'rocket', description: 'Young, fast-growing companies building new products.' },
  { slug: 'mncs', name: 'MNCs', short: 'MNCs', icon: 'globe', description: 'Multinational companies with offices in several countries.' },
  { slug: 'product-based', name: 'Product-Based Companies', short: 'Product-Based', icon: 'box', description: 'Companies that build and sell their own products.' },
  { slug: 'internet', name: 'Internet Companies', short: 'Internet', icon: 'wifi', description: 'Companies whose business runs on the internet.' },
  { slug: 'edtech', name: 'EdTech', short: 'EdTech', icon: 'book', description: 'Companies building education technology.' },
  { slug: 'healthcare', name: 'Healthcare', short: 'Healthcare', icon: 'heart', description: 'Hospitals, health-tech and life-science companies.' }
];

const COMPANY_COLLECTIONS = [
  { slug: 'top-companies', name: 'Top Companies', description: 'Well-known employers handpicked by our team.' },
  { slug: 'it-companies', name: 'IT Companies', description: 'Software, IT services and technology employers.' },
  { slug: 'fintech-companies', name: 'Fintech Companies', description: 'Companies building financial technology.' },
  { slug: 'sponsored-companies', name: 'Sponsored Companies', description: 'Companies that sponsor their listing.' },
  { slug: 'featured-companies', name: 'Featured Companies', description: 'Companies featured by Cuatro this month.' }
];

/** Default department for a job, taken from its category (an admin can change it per job). Keys match the 19 job categories. */
const CATEGORY_DEPARTMENT = {
  'Information Technology (IT) & Software': 'IT Software - Development',
  'Business & Management': 'Operations & Administration',
  'Finance & Accounting': 'Finance, Accounts & Audit',
  'Marketing & Sales': 'Sales & Business Development',
  'Healthcare & Medical': 'Healthcare & Medical',
  'Education & Training': 'Education & Training',
  'Engineering': 'Engineering - Mechanical, Civil & Electrical',
  'Design & Creative Arts': 'UI / UX & Design',
  'Legal': 'Legal',
  'Manufacturing & Production': 'Manufacturing & Production',
  'Logistics & Supply Chain': 'Logistics & Supply Chain',
  'Hospitality & Tourism': 'Hospitality & Travel',
  'Human Resources (HR)': 'Human Resources & Recruitment',
  'Customer Support': 'Customer Support & BPO',
  'Agriculture & Environment': 'Other',
  'Government & Public Sector': 'Government & Public Sector',
  'Science & Research': 'Research & Science',
  'Gaming & Entertainment': 'Media & Entertainment',
  'Sports & Fitness': 'Other'
};

module.exports = { COMPANY_TYPES, NATURE_OF_BUSINESS, COMPANY_SIZES, COMPANY_CATEGORIES, COMPANY_COLLECTIONS, CATEGORY_DEPARTMENT };
