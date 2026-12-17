import {expect,it} from 'vitest';
import {database} from './database';
import {nonce} from '../src/worker/vault';
type Summary={platform:{hosts:Array<{domain:string}>}};
const endpoint='businesses/daniels/websites/daniels-main/studio/connections';
const admin='user-webxni-admin';
const site='danielslockkey.com';
const key='mock-hostinger-private';
async function setup(){
  const {api,env,sqlite}=database();
  env.VAULT_KEY=nonce();
  await api('session');
  sqlite.exec(`INSERT INTO site_inventory(website_id,platform,aliases) VALUES('daniels-main','repository','["alias.example.com"]');
    UPDATE websites SET status='archived' WHERE id='gabis-main';`);
  const test={fail:false,agency:false};
  const sync=(extra:Record<string,unknown>={})=>api(endpoint,admin,{action:'hostinger',...extra});
  env.PROVIDER_FETCH=async(input,options)=>{
    const url=new URL(String(input));
    expect(url.hostname).toBe('developers.hostinger.com');
    expect(options?.method||'GET').toBe('GET');
    if(url.pathname.endsWith('/agency-hosting/v1/websites')){
      test.agency=true;
      if(test.fail)return new Response(null,{status:403});
      return Response.json({data:[{details:{vhost:'builder.example.com'}},
        {details:{domains:[{fqdn:'agency.example.com'},{fqdn:'www.agency.example.com'}],preview_domain:{fqdn:'private.example.com'}}}]});
    }
    if(url.pathname.endsWith('/websites'))return Response.json({data:[{domain:site,username:'private-user'},
      {domain:'www.'+site,username:'private-user'},{domain:'alias.example.com',username:'private-user'},{domain:'gabislocksmithservices.com',username:'private-user'}]});
    if(url.pathname.endsWith('/installations')){
      expect(url.searchParams.get('ownership')).toBe('all');
      return Response.json([site,'managed.example.com','elsewhere.example.com','subdir.example.com','failed.example.com'].map((domain,i)=>({
        domain,id:i+1,username:'private-user',email:'private-email',url:i===2?'https://unrelated.com/':'https://'+domain+(i===3?'/sub/':'/'),is_valid:i!==4})));
    }
    if(url.pathname.endsWith('/portfolio'))return Response.json([{domain:site,expires_at:'2032-03-09T23:00:00Z'},
      {domain:'orphan.example.com',expires_at:'2027-10-09T05:00:00Z'}]);
    throw Error('Unexpected request');
  };
  return {api,sqlite,sync,test};
}
it('deduplicates verified root installs, retains true aliases and keeps unmatched Hostinger sites in review',async()=>{
  const {sqlite,sync,test}=await setup();
  const res=await sync({key,readAgency:true,readDomains:true});
  expect(res.status).toBe(200);expect(test.agency).toBe(true);
  const data=await res.json() as Summary;
  const hosts=data.platform!.hosts;
  expect(hosts).toHaveLength(6);
  expect(hosts.find(h=>h.domain==='managed.example.com')).toMatchObject({websiteId:null,match:null,wordpress:1});
  expect(hosts.find(h=>h.domain===site)).toMatchObject({match:'domain',annualDate:'2032-03-09',websiteId:'daniels-main',wordpress:1});
  expect(hosts.find(h=>h.domain==='alias.example.com')).toMatchObject({match:'alias',matchedDomain:site});
  expect(hosts.find(h=>h.domain==='gabislocksmithservices.com')).toMatchObject({match:'trash'});
  expect(JSON.stringify(data)).not.toMatch(/private|elsewhere|subdir|failed|orphan/);
  expect(sqlite.prepare("SELECT count(*) n FROM websites WHERE canonical_domain='managed.example.com'").get()?.n).toBe(0);
  expect(sqlite.prepare("SELECT count(*) n FROM site_operations").get()?.n).toBe(0);
});
it('keeps date on a same-account refresh, drops stale metadata after a token change, leaves old results intact on errors',async()=>{
  const {sync,test,sqlite,api}=await setup();
  await sync({key,readDomains:true});
  expect(test.agency).toBe(false);
  const date=()=>sqlite.prepare("SELECT annual_date FROM hostinger_sites WHERE domain=?").get(site)?.annual_date;
  expect((await sync()).status).toBe(200);
  expect(date()).toBe('2032-03-09');
  test.fail=true;
  expect((await sync({readAgency:true,key:'new-credential-test'})).status).toBe(502);
  expect(date()).toBe('2032-03-09');
  expect((await sync({key:'new-credential-test'})).status).toBe(200);
  expect(date()).toBeNull();
  const ownerUrl='businesses/demo-alpha/websites/demo-alpha-main/studio/connections';
  expect(await (await api(ownerUrl,'fixture-agent-owner')).json()).toMatchObject({platform:null});
  expect((await api(ownerUrl,'fixture-agent-owner',{action:'hostinger',key})).status).toBe(403);
});
