import {checkWP,previewWP,publishWP,stageWordPress,verifyWP} from './wordpress-release';
import {z} from 'zod';
import {digest,fail,rate,readBody,respond} from './policy';
import {nonce} from './vault';
import type {SiteContext} from './sites';
import {bindAdapterReview,checkPR,createPR,loadBuild,mergePR,target,verifyDeployment,verifyTarget} from './github-release';
import {event,listReleases,owner,release,sameReview,toRelease,visibleStates,type Release,type Confirm} from './release-core';
import {previewBuild,type PackageIndex} from './build-package';

const uuid=z.uuid(),hash=z.string().regex(/^[a-f0-9]{64}$/);
const confirmation={confirmPath:z.string().max(180).optional(),release:uuid,sha:z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),digest:hash,confirmDomain:z.string().max(253)};
const create={doc:uuid,revision:uuid,hash,confirmDomain:z.string().max(253),shareFiles:z.literal(true)};
const actions=z.discriminatedUnion('action',[
  z.object({action:z.literal('verify-target')}).strict(),
  z.object({action:z.literal('adapter')}).strict(),
  z.object({action:z.literal('wordpress'),...create,publicMedia:z.boolean()}).strict(),
  z.object({action:z.literal('prepare'),...create}).strict(),
  z.object({action:z.literal('refresh'),release:uuid}).strict(),
  z.object({action:z.literal('preview'),release:uuid}).strict(),
  z.object({action:z.literal('approve'),...confirmation,proof:z.string().regex(/^[\w-]{43}$/)}).strict(),
  z.object({action:z.literal('publish'),...confirmation,publishNow:z.literal(true)}).strict(),
  z.object({action:z.literal('verify'),release:uuid}).strict(),
  z.object({action:z.literal('withdraw'),release:uuid,confirmDomain:z.string().max(253)}).strict(),
]);

async function view(c:SiteContext,r:Release,record=false){
  if(!visibleStates.includes(r.state)||!r.artifact_digest||!r.head_sha)fail(409,'Wait for a verified build before previewing.');
  const index=JSON.parse(r.manifest_json) as PackageIndex;
  if(r.kind!=='wordpress'&&index.digest!==r.artifact_digest)fail(409,'Build integrity check failed.');
  const html=r.kind==='wordpress'?await previewWP(r):await previewBuild(c,r.id,index);
  const version={html,head:r.head_sha,digest:r.artifact_digest};
  if(!record||r.state!=='ready')return respond(version);
  owner(c);
  const proof=nonce(),expires=Math.floor(Date.now()/1000)+2700;
  await c.db.batch([
    c.db.prepare(`INSERT INTO release_views(id,release_id,user_id,head_sha,artifact_digest,expires_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(release_id,user_id) DO UPDATE SET id=excluded.id,head_sha=excluded.head_sha,artifact_digest=excluded.artifact_digest,
      expires_at=excluded.expires_at,created_at=CURRENT_TIMESTAMP`)
      .bind(await digest(proof),r.id,c.user,r.head_sha,r.artifact_digest,expires),
    event(c,'preview',r.id,{sha:r.head_sha,digest:r.artifact_digest})]);
  return respond({...version,proof,expires});
}
async function approve(c:SiteContext,r:Release,op:Confirm&{proof:string}){
  sameReview(c,r,op);
  if(r.state!=='ready')fail(409,'Open the verified build before approving.');
  const proof=await digest(op.proof);
  const valid=await c.db.prepare(`SELECT 1 FROM release_views WHERE id=? AND user_id=? AND release_id=?
    AND head_sha=? AND artifact_digest=? AND expires_at>unixepoch()`)
    .bind(proof,c.user,r.id,op.sha,op.digest).first();
  if(!valid)fail(409,'View the exact current build in your own account before approving.');
  if(r.kind==='wordpress')await checkWP(c,r);
  else await checkPR(c,r,await target(c,false),true);
  const changed=await c.db.prepare(`UPDATE site_releases SET state='approved',approved_at=CURRENT_TIMESTAMP,approved_by=?,
    approved_sha=?,approved_digest=?,updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND website_id=? AND state='ready' AND head_sha=? AND artifact_digest=?
    AND EXISTS(SELECT 1 FROM release_views WHERE id=? AND release_id=? AND user_id=? AND expires_at>unixepoch()) RETURNING id`)
    .bind(c.user,op.sha,op.digest,r.id,c.id,op.sha,op.digest,proof,r.id,c.user).first();
  if(!changed)fail(409,'This approval expired or the release has changed.');
  await c.db.batch([c.db.prepare('DELETE FROM release_views WHERE release_id=?').bind(r.id),
    event(c,'approve',r.id,{sha:op.sha,digest:op.digest,base:r.base_sha,revision:r.revision_id})]);
}
export async function releases(c:SiteContext){
  if(c.request.method==='GET'){
    const id=c.url.searchParams.get('preview');
    if(id)return view(c,await release(c,uuid.parse(id)));
    return listReleases(c);
  }
  owner(c);
  await rate(c.db,'releases:'+c.id+':'+c.user,30,600);
  const op=actions.parse(await readBody(c.request,8000));
  if(op.action==='adapter')return respond({id:await bindAdapterReview(c)},201);
  if(op.action==='verify-target'){await verifyTarget(c);return listReleases(c);}
  if(op.action==='wordpress')return respond({id:await stageWordPress(c,op)},201);
  if(op.action==='prepare')return respond({id:await createPR(c,op)},201);
  const row=await release(c,op.release);
  const wp=row.kind==='wordpress';
  switch(op.action){
    case 'preview':return view(c,row,true);
    case 'refresh':if(wp)await checkWP(c,row);else await loadBuild(c,row);break;
    case 'approve':await approve(c,row,op);break;
    case 'publish':if(wp)await publishWP(c,row,op);else await mergePR(c,row,op);break;
    case 'verify':if(wp)await verifyWP(c,row);else await verifyDeployment(c,row);break;
    case 'withdraw':{
      owner(c,op.confirmDomain);
      if(!['ready','opened','approved','preparing'].includes(row.state))fail(409,'Release cannot be withdrawn.');
      const result=await c.db.prepare(`UPDATE site_releases SET state='abandoned',updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND website_id=? AND state IN ('preparing','opened','ready','approved') RETURNING id`).bind(row.id,c.id).first();
      if(!result)fail(409,'Release state changed.');
      await c.db.batch([c.db.prepare('DELETE FROM release_views WHERE release_id=?').bind(row.id),event(c,'withdraw',row.id,{sha:row.head_sha})]);
      break;
    }
  }
  return respond({release:toRelease(await release(c,row.id))});
}
