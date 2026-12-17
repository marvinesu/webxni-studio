import {it,expect} from 'vitest';
import {database} from './database';
import {sampleTree,host,commit,repository,recoveryBusiness,recoverySite} from './recovery-fixture';
import {digest} from '../src/worker/policy';
import type {Recovery} from '../src/shared/recovery';

const admin='user-webxni-admin',root='businesses/'+recoveryBusiness+'/websites/'+recoverySite+'/studio/';
async function fixture(domain?:string){
  const x=database(),{sqlite,env,api}=x;
  const data=await sampleTree(domain);
  sqlite.prepare(`INSERT INTO websites(id,business_id,name,canonical_domain,repository_full_name,adapter,status)
    VALUES(?,?,'Example',?,?,'static-html','active')`).run(recoverySite,recoveryBusiness,host,repository);
  sqlite.prepare(`INSERT INTO site_inventory(website_id,platform,verified_sha,repository_verified_at,domain_verified_at,deployment_verified_at)
    VALUES(?,'repository',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`).run(recoverySite,commit);
  sqlite.prepare('INSERT INTO site_permissions(website_id,authorized_host,authorized_by) VALUES(?,?,?)').run(recoverySite,host,admin);
  const store=new Map<string,Uint8Array>();
  const calls:string[]=[];
  env.MEDIA={put:async(k:string,d:Uint8Array,o:{sha256:string})=>{expect(o.sha256).toBe(await digest(d));store.set(k,d.slice());},
    get:async(k:string)=>{const val=store.get(k);return val?{size:val.length,arrayBuffer:async()=>val.slice().buffer}:null;}} as unknown as R2Bucket;
  env.PROVIDER_FETCH=async(input,opt)=>{
    const url=String(input);
    expect(opt?.redirect).toBe('error');expect(opt?.method).toBe('GET');
    expect(new Headers(opt?.headers).get('authorization')).toBeNull();
    calls.push(url);
    if(url.startsWith('https://api.github.com/repos/'+repository+'/git/'))return Response.json(data.index.get(url.split('/git/')[1]));
    const raw='https://raw.githubusercontent.com/'+repository+'/'+commit+'/public/';
    expect(url.startsWith(raw)).toBe(true);
    return new Response(data.bodies[decodeURIComponent(url.slice(raw.length))].slice());
  };
  const manage=(action:string)=>api(root+'operations',admin,{action,confirmDomain:host});
  const status=async()=> (await api(root+'recovery')).json<Recovery>();
  const prepare=(cycle:number)=>api(root+'recovery',admin,{action:'prepare',cycle,sha:commit});
  const perform=(op:unknown)=>api(root+'recovery',admin,op);
  expect((await manage('delete')).status).toBe(200);
  return {...x,data,calls,store,manage,status,prepare,perform};
}
it('prepares a private immutable public tree, provides a non-interactive copy and restores to paused only',async()=>{
  const {api,status,prepare,perform,store,calls,manage,sqlite}=await fixture();
  expect([403,404]).toContain((await api(root+'recovery','fixture-agent-owner')).status);
  const initial=await status();expect(initial.sha).toBe(commit);expect(initial.cycle).toBe(1);
  expect((await prepare(0)).status).toBe(409);expect(calls).toHaveLength(0);
  expect((await prepare(initial.cycle)).status).toBe(201);
  const {archive,cycle}=await status();
  expect(archive?.files).toHaveLength(5);
  expect(store.size).toBe(1);expect(calls).toHaveLength(8);
  expect((await prepare(cycle)).status).toBe(200);expect(calls).toHaveLength(8);
  const hash=archive!.hash;
  const zip=await api(root+'recovery?view=zip&hash='+hash);
  expect(zip.headers.get('content-type')).toBe('application/zip');
  expect(await digest(new Uint8Array(await zip.arrayBuffer()))).toBe(hash);
  const {html}=await (await api(root+'recovery?view=preview&hash='+hash)).json<{html:string}>();
  expect(html).toContain('Saved homepage');
  expect(html).not.toMatch(/<script|<iframe|onerror=|onload=|outside\.example|http-equiv="refresh"|<form /i);
  expect(html).toContain('data:image/png');
  expect((await api(root+'recovery?view=zip&hash=no')).status).toBe(409);
  const op={action:'restore',cycle,sha:commit,confirmDomain:host,hash};
  for(const wrong of [{confirmDomain:'unknown.example'},{sha:'c'.repeat(40)},{hash:'d'.repeat(64)}])
    expect((await perform({...op,...wrong})).status).toBe(409);
  const item=[...store.values()][0];
  item[0]^=1;
  expect((await perform(op)).status).toBe(409);
  item[0]^=1;
  const result=await perform(op);
  expect(result.status,await result.clone().text()).toBe(200);
  expect(await result.json()).toMatchObject({state:'paused',hash});
  expect(sqlite.prepare('SELECT * FROM site_permissions WHERE website_id=?').get(recoverySite)).toBeUndefined();
  expect(sqlite.prepare('SELECT * FROM operational_sites WHERE id=?').get(recoverySite)).toBeUndefined();
  expect(sqlite.prepare("SELECT * FROM audit_events WHERE action='site.restore-github'").all()).toHaveLength(1);
  expect((await perform(op)).status).toBe(409);
  expect((await manage('delete')).status).toBe(200);
  expect((await status()).cycle).toBe(2);
  expect((await perform(op)).status).toBe(409);
  expect((await perform({...op,cycle:2})).status).toBe(200);
});
it('fails closed when the canonical is wrong, the tree changed or access is stale',async()=>{
  const mismatch=await fixture('wrong.example.com');
  expect((await mismatch.prepare(1)).status).toBe(422);expect(mismatch.store.size).toBe(0);
  const changed=await fixture();
  changed.data.bodies['app.js'][0]^=1;
  expect((await changed.prepare(1)).status).toBe(422);
  const moved=await fixture();
  const fetcher=moved.env.PROVIDER_FETCH!;
  moved.env.PROVIDER_FETCH=async(i,o)=>{
    moved.sqlite.prepare("UPDATE site_inventory SET verified_sha=? WHERE website_id=?").run('a'.repeat(40),recoverySite);
    return fetcher(i,o);
  };
  expect((await moved.prepare(1)).status).toBe(409);
  expect(moved.sqlite.prepare('SELECT * FROM github_snapshots').all()).toHaveLength(0);
  expect((await moved.manage('restore')).status).toBe(200);
  expect(moved.sqlite.prepare('SELECT * FROM site_permissions WHERE website_id=?').get(recoverySite)).toBeUndefined();
});
