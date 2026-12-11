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

export const settingsTestBusinesses: Business[] = [
  { id: 'demo-alpha', name: 'Fictitious Alpha Services', industry: 'Test Services', siteCount: 2, status: 'active', accent: '#0d9488' },
  { id: 'demo-beta', name: 'Fictitious Beta Works', industry: 'Test Services', siteCount: 1, status: 'active', accent: '#7c3aed' },
];

export const settingsTestWebsites: Website[] = [
  { id: 'demo-alpha-main', businessId: 'demo-alpha', name: 'Fictitious Alpha Site', domain: 'alpha.example.test', repository: 'example/fictitious-alpha', adapter: 'astro-structured', deployment: 'setup' },
  { id: 'demo-alpha-secondary', businessId: 'demo-alpha', name: 'Fictitious Alpha Local', domain: 'local.alpha.example.test', repository: 'example/fictitious-alpha-local', adapter: 'astro-structured', deployment: 'setup' },
  { id: 'demo-beta-main', businessId: 'demo-beta', name: 'Fictitious Beta Site', domain: 'beta.example.test', repository: 'example/fictitious-beta', adapter: 'astro-structured', deployment: 'setup' },
];

export const leads: Lead[] = [
  { id: 'lead-101', businessId: 'daniels', websiteId: 'daniels-main', websiteName: "Daniel's Lock & Key", name: 'Jordan M.', phone: null, email: null, source: 'Contact form', service: 'Car lockout', message: null, status: 'new', assignedTo: null, assignedName: null, noteCount: 0, createdAt: '18 min ago', updatedAt: '18 min ago' },
  { id: 'lead-102', businessId: 'daniels', websiteId: 'daniels-main', websiteName: "Daniel's Lock & Key", name: 'Alex R.', phone: null, email: null, source: 'Call click', service: 'Residential rekey', message: null, status: 'contacted', assignedTo: null, assignedName: null, noteCount: 0, createdAt: '2 hr ago', updatedAt: '2 hr ago' },
  { id: 'lead-201', businessId: 'caliview', websiteId: 'caliview-main', websiteName: 'Cali View Builders', name: 'Priya S.', phone: null, email: null, source: 'Free estimate', service: 'Kitchen remodel', message: null, status: 'qualified', assignedTo: null, assignedName: null, noteCount: 0, createdAt: '42 min ago', updatedAt: '42 min ago' },
  { id: 'lead-202', businessId: 'caliview', websiteId: 'caliview-main', websiteName: 'Cali View Builders', name: 'Marco T.', phone: null, email: null, source: 'Google Ads', service: 'ADU', message: null, status: 'new', assignedTo: null, assignedName: null, noteCount: 0, createdAt: '3 hr ago', updatedAt: '3 hr ago' },
];

export const blogDrafts: BlogDraft[] = [
  { id: 'post-101', businessId: 'daniels', websiteId: 'daniels-main', websiteName: "Daniel's Lock & Key", title: 'What to do before calling a locksmith for a car lockout', slug: 'before-calling-locksmith-car-lockout', stage: 'review', brief: { audience: '', intent: '', primaryKeyword: '', outline: [] }, research: { notes: '', sources: [] }, content: { body: '', metaTitle: '', metaDescription: '' }, updatedAt: 'Today' },
  { id: 'post-102', businessId: 'daniels', websiteId: 'daniels-main', websiteName: "Daniel's Lock & Key", title: 'Rekey or replace: which option fits your new home?', slug: 'rekey-or-replace-new-home', stage: 'research', brief: { audience: '', intent: '', primaryKeyword: '', outline: [] }, research: { notes: '', sources: [] }, content: { body: '', metaTitle: '', metaDescription: '' }, updatedAt: 'Yesterday' },
  { id: 'post-201', businessId: 'caliview', websiteId: 'caliview-main', websiteName: 'Cali View Builders', title: 'Planning an ADU in Los Angeles: first decisions', slug: 'planning-adu-los-angeles', stage: 'draft', brief: { audience: '', intent: '', primaryKeyword: '', outline: [] }, research: { notes: '', sources: [] }, content: { body: '', metaTitle: '', metaDescription: '' }, updatedAt: 'Today' },
  { id: 'post-202', businessId: 'caliview', websiteId: 'caliview-main', websiteName: 'Cali View Builders', title: 'Kitchen remodel scope checklist', slug: 'kitchen-remodel-scope-checklist', stage: 'idea', brief: { audience: '', intent: '', primaryKeyword: '', outline: [] }, research: { notes: '', sources: [] }, content: { body: '', metaTitle: '', metaDescription: '' }, updatedAt: 'Nov 29' },
];
