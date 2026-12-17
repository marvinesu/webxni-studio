import {z} from 'zod';
import type {SiteContext} from './sites';
import {agentById,requireScopes} from './agent-policy';
import type { Env } from './router';
import type { MediaAsset, Website } from '../shared/types';
import { audit, canSite, digest, fail, isOwner, rate, readBody, requireAccess, respond, safeHeaders, type Session } from './policy';
import { discoverExistingWebsite, fetchImportableAsset } from './site-onboarding';
import { robotsFor } from './public-site';

const limit = 20 * 1024 * 1024;
const formats: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif',
  'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'application/pdf': 'pdf',
};
export function mediaExtension(mime: string) {
  if (!Object.hasOwn(formats, mime)) fail(400, 'Supported formats: JPG, PNG, WebP, AVIF, GIF, MP4, WebM and PDF');
  return formats[mime];
}
export function signatureMatches(mime: string, data: Uint8Array) {
  const starts = (...bytes: number[]) => bytes.every((byte,i) => data[i] === byte);
  const head = new TextDecoder('latin1').decode(data.subarray(0, 32));
  switch (mime) {
    case 'image/jpeg': return starts(255,216,255);
    case 'image/png': return starts(137,80,78,71,13,10,26,10);
    case 'image/webp': return head.startsWith('RIFF') && head.slice(8,12) === 'WEBP';
    case 'image/avif': return head.slice(4,8) === 'ftyp' && /avif|avis/.test(head);
    case 'image/gif': return /^GIF8[79]a/.test(head);
    case 'application/pdf': return head.startsWith('%PDF-');
    case 'video/mp4': return head.slice(4,8) === 'ftyp' && !/avif|avis/.test(head);
    case 'video/webm': return starts(26,69,223,163);
    default: return false;
  }
}

type AssetRow = {
  id:string; website_id:string|null; filename:string; mime_type:string; bytes:number; alt_text:string|null;
  media_type:MediaAsset['mediaType']; created_at:string; metadata_json:string; status:'active'|'archived';
  uses:number; r2_key:string; content_sha256:string|null;
};
const select = `SELECT a.*,(SELECT count(*) FROM media_usages u WHERE u.media_asset_id=a.id) AS uses FROM (SELECT * FROM media_assets WHERE website_id IS NULL OR website_id IN (SELECT id FROM websites WHERE status!='archived')) a`;
function view(b: string, a: AssetRow): MediaAsset {
  const metadata = JSON.parse(a.metadata_json);
  return {
    id: a.id, websiteId: a.website_id, mediaType: a.media_type, filename: a.filename,
    mimeType: a.mime_type, bytes: a.bytes, altText: a.alt_text, createdAt: a.created_at, metadata,
    project: metadata.project || '', status: a.status, uses: a.uses,
    contentUrl: `/api/businesses/${b}/media/${a.id}/content`,
  };
}

export async function saveAsset(env: Env, session: Session, b: string, websiteId: string, data: Uint8Array,
  filename: string, mime: string, alt: string, metadata: Record<string, string> = {}, agentId?:string) {
  const db = env.WEBXNI_DB!, bucket = env.MEDIA!;
  const agent=agentId?await agentById(db,agentId,websiteId):null;
  if(agent) {
    requireAccess(session.service&&session.userId===agent.id);
    requireScopes(agent,['media:upload']);
  }else requireAccess(canSite(session, b, websiteId, 'edit'));
  if (!await db.prepare("SELECT 1 FROM operational_sites WHERE business_id=? AND id=?").bind(b,websiteId).first())
    fail(404,'Website not found');
  const ext = mediaExtension(mime);
  const type = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'document';
  if (type === 'image' && (alt.length < 3 || alt.length > 240)) fail(400, 'Images require alt text between 3 and 240 characters');
  if (alt.length > 240 || (metadata.project?.length || 0) > 100) fail(400, 'Check project and description length');
  if (!data.byteLength || data.byteLength > limit) fail(400,'Choose a file up to 20 MB');
  if (!signatureMatches(mime, data)) fail(400, 'File contents do not match the selected format');
  const hash = await digest(data);
  const duplicate = () => db.prepare(`${select} WHERE business_id=? AND website_id=? AND content_sha256=? AND status='active'`)
    .bind(b,websiteId,hash).first<AssetRow>();
  const prior = await duplicate();
  if (prior) return respond({ asset: agent?{id:prior.id,mediaType:prior.media_type}:view(b, prior), duplicate: true });
  const id = crypto.randomUUID(), key = `${b}/${websiteId}/${id}.${ext}`;
  const name = filename.replace(/[\x00-\x1f\x7f/\\]/g,'-').trim().slice(0, 180) || `asset.${ext}`;
  await bucket.put(key, data, { httpMetadata: { contentType: mime }, customMetadata: { businessId:b, websiteId, assetId:id } });
  try {
    await db.batch([
      db.prepare(`INSERT INTO media_assets (id,business_id,website_id,uploaded_by,r2_key,media_type,filename,mime_type,bytes,alt_text,metadata_json,content_sha256)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,b,websiteId,agent?.created_by??session.userId,key,type,name,mime,data.byteLength,alt || null,
          JSON.stringify({originalName:name,websiteId,...metadata,agentId}),hash),
      audit(db,b,session.userId,metadata.sourceUrl ? 'media.import' : 'media.upload','media_asset',id,
        { websiteId, bytes:data.byteLength, sha256:hash, sourcePage:metadata.sourcePage },agent?'agent':'user'),
    ]);
  } catch (error) {
    await bucket.delete(key);
    const other = await duplicate();
    if (other) return respond({ asset: agent?{id:other.id,mediaType:other.media_type}:view(b, other), duplicate:true });
    throw error;
  }
  const saved = await db.prepare(`${select} WHERE id=? AND business_id=?`).bind(id,b).first<AssetRow>();
  return respond({asset:agent?{id,mediaType:type}:view(b,saved!),duplicate:false},201);
}

export async function importReviewed(request: Request, env: Env, session: Session, b: string, website: Website) {
  if (!env.MEDIA || !env.WEBXNI_DB) fail(503,'Media import storage unavailable');
  requireAccess(canSite(session,b,website.id,'edit'));
  const body = await request.json<{sourceUrl?:string;altText?:string}>();
  const fetcher = env.SITE_FETCH ?? fetch;
  const discovery = await discoverExistingWebsite({ website, fetcher });
  const source = discovery.media.find(m => m.sameHost && m.url === body.sourceUrl);
  if (!source) fail(400,'Choose an available same-site item from the reviewed discovery');
  const robots = await robotsFor(fetcher,website.domain);
  const asset = await fetchImportableAsset({website,fetcher,sourceUrl:source.url,kind:source.kind,allowPath:robots.allows})
    .catch(() => fail(400,'The selected source cannot be imported safely'));
  return saveAsset(env,session,b,website.id,asset.body,asset.filename,asset.mimeType,body.altText?.trim() || '',
    { sourceUrl:asset.finalUrl,sourcePage:source.sourcePage,importMode:'reviewed',checkedAt:discovery.checkedAt });
}

export async function mediaRoute(request: Request, env: Env, session: Session, b: string, id?: string, action?: string) {
  const db = env.WEBXNI_DB, bucket = env.MEDIA;
  if (!db || !bucket) fail(503,'Media storage unavailable');
  const url = new URL(request.url);
  const selected = url.searchParams.get('websiteId');
  const canRead = (site: string | null) => site ? canSite(session,b,site) : isOwner(session,b);
  if (id) {
    const asset = await db.prepare(`${select} WHERE id=? AND business_id=?`).bind(id,b).first<AssetRow>();
    if (!asset || !canRead(asset.website_id) || (selected && selected !== asset.website_id)) fail(404,'Media asset not found');
    if (action === 'content') {
      if (request.method !== 'GET') fail(405,'Method not allowed');
      if (asset.status !== 'active') fail(404,'Media asset not found');
      const headers = new Headers({ ...safeHeaders, 'content-type':asset.mime_type,
        'content-disposition': `${asset.media_type === 'document' ? 'attachment' : 'inline'}; filename="${asset.filename.replace(/[^A-Za-z0-9._-]/g,'_')}"`,
        'accept-ranges': 'bytes', 'cross-origin-resource-policy':'same-origin',
      });
      const range = request.headers.get('range');
      let offset=0, length=asset.bytes;
      if (range) {
        const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
        offset = parts?.[1] ? Number(parts[1]) : Math.max(0, asset.bytes - Number(parts?.[2]));
        const end = parts?.[1] && parts[2] ? Math.min(asset.bytes-1, Number(parts[2])) : asset.bytes - 1;
        if (!parts || offset < 0 || offset > end || !Number.isSafeInteger(offset) || (!parts[1] && !parts[2])) {
          headers.set('content-range', `bytes */${asset.bytes}`); return new Response(null,{status:416,headers});
        }
        length=end-offset+1;
        headers.set('content-range', `bytes ${offset}-${end}/${asset.bytes}`);
      }
      const object = await bucket.get(asset.r2_key,{ range: { offset,length } });
      if (!object) fail(404,'Media object not found');
      headers.set('content-length',String(length)); headers.set('etag',object.httpEtag);
      return new Response(object.body,{status:range ? 206 : 200,headers});
    }
    if (request.method !== 'POST' || !['archive','restore'].includes(action ?? '')) fail(405,'Method not allowed');
    if(asset.website_id&&!await db.prepare('SELECT 1 FROM operational_sites WHERE id=? AND business_id=?').bind(asset.website_id,b).first())fail(409,'Website unavailable');
    requireAccess(asset.website_id ? canSite(session,b,asset.website_id,'edit') : isOwner(session,b));
    const archive = action === 'archive';
    if(archive&&asset.uses>0) fail(409,'This file is referenced by a saved revision. Keep it available for recovery.');
    if (archive !== (asset.status === 'active')) fail(409,'Media state changed. Reload the library.');
    if (!archive && !await bucket.head(asset.r2_key)) fail(404,'The original file is missing');
    if (!archive && await db.prepare("SELECT 1 FROM media_assets WHERE business_id=? AND website_id=? AND content_sha256=? AND status='active'")
      .bind(b,asset.website_id,asset.content_sha256).first()) fail(409,'A copy already exists in the active library');
    await db.batch([
      db.prepare(`UPDATE media_assets SET status=?, archived_at=${archive ? 'CURRENT_TIMESTAMP' : 'NULL'} WHERE id=? AND business_id=?`)
        .bind(archive ? 'archived' : 'active',id,b),
      audit(db,b,session.userId,'media.' + action,'media_asset',id,{websiteId:asset.website_id}),
    ]);
    return respond({ archived:archive, assetId:id });
  }
  if (request.method === 'GET') {
    const status = url.searchParams.get('archived') === '1' ? 'archived' : 'active';
    const assets = await db.prepare(`${select} WHERE business_id=? AND status=? AND (? IS NULL OR website_id=?) ORDER BY a.created_at DESC,a.id`)
      .bind(b,status,selected,selected).all<AssetRow>();
    return respond({assets:assets.results.filter(a => canRead(a.website_id)).map(a => view(b,a))});
  }
  await rate(db,`upload:${session.userId}`,50);
  const size = Number(request.headers.get('content-length'));
  if (size > limit + 65536) fail(413,'Upload too large. Maximum 20 MB');
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) fail(400,'Choose a file to upload');
  if (file.size === 0 || file.size > limit) fail(400,'File must be between 1 byte and 20 MB');
  let site = String(form?.get('websiteId') || selected || '');
  if (!site) {
    const sites = await db.prepare("SELECT id FROM websites WHERE business_id=? AND status!='archived' LIMIT 2").bind(b).all<{id:string}>();
    if (sites.results.length !== 1) fail(400,'Choose a website for this upload');
    site = sites.results[0].id;
  }
  return saveAsset(env,session,b,site,new Uint8Array(await file.arrayBuffer()),file.name,file.type,
    String(form?.get('altText') || '').trim(),{project:String(form?.get('project') || '').trim()});
}

export async function uploadAgentMedia(c:SiteContext,agentId:string) {
  const {request,db,env,b,id}=c;
  if(!env.MEDIA)fail(503,'Media storage unavailable');
  await rate(db,'agent-media:'+agentId,8,3600);
  if(!request.headers.get('content-type')?.startsWith('multipart/form-data'))fail(415,'Send a multipart file');
  const size=Number(request.headers.get('content-length'));
  if(!size||size>limit+65536)fail(413,'Include the content length and a file up to 20 MB');
  const fields=await request.formData().catch(()=>null);
  const file=fields?.get('file');
  if(!(file instanceof File)||!fields||!file.size||file.size>limit||!(/^(image|video)\//.test(file.type)))fail(400,'Upload a supported image or video');
  return saveAsset(env,c.session,b,id,new Uint8Array(await file.arrayBuffer()),file.name,file.type,String(fields.get('altText')??'').trim(),
    {project:String(fields.get('project')??'').trim()},agentId);
}

const details=z.object({id:z.uuid(),project:z.string().trim().max(100),description:z.string().trim().max(240),
  previous:z.object({project:z.string().max(100),description:z.string().max(240)}).strict()}).strict();

export async function editMediaDetails(c:SiteContext){
  requireAccess(c.edit&&!c.session.service);
  const {db,b,id,user}=c;
  const input=details.parse(await readBody(c.request,3500));
  const asset=await db.prepare(`${select} WHERE business_id=? AND website_id=? AND id=? AND status='active'`)
    .bind(b,id,input.id).first<AssetRow>();
  if(!asset)fail(404,'File unavailable in this website library');
  if(asset.media_type==='image'&&input.description.length<3)fail(400,'Describe this image in at least three characters.');
  const old=view(b,asset);
  if((old.altText??'')!==input.previous.description||old.project!==input.previous.project)
    fail(409,'Someone changed the file details. Refresh the library before saving.');
  // A change here supplies defaults for future placements. Byte content,
  // the source reference and previously reviewed page text remain immutable.
  const [saved]=await db.batch([
    db.prepare(`UPDATE media_assets SET alt_text=?,metadata_json=json_set(metadata_json,'$.project',?)
      WHERE id=? AND business_id=? AND website_id=? AND status='active' AND metadata_json=? AND alt_text IS ?
        AND EXISTS(SELECT 1 FROM operational_sites w WHERE w.id=website_id AND w.business_id=media_assets.business_id)`)
      .bind(input.description||null,input.project,input.id,b,id,asset.metadata_json,asset.alt_text),
    db.prepare(`INSERT INTO audit_events(id,organization_id,business_id,actor_type,actor_id,action,target_type,target_id,details_json)
      SELECT ?,'webxni',?,'user',?,'media.details','media_asset',?,? WHERE changes()=1`)
      .bind(crypto.randomUUID(),b,user,input.id,JSON.stringify({websiteId:id,project:input.previous.project!==input.project,
        description:input.previous.description!==input.description}))
  ]);
  if(!saved.meta.changes)fail(409,'The library changed. Refresh before saving.');
  return respond({id:input.id,updated:true});
}
