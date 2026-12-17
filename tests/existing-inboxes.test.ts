import {describe,it,expect} from 'vitest';
import {database} from './database';
import {nonce} from '../src/worker/vault';
import {copyInbox} from '../src/worker/existing-inboxes';
import type {InboxStatus} from '../src/shared/existing-inboxes';
const key='a'.repeat(64),actor='user-webxni-admin',domain='danielslockkey.com',website='daniels-main';
const endpoint='businesses/daniels/websites/daniels-main/studio/existing-inbox';
async function fixture(mixed=true,template='service'){
  const app=database(),foreign=database();
  app.env.VAULT_KEY=nonce();
  await app.api('session');
  app.sqlite.exec(`INSERT INTO site_inventory(website_id,platform,domain_verified_at,deployment_verified_at)
    VALUES('daniels-main','repository',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
    INSERT INTO existing_inboxes(website_id,business_id,domain,project,source_key,template,mixed,enabled,approved_at,approved_by)
    VALUES('daniels-main','daniels','danielslockkey.com','daniels-lock-key-preview','${key}','${template}',${+mixed},1,CURRENT_TIMESTAMP,'${actor}');
    INSERT INTO site_memberships(id,user_id,business_id,website_id,role)
    VALUES ('owner-limited','fixture-agent-owner','daniels','daniels-main','reviewer');`);
  foreign.sqlite.exec(`CREATE TABLE website_leads(id TEXT PRIMARY KEY,created_at TEXT,name TEXT,phone TEXT,email TEXT,postal_code TEXT,
   service TEXT,message TEXT,source_path TEXT,ip_hash TEXT,status TEXT);
   INSERT INTO website_leads VALUES('first','2024-02-12 02:03:05','Sample Customer','555-0100','private@example.test',
     '12345','Test service','Fictitious request','/contact/?secret=hidden','never-copy-this','new');
   ALTER TABLE leads RENAME TO archive_test;
   CREATE TABLE leads(id INTEGER PRIMARY KEY,name TEXT,first_name TEXT,last_name TEXT,phone TEXT,email TEXT,business_name TEXT,service_needed TEXT,
    message TEXT,source TEXT,created_at TEXT,zip TEXT,project TEXT,details TEXT,status TEXT);
   INSERT INTO leads VALUES(33,'First Customer','Second','Customer','555-0102','private@example.test','Sample Company','Sample Service','A new request',
     'redact-me','2025-05-06T21:00:00Z','91234','Kitchen','A project','contacted');`);
  foreign.sqlite.exec('PRAGMA query_only=ON');
  app.env[`INBOX_${key}`]=foreign.db;
  const call=(body?:unknown)=>app.api(endpoint,actor,body);
  const state=async()=>await (await call()).json() as InboxStatus;
  const count=(table:string)=>app.sqlite.prepare('SELECT count(*) n FROM '+table).get()?.n;
  return {...app,foreign,call,state,count};
}
describe('existing form inboxes',()=>{
  for(const [template,name] of [['service','Sample Customer'],['contact','First Customer'],['project','Second Customer']]){
    it('reads the '+template+' schema without writing the source, notifying or overwriting Studio edits',async()=>{
      const {env,sqlite,foreign,state,count,call}=await fixture(false,template);
      const original=foreign.sqlite.prepare('SELECT total_changes() n').get();
      await copyInbox(env);
      expect((await state()).source).toMatchObject({lastIssue:null,imported:1,review:0});
      const imported=sqlite.prepare("SELECT * FROM leads WHERE website_id='daniels-main' AND id LIKE 'import-%'").get();
      expect(imported?.name).toBe(name);
      expect(JSON.stringify(imported)).not.toMatch(/hidden|never-copy-this|redact-me/);
      expect(imported?.created_at).toBe(template==='service'?'2024-02-12 02:03:05':'2025-05-06 21:00:00');
      sqlite.exec("UPDATE leads SET status='won' WHERE website_id='daniels-main' AND id LIKE 'import-%';UPDATE existing_inboxes SET last_row=0");
      expect((await call({action:'sync'})).status).toBe(200);
      expect(sqlite.prepare("SELECT count(*) n FROM leads WHERE website_id='daniels-main' AND id LIKE 'import-%' AND status='won'").get()?.n).toBe(1);
      expect(count('existing_submissions')).toBe(1);expect(count('lead_receipts')).toBe(0);expect(count('lead_deliveries')).toBe(0);
      expect(foreign.sqlite.prepare('SELECT total_changes() n').get()).toEqual(original);
    });
  }
  it('isolates and seals a mixed source until a human owner accepts it',async()=>{
    const {env,sqlite,api,state,call,count}=await fixture();
    await Promise.all([copyInbox(env),copyInbox(env)]);
    const loaded=await state();
    expect(loaded.source).toMatchObject({review:1,imported:0,enabled:true});
    expect(JSON.stringify(loaded)).not.toContain('Customer');
    expect(JSON.stringify(sqlite.prepare('SELECT * FROM existing_submissions').all())).not.toMatch(/Sample|private/);
    expect(sqlite.prepare("SELECT count(*) n FROM leads WHERE website_id='daniels-main' AND id LIKE 'import-%'").get()?.n).toBe(0);
    const id=loaded.pending![0].id;
    expect((await api(endpoint,'fixture-agent-owner')).status).toBe(403);
    expect((await api(endpoint,'fixture-agent-owner',{action:'review',id})).status).toBe(403);
    const reviewed=await (await call({action:'review',id})).json() as InboxStatus;
    expect(reviewed.contact).toMatchObject({path:'/contact/',name:'Sample Customer'});
    const body={action:'decide',domain,id,accept:true};
    expect((await call({...body,domain:'example.test'})).status).toBe(409);
    expect((await call(body)).status).toBe(200);
    expect((await call(body)).status).toBe(404);
    expect((await state()).source?.imported).toBe(1);
    expect(count('lead_deliveries')).toBe(0);
    expect(sqlite.prepare('SELECT sealed FROM existing_submissions').get()?.sealed).toBeNull();
    expect(JSON.stringify(sqlite.prepare('SELECT details_json FROM audit_events').all())).not.toMatch(/Sample Customer|private@example/);
  });
  it('does not process a changed mapping, a revoked approval, a paused site or a preview deployment',async()=>{
    const {env,sqlite,call,state,count}=await fixture();
    sqlite.exec("UPDATE existing_inboxes SET project='unrelated'");await copyInbox(env);expect((await state()).source).toBeNull();
    sqlite.exec("UPDATE existing_inboxes SET project='daniels-lock-key-preview',approved_by='fixture-agent-editor'");
    await copyInbox(env);expect((await state()).source?.enabled).toBe(false);
    await call({action:'toggle',domain,enabled:true});
    env.APP_ENV='preview';await copyInbox(env);env.APP_ENV='test';
    sqlite.exec("INSERT INTO site_operations(website_id) VALUES ('daniels-main');UPDATE site_operations SET state='paused'");
    await copyInbox(env);
    expect(count('existing_submissions')).toBe(0);
    expect(sqlite.prepare('SELECT enabled FROM existing_inboxes').get()?.enabled).toBe(0);
  });
  it('dismisses a suspected test without creating a lead and keeps it dismissed on re-read',async()=>{
    const {env,sqlite,call,state}=await fixture();
    await copyInbox(env);
    const id=(await state()).pending![0].id;
    expect((await call({action:'decide',id,accept:false,domain})).status).toBe(200);
    sqlite.exec('UPDATE existing_inboxes SET last_row=0,next_run=0');
    await copyInbox(env);
    expect((await state()).source).toMatchObject({review:0,imported:0,dismissed:1});
    expect(sqlite.prepare('SELECT sealed FROM existing_submissions').get()?.sealed).toBeNull();
  });
});
