import {z} from 'zod';
const count=z.number().int().min(0).max(1_000_000_000);
const compact=z.string().regex(/^\d{1,10}(?:\.\d{1,2})?[KMB]?$/);
const percent=z.number().min(0).max(100);
const date=z.iso.date();
const page=z.object({path:z.string().max(180).regex(/^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*$/),clicks:count}).strict();
const search=z.object({schema:z.literal(1),kind:z.literal('search-console-month'),property:z.string().max(280),
  month:z.string().regex(/^20[0-9]{2}-(?:0[1-9]|1[0-2])$/),received:date,clicks:count,impressions:compact,
  firstPages:count,desktop:count,mobile:count,tablet:count,topPages:z.array(page).max(10)}).strict()
  .refine(x=>x.month<x.received.slice(0,7)&&x.desktop+x.mobile+x.tablet===x.clicks&&
    x.topPages.reduce((n,r)=>n+r.clicks,0)<=x.clicks&&new Set(x.topPages.map(p=>p.path)).size===x.topPages.length,
    'Check the month, device totals and page counts.');
const clarity=z.object({schema:z.literal(1),kind:z.literal('clarity-week'),project:z.string().regex(/^[a-z0-9]{4,40}$/),
  received:date,start:date,end:date,sessions:compact,deadClicks:percent,rageClicks:percent,errors:percent,
  quickBacks:percent,pagesPerSession:z.number().min(0).max(1000),scrollDepth:percent}).strict()
  .refine(x=>Date.parse(x.end)-Date.parse(x.start)===6*86400000&&x.end<=x.received,'Choose a completed seven-day window.');
const delta=z.number().min(-100).max(1e9).nullable();
const ga4=z.object({schema:z.literal(1),kind:z.literal('ga4-period'),property:z.string().regex(/^properties\/[1-9]\d{0,23}$/),
  received:date,start:date,end:date,activeUsers:count,newUsers:count,engagementSeconds:count,events:count,
  changePercent:z.object({activeUsers:delta,newUsers:delta,engagementSeconds:delta,events:delta}).strict(),
  topPages:z.array(z.object({
    title:z.string().trim().min(1).max(300).regex(/^[^@\u0000-\u001f<>]+$/).refine(s=>!s.includes('://')),
    views:count,activeUsers:count,bounceRate:percent
  }).strict()).max(10)
}).strict().refine(x=>Date.parse(x.end)-Date.parse(x.start)===27*86400000&&x.end<=x.received,
  'Use the 28 days shown in the GA4 report.');
export const digestSchema=z.discriminatedUnion('kind',[search,clarity,ga4]);
export type ProviderDigest=z.infer<typeof digestSchema>;
export type DigestRow={id:string;payload:ProviderDigest;importedAt:string;mapping?:'google-notice'|'owner-confirmed'|'verified-stream'|null};
export const periodOf=(v:ProviderDigest)=>v.kind==='search-console-month'?v.month:v.start;
export const propertyOf=(v:ProviderDigest)=>v.kind==='clarity-week'?v.project:v.property;
export const digestSet=z.array(digestSchema).min(1).max(24);
