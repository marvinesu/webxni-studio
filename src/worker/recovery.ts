import {z} from 'zod';
import {githubSource,type Recovery,type SavedTree} from '../shared/recovery';
import {fetchSnapshot,verifySnapshot} from './recovery-source';
import {recoveryFrame} from './recovery-frame';
import {audit,fail,rate,readBody,requireAccess,respond,safeHeaders} from './policy';
import {publicDomain} from './public-site';
import type {SiteContext} from './sites';

const identity={sha:z.string().regex(/^[a-f0-9]{40}$/),cycle:z.number().int().nonnegative()};
const operation=z.discriminatedUnion('action',[
  z.object({action:z.literal('prepare'),...identity}).strict(),
  z.object({action:z.literal('restore'),...identity,confirmDomain:z.string(),hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict()
]);
const exact=` FROM websites w JOIN businesses b ON b.id=w.business_id AND b.organization_id='webxni' AND b.status!='archived'
 JOIN site_inventory i ON i.website_id=w.id AND i.platform='repository' AND i.repository_verified_at IS NOT NULL
 JOIN site_operations o ON o.website_id=w.id
 JOIN users u ON u.id=? AND u.status='active'
 JOIN studio_memberships m ON m.user_id=u.id AND m.website_id IS NULL
  AND ((m.business_id IS NULL AND m.role='webxni_admin') OR (m.business_id=w.business_id AND m.role='business_owner'))`;
const scope=` WHERE w.id=? AND w.business_id=? AND w.canonical_domain=? AND w.repository_full_name=?
 AND w.production_branch=? AND w.adapter='static-html' AND o.state=? AND w.status=?`;
const ids=(c:SiteContext)=>[c.user,c.id,c.b,c.site.canonical_domain,c.site.repository_full_name,c.site.production_branch,c.site.state,c.site.status];

type Receipt=Omit<SavedTree,'files'>&{manifest:string|null;cycle:number};
async function state(c:SiteContext):Promise<Recovery>{
  const repository=c.site.repository_full_name,branch=c.site.production_branch;
  const data=await c.db.prepare(`SELECT i.verified_sha sha,o.deletion_cycle cycle,s.tree_sha tree,s.manifest,s.zip_hash hash,
    s.bytes,s.source,s.prepared_at preparedAt,(SELECT max(r.restored_at) FROM github_restores r
      WHERE r.website_id=w.id AND r.zip_hash=s.zip_hash AND r.commit_sha=i.verified_sha) restoredAt
    ${exact}
    LEFT JOIN github_snapshots s ON s.website_id=w.id AND s.business_id=w.business_id AND s.domain=w.canonical_domain
      AND s.repository=w.repository_full_name AND s.branch=w.production_branch AND s.commit_sha=i.verified_sha
    ${scope}`).bind(...ids(c)).first<Receipt>();
  if(!data||!githubSource(repository,data.sha)||!publicDomain(c.site.canonical_domain))
    fail(409,'Verify the static repository and commit in the site register.');
  const {cycle,manifest,...details}=data;
  const archive=manifest?{...details,files:JSON.parse(manifest)}:null;
  return {repository,branch,sha:details.sha,cycle,archive};
}
export const snapshotKey=(b:string,id:string,sha:string,hash:string)=>'private-recovery/'+b+'/'+id+'/'+sha+'/'+hash+'.zip';
function storage(c:SiteContext){
  if(!c.env.MEDIA)fail(503,'Private recovery storage is unavailable.');
  return c.env.MEDIA;
}
async function prepare(c:SiteContext,target:Recovery){
  if(target.archive)return respond(target);
  await rate(c.db,'github-read:'+c.id,3,3600);
  const bucket=storage(c);
  const {id,b,user,db,site}=c;
  const pin={domain:site.canonical_domain,repository:target.repository,sha:target.sha};
  const built=await fetchSnapshot(pin,c.env.PROVIDER_FETCH??fetch)
    .catch(()=>fail(422,'Unable to verify this public GitHub snapshot. Check the pinned commit, public folder, file types, size limits and canonical URL.'));
  const key=snapshotKey(b,id,target.sha,built.hash);
  await bucket.put(key,built.archive,{httpMetadata:{contentType:'application/zip'},sha256:built.hash});
  try{
    await db.batch([
      db.prepare(`INSERT INTO github_snapshots(website_id,business_id,domain,repository,branch,commit_sha,tree_sha,manifest,
        zip_hash,bytes,source,prepared_by)
        VALUES((SELECT w.id ${exact} ${scope} AND i.verified_sha=? AND o.deletion_cycle=?),?,?,?,?,?,?,?,?,?,'worker',?)`)
        .bind(...ids(c),target.sha,target.cycle,b,pin.domain,pin.repository,target.branch,pin.sha,built.tree,JSON.stringify(built.files),built.hash,built.bytes,user),
      audit(db,b,user,'github.snapshot','website',id,{...pin,tree:built.tree,hash:built.hash,count:built.files.length})
    ]);
  }catch{fail(409,'The recovery record changed. Reload and review the saved version.');}
  return respond(await state(c),201);
}
async function read(c:SiteContext,target:Recovery,hash:string|null){
  const {archive}=target;
  if(!archive||archive.hash!==hash)fail(409,'Review the current snapshot before continuing.');
  const item=await storage(c).get(snapshotKey(c.b,c.id,archive.sha,archive.hash));
  if(!item||item.size!==archive.bytes)fail(409,'Cannot verify the saved ZIP. Check private storage.');
  const bytes=new Uint8Array(await item.arrayBuffer());
  const files=await verifySnapshot({...target,domain:c.site.canonical_domain},archive,bytes)
    .catch(()=>fail(409,'The archive failed integrity checks. Keep the site paused or deleted.'));
  return {bytes,files,archive};
}

export async function recovery(c:SiteContext){
  requireAccess(c.owner,'Only an owner can review GitHub recovery.');
  const {id,b,user,site,db,url}=c;
  const target=await state(c);
  if(c.request.method==='GET'){
    const view=url.searchParams.get('view');
    if(!view)return respond(target);
    if(!['zip','preview'].includes(view))fail(400,'Unknown recovery view.');
    const {bytes,files}=await read(c,target,url.searchParams.get('hash'));
    const latest=await state(c);
    if(latest.archive?.hash!==target.archive?.hash||latest.sha!==target.sha)fail(409,'The recovery record changed.');
    if(view==='zip')return new Response(bytes,{headers:{...safeHeaders,'content-type':'application/zip',
      'content-disposition':'attachment; filename="'+site.canonical_domain+'-'+target.sha.slice(0,12)+'.zip"'}});
    return respond({html:recoveryFrame(site.canonical_domain,files,url.searchParams.get('page')??'index.html')});
  }
  const op=operation.parse(await readBody(c.request,1100));
  if(site.state!=='deleted'||site.status!=='archived'||target.cycle!==op.cycle||target.sha!==op.sha)
    fail(409,'The site or verified commit changed. Reopen Deleted websites.');
  if(op.action==='prepare')return prepare(c,target);
  if(op.confirmDomain!==site.canonical_domain)fail(409,'Type the exact registered domain to restore.');
  const {archive}=await read(c,target,op.hash);
  const receipt=crypto.randomUUID();
  try{
    await db.batch([
      db.prepare(`INSERT INTO github_restores(id,website_id,zip_hash,commit_sha,deletion_cycle,restored_by)
        VALUES(?,(SELECT w.id ${exact} ${scope} AND i.verified_sha=?),?,?,?,?)`)
        .bind(receipt,...ids(c),target.sha,archive.hash,archive.sha,target.cycle,user),
      audit(db,b,user,'site.restore-github','website',id,{receipt,sha:archive.sha,hash:archive.hash,
        repository:target.repository,branch:target.branch,tree:archive.tree,files:archive.files.length,state:'paused'})
    ]);
  }catch{fail(409,'The record, permissions or commit changed. Check the directory before restoring.');}
  return respond({receipt,state:'paused',hash:archive.hash});
}
