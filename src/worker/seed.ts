import type { BlogDraft, Business, Lead, Website } from '../shared/types';

export const businesses: Business[] = [
  { id: 'daniels', name: "Daniel's Lock & Key", industry: 'Locksmith', siteCount: 1, status: 'active', accent: '#eab308' },
  { id: 'caliview', name: 'Cali View Builders', industry: 'General Contractor', siteCount: 3, status: 'active', accent: '#a855f7' },
  { id: 'gabis', name: 'Gabis Locksmith Services', industry: 'Locksmith', siteCount: 1, status: 'setup', accent: '#f97316' },
];

export const websites: Website[] = [
  { id: 'daniels-main', businessId: 'daniels', name: "Daniel's Lock & Key", domain: 'danielslockkey.com', repository: 'marvinesu/daniellock-key', adapter: 'astro-structured', deployment: 'healthy' },
  { id: 'caliview-main', businessId: 'caliview', name: 'Cali View Builders', domain: 'caliviewbuilders.com', repository: 'caliviewbuilders/website', adapter: 'astro-structured', deployment: 'healthy' },
  { id: 'caliview-landscape', businessId: 'caliview', name: 'Cali View Landscape', domain: 'caliviewlandscape.com', repository: 'caliviewbuilders/caliview-landscape', adapter: 'astro-structured', deployment: 'healthy' },
  { id: 'caliview-roofing', businessId: 'caliview', name: 'CV Roofing & Waterproofing', domain: 'cvroofingwaterproofing.com', repository: 'caliviewbuilders/cv-roofing-waterproofing', adapter: 'astro-structured', deployment: 'healthy' },
  { id: 'gabis-main', businessId: 'gabis', name: 'Gabis Locksmith Services', domain: 'gabislocksmithservices.com', repository: 'marvinesu/gabis-locksmith-services', adapter: 'static-html', deployment: 'attention' },
];

export const leads: Lead[] = [
  { id: 'lead-101', businessId: 'daniels', name: 'Jordan M.', source: 'Contact form', service: 'Car lockout', status: 'new', createdAt: '18 min ago' },
  { id: 'lead-102', businessId: 'daniels', name: 'Alex R.', source: 'Call click', service: 'Residential rekey', status: 'contacted', createdAt: '2 hr ago' },
  { id: 'lead-201', businessId: 'caliview', name: 'Priya S.', source: 'Free estimate', service: 'Kitchen remodel', status: 'qualified', createdAt: '42 min ago' },
  { id: 'lead-202', businessId: 'caliview', name: 'Marco T.', source: 'Google Ads', service: 'ADU', status: 'new', createdAt: '3 hr ago' },
];

export const blogDrafts: BlogDraft[] = [
  { id: 'post-101', businessId: 'daniels', websiteId: 'daniels-main', websiteName: "Daniel's Lock & Key", title: 'What to do before calling a locksmith for a car lockout', slug: 'before-calling-locksmith-car-lockout', stage: 'review', brief: { audience: '', intent: '', primaryKeyword: '', outline: [] }, research: { notes: '', sources: [] }, content: { body: '', metaTitle: '', metaDescription: '' }, updatedAt: 'Today' },
  { id: 'post-102', businessId: 'daniels', websiteId: 'daniels-main', websiteName: "Daniel's Lock & Key", title: 'Rekey or replace: which option fits your new home?', slug: 'rekey-or-replace-new-home', stage: 'research', brief: { audience: '', intent: '', primaryKeyword: '', outline: [] }, research: { notes: '', sources: [] }, content: { body: '', metaTitle: '', metaDescription: '' }, updatedAt: 'Yesterday' },
  { id: 'post-201', businessId: 'caliview', websiteId: 'caliview-main', websiteName: 'Cali View Builders', title: 'Planning an ADU in Los Angeles: first decisions', slug: 'planning-adu-los-angeles', stage: 'draft', brief: { audience: '', intent: '', primaryKeyword: '', outline: [] }, research: { notes: '', sources: [] }, content: { body: '', metaTitle: '', metaDescription: '' }, updatedAt: 'Today' },
  { id: 'post-202', businessId: 'caliview', websiteId: 'caliview-main', websiteName: 'Cali View Builders', title: 'Kitchen remodel scope checklist', slug: 'kitchen-remodel-scope-checklist', stage: 'idea', brief: { audience: '', intent: '', primaryKeyword: '', outline: [] }, research: { notes: '', sources: [] }, content: { body: '', metaTitle: '', metaDescription: '' }, updatedAt: 'Nov 29' },
];
