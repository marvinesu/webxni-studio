import {z} from 'zod';
import {summarizeErrors} from '../shared/home-errors';
import {breakdown,supportingFields,supportingJoin,type SupportingRows} from './home-errors';
import {vitalCounts,type EdgeData} from '../shared/cloudflare';
import type {HomeSample,SiteSignals} from '../shared/priorities';
import {digest} from './policy';
import {scopeHosts} from './cloudflare-data';

type Selection=Pick<SiteSignals,'id'|'domain'>;
type Reading=Pick<SiteSignals,'home'|'response'|'speed'>;
type Row=Selection&SupportingRows&{
  aliases:string; starts:string; ends:string; period_days:number; hosts:string;
  report:string|null; checksum:string;
  status:number|null; checked_at:string|null;
};

// A report must match the selected domain, its current www alias policy and
// the current connection. A one-time operator snapshot remains independent.
const sql=`WITH eligible AS (
  SELECT w.id,w.canonical_domain domain,coalesce(i.aliases,'[]') aliases
  FROM json_each(?) ids JOIN operational_sites w ON w.id=json_extract(ids.value,'$.id')
    AND w.canonical_domain=json_extract(ids.value,'$.domain')
  JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
  JOIN businesses b ON b.id=w.business_id AND b.organization_id='webxni' AND b.status!='archived'
  LEFT JOIN site_inventory i ON i.website_id=w.id
), current_reports AS (
  SELECT r.id,row_number() OVER (PARTITION BY r.website_id,r.period_days ORDER BY r.ends DESC,r.captured_at DESC,r.rowid DESC) position
  FROM eligible w JOIN cloudflare_reports r ON r.website_id=w.id AND r.domain=w.domain AND r.period_days IN (7,28)
   WHERE (r.origin='operator' OR EXISTS(SELECT 1 FROM site_connections c WHERE c.website_id=w.id AND c.provider='cloudflare'
     AND c.state!='disconnected' AND json_extract(c.public_config,'$.property')=w.domain))
)
SELECT w.id,w.domain,w.aliases,r.starts,r.ends,r.period_days,r.hosts,r.report,r.checksum,
  c.http_status status,c.checked_at,${supportingFields}
FROM eligible w
 LEFT JOIN cloudflare_reports r ON r.website_id=w.id AND r.domain=w.domain AND r.id IN (SELECT id FROM current_reports WHERE position=1)
 LEFT JOIN site_route_checks c ON c.website_id=w.id AND c.domain=w.domain AND c.path='/'
 ${supportingJoin}`;

const count=z.number().int().nonnegative().safe();

async function validate(row:Row) {
  if(!row.report || row.checksum!==await digest(row.report)) return null;
  const data=JSON.parse(row.report) as EdgeData;
  if(row.ends>=new Date().toISOString().slice(0,10) || data.days!==row.period_days || data.ends!==row.ends || data.starts!==row.starts ||
     !z.iso.date().safeParse(row.starts).success || !z.iso.date().safeParse(row.ends).success ||
     Date.parse(row.ends)-Date.parse(row.starts)!==(data.days-1)*86_400_000 ||
     JSON.stringify(data.hosts)!==row.hosts || JSON.stringify(scopeHosts(row.domain,JSON.parse(row.aliases)))!==row.hosts) return null;
  return data;
}

// Callers supply authorized IDs only. Return counters and dates. Never
// forward raw route names, visit histories or provider credentials.
export async function homepageEvidence(db:D1Database,selection:Selection[]) {
  const result=new Map<string,Reading>();
  for(let offset=0;offset<selection.length;offset+=8) {
    const batch=selection.slice(offset,offset+8).map(({id,domain})=>({id,domain}));
    const rows=await db.prepare(sql).bind(JSON.stringify(batch)).all<Row>();
    for(const row of rows.results){
      const reading=result.get(row.id)??{home:null,response:null,speed:null};
      result.set(row.id,reading);
      if(row.status && row.checked_at)reading.response={status:row.status,checkedAt:row.checked_at};
      const data=await validate(row).catch(()=>null);
      if(!data)continue;
      const {starts,ends}=data;
      if(data.days===28 && data.vitals && [data.vitals.lcpGood,data.vitals.lcpNeedsImprovement,data.vitals.lcpPoor].every(n=>count.safeParse(n).success)){
        const {good,total}=vitalCounts(data.vitals,'lcp');
        if(count.safeParse(good).success && count.safeParse(total).success && total>0 && good<=total)
          reading.speed={starts,ends,good,total,sampled:!!data.browserSampled};
      }
      const root=Array.isArray(data.routes?.pages)?data.routes.pages.find(p=>p?.path==='/'):null;
      if(!root || !count.safeParse(root.requests).success || root.requests<1 ||
        !count.safeParse(root.serverErrors).success || root.serverErrors>root.requests)continue;
      // Prefer the most recent complete period and the shorter window on ties.
      if(reading.home && (reading.home.ends>ends || (reading.home.ends===ends && reading.home.starts>=starts)))continue;
      const {requests,serverErrors}=root;
      const {codes,peak,windows}=await breakdown(row,data,requests,serverErrors);
      const summary:HomeSample={starts,ends,requests,serverErrors,sampled:!!data.routes?.sampled,codes,peak,
        ...(windows?{errorSummary:summarizeErrors(windows)}:{})};
      reading.home=summary;
    }
  }
  return result;
}
