import type { SettingsRole } from '../shared/types';

// Only a deployment marked production may write to a live site. Integration tests
// supply an isolated transport. A local settings-test server doesn't get that grant.
export const canPublish=(env:import('./router').Env)=>env.APP_ENV==='production'||
  (env.APP_ENV==='test'&&typeof env.PROVIDER_FETCH==='function');

export type Grant = { role: SettingsRole; businessId: string | null; websiteId?: string | null };
export type Session = { userId: string; email: string; displayName: string; memberships: Grant[]; service?: boolean };

export const isAdmin = (s: Session) => !s.service && s.memberships.some(g => g.role === 'webxni_admin' && g.businessId === null);
export const isOwner = (s: Session, b: string) => isAdmin(s) || (!s.service &&
  s.memberships.some(g => g.businessId === b && g.role === 'business_owner' && !g.websiteId));
export const businessWide = (s: Session, b: string) => isAdmin(s) ||
  s.memberships.some(g => g.businessId === b && !g.websiteId && !s.service);

export function canSite(s: Session, b: string, id: string, action: 'read' | 'edit' | 'review' | 'leads' = 'read') {
  if (isOwner(s, b)) return true;
  return s.memberships.some(g => g.businessId === b && (g.websiteId === id || (!g.websiteId && !s.service)) &&
    (action === 'read' || (!s.service && (action === 'review' ? g.role === 'reviewer' : g.role === 'editor'))));
}

export function scoped<T extends { websiteId: string }>(s: Session, b: string, rows: T[], action: 'read' | 'leads' = 'read') {
  return rows.filter(r => canSite(s, b, r.websiteId, action));
}

export function audit(db: D1Database, business: string, actor: string, event: string,
  type: string, target: string, details: Record<string, unknown> = {}, actorType: 'user' | 'agent' | 'system' = 'user') {
  return db.prepare(`INSERT INTO audit_events
    (id,organization_id,business_id,actor_id,actor_type,action,target_type,target_id,details_json)
    VALUES (?,'webxni',?,?,?,?,?,?,?)`)
    .bind(crypto.randomUUID(), business, actor, actorType, event, type, target, JSON.stringify(details));
}

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function requireAccess(value: unknown, message = 'Access denied'): asserts value {
  if (!value) throw new HttpError(403, message);
}

export function fail(status: number, message: string): never { throw new HttpError(status, message); }

export const safeHeaders = {
  'cache-control': 'private, no-store',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex,nofollow',
  'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
export const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: safeHeaders });

export async function readBody(request: Request, maxBytes = 100_000) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) fail(415, 'Send JSON');
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'Missing request body');
  const decoder = new TextDecoder();
  let data = '', bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) { await reader.cancel(); fail(413, 'Request too large'); }
    data += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(data + decoder.decode()) as unknown; }
  catch { fail(400, 'Invalid JSON'); }
}

export async function digest(value: string | Uint8Array) {
  const data = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  const bytes = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

export async function rate(db: D1Database, key: string, max: number, seconds = 60) {
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare(`INSERT INTO request_limits(bucket,expires_at,hits) VALUES (?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET hits = CASE WHEN expires_at <= ? THEN 1 ELSE hits+1 END,
      expires_at=CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END RETURNING hits`)
    .bind(key, now + seconds, now, now).first<{hits:number}>();
  if (!row || row.hits > max) fail(429, 'Request limit reached. Try later.');
}
