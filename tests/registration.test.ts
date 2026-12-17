import {it,expect} from 'vitest';
import {database} from './database';

it('rejects aliases across businesses and requires an independent registration after approval',async()=>{
  const {sqlite,api}=database();
  const base='businesses/daniels/onboarding';
  const draft={name:'Sample site',canonicalDomain:'fresh.example.test',adapter:'custom'};
  const create=async(path:string=base,domain=draft.canonicalDomain)=>api(path,undefined,{...draft,canonicalDomain:domain});
  sqlite.exec("INSERT OR REPLACE INTO site_inventory(website_id,platform,aliases) VALUES('daniels-main','repository','[\"alias.example.test\"]')");
  for(const domain of ['www.danielslockkey.com','www.alias.example.test','alias.example.test']){
    expect((await create(base,domain)).status).toBe(409);
  }
  const data=await (await create()).json<{drafts:{id:string}[]}>();
  const request=(action:string)=>api(base+'/'+data.drafts[0].id+'/'+action,undefined,{});
  expect((await request('register')).status).toBe(409);
  expect((await request('approve')).status).toBe(200);
  expect((await request('approve')).status).toBe(409);
  expect((await request('register')).status).toBe(201);
  expect((await request('register')).status).toBe(409);
  expect((await create('businesses/gabis/onboarding','www.'+draft.canonicalDomain)).status).toBe(409);
  expect(sqlite.prepare(`SELECT w.status,i.platform,i.domain_verified_at FROM websites w JOIN site_inventory i
    ON w.id=i.website_id WHERE canonical_domain=?`).get(draft.canonicalDomain)).toMatchObject({status:'setup',platform:'unconfirmed',domain_verified_at:null});
  expect(sqlite.prepare("SELECT action FROM audit_events WHERE action LIKE 'onboarding.%' ORDER BY rowid").all().map(x=>x.action))
    .toEqual(['onboarding.create','onboarding.approve','onboarding.register']);
});
