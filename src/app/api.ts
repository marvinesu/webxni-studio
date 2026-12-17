import type { AgentFixtureData, AgentFixtureTool, BlogDraft, BlogVersionInfo, BlogStage, Business, Lead, LeadAssignee, LeadNote, MediaAsset, PublicationData, ReportingData, ReportingPeriod, ReportingProvider, ReportingState, SeoInsight, SeoKeyword, SettingsData, SettingsMember, SettingsRole, SiteOnboardingDiscovery, Website, WebsiteDraft, WebsiteOnboardingDraft } from '../shared/types';

export type Workspace = {
  business: Business;
  websites: Website[];
  leads: Lead[];
  drafts: BlogDraft[];
  seoKeywords: SeoKeyword[];
  seoInsights: SeoInsight[];
  leadAssignees: LeadAssignee[];
  fixtureMode: boolean;
  permissions: { owner: boolean; admin: boolean; businessWide: boolean; leadUpdate: boolean; leadExport: boolean };
};

export type SessionInfo = {
  userId: string;
  email: string;
  displayName: string;
  memberships: Array<{ role: SettingsRole; businessId: string | null; websiteId?:string|null }>;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: 'Request failed' })) as { error?: string };
    throw new Error(body.error ?? 'Request failed');
  }
  return response.json() as Promise<T>;
}

export const api = {
  session: () => request<{ session: SessionInfo }>('/api/session'),
  businesses: () => request<{ businesses: Business[] }>('/api/businesses'),
  workspace: (businessId: string,websiteId?:string) => request<Workspace>(`/api/businesses/${businessId}/workspace`+(websiteId?'?websiteId='+encodeURIComponent(websiteId):'')),
  discoverWebsite: (businessId: string, websiteId: string) =>
    request<{ discovery: SiteOnboardingDiscovery }>(`/api/businesses/${businessId}/websites/${websiteId}/onboarding/discovery`),
  importDiscoveredMedia: (businessId: string, websiteId: string, sourceUrl: string, altText: string) =>
    request<{ asset: MediaAsset }>(`/api/businesses/${businessId}/websites/${websiteId}/onboarding/media-import`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceUrl, altText }),
    }),
  onboardingDrafts: (businessId: string) =>
    request<{ drafts: WebsiteOnboardingDraft[] }>(`/api/businesses/${businessId}/onboarding`),
  createOnboardingDraft: (businessId: string, input: {
    name: string; canonicalDomain: string; repository: string | null; productionBranch: string; adapter: Website['adapter'];
  }) => request<{ drafts: WebsiteOnboardingDraft[] }>(`/api/businesses/${businessId}/onboarding`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }),
  onboardingAction: (businessId: string, draftId: string, action: 'approve' | 'register') =>
    request<{ drafts: WebsiteOnboardingDraft[]; websiteId?: string }>(`/api/businesses/${businessId}/onboarding/${draftId}/${action}`, { method: 'POST' }),
  createBlogPost: (businessId: string, input: {
    websiteId: string;
    title: string;
    slug: string;
    stage: BlogStage;
    brief: BlogDraft['brief'];
    research: BlogDraft['research'];
    content: BlogDraft['content'];
  }) => request<{ post: BlogDraft }>(`/api/businesses/${businessId}/blog/posts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }),
  blogTopics: (business:string, site:string) =>
    request<import('../shared/article-text').TopicIndex>(`/api/businesses/${business}/blog/posts?topics=${encodeURIComponent(site)}`),
  blogHistory: (business: string, post: string, before?: number) =>
    request<{versions: BlogVersionInfo[]; before:number|null; current:number}>(
      `/api/businesses/${business}/blog/posts/${post}?history=1${before?'&before='+before:''}`),
  blogVersion: (business: string, post: string, version?: number) =>
    request<{post: BlogDraft}>(`/api/businesses/${business}/blog/posts/${post}${version?'?version='+version:''}`),
  restoreBlogPost: (post: BlogDraft, restoreVersion: number) =>
    request<{post: BlogDraft}>(`/api/businesses/${post.businessId}/blog/posts/${post.id}`, {
      method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({websiteId:post.websiteId,version:post.version,restoreVersion}),
    }),
  updateBlogPost: (businessId: string, postId: string, input: {
    version: number | undefined;
    websiteId: string;
    title: string;
    slug: string;
    stage: BlogStage;
    brief: BlogDraft['brief'];
    research: BlogDraft['research'];
    content: BlogDraft['content'];
  }) => request<{ post: BlogDraft }>(`/api/businesses/${businessId}/blog/posts/${postId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }),
  lead: (businessId: string, leadId: string) => request<{ lead: Lead; notes: LeadNote[] }>(
    `/api/businesses/${businessId}/leads/${leadId}`,
  ),
  updateLead: (businessId: string, leadId: string, input: { status: Lead['status']; assignedTo: string | null }) =>
    request<{ lead: Lead }>(`/api/businesses/${businessId}/leads/${leadId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  addLeadNote: (businessId: string, leadId: string, body: string) =>
    request<{ note: LeadNote }>(`/api/businesses/${businessId}/leads/${leadId}/notes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body }),
    }),
  leadExportUrl: (businessId: string) => `/api/businesses/${businessId}/leads/export.csv`,
  settings: (businessId: string) => request<SettingsData>(`/api/businesses/${businessId}/settings`),
  inviteMember: (businessId: string, input: { name: string; email: string; websiteId?: string; role: Exclude<SettingsRole, 'webxni_admin'> }) =>
    request<{ member: SettingsMember }>(`/api/businesses/${businessId}/settings/members`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  updateMemberRole: (businessId: string, membershipId: string, role: Exclude<SettingsRole, 'webxni_admin'>) =>
    request<{ member: SettingsMember }>(`/api/businesses/${businessId}/settings/members/${membershipId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role }),
    }),
  revokeMember: (businessId: string, membershipId: string) =>
    request<{ revoked: boolean }>(`/api/businesses/${businessId}/settings/members/${membershipId}/revoke`, { method: 'POST' }),
  connectMockOAuth: (businessId: string, accountLabel: string) =>
    request<SettingsData>(`/api/businesses/${businessId}/settings/connections/mock_oauth/connect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountLabel }),
    }),
  revokeConnection: (businessId: string) =>
    request<SettingsData>(`/api/businesses/${businessId}/settings/connections/mock_oauth/revoke`, { method: 'POST' }),
  reporting: (businessId: string, websiteId: string, period: ReportingPeriod) =>
    request<ReportingData>(`/api/businesses/${businessId}/reporting?websiteId=${encodeURIComponent(websiteId)}&period=${period}`),
  setReportingFixtureState: (businessId: string, provider: ReportingProvider, websiteId: string, period: ReportingPeriod, state: ReportingState) =>
    request<ReportingData>(`/api/businesses/${businessId}/reporting/test-state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider, websiteId, period, state }),
    }),
  addSeoKeyword: (businessId: string, input: {
    websiteId: string;
    keyword: string;
    location: string;
    targetUrl: string;
  }) => request<{ keyword: SeoKeyword }>(`/api/businesses/${businessId}/seo/keywords`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }),
  runSeoAudit: (businessId: string) => request<{
    run: { runId: string; websitesChecked: number; findingsCreated: number };
    insights: SeoInsight[];
  }>(`/api/businesses/${businessId}/seo/audit`, { method: 'POST' }),
  saveWebsiteDraft: (businessId: string, websiteId: string, input: {
    pagePath: string;
    pageTitle: string;
    metaDescription: string;
    headline: string;
    summary: string;
    visualBlocks?: Array<{ id: string; type: 'text' | 'cta'; heading: string; body: string }>;
  }) => request<{ revision: WebsiteDraft }>(`/api/businesses/${businessId}/websites/${websiteId}/revisions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }),
  publication: (businessId: string, websiteId: string) =>
    request<PublicationData>(`/api/businesses/${businessId}/websites/${websiteId}/publication`),
  prepareFixturePreview: (businessId: string, websiteId: string, revisionId: string) =>
    request<PublicationData>(`/api/businesses/${businessId}/websites/${websiteId}/revisions/${revisionId}/fixture-preview`, { method: 'POST' }),
  approveFixtureRevision: (businessId: string, websiteId: string, revisionId: string) =>
    request<PublicationData>(`/api/businesses/${businessId}/websites/${websiteId}/revisions/${revisionId}/fixture-approve`, { method: 'POST' }),
  publishFixtureRevision: (businessId: string, websiteId: string, revisionId: string, simulateFailure = false) =>
    request<PublicationData & { outcome?: 'failed' | 'published' }>(`/api/businesses/${businessId}/websites/${websiteId}/revisions/${revisionId}/fixture-publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ simulateFailure }),
    }),
  rollbackFixtureRelease: (businessId: string, websiteId: string, releaseId: string) =>
    request<PublicationData>(`/api/businesses/${businessId}/websites/${websiteId}/releases/${releaseId}/fixture-rollback`, { method: 'POST' }),
  media: (businessId: string) => request<{ assets: MediaAsset[] }>(`/api/businesses/${businessId}/media`),
  uploadMedia: (businessId: string, file: File, altText: string, websiteId:string) => {
    const body = new FormData();
    body.set('websiteId',websiteId);
    body.set('file', file);
    body.set('altText', altText);
    return request<{ asset: MediaAsset }>(`/api/businesses/${businessId}/media`, { method: 'POST', body });
  },
  archiveMedia: (businessId: string, assetId: string) => request<{ archived: boolean }>(
    `/api/businesses/${businessId}/media/${assetId}/archive`,
    { method: 'POST' },
  ),
  agentPlan: (businessId: string, prompt: string) => request<{
    status: string;
    summary: string;
    steps: string[];
  }>('/api/agent/plan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ businessId, prompt }),
  }),
  agentTasks: (businessId: string, websiteId: string) =>
    request<AgentFixtureData>(`/api/businesses/${businessId}/agent/tasks?websiteId=${encodeURIComponent(websiteId)}`),
  createAgentTask: (businessId: string, input: {
    websiteId: string;
    requestedTool: AgentFixtureTool | string;
    requestText: string;
    sourceContent: string;
    pagePath: string;
  }) => request<AgentFixtureData>(`/api/businesses/${businessId}/agent/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }),
  reviewAgentTask: (businessId: string, taskId: string, action: 'approve' | 'deny' | 'revoke', proposalDigest: string | null) =>
    request<AgentFixtureData>(`/api/businesses/${businessId}/agent/tasks/${taskId}/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ proposalDigest }),
    }),
};
