import {expect,it} from 'vitest';
import {reviewFocus,type PriorityView} from '../src/shared/priorities';
import {priorities} from '../src/worker/priorities';
import {digest} from '../src/worker/policy';
import {database} from './database';

const view='portfolio?view=priorities',id='demo-alpha-main',domain='alpha.example.org',owner='fixture-agent-owner';
const hosts=[domain],ends='2025-06-28',at='2025-06-29T10:30:00Z';
async function testSite(){
  const app=database(),{sqlite,api}=app;
  // Request shell setup creates the isolated demo businesses.
  expect((await api(view,'fixture-agent-editor')).status).toBe(403);
  sqlite.prepare('UPDATE websites SET canonical_domain=? WHERE id=?').run(domain,id);
  sqlite.exec(`INSERT INTO site_permissions(website_id,authorized_host,authorized_by)
      SELECT id,canonical_domain,'user-webxni-admin' FROM websites WHERE id IN ('demo-alpha-main','demo-beta-main');
    INSERT INTO site_inventory(website_id,platform) VALUES('demo-alpha-main','wordpress');
    INSERT INTO memberships(id,user_id,business_id,organization_id,role)
     VALUES ('beta-editor','fixture-agent-owner','demo-beta','webxni','editor');`);
  const read=async (user=owner)=>{
    const res=await api(view,user);
    expect(res.status).toBe(200);
    return (await res.json() as PriorityView).sites;
  };
  async function traffic(days:number,source='operator',embedded?:Record<string,number>,last=ends){
    const period=new Date(Date.parse(last)-(days-1)*86400_000).toISOString().slice(0,10);
    const report={days,starts:period,ends:last,hosts,edgeSampled:true,browserSampled:true,
      routes:{sampled:true,checked:2,homeErrors:embedded,pages:[
        {path:'/PRIVATE-PAGE/',requests:8000,serverErrors:3900},{path:'/',requests:days*100,serverErrors:3}]},
      vitals:{lcpGood:74,lcpNeedsImprovement:12,lcpPoor:14}};
    const text=JSON.stringify(report),hash=await digest(text),key=[days,source,last].join('-');
    sqlite.prepare('INSERT INTO cloudflare_reports VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(key,id,domain,JSON.stringify(hosts),source,period,last,days,text,hash,at);
    return async (custom={},scope=id,checksum?:string)=>{
      const value=JSON.stringify({starts:period,ends:last,hosts,codes:{521:1,500:2},requests:days*100,serverErrors:3,days:{[period]:2,[last]:1},...custom});
      sqlite.prepare('INSERT INTO homepage_error_evidence VALUES(?,?,?,?,?,?)')
        .run(key,scope,hash,value,checksum??await digest(value),at);
    };
  }
  return {...app,read,traffic};
}

it('rejects elevated service identities, site reviewers and writes, and requires ownership of each active verified business',async()=>{
  const {api,sqlite,read,env}=await testSite();
  const res=await api('businesses/demo-alpha/settings/members','user-webxni-admin',{name:'Example',email:'example@alpha.example.test',role:'reviewer',websiteId:id});
  const reviewer=(await res.json<{member:{userId:string}}>()).member.userId;
  expect((await api(view,reviewer)).status).toBe(403);
  expect((await api(view,owner,{})).status).toBe(405);
  await expect(priorities(env,{userId:owner,displayName:'',email:'',service:true,
    memberships:[{role:'webxni_admin',businessId:null},{role:'business_owner',businessId:'demo-alpha'}]})).rejects.toThrow();
  expect((await read()).map(r=>r.id)).toEqual([id]);
  expect((await read('user-webxni-admin')).some(r=>r.id==='demo-beta-main')).toBe(true);
  sqlite.exec("INSERT INTO site_operations(website_id,state) VALUES ('demo-alpha-main','paused')");
  expect(await read()).toEqual([]);
  sqlite.exec("UPDATE site_operations SET state='active' WHERE website_id='demo-alpha-main';UPDATE site_permissions SET authorized_host='old.example.org' WHERE website_id='demo-alpha-main'");
  expect(await read()).toEqual([]);
  sqlite.exec("UPDATE site_permissions SET authorized_host='alpha.example.org' WHERE website_id='demo-alpha-main';UPDATE businesses SET status='archived' WHERE id='demo-alpha'");
  expect(await read()).toEqual([]);
});

it('projects just active counts with the latest valid homepage audit, checked post flags and no contact or private content',async()=>{
  const {sqlite,read}=await testSite();
  sqlite.exec(`INSERT INTO leads(id,business_id,website_id,source,email,message) VALUES
    ('private-lead','demo-alpha','demo-alpha-main','form','private@example.org','PRIVATE INQUIRY');
    INSERT INTO lead_sources(website_id,kind,generation,domain,label,updated_by) VALUES('demo-alpha-main','form','g','alpha.example.org','PRIVATE LABEL','owner');
    INSERT INTO lead_receipts(lead_id,website_id,kind,event_id,generation,payload_hash,path) VALUES('private-lead','demo-alpha-main','form','f-1','g','digest','/');
    INSERT INTO lead_deliveries(id,lead_id,website_id,generation,status,last_error) VALUES('notice','private-lead','demo-alpha-main','g','delayed','PRIVATE ERROR');
    INSERT INTO existing_inboxes(website_id,business_id,domain,project,source_key,template,mixed,approved_by,approved_at,enabled,lease,lease_until)
      SELECT id,business_id,canonical_domain,cloudflare_project,'pending','contact',1,'owner',CURRENT_TIMESTAMP,1,'f',unixepoch()+60
      FROM websites WHERE id='demo-alpha-main';
    INSERT INTO existing_submissions(id,website_id,source_key,source_row,received,sealed,state)
     VALUES ('mixed','demo-alpha-main','pending',1,'2025-06-20','PRIVATE SEALED','review');
    INSERT INTO blog_posts(id,website_id,author_id,title,slug,stage) VALUES('post-1','demo-alpha-main','fixture-agent-owner','PRIVATE TITLE','private','draft');
    INSERT INTO optimization_runs(id,run_type,status) VALUES('demo','manual','completed');
    INSERT INTO site_route_checks VALUES('demo-alpha-main','alpha.example.org','/PRIVATE-404/',404,'2025-06-30','operator'),
      ('demo-alpha-main','alpha.example.org','/',404,'2025-06-28','worker');
    INSERT INTO assistant_profiles(website_id,config_json,enabled,updated_by)
      VALUES('demo-alpha-main','{"tools":["assist","research"],"provider":"anthropic","facts":"PRIVATE FACTS"}',1,'owner');
    INSERT INTO site_connections(website_id,provider,state) VALUES('demo-alpha-main','anthropic','connected');`);
  const audit=sqlite.prepare(`INSERT INTO seo_audits VALUES(?,'demo',?,'completed',88,?,?)`);
  function add(key:string,date:string,host:string,flag=false){
    audit.run(key,id,JSON.stringify({page:{url:'https://'+host+'/',noindex:flag},findings:flag?[{area:'accessibility',priority:'medium',description:'PRIVATE NOTE'},
      {area:'indexing',code:'robots-conflict'},{area:'security',code:'form-transport'},{area:'security',code:'response-policy'},
      {area:'discoverability',code:'visible-text'},{area:'contact links',code:'phone-routing',evidence:'PRIVATE PHONE'},{code:'PRIVATE-CUSTOM'}]:[]}),date);
  }
  add('home','2025-06-20','www.'+domain,true);add('late-import','2025-06-10',domain);add('wrong','2025-06-21','other.example.org');
  const data=JSON.stringify({domain,checkedAt:at,rows:[
    {title:'PRIVATE POST',sameText:[2],sameTitle:[],samePath:[],placeholder:'welcome'},{sameText:[],sameTitle:[],samePath:[]}]});
  sqlite.prepare("INSERT INTO wordpress_public_reports VALUES(?,?,'worker',?,?,?)").run(id,domain,data,await digest(data),at);
  const [site]=await read();
  expect(site).toMatchObject({id,inbox:{fresh:1,pending:1,deliveryIssues:1},agent:true,drafts:1,
    posts:{checked:2,flagged:1},broken:1,brokenAt:'2025-06-30',response:{status:404},
    audit:{id:'home',checkedAt:'2025-06-20',accessibility:true,noindex:true}});
  expect(site.audit?.flags.sort()).toEqual(['form-transport','phone-routing','response-policy','robots-conflict','visible-text']);
  expect(JSON.stringify(site)).not.toMatch(/private|@|lead_id|email|sealed|demo-beta|details/i);
  sqlite.exec(`UPDATE site_connections SET public_config='{"shared":true,"generation":"unmanaged"}' WHERE provider='anthropic'`);
  expect((await read())[0].agent).toBe(false);
  sqlite.exec(`UPDATE lead_deliveries SET status='delivered';UPDATE assistant_profiles SET enabled=0;
    UPDATE wordpress_public_reports SET checksum=lower(hex(randomblob(32)));`);
  add('after','2025-06-30',domain);
  expect((await read())[0]).toMatchObject({agent:false,inbox:{deliveryIssues:0},posts:null,audit:{accessibility:false,noindex:false}});
});

it('preserves independently measured homepage, routes and field data and prefers the latest complete period',async()=>{
  const {read,traffic,sqlite}=await testSite();
  const evidence=await traffic(7);
  await traffic(28);
  await expect(evidence({},'demo-beta-main')).rejects.toThrow('Homepage measurement changed');
  await expect(evidence({requests:99})).rejects.toThrow('Homepage measurement changed');
  await expect(evidence({hosts:['beta.example.org']})).rejects.toThrow('Homepage measurement changed');
  await evidence();
  expect(()=>sqlite.exec("UPDATE homepage_error_evidence SET counts='{}'")).toThrow('immutable');
  sqlite.prepare("INSERT INTO site_route_checks VALUES(?,?,'/',200,?,'operator')").run(id,domain,at);
  const [row]=await read();
  expect(row).toMatchObject({home:{requests:700,serverErrors:3,sampled:true,codes:{500:2,521:1},peak:{date:'2025-06-22',count:2}},
    speed:{starts:'2025-06-01',ends,good:74,total:100,sampled:true},response:{status:200,checkedAt:at}});
  expect(JSON.stringify(row)).not.toContain('PRIVATE-PAGE');
  await traffic(28,'operator',{522:3},'2025-06-30');
  expect((await read())[0].home).toMatchObject({requests:2800,codes:{522:3},peak:null});
  sqlite.exec(`UPDATE site_inventory SET aliases='["www.alpha.example.org"]' WHERE website_id='demo-alpha-main'`);
  expect((await read())[0]).toMatchObject({home:null,speed:null,response:{status:200}});
  sqlite.exec(`UPDATE site_inventory SET aliases='[]'; UPDATE cloudflare_reports SET checksum='mismatch'`);
  expect((await read())[0]).toMatchObject({home:null,speed:null});
});

it.each([['invalid code total',{codes:{521:2}}],['foreign status',{codes:{403:3}}],['invalid day',{days:{'2025-06-10':3}}],
  ['bad daily total',{days:{'2025-06-22':2}}],['bad checksum',{}]] as const)('rejects extra evidence with %s',async(name,change)=>{
  const {read,traffic}=await testSite();
  await (await traffic(7))(change,id,name==='bad checksum'?'x'.repeat(64):undefined);
  const [row]=await read();
  expect(row.home).toMatchObject({serverErrors:3,peak:null});
  if(!name.includes('day')&&!name.includes('daily'))expect(row.home?.codes).toBeNull();
});

it('hides reports from a disconnected or retargeted connection and never accepts partial future windows',async()=>{
  const {read,traffic,sqlite}=await testSite();
  await traffic(7,'connection',{525:3});
  expect((await read())[0].home).toBeNull();
  sqlite.exec(`INSERT INTO site_connections(website_id,provider,state,public_config) VALUES
    ('demo-alpha-main','cloudflare','connected','{"property":"alpha.example.org"}')`);
  expect((await read())[0].home?.codes).toEqual({525:3});
  sqlite.exec("UPDATE site_connections SET state='disconnected'");
  expect((await read())[0].home).toBeNull();
  sqlite.exec(`UPDATE site_connections SET state='connected',public_config='{"property":"beta.example.org"}'`);
  await traffic(7,'operator',{503:3},'2200-01-01');
  expect((await read())[0].home).toBeNull();
});

it('limits assistant focus links to fixed tasks',()=>{
  expect(reviewFocus('speed')).toBe('speed');
  for(const value of ['__proto__','constructor','all','inbox','publish','',null])expect(reviewFocus(value)).toBeUndefined();
});

it('binds operator minute groups to both report hashes and limits the detailed sequence to site editors and owners',async()=>{
  const {sqlite,traffic,read,api,db}=await testSite();
  await (await traffic(7))();
  const row=sqlite.prepare('SELECT report_id,source_checksum,checksum FROM homepage_error_evidence').get()!;
  const write=sqlite.prepare('INSERT INTO homepage_error_windows VALUES(?,?,?,?,?,?,?)');
  const detail={starts:'2025-06-22',ends,hosts,requests:700,serverErrors:3,sampled:false,observedAt:at,
    minutes:[{host:domain,utc:'2025-06-22T02:00:00Z',method:'GET',status:500,origin:500,count:2},
      {host:domain,utc:'2025-06-28T14:00:00Z',method:'GET',status:521,origin:null,count:1}]};
  const payload=JSON.stringify(detail),hash=await digest(payload),alternate='e'.repeat(64);
  const add=(scope=id,source=row.source_checksum,codes=row.checksum,data=payload,time=at,checksum=hash)=>
    write.run(row.report_id,scope,source,codes,data,checksum,time);
  expect(()=>add('demo-beta-main')).toThrow('matching evidence');
  expect(()=>add(id,alternate)).toThrow('matching evidence');
  expect(()=>add(id,undefined,alternate)).toThrow('matching evidence');
  for(const change of [{hosts:['demo.example.org']},{starts:'2025-06-23'},{requests:701},{minutes:[detail.minutes[0]]},{serverErrors:5},{observedAt:'2025-07-01'}]){
    expect(()=>add(id,undefined,undefined,JSON.stringify({...detail,...change}))).toThrow('matching evidence');
  }
  add(id,undefined,undefined,payload,at,alternate);
  expect((await read())[0].home?.errorSummary).toBeUndefined();
  sqlite.exec('DELETE FROM homepage_error_windows');
  add();
  expect(()=>sqlite.exec('UPDATE homepage_error_windows SET observed_at=CURRENT_TIMESTAMP')).toThrow('immutable');
  const [site]=await read();
  expect(site.home?.errorSummary).toMatchObject({originErrors:2,noOriginStatus:1,peakUtc:detail.minutes[0].utc,peakCount:2});
  expect(JSON.stringify(site)).not.toMatch(/errorWindows|14:00:00Z/);
  const path='businesses/demo-alpha/websites/demo-alpha-main/studio/measurements?days=7';
  const response=await api(path,owner);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({cloudflare:{errorWindows:detail}});
  const {latestCloudflare}=await import('../src/worker/cloudflare');
  const limited=await latestCloudflare(db,id,7);
  expect(limited?.errorSummary).toEqual(site.home?.errorSummary);
  expect(JSON.stringify(limited)).not.toMatch(/errorWindows|14:00:00Z/);
  sqlite.exec(`UPDATE site_inventory SET aliases='["www.alpha.example.org"]' WHERE website_id='demo-alpha-main'`);
  expect((await read())[0].home).toBeNull();
  expect(await latestCloudflare(db,id,7,undefined,true)).toBeNull();
});
