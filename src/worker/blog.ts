import { parseJsonObject } from './json-fields';
import { z } from 'zod';
import { blogTopics } from './blog-topics';
import { audit, canSite, fail, readBody, requireAccess, respond, scoped, type Session } from './policy';
import { blogDrafts } from './seed';
import type { Env } from './router';
import type { BlogVersionInfo } from '../shared/types';
import { researchUrl } from '../shared/article-text';

interface BlogPostRow {
  id: string;
  business_id: string;
  website_id: string;
  website_name: string;
  title: string;
  slug: string;
  draft_version: number;
  stage: 'idea' | 'research' | 'draft' | 'review';
  brief_json: string;
  research_json: string;
  content_json: string;
  updated_at: string;
}

const mapBlogPost = (row: BlogPostRow) => {
  const brief = parseJsonObject(row.brief_json);
  const research = parseJsonObject(row.research_json);
  const content = parseJsonObject(row.content_json);
  return {
    id: row.id,
    version: row.draft_version,
    businessId: row.business_id,
    websiteId: row.website_id,
    websiteName: row.website_name,
    title: row.title,
    slug: row.slug,
    stage: row.stage,
    brief: {
      audience: typeof brief.audience === 'string' ? brief.audience : '',
      intent: typeof brief.intent === 'string' ? brief.intent : '',
      primaryKeyword: typeof brief.primaryKeyword === 'string' ? brief.primaryKeyword : '',
      outline: Array.isArray(brief.outline) ? brief.outline.filter((item): item is string => typeof item === 'string') : [],
    },
    research: {
      notes: typeof research.notes === 'string' ? research.notes : '',
      sources: Array.isArray(research.sources)
        ? research.sources.filter((item): item is { url: string; title?: string } => Boolean(item && typeof item === 'object' && typeof (item as { url?: unknown }).url === 'string'))
        : [],
    },
    content: {
      body: typeof content.body === 'string' ? content.body : '',
      metaTitle: typeof content.metaTitle === 'string' ? content.metaTitle : '',
      metaDescription: typeof content.metaDescription === 'string' ? content.metaDescription : '',
    },
    updatedAt: row.updated_at,
  };
};

export async function getBlogPosts(env: Env, businessId: string) {
  if (!env.WEBXNI_DB) return blogDrafts.filter(item => item.businessId === businessId);
  const result = await env.WEBXNI_DB.prepare(
    `SELECT p.id, w.business_id, p.website_id, w.name AS website_name, p.title, p.slug,
            p.stage, p.draft_version, p.brief_json, p.research_json, p.content_json, p.updated_at
     FROM blog_posts p
     JOIN websites w ON w.id = p.website_id AND w.status!='archived'
     WHERE w.status!='archived' AND w.business_id = ? AND p.stage IN ('idea', 'research', 'draft', 'review')
     ORDER BY p.updated_at DESC`,
  ).bind(businessId).all<BlogPostRow>();
  return result.results.map(mapBlogPost);
}

const versionNumber = z.number().int().positive();
const field = (limit: number) => z.string().trim().max(limit).default('');
const articleInput = z.object({
  title: z.string().trim().min(3).max(160),
  slug: z.string().trim().toLowerCase().max(160).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  stage: z.enum(['idea', 'research', 'draft', 'review']),
  brief: z.object({
    audience: field(300), intent: field(300), primaryKeyword: field(120),
    outline: z.array(z.string().trim().max(240)).max(30).default([]),
  }).prefault({}),
  research: z.object({
    notes: field(20000),
    sources: z.array(z.object({
      url: z.string().trim().refine(value => researchUrl(value)),
      title: z.string().trim().max(300).optional(),
    })).max(20).default([]),
  }).prefault({}),
  content: z.object({ body: field(100000), metaTitle: field(160), metaDescription: field(320) }).prefault({}),
});

function editedFields(body: unknown) {
  const result = articleInput.safeParse(body);
  if (!result.success) {
    const issue = result.error.issues[0];
    if (issue.path.includes('sources')) fail(400, 'Use up to 20 HTTP or HTTPS sources without sign-in details or custom ports.');
    if (issue.path[0] === 'slug') fail(400, 'Use lowercase letters, numbers and single hyphens for the slug.');
    fail(400, 'Check the article ' + (issue.path.join('.') || 'fields') + '.');
  }
  const {title, slug, stage, brief, research, content} = result.data;
  return { title, slug, stage, brief_json: JSON.stringify(brief), research_json: JSON.stringify(research),
    content_json: JSON.stringify(content) };
}

async function current(db: D1Database, business: string, id: string, session: Session) {
  const row = await db.prepare(`SELECT p.id, w.business_id, p.website_id, w.name AS website_name, p.title, p.slug,
    p.stage, p.draft_version, p.brief_json, p.research_json, p.content_json, p.updated_at
    FROM blog_posts p JOIN websites w ON w.id = p.website_id AND w.status!='archived'
    WHERE p.id = ? AND w.business_id = ? AND p.stage IN ('idea', 'research', 'draft', 'review')`)
    .bind(id, business).first<BlogPostRow>();
  if (!row || !canSite(session, business, row.website_id)) fail(404, 'Blog post not found');
  return row;
}

async function snapshot(db: D1Database, business: string, site: string, id: string, version: number) {
  const row = await db.prepare(`SELECT v.post_id id, w.business_id, v.website_id, w.name website_name, v.title,
    v.slug, v.stage, v.version draft_version, v.brief_json, v.research_json, v.content_json, v.saved_at updated_at
    FROM blog_versions v JOIN websites w ON w.id=v.website_id AND w.status!='archived'
    WHERE w.business_id=? AND v.website_id=? AND v.post_id=? AND v.version=?`)
    .bind(business, site, id, version).first<BlogPostRow>();
  if (!row) fail(404, 'Article version not found');
  return row;
}

function queryVersion(value: string | null) {
  if (!value || !/^[1-9]\d{0,14}$/.test(value)) fail(400, 'Choose an article version.');
  return Number(value);
}

async function history(db: D1Database, row: BlogPostRow, before: string | null) {
  const { results } = await db.prepare(`SELECT v.version, v.title, v.stage, v.saved_at savedAt, v.origin,
    v.restored_from restoredFrom, CASE WHEN v.origin IN ('restored','user') THEN u.display_name END editor
    FROM blog_versions v LEFT JOIN users u ON v.editor_id=u.id
    WHERE v.website_id=? AND v.post_id=? AND v.version<? ORDER BY v.version DESC LIMIT 21`)
    .bind(row.website_id, row.id, before === null ? row.draft_version + 1 : queryVersion(before)).all<BlogVersionInfo>();
  return respond({ versions: results.slice(0,20), before: results.length > 20 ? results[19].version : null,
    current: row.draft_version });
}

// Fail the entire transaction if a concurrent pause or grant revocation occurs.
// The site id is non-nullable and never changes between edits.
const editableSite = `(SELECT w.id FROM operational_sites w
  JOIN users u ON u.id=? AND u.status='active' JOIN studio_memberships m ON m.user_id=u.id
  WHERE w.business_id=? AND w.id=? AND (
    (m.role='webxni_admin' AND m.business_id IS NULL AND m.website_id IS NULL)
    OR (m.business_id=w.business_id AND m.role='business_owner' AND m.website_id IS NULL)
    OR (m.business_id=w.business_id AND m.role='editor' AND (m.website_id IS NULL OR m.website_id=w.id))
  ) LIMIT 1)`;
const stale = 'This draft has changed. Your edits are still unsaved. Copy them before reopening the current version.';

export async function blogRoute(request: Request, db: D1Database, session: Session, business: string, postId?: string) {
  const row = postId ? await current(db, business, postId, session) : null;
  if (request.method === 'GET') {
    const query = new URL(request.url).searchParams;
    if (!row && query.has('topics')) {
      const site=query.get('topics')!;
      if (!canSite(session,business,site)) fail(404,'Website unavailable');
      return blogTopics(db,business,site);
    }
    if (!row) return respond({ posts: scoped(session, business, await getBlogPosts({WEBXNI_DB:db}, business)) });
    if (query.has('history')) return history(db, row, query.get('before'));
    const selected = query.has('version')
      ? await snapshot(db, business, row.website_id, row.id, queryVersion(query.get('version'))) : row;
    return respond({ post: mapBlogPost(selected) });
  }

  const body = await readBody(request, 600_000);
  const { websiteId: site, version, restoreVersion } = z.object({
    websiteId: z.string().trim().min(1).max(200), version: versionNumber.optional(), restoreVersion: versionNumber.optional(),
  }).parse(body);
  requireAccess(canSite(session, business, site, 'edit'), 'Website access denied');
  if (row && row.website_id !== site) fail(404, 'Blog post not found');
  if (row && version !== row.draft_version) fail(409, stale);
  if (restoreVersion && (!row || restoreVersion >= row.draft_version)) fail(409, 'Choose an earlier version to restore.');
  if (!await db.prepare('SELECT 1 FROM operational_sites WHERE id=? AND business_id=?').bind(site,business).first())
    fail(409, 'Website unavailable');
  const id = row?.id ?? crypto.randomUUID();
  const next = (row?.draft_version ?? 0) + 1;
  const saved = restoreVersion ? await snapshot(db, business, site, id, restoreVersion) : null;
  const fields = saved ?? editedFields(body);
  const stage = saved ? 'draft' : fields.stage;
  const args = [session.userId, business, site, fields.title, fields.slug, stage, fields.brief_json,
    fields.research_json, fields.content_json];
  const write = row
    ? db.prepare(`UPDATE blog_posts SET website_id=${editableSite}, title=?, slug=?, stage=?, brief_json=?,
        research_json=?, content_json=?, draft_version=?, draft_editor=?, restored_version=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND website_id=?`).bind(...args, next, session.userId, restoreVersion ?? null, id, site)
    : db.prepare(`INSERT INTO blog_posts(website_id,title,slug,stage,brief_json,research_json,content_json,id,author_id)
        VALUES(${editableSite},?,?,?,?,?,?,?,?)`).bind(...args, id, session.userId);
  try {
    await db.batch([write, audit(db, business, session.userId, saved ? 'blog.post.restore' : row ? 'blog.post.update' : 'blog.post.create',
      'blog_post', id, { websiteId: site, stage, version: next, restoredFrom: restoreVersion })]);
  } catch (error) {
    const message = String(error);
    if (message.includes('Stale article version')) fail(409, stale);
    if (message.includes('Article publication in progress')) fail(409, 'Publication is in progress. Check its status before editing.');
    if (message.includes('UNIQUE constraint failed: blog_posts.website_id, blog_posts.slug'))
      fail(409, 'This slug is already used by another article on the selected website');
    if (message.includes('NOT NULL constraint failed: blog_posts.website_id')) fail(409, 'Website or permissions changed. Reload before editing.');
    throw error;
  }
  // Return the writer's own version even if another editor saves immediately.
  return respond({ post: mapBlogPost(await snapshot(db, business, site, id, next)) }, row ? 200 : 201);
}
