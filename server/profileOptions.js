'use strict';
/**
 * Option lists for the Job Seeker profile (registration wizard, profile editing, job preferences).
 * The browser receives these from GET /api/meta/profile-options and the server validates every
 * submitted value against the same lists, so only listed values can be stored.
 */

const GENDERS = ['Male', 'Female', 'Other', 'Prefer not to say'];

const COUNTRY_CODES = [
  { code: '+91', label: 'IN (+91)' }, { code: '+1', label: 'US (+1)' }, { code: '+44', label: 'UK (+44)' },
  { code: '+971', label: 'AE (+971)' }, { code: '+966', label: 'SA (+966)' }, { code: '+974', label: 'QA (+974)' },
  { code: '+965', label: 'KW (+965)' }, { code: '+968', label: 'OM (+968)' }, { code: '+973', label: 'BH (+973)' },
  { code: '+65', label: 'SG (+65)' }, { code: '+60', label: 'MY (+60)' }, { code: '+61', label: 'AU (+61)' },
  { code: '+64', label: 'NZ (+64)' }, { code: '+49', label: 'DE (+49)' }, { code: '+33', label: 'FR (+33)' },
  { code: '+31', label: 'NL (+31)' }, { code: '+353', label: 'IE (+353)' }, { code: '+977', label: 'NP (+977)' },
  { code: '+94', label: 'LK (+94)' }, { code: '+880', label: 'BD (+880)' }
];

const TOP_CITIES = ['Ahmedabad', 'Bangalore', 'Bhopal', 'Bhubaneswar', 'Chandigarh', 'Chennai', 'Coimbatore', 'Dehradun', 'Delhi',
  'Gurgaon', 'Guwahati', 'Hyderabad', 'Indore', 'Jaipur', 'Kochi', 'Kolkata', 'Lucknow', 'Mumbai', 'Mysore', 'Nagpur',
  'Noida', 'Pune', 'Surat', 'Thiruvananthapuram', 'Vadodara', 'Visakhapatnam'];
const OTHER_CITIES = ['Agra', 'Ajmer', 'Aligarh', 'Allahabad (Prayagraj)', 'Amravati', 'Amritsar', 'Anand', 'Aurangabad', 'Bareilly',
  'Belgaum (Belagavi)', 'Bellary', 'Bhilai', 'Bhiwadi', 'Bikaner', 'Bilaspur', 'Calicut (Kozhikode)', 'Cuttack', 'Davangere',
  'Dhanbad', 'Durgapur', 'Erode', 'Faridabad', 'Gandhinagar', 'Ghaziabad', 'Goa', 'Gorakhpur', 'Gulbarga (Kalaburagi)', 'Guntur',
  'Gwalior', 'Hosur', 'Hubli-Dharwad', 'Jabalpur', 'Jalandhar', 'Jammu', 'Jamnagar', 'Jamshedpur', 'Jodhpur', 'Kakinada', 'Kanpur',
  'Kolhapur', 'Kota', 'Kurnool', 'Ludhiana', 'Madurai', 'Mangalore', 'Meerut', 'Mohali', 'Moradabad', 'Nashik', 'Navi Mumbai',
  'Nellore', 'Panchkula', 'Patna', 'Puducherry', 'Raipur', 'Rajkot', 'Ranchi', 'Rourkela', 'Salem', 'Shimla', 'Siliguri', 'Solapur',
  'Srinagar', 'Thane', 'Thrissur', 'Tiruchirappalli', 'Tirupati', 'Tirunelveli', 'Udaipur', 'Udupi', 'Ujjain', 'Varanasi',
  'Vellore', 'Vijayawada', 'Warangal'];
const OUTSIDE_INDIA = ['Outside India'];
const ALL_CITIES = [...TOP_CITIES, ...OTHER_CITIES, ...OUTSIDE_INDIA];

/** Functional areas, each with the roles a candidate can choose as "Preferred Role". */
const FUNCTIONAL_AREAS = {
  'IT Software - Development': ['Software Developer', 'Front End Developer', 'Back End Developer', 'Full Stack Developer', 'Java Developer', 'Python Developer', '.NET Developer', 'PHP Developer', 'Node.js Developer', 'Mobile App Developer', 'Android Developer', 'iOS Developer', 'Web Developer', 'Software Engineer Trainee'],
  'IT Software - QA & Testing': ['QA Engineer', 'Manual Tester', 'Automation Test Engineer', 'Performance Tester', 'QA Lead'],
  'IT Software - Data, Analytics & AI': ['Data Analyst', 'Business Analyst', 'Data Scientist', 'Data Engineer', 'Machine Learning Engineer', 'AI Engineer', 'BI Developer', 'MIS Executive'],
  'IT Infrastructure, Cloud & DevOps': ['DevOps Engineer', 'Cloud Engineer', 'System Administrator', 'Network Engineer', 'Database Administrator', 'Site Reliability Engineer', 'IT Support Engineer'],
  'Cyber Security': ['Security Analyst', 'SOC Analyst', 'Penetration Tester', 'Security Engineer'],
  'UI / UX & Design': ['UI/UX Designer', 'Graphic Designer', 'Product Designer', 'Visual Designer', 'Motion Graphics Designer', 'Video Editor'],
  'Product & Project Management': ['Product Manager', 'Associate Product Manager', 'Project Manager', 'Project Coordinator', 'Scrum Master'],
  'Sales & Business Development': ['Sales Executive', 'Business Development Executive', 'Inside Sales Executive', 'Key Account Manager', 'Sales Manager', 'Pre-Sales Consultant'],
  'Marketing, Advertising & Digital': ['Digital Marketing Executive', 'SEO Executive', 'Social Media Executive', 'Content Writer', 'Marketing Executive', 'Performance Marketing Specialist', 'Brand Manager'],
  'Human Resources & Recruitment': ['HR Executive', 'HR Recruiter', 'Talent Acquisition Specialist', 'HR Generalist', 'Payroll Executive', 'HR Manager'],
  'Finance, Accounts & Audit': ['Accountant', 'Accounts Executive', 'Financial Analyst', 'Auditor', 'Tax Consultant', 'Finance Manager'],
  'Banking & Insurance': ['Relationship Manager', 'Bank Officer', 'Credit Analyst', 'Insurance Advisor', 'Loan Officer'],
  'Customer Support & BPO': ['Customer Support Executive', 'Voice Process Executive', 'Non-Voice Process Executive', 'Technical Support Executive', 'Team Leader - BPO'],
  'Operations & Administration': ['Operations Executive', 'Back Office Executive', 'Admin Executive', 'Office Coordinator', 'Data Entry Operator'],
  'Engineering - Mechanical, Civil & Electrical': ['Mechanical Engineer', 'Civil Engineer', 'Electrical Engineer', 'Site Engineer', 'Design Engineer', 'Maintenance Engineer', 'Quality Engineer'],
  'Engineering - Electronics & Telecom': ['Electronics Engineer', 'Embedded Engineer', 'Telecom Engineer', 'Hardware Engineer'],
  'Manufacturing & Production': ['Production Engineer', 'Production Supervisor', 'Plant Operator', 'Quality Inspector'],
  'Logistics & Supply Chain': ['Logistics Executive', 'Supply Chain Analyst', 'Warehouse Executive', 'Procurement Executive'],
  'Healthcare & Medical': ['Doctor', 'Nurse', 'Pharmacist', 'Medical Representative', 'Lab Technician', 'Medical Coder'],
  'Education & Training': ['Teacher', 'Lecturer', 'Trainer', 'Academic Counsellor', 'Instructional Designer'],
  'Legal': ['Legal Associate', 'Legal Advisor', 'Company Secretary', 'Paralegal'],
  'Hospitality & Travel': ['Hotel Executive', 'Front Office Executive', 'Travel Consultant', 'Chef', 'Event Coordinator'],
  'Retail': ['Store Manager', 'Retail Sales Associate', 'Visual Merchandiser'],
  'Research & Science': ['Research Associate', 'Research Scientist', 'Lab Assistant'],
  'Media & Entertainment': ['Journalist', 'Content Creator', 'Anchor', 'Game Designer', 'Animator'],
  'Government & Public Sector': ['Government Officer', 'Clerk', 'Public Relations Officer'],
  'Other': ['Other']
};

const TOTAL_EXPERIENCE = ['Fresher', 'Less than 1 year', '1 year', '2 years', '3 years', '4 years', '5 years', '6 years', '7 years',
  '8 years', '9 years', '10 years', '11-15 years', '16-20 years', 'More than 20 years'];
/** Numeric value used by job matching for each experience option. */
const EXPERIENCE_YEARS = {
  Fresher: 0, 'Less than 1 year': 0.5, '1 year': 1, '2 years': 2, '3 years': 3, '4 years': 4, '5 years': 5, '6 years': 6,
  '7 years': 7, '8 years': 8, '9 years': 9, '10 years': 10, '11-15 years': 11, '16-20 years': 16, 'More than 20 years': 21
};

const HIGHEST_QUALIFICATIONS = ['Below 10th', '10th Pass', '12th Pass', 'ITI', 'Diploma', 'Graduate', 'Post Graduate', 'Doctorate / PhD'];

/** Graduation degrees and their specialisations. */
const UG_DEGREES = {
  'B.E': ['Computer Science', 'Information Technology', 'Electronics & Communication', 'Electrical & Electronics', 'Electrical', 'Mechanical', 'Civil', 'Chemical', 'Automobile', 'Aeronautical', 'Biotechnology', 'Instrumentation', 'Industrial & Production', 'Artificial Intelligence & Data Science', 'Artificial Intelligence & Machine Learning', 'Information Science', 'Mechatronics', 'Other'],
  'B.Tech': ['Computer Science', 'Information Technology', 'Electronics & Communication', 'Electrical & Electronics', 'Electrical', 'Mechanical', 'Civil', 'Chemical', 'Automobile', 'Aeronautical', 'Biotechnology', 'Instrumentation', 'Artificial Intelligence & Data Science', 'Artificial Intelligence & Machine Learning', 'Cyber Security', 'Other'],
  'B.Sc': ['Computer Science', 'Information Technology', 'Mathematics', 'Physics', 'Chemistry', 'Biology', 'Biotechnology', 'Microbiology', 'Statistics', 'Electronics', 'Nursing', 'Agriculture', 'Hospitality', 'Other'],
  'BCA': ['Computer Applications', 'Data Science', 'Cloud Computing', 'Other'],
  'B.Com': ['General', 'Accounting & Finance', 'Banking & Insurance', 'Computer Applications', 'Taxation', 'Other'],
  'BBA / BBM': ['General', 'Finance', 'Marketing', 'Human Resources', 'International Business', 'Business Analytics', 'Other'],
  'B.A': ['English', 'Economics', 'History', 'Political Science', 'Psychology', 'Sociology', 'Journalism & Mass Communication', 'Hindi', 'Other'],
  'B.Arch': ['Architecture'],
  'B.Des': ['Fashion Design', 'Interior Design', 'Graphic / Communication Design', 'Product Design', 'UI/UX Design', 'Other'],
  'B.Pharm': ['Pharmacy'],
  'MBBS': ['Medicine'],
  'BDS': ['Dentistry'],
  'B.Ed': ['Education'],
  'LLB / BA LLB': ['Law'],
  'BHM': ['Hotel Management'],
  'Diploma': ['Computer Science', 'Mechanical', 'Civil', 'Electrical', 'Electronics', 'Automobile', 'Other'],
  'Other': ['Other']
};
const PG_DEGREES = {
  'M.E / M.Tech': ['Computer Science', 'Information Technology', 'Electronics', 'Electrical', 'Mechanical', 'Civil', 'VLSI', 'Data Science', 'Other'],
  'MCA': ['Computer Applications'],
  'MBA / PGDM': ['Finance', 'Marketing', 'Human Resources', 'Operations', 'Business Analytics', 'Information Technology', 'International Business', 'General', 'Other'],
  'M.Sc': ['Computer Science', 'Information Technology', 'Mathematics', 'Physics', 'Chemistry', 'Biotechnology', 'Data Science', 'Statistics', 'Other'],
  'M.Com': ['General', 'Accounting & Finance', 'Other'],
  'M.A': ['English', 'Economics', 'Psychology', 'Journalism & Mass Communication', 'Other'],
  'M.Des': ['Design'],
  'M.Pharm': ['Pharmacy'],
  'MD / MS': ['Medicine'],
  'LLM': ['Law'],
  'CA / CS / CMA': ['Chartered Accountancy', 'Company Secretary', 'Cost & Management Accountancy'],
  'Other': ['Other']
};
const DOCTORATES = ['Ph.D', 'M.Phil', 'Other Doctorate'];

const INDUSTRIES = ['IT Services & Consulting', 'Software Product', 'Internet / E-Commerce', 'BPO / KPO / ITES', 'Banking', 'Financial Services',
  'Fintech', 'Insurance', 'Accounting / Auditing', 'Education / Training', 'EdTech', 'Healthcare / Hospitals', 'Pharmaceutical / Life Sciences',
  'Medical Devices', 'Telecom', 'Electronics / Semiconductors', 'Automobile / Auto Components', 'Industrial Equipment / Machinery',
  'Manufacturing', 'Construction / Real Estate', 'Engineering & Infrastructure', 'Oil, Gas & Energy', 'Power / Renewable Energy',
  'Retail', 'FMCG', 'Textiles / Garments', 'Logistics / Transportation', 'Travel / Hospitality', 'Media / Entertainment',
  'Advertising / Marketing', 'Gaming', 'Legal', 'Recruitment / Staffing', 'Government / Public Sector', 'NGO / Social Services',
  'Agriculture', 'Aviation', 'Chemicals', 'Fresher / Not applicable', 'Other'];

const NOTICE_PERIODS = ['Immediately available', '15 days or less', '1 month', '2 months', '3 months', 'More than 3 months'];
/** Expected salary per year (INR). value = number stored; label shown. */
const EXPECTED_SALARY = [
  { value: 100000, label: 'Up to ₹1 LPA' }, { value: 200000, label: '₹2 LPA' }, { value: 300000, label: '₹3 LPA' },
  { value: 400000, label: '₹4 LPA' }, { value: 500000, label: '₹5 LPA' }, { value: 600000, label: '₹6 LPA' },
  { value: 800000, label: '₹8 LPA' }, { value: 1000000, label: '₹10 LPA' }, { value: 1200000, label: '₹12 LPA' },
  { value: 1500000, label: '₹15 LPA' }, { value: 2000000, label: '₹20 LPA' }, { value: 2500000, label: '₹25 LPA' },
  { value: 3000000, label: '₹30 LPA and above' }
];
const GRADUATION_YEARS = (() => { const y = new Date().getFullYear() + 5; return Array.from({ length: 50 }, (_, i) => y - i); })();
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Different spellings of the same city, so "Bangalore" finds jobs listed in "Bengaluru" and the other way round. */
const CITY_ALIASES = [['bangalore', 'bengaluru'], ['gurgaon', 'gurugram'], ['mysore', 'mysuru'], ['thiruvananthapuram', 'trivandrum'],
  ['visakhapatnam', 'vizag'], ['calicut', 'kozhikode'], ['belgaum', 'belagavi'], ['gulbarga', 'kalaburagi'], ['allahabad', 'prayagraj'],
  ['delhi', 'new delhi', 'delhi ncr'], ['kochi', 'cochin'], ['chennai', 'madras'], ['kolkata', 'calcutta'], ['pune', 'pimpri']];
/** Lower-case search terms for a city name as shown in the lists, e.g. "Calicut (Kozhikode)" -> ["calicut","kozhikode"]. */
function cityTerms(name) {
  const base = String(name || '').toLowerCase().replace(/\s*\(.*\)\s*$/, '').trim();
  const inner = (String(name || '').match(/\(([^)]+)\)/) || [])[1];
  const terms = new Set([base]);
  if (inner) terms.add(inner.toLowerCase().trim());
  CITY_ALIASES.forEach((g) => { if ([...terms].some((t) => g.includes(t))) g.forEach((x) => terms.add(x)); });
  return [...terms].filter(Boolean);
}

/** One stable key per city, whatever the spelling ("Bengaluru" and "Bangalore" give the same key). */
function cityKey(name) {
  const base = String(name || '').toLowerCase().replace(/\s*\(.*\)\s*$/, '').trim();
  const g = CITY_ALIASES.find((grp) => grp.includes(base));
  return g ? g[0] : base;
}

function all() {
  const { EMPLOYMENT_TYPES, WORK_MODES } = require('./categories');
  return {
    genders: GENDERS, countryCodes: COUNTRY_CODES, topCities: TOP_CITIES, otherCities: [...OTHER_CITIES, ...OUTSIDE_INDIA],
    functionalAreas: FUNCTIONAL_AREAS, totalExperience: TOTAL_EXPERIENCE, highestQualifications: HIGHEST_QUALIFICATIONS,
    ugDegrees: UG_DEGREES, pgDegrees: PG_DEGREES, doctorates: DOCTORATES, industries: INDUSTRIES, noticePeriods: NOTICE_PERIODS,
    expectedSalary: EXPECTED_SALARY, graduationYears: GRADUATION_YEARS, months: MONTHS,
    employmentTypes: EMPLOYMENT_TYPES, workModes: WORK_MODES,
    skills: require('./skills').SKILLS.map((s) => s.name).sort((a, b) => a.localeCompare(b))
  };
}

module.exports = {
  cityKey, cityTerms, GENDERS, COUNTRY_CODES, TOP_CITIES, ALL_CITIES, FUNCTIONAL_AREAS, TOTAL_EXPERIENCE, EXPERIENCE_YEARS, HIGHEST_QUALIFICATIONS,
  UG_DEGREES, PG_DEGREES, DOCTORATES, INDUSTRIES, NOTICE_PERIODS, EXPECTED_SALARY, GRADUATION_YEARS, MONTHS, all
};
