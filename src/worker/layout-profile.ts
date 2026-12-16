import {checkStatic,readStatic} from '../shared/static-layout';
import {digest,fail} from './policy';
import type {SiteContext} from './sites';

export const staticRenderer='ac7427f4f19ba2fd128f9fe9545a0555f30db14aa0ce55c22e02758dac2b5c42';
export async function layout(c:SiteContext){
  if(!c.site.enabled||!c.site.authorized||c.site.platform!=='repository')return null;
  const row=await c.db.prepare(`SELECT v.fields_json,v.checked_at FROM layout_checks v JOIN operational_sites w ON w.id=v.website_id
    WHERE v.website_id=? AND v.domain=w.canonical_domain AND v.repository=w.repository_full_name
    AND v.branch=w.production_branch AND v.project IS w.cloudflare_project AND v.renderer=?`)
    .bind(c.id,staticRenderer).first<{fields_json:string;checked_at:string}>();
  return row?{...JSON.parse(row.fields_json) as ReturnType<typeof checkStatic>,checked:row.checked_at}:null;
}
export async function verifyLayoutSource(source:string,host:string,path:string){
  try{
    const fields=checkStatic(source,path,host);
    const page=readStatic(source,path);
    const templateHash=await digest(source);
    return {fields,page,templateHash,sourceHash:await digest(JSON.stringify([staticRenderer,templateHash,page]))};
  }catch{
    fail(422,'This page could not preserve the current layout in the round-trip check. Keep using the native editor for this page.');
  }
}
export function profileStatement(db:D1Database,id:string,domain:string,actor:string,
  result:Awaited<ReturnType<typeof verifyLayoutSource>>){
  return db.prepare(`INSERT INTO layout_checks(website_id,domain,repository,branch,project,renderer,source_hash,fields_json,checked_by)
    SELECT w.id,w.canonical_domain,w.repository_full_name,w.production_branch,w.cloudflare_project,?,?,?,?
    FROM operational_sites w JOIN site_permissions p ON w.id=p.website_id AND p.authorized_host=w.canonical_domain
    JOIN site_inventory i ON i.website_id=w.id AND i.platform='repository'
    WHERE w.id=? AND w.canonical_domain=? AND w.id!='daniels-main'
    ON CONFLICT(website_id) DO UPDATE SET domain=excluded.domain,repository=excluded.repository,branch=excluded.branch,
      project=excluded.project,renderer=excluded.renderer,source_hash=excluded.source_hash,fields_json=excluded.fields_json,
      checked_by=excluded.checked_by,checked_at=CURRENT_TIMESTAMP`)
    .bind(staticRenderer,result.sourceHash,JSON.stringify(result.fields),actor,id,domain);
}
