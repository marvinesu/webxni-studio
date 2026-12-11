import type { BlogDraft, BlogStage, Business, Lead, MediaAsset, SeoInsight, SeoKeyword, Website, WebsiteDraft } from '../shared/types';

export type Workspace = {
  business: Business;
  websites: Website[];
  leads: Lead[];
  drafts: BlogDraft[];
  seoKeywords: SeoKeyword[];
  seoInsights: SeoInsight[];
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
  businesses: () => request<{ businesses: Business[] }>('/api/businesses'),
  workspace: (businessId: string) => request<Workspace>(`/api/businesses/${businessId}/workspace`),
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
  updateBlogPost: (businessId: string, postId: string, input: {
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
  }) => request<{ revision: WebsiteDraft }>(`/api/businesses/${businessId}/websites/${websiteId}/revisions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }),
  media: (businessId: string) => request<{ assets: MediaAsset[] }>(`/api/businesses/${businessId}/media`),
  uploadMedia: (businessId: string, file: File, altText: string) => {
    const body = new FormData();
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
};
