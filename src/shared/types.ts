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
  canEdit?: boolean;
  canReview?: boolean;
  deployment: 'healthy' | 'attention' | 'setup';
};

export type DiscoveredPage = {
  url: string;
  path: string;
  title: string | null;
  headline: string | null;
  metaDescription: string | null;
  source: 'sitemap' | 'homepage-link' | 'homepage';
};

export type DiscoveredMedia = {
  kind?: "image" | "video";
  url: string;
  sourcePage: string;
  altText: string;
  sameHost: boolean;
};

export type SiteOnboardingDiscovery = {
  websiteId: string;
  domain: string;
  checkedAt: string;
  state: 'ready' | 'partial' | 'unavailable';
  homepageStatus: number | null;
  robotsStatus: number | null;
  robotsAllowsSampling: boolean;
  sitemapUrls: string[];
  pages: DiscoveredPage[];
  media: DiscoveredMedia[];
  contentSignals: string[];
  errors: string[];
  limits: { pagesReturned: number; pagesSampled: number; mediaReturned: number };
};

export type WebsiteOnboardingDraft = {
  id: string;
  businessId: string;
  name: string;
  canonicalDomain: string;
  repository: string | null;
  productionBranch: string;
  adapter: Website['adapter'];
  state: 'draft' | 'approved' | 'registered' | 'rejected';
  websiteId: string | null;
  createdAt: string;
  approvedAt: string | null;
};

export type Lead = {
  id: string;
  businessId: string;
  websiteId: string;
  websiteName: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  source: string;
  service: string | null;
  message: string | null;
  status: 'new' | 'assigned' | 'contacted' | 'qualified' | 'estimate' | 'won' | 'lost' | 'spam' | 'archived';
  assignedTo: string | null;
  assignedName: string | null;
  noteCount: number;
  path?:string|null;campaign?:string|null;callStatus?:string|null;durationSeconds?:number|null;notification?:string|null;
  createdAt: string;
  updatedAt: string;
};

export type LeadNote = {
  id: string;
  body: string;
  authorId: string;
  authorName: string;
  createdAt: string;
};

export type LeadAssignee = { id: string; name: string; role: string };

export type SettingsRole = 'webxni_admin' | 'business_owner' | 'editor' | 'reviewer';

export type SettingsMember = {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: SettingsRole;
  scope: 'global' | 'business' | 'site';
  websiteId?: string | null;
  createdAt: string;
};

export type SettingsConnection = {
  provider: 'mock_oauth';
  label: string;
  description: string;
  status: 'connected' | 'disconnected' | 'error';
  accountLabel: string | null;
  available: boolean;
  updatedAt: string | null;
};

export type SettingsAuditEvent = {
  id: string;
  action: string;
  actorName: string;
  targetId: string | null;
  createdAt: string;
};

export type SettingsData = {
  members: SettingsMember[];
  connections: SettingsConnection[];
  audit: SettingsAuditEvent[];
  permissions: {
    manageTeam: boolean;
    manageOwners: boolean;
    manageConnections: boolean;
  };
};

export type ReportingProvider = 'search_console' | 'ga4';
export type ReportingPeriod = '7d' | '28d' | '90d';
export type ReportingState = 'connected' | 'disconnected' | 'empty' | 'stale' | 'revoked' | 'error' | 'unavailable';

export type ReportingMetric = {
  key: string;
  label: string;
  value: number;
  format: 'integer' | 'decimal' | 'percent';
  description: string;
};

export type ReportingProviderResult = {
  provider: ReportingProvider;
  label: string;
  state: ReportingState;
  stateMessage: string;
  property: null | {
    websiteId: string;
    displayName: string;
    propertyKey: string;
  };
  period: null | {
    key: ReportingPeriod;
    start: string;
    end: string;
    label: string;
  };
  metrics: ReportingMetric[];
  lastSyncedAt: string | null;
  proposedReadScope: string;
};

export type ReportingData = {
  fixtureMode: boolean;
  dataLabel: string;
  websites: Array<{ id: string; name: string; domain: string }>;
  selectedWebsiteId: string;
  selectedPeriod: ReportingPeriod;
  providers: ReportingProviderResult[];
  permissions: { read: boolean; manageFixtures: boolean };
};

export type BlogStage = 'idea' | 'research' | 'draft' | 'review';

export type BlogVersionInfo = {
  version: number;
  title: string;
  stage: BlogStage;
  origin: 'baseline' | 'agent' | 'user' | 'restored';
  editor: string | null;
  restoredFrom: number | null;
  savedAt: string;
};

export type BlogDraft = {
  id: string;
  version?: number;
  businessId: string;
  websiteId: string;
  websiteName: string;
  title: string;
  slug: string;
  stage: BlogStage;
  brief: {
    audience: string;
    intent: string;
    primaryKeyword: string;
    outline: string[];
  };
  research: {
    notes: string;
    sources: Array<{ url: string; title?: string }>;
  };
  content: {
    body: string;
    metaTitle: string;
    metaDescription: string;
  };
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

export type WebsiteRevisionState = 'draft' | 'preview' | 'approved' | 'published' | 'failed' | 'rolled_back';

export type WebsiteDraft = {
  id: string;
  state: WebsiteRevisionState;
  summary: string;
  payload: {
    kind: 'page-content';
    pagePath: string;
    fields: { pageTitle: string; metaDescription: string; headline: string };
    website: { id: string; domain: string; repository: string; adapter: string };
  };
  createdAt: string;
};

export type PublicationRevision = WebsiteDraft & {
  repository: string;
  preview: null | {
    fixtureCommitSha: string;
    targetBranch: string;
    revisionDigest: string;
    diff: Array<{ field: string; before: string; after: string }>;
    createdAt: string;
  };
  approval: null | {
    approvedBy: string;
    revisionDigest: string;
    createdAt: string;
  };
};

export type PublicationRelease = {
  id: string;
  revisionId: string | null;
  fixtureCommitSha: string;
  repository: string;
  status: 'active' | 'superseded' | 'rolled_back';
  previousReleaseId: string | null;
  createdAt: string;
};

export type PublicationAttempt = {
  id: string;
  action: 'publish' | 'rollback';
  status: 'succeeded' | 'failed';
  revisionId: string | null;
  errorMessage: string | null;
  createdAt: string;
};

export type PublicationAuditEvent = {
  id: string;
  action: string;
  actorName: string;
  targetId: string | null;
  createdAt: string;
};

export type PublicationData = {
  fixtureMode: boolean;
  adapterLabel: string;
  website: { id: string; name: string; domain: string; repository: string; productionBranch: string };
  revisions: PublicationRevision[];
  currentRelease: PublicationRelease | null;
  releases: PublicationRelease[];
  attempts: PublicationAttempt[];
  audit: PublicationAuditEvent[];
  permissions: { preparePreview: boolean; approve: boolean; publish: boolean; rollback: boolean };
};

export type AgentFixtureTool = 'read_site_context' | 'preview_page_change' | 'propose_page_draft';
export type AgentFixtureTaskStatus = 'proposed' | 'approved' | 'denied' | 'revoked';

export type AgentFixtureProposal = {
  kind: 'page-draft-proposal';
  websiteId: string;
  repository: string;
  pagePath: string;
  fields: { pageTitle: string; metaDescription: string; headline: string };
  sourceExcerpt: string;
  boundary: string;
};

export type AgentFixtureTask = {
  id: string;
  businessId: string;
  websiteId: string;
  websiteName: string;
  requestedTool: string;
  toolAllowed: boolean;
  status: AgentFixtureTaskStatus;
  requestText: string;
  pagePath: string;
  requestDigest: string;
  proposal: AgentFixtureProposal | null;
  proposalDigest: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AgentFixtureAuditEvent = {
  id: string;
  action: string;
  actorName: string;
  targetId: string | null;
  createdAt: string;
};

export type AgentFixtureData = {
  fixtureMode: boolean;
  allowedTools: Array<{ id: AgentFixtureTool; label: string; description: string }>;
  websites: Array<{ id: string; name: string; repository: string }>;
  selectedWebsiteId: string;
  tasks: AgentFixtureTask[];
  audit: AgentFixtureAuditEvent[];
  permissions: { request: boolean; review: boolean; revoke: boolean };
};

export type MediaAsset = {
  websiteId: string | null;
  project?: string;
  status?: "active" | "archived";
  uses?: number;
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
