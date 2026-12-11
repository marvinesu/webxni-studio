import type { BlogDraft, Business, Lead, Website } from '../shared/types';

export type Workspace = {
  business: Business;
  websites: Website[];
  leads: Lead[];
  drafts: BlogDraft[];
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
