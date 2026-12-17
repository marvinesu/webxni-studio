import { it, expect } from 'vitest';
import { database } from './database';
import { credential, saveCredential, nonce } from '../src/worker/vault';
import { expireSubscriptions } from '../src/worker/sites';

const root='businesses/daniels/websites/daniels-main/';
const endpoint=root+'studio/operations';
const confirmDomain='danielslockkey.com';
it('limits credentials to a specific site, provider, encryption key and environment',async()=>{
  const {env,sqlite}=database();
  env.VAULT_KEY=nonce();
  await (await saveCredential(env,'daniels-main','openai','user-webxni-admin',{value:'never-show-token'})).run();
  const sealed=sqlite.prepare('SELECT sealed FROM site_credentials').get()?.sealed;
  expect(sealed).not.toContain('never-show-token');
  expect(await credential(env,'daniels-main','openai')).toEqual({value:'never-show-token'});
  expect(await credential(env,'gabis-main','openai')).toBeNull();
  for(const changed of [{APP_ENV:'production'},{VAULT_KEY:nonce()}]) {
    await expect(credential({...env,...changed},'daniels-main','openai')).rejects.toThrow('Credential unavailable');
  }
  sqlite.exec("UPDATE site_credentials SET scope='gabis-main'");
  await expect(credential(env,'gabis-main','openai')).rejects.toThrow('Credential unavailable');
});
it('pauses work on an opt-in annual date, never resumes automations on its own, recovers deleted sites',async()=>{
  const {api,db,sqlite}=database();
  const call=(body:Record<string,unknown>)=>api(endpoint,undefined,body);
  expect((await call({action:'pause',confirmDomain:'other.com'})).status).toBe(409);
  const subscription={action:'subscription',alignDns:true,renewOn:null,dnsRenewOn:'2020-02-29',pauseOnExpiry:false};
  expect((await call({...subscription,dnsRenewOn:'2020-02-30'})).status).toBe(400);
  const result=await (await call(subscription)).json() as {site:{renewOn:string;state:string}};
  expect(result.site.renewOn).toBe('2020-02-29');
  expect(result.site.state).toBe('active');
  sqlite.exec(`INSERT INTO site_agents(id,website_id,label,token_hash,scopes_json,created_by,expires_at)
    VALUES('a','daniels-main','QA','hash','[]','user-webxni-admin',unixepoch()+100);
    INSERT INTO site_schedules(id,website_id,kind,actor_id,interval_hours,next_run)
    VALUES('s','daniels-main','audit','a',24,unixepoch());`);
  await call({...subscription,pauseOnExpiry:true});
  await expireSubscriptions(db);
  expect(sqlite.prepare('SELECT state FROM site_agents').get()?.state).toBe('paused');
  expect(sqlite.prepare('SELECT enabled FROM site_schedules').get()?.enabled).toBe(0);
  expect(sqlite.prepare("SELECT count(*) n FROM audit_events WHERE action='site.expired'").get()?.n).toBe(1);
  expect((await api(root+'revisions',undefined,{})).status).toBe(409);
  expect((await call({action:'resume',confirmDomain})).status).toBe(409);
  await call({...subscription,dnsRenewOn:'2150-03-18'});
  expect((await call({action:'resume',confirmDomain})).status).toBe(200);
  expect((await call({action:'delete',confirmDomain})).status).toBe(200);
  expect(sqlite.prepare('SELECT state FROM site_agents').get()?.state).toBe('revoked');
  expect((await api(root+'revisions')).status).toBe(404);
  expect((await call({action:'restore',confirmDomain})).status).toBe(200);
  expect(sqlite.prepare("SELECT state FROM site_operations WHERE website_id='daniels-main'").get()?.state).toBe('paused');
  expect((await call({action:'resume',confirmDomain})).status).toBe(200);
  expect((await api(root+'revisions')).status).toBe(200);
  expect(sqlite.prepare('SELECT enabled FROM site_schedules').get()?.enabled).toBe(0);
});
it('requires a separate owner decision for changes to site availability',async()=>{
  const {api,sqlite}=database();
  sqlite.exec(`INSERT INTO users(id,email,display_name) VALUES('editor-x','qa-operator@example.invalid','QA');
  INSERT INTO site_memberships(id,user_id,business_id,website_id,role) VALUES('site-x','editor-x','daniels','daniels-main','editor');`);
  expect((await api(endpoint,'editor-x',{action:'delete',confirmDomain})).status).toBe(403);
  const list=await (await api('portfolio','editor-x')).json() as {sites:{id:string}[]};
  expect(list.sites.map(x=>x.id)).toEqual(['daniels-main']);
});
