import {expect,it} from 'vitest';
import type {ConnectionsView} from '../src/shared/coverage';
import {database} from './database';
const url='portfolio?view=coverage';
it('projects only owned sites when the owner also edits another business and never returns account data',async()=>{
  const {api,sqlite}=database();
  expect((await api(url,'fixture-agent-editor')).status).toBe(403);
  sqlite.exec(`INSERT INTO memberships(id,user_id,business_id,organization_id,role)
    VALUES ('extra-editor','fixture-agent-owner','demo-beta','webxni','editor');
    INSERT INTO site_credentials(scope,provider,sealed,updated_by) VALUES('@studio','github','SECRET','f');
    INSERT INTO site_connections(website_id,provider,state,public_config,last_error)
    VALUES ('demo-alpha-main','ga4','error','{"accountId":"PRIVATE","property":"MAPPING"}','PRIVATE');
    INSERT INTO site_connections(website_id,provider,state,public_config) VALUES('demo-beta-main','clarity','connected','{"property":"PRIVATE"}');`);
  const res=await api(url,'fixture-agent-owner');
  const data=await res.json() as ConnectionsView;
  expect(data.sites.map(s=>s.id).sort()).toEqual(['demo-alpha-main','demo-alpha-secondary']);
  expect(data.setup).toBeNull();
  expect(data.sites.find(s=>s.id==='demo-alpha-main')?.providers.ga4?.state).toBe('error');
  expect(JSON.stringify(data)).not.toMatch(/SECRET|PRIVATE|MAPPING|demo-beta/);
});
it('separates target checks, WP publishing rights, active access and deploy environment',async()=>{
  const {api,sqlite}=database();
  const read=async()=>((await (await api(url)).json()) as ConnectionsView).sites.find(s=>s.id==='demo-alpha-main')!;
  expect((await read()).gate).toBe('verify-domain');
  sqlite.exec(`INSERT INTO site_permissions(website_id,authorized_host,authorized_by) VALUES ('demo-alpha-main','alpha.example.test','user-webxni-admin');
    INSERT INTO site_inventory(website_id,platform) VALUES('demo-alpha-main','wordpress');`);
  expect((await read()).gate).toBe('connect-wp');
  sqlite.exec(`INSERT INTO site_connections(website_id,provider,state,public_config) VALUES('demo-alpha-main','wordpress','connected','{"pages":true}');`);
  expect(await read()).toMatchObject({gate:'access',adapter:'wordpress',create:true});
  sqlite.exec(`UPDATE site_connections SET public_config='{"canPublishPages":true}' WHERE website_id='demo-alpha-main';`);
  expect((await read()).gate).toBe('preview');
  sqlite.exec(`INSERT INTO site_operations(website_id,state) VALUES ('demo-alpha-main','paused');`);
  expect(await read()).toMatchObject({gate:'inactive',adapter:null,create:false});
});
