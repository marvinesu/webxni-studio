export type Business = {
  id: string;
  name: string;
  industry: string;
  siteCount: number;
  status: 'active' | 'setup';
  accent: string;
};

export type Website = {
  id: string;
  businessId: string;
  name: string;
  domain: string;
  repository: string;
  adapter: 'astro-structured' | 'static-html' | 'node-astro' | 'custom';
  deployment: 'healthy' | 'attention' | 'setup';
};

export type Lead = {
  id: string;
  businessId: string;
  name: string;
  source: string;
  service: string;
  status: 'new' | 'contacted' | 'qualified' | 'won';
  createdAt: string;
};

export type BlogDraft = {
  id: string;
  businessId: string;
  title: string;
  stage: 'idea' | 'research' | 'draft' | 'review' | 'scheduled';
  updatedAt: string;
};

export type SeoKeyword = {
  id: string;
  websiteId: string;
  websiteName: string;
  keyword: string;
  location: string;
  targetUrl: string;
  position: number | null;
  previousPosition: number | null;
  searchVolume: number | null;
  impressions: number | null;
  clicks: number | null;
  checkedAt: string | null;
};

export type SeoInsight = {
  id: string;
  websiteId: string;
  websiteName: string;
  domain: string;
  score: number;
  category: 'technical' | 'content' | 'structured_data' | 'ai_visibility';
  severity: 'critical' | 'warning' | 'opportunity';
  title: string;
  recommendation: string;
  evidence: string;
  checkedAt: string;
};

export type WebsiteDraft = {
  id: string;
  state: 'draft';
  summary: string;
  payload: {
    kind: 'page-content';
    pagePath: string;
    fields: { pageTitle: string; metaDescription: string; headline: string };
    website: { id: string; domain: string; repository: string; adapter: string };
  };
  createdAt: string;
};

export type MediaAsset = {
  id: string;
  mediaType: 'image' | 'video' | 'document';
  filename: string;
  mimeType: string;
  bytes: number;
  altText: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  contentUrl: string;
};
