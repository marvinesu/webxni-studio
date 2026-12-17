import {it,expect,vi} from 'vitest';
import {remote} from '../src/worker/providers';
import {runScheduled} from '../src/worker/jobs';
import {mockSite,base,html} from './sample-site';
import {nonce,credential} from '../src/worker/vault';
import {applySharedRequest} from '../src/worker/shared-models';
import {runOne} from '../src/worker/jobs';
import type {AgencyInfo} from '../src/shared/agency';
import type {Job} from '../src/shared/tasks';
const admin='user-webxni-admin',endpoint='portfolio?view=models';
const repo={id:'daniels-main',businessId:'daniels',domain:'danielslockkey.com'};
const wp={id:'caliview-main',businessId:'caliview',domain:'caliviewbuilders.com'};
const third={id:'caliview-roofing',businessId:'caliview',domain:'cvroofingwaterproofing.com'};
const provider='anthropic',model='claude-test',key='example-dedicated-model-secret';
const task={kind:'assist',purpose:'analysis',prompt:'Inspect the published content.'};
const owner='fixture-agent-owner';
async function fixture(){
  const app=mockSite(),{sqlite,env,api}=app;
  env.VAULT_KEY=nonce();
  await api(endpoint,owner);
  sqlite.exec(`INSERT INTO site_inventory(website_id,platform,domain_verified_at)
    VALUES('daniels-main','repository',CURRENT_TIMESTAMP),('caliview-main','wordpress',CURRENT_TIMESTAMP),
    ('caliview-roofing','repository',CURRENT_TIMESTAMP),('gabis-main','repository',NULL);
    INSERT INTO memberships(id,user_id,business_id,organization_id,role) VALUES('wp-owner','fixture-agent-owner','caliview','webxni','business_owner');`);
  const prompts:string[]=[];
  env.SITE_FETCH=async input=>{
    const u=new URL(String(input));
    if(u.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /');
    const content=html.replaceAll(repo.domain,u.hostname).replace('Original',u.hostname===repo.domain?'Key services':'Local builders');
    return new Response(content,{headers:{'content-type':'text/html'}});
  };
  env.PROVIDER_FETCH=async(input,opts)=>{
    expect(new Headers(opts?.headers).get('x-api-key')).toBe(key);
    expect(opts?.redirect).toBe('manual');
    if(String(input)==='https://api.anthropic.com/v1/models/'+model)return Response.json({id:model});
    expect(String(input)).toBe('https://api.anthropic.com/v1/messages');
    prompts.push(String(opts?.body));
    return Response.json({usage:{input_tokens:66,output_tokens:18},content:[{type:'text',text:JSON.stringify({
       summary:'Check the title',reason:'Observed on source 1',recommendations:['Review the title and supporting pages.']})}]});
  };
  const direct=await api(base.replace('editor','connections'),admin,{action:'model',provider,key,model,dailyRuns:2});
  expect(direct.status).toBe(200);
  const post=(op:unknown,by=admin)=>api(endpoint,by,op);
  const get=async()=> (await api(endpoint,admin)).json<AgencyInfo>();
  const info=await get();
  const revision=info.sources[0].revision;
  const start={action:'share',provider,source:repo.id,revision,model,targets:[repo,wp],dailyLimit:null,confirm:true};
  const run=async(site=repo,by=admin)=>(await api('businesses/'+site.businessId+'/websites/'+site.id+'/studio/agent',by,{action:'run',task})).json<Job>();
  const share=async()=>{
    const r=await post(start);const raw=await r.text();
    expect(r.status,raw).toBe(200);
    const data=JSON.parse(raw) as AgencyInfo;
    return {provider,generation:data.models[0].generation,confirm:true};
  };
  return {...app,post,get,run,share,prompts,start};
}
it('shares one encrypted credential between sites, keeps evidence separated and revokes one or all',async()=>{
  const {api,get,post,prompts,share,env,sqlite,run}=await fixture();
  expect((await api(endpoint,owner)).status).toBe(403);
  const account=await share();
  expect((await get()).models[0]).toMatchObject({active:2,dailyLimit:null,count:0,model});
  expect(await credential(env,repo.id,provider)).toBeNull();
  expect(await credential(env,wp.id,provider)).toBeNull();
  expect(await credential(env,'@model:'+account.generation,provider)).toBe(key);
  await expect((await api('businesses/caliview/websites/caliview-main/studio/connections',owner)).text()).resolves.not.toContain(account.generation);
  expect(JSON.stringify(await get())).not.toContain(key);
  for(const site of [wp,repo,wp,wp]){
    const runResult=await run(site);
    expect(runResult.state,runResult.error??'').toBe('completed');
  }
  expect(prompts).toHaveLength(4);
  expect(prompts[0]).toContain(wp.domain);expect(prompts[0]).not.toContain(repo.domain);
  expect(prompts[1]).not.toContain(wp.domain);
  expect((await get()).models[0]).toMatchObject({count:4,input:264,output:72});
  expect((await run(wp,owner)).state).toBe('failed');
  expect(prompts).toHaveLength(4);
  expect((await post({...account,action:'remove',website:repo.id},owner)).status).toBe(403);
  expect((await post({...account,action:'remove',website:repo.id})).status).toBe(200);
  expect((await run(repo)).state).toBe('failed');
  expect((await run(wp)).state).toBe('completed');
  expect((await post({...account,action:'extend',targets:[third]})).status).toBe(200);
  expect((await run(third)).state).toBe('completed');
  expect((await post({...account,action:'remove'})).status).toBe(200);
  expect((await get()).models).toHaveLength(0);
  expect(await credential(env,'@model:'+account.generation,provider)).toBeNull();
  expect(sqlite.prepare("SELECT * FROM site_connections WHERE state='connected'").all()).toHaveLength(0);
  expect(sqlite.prepare('SELECT * FROM site_schedules').all()).toHaveLength(0);
  expect(sqlite.prepare('SELECT * FROM site_agents').all()).toHaveLength(0);
  expect(JSON.stringify(sqlite.prepare('SELECT * FROM audit_events').all())).not.toContain(key);
});
it('uses one adjustable, atomic daily budget across all grants and blocks changed domains',async()=>{
  const {post,share,get,run,prompts,sqlite}=await fixture();
  const account=await share();
  expect((await post({...account,action:'limit',dailyLimit:1})).status).toBe(200);
  const pair=await Promise.all([run(wp),run(repo)]);
  expect(pair.map(r=>r.state).sort()).toEqual(['completed','failed']);
  expect(prompts).toHaveLength(1);
  expect((await post({...account,action:'limit',dailyLimit:null})).status).toBe(200);
  expect((await run(repo)).state).toBe('completed');
  sqlite.exec("UPDATE websites SET canonical_domain='moved.example' WHERE id='caliview-main'");
  expect((await get()).models[0].domains).toEqual([repo]);
  sqlite.exec("DELETE FROM site_permissions WHERE website_id='daniels-main'");
  expect((await get()).models[0].domains).toHaveLength(0);
});
it('refuses changed selections or concurrent source replacement without losing the original key',async()=>{
  const {api,post,start,sqlite,env}=await fixture();
  for(const targets of [[wp],[repo,repo],[repo,{...wp,businessId:repo.businessId}],[repo,{...wp,domain:'new.example'}],
    [repo,{id:'gabis-main',businessId:'gabis',domain:'gabislocksmithservices.com'}]]){
    expect([400,409]).toContain((await post({...start,targets})).status);
  }
  expect((await post(start,owner)).status).toBe(403);
  env.PROVIDER_FETCH=async()=>{
    sqlite.exec("UPDATE site_credentials SET sealed='replacement' WHERE scope='daniels-main'");
    return Response.json({id:model});
  };
  expect((await post(start)).status).toBe(409);
  expect(sqlite.prepare('SELECT scope,sealed FROM site_credentials').all()).toEqual([{scope:repo.id,sealed:'replacement'}]);
  expect(sqlite.prepare('SELECT * FROM shared_models').all()).toHaveLength(0);
  expect((await api(endpoint,'fixture-agent-editor')).status).toBe(403);
});
it('consumes a private deployment request once, revalidates the owner and records the operator',async()=>{
  const {get,env,sqlite,start,run}=await fixture();
  sqlite.prepare(`INSERT INTO shared_model_requests(id,actor,source_id,source_revision,provider,model,targets,daily_limit,
    authorization,submitted_by,expires) VALUES('case',?,?,?,?,?,?,NULL,'Approved for these two test sites','studio-portfolio-operator',unixepoch()+1200)`)
    .run(admin,repo.id,start.revision,provider,model,JSON.stringify(start.targets));
  await Promise.all([applySharedRequest(env),applySharedRequest(env)]);
  expect(sqlite.prepare('SELECT state FROM shared_model_requests').get()?.state).toBe('completed');
  expect((await get()).models).toHaveLength(1);
  expect(sqlite.prepare("SELECT * FROM audit_events WHERE action='model.share' AND actor_type='system'").all()).toHaveLength(2);
  expect((await run(wp)).state).toBe('completed');
});
it('cancels in-flight paid work on revocation and refuses a downgraded actor',async()=>{
  const {env,sqlite,api,run,prompts,share}=await fixture();
  await share();
  const original=env.SITE_FETCH!;
  env.SITE_FETCH=async(input,init)=>{
    await api(base.replace('editor','connections'),admin,{action:'disconnect',provider,confirm:true});
    return original(input,init);
  };
  expect((await run(repo)).state).toBe('cancelled');
  expect(prompts).toHaveLength(0);
  sqlite.exec("UPDATE memberships SET role='editor' WHERE user_id='fixture-agent-owner' AND business_id='caliview'");
  sqlite.prepare(`INSERT INTO agent_runs(id,website_id,kind,trigger_type,requested_by,run_key,options_json)
    VALUES('test','caliview-main','assist','manual',?,'test',?)`).run(owner,JSON.stringify(task));
  await runOne(env,'test');
  expect(sqlite.prepare("SELECT last_error FROM agent_runs WHERE id='test'").get()?.last_error).toMatch(/permission/);
});

it('binds a paid agent to an explicit grant even within the same second, and revokes it on unlink',async()=>{
  const {api,env,prompts,share,post,sqlite}=await fixture();
  const issue=async()=>{
    const res=await api(base.replace('editor','agent'),admin,{action:'issue',label:'Reviewer',days:5,scopes:['analytics:read','model:run','research:run']});
    const agent=await res.json<{token:string}>();
    return async()=> (await api('v1/sites/daniels-main/jobs',admin,task,{authorization:'Bearer '+agent.token})).json<Job>();
  };
  const before=await issue();
  const account=await share();
  // Deliberately place a prior identity in the same one-second timestamp bucket as the new grant.
  sqlite.exec('UPDATE site_agents SET created_at=(SELECT created_at FROM shared_model_grants LIMIT 1)');
  expect((await before()).state).toBe('failed');expect(prompts).toHaveLength(0);
  const now=await issue();
  expect((await now()).state).toBe('completed');expect(prompts).toHaveLength(1);
  expect((await post({...account,action:'remove',website:repo.id})).status).toBe(200);
  expect((await post({...account,action:'extend',targets:[repo]})).status).toBe(200);
  expect((await now()).state).toBe('failed');expect(prompts).toHaveLength(1);
  expect((await (await issue())()).state).toBe('completed');expect(prompts).toHaveLength(2);
  expect(await credential(env,repo.id,provider)).toBeNull();
});
it('never silently disables a paid schedule on the original connection during sharing',async()=>{
  const {api,post,sqlite,start}=await fixture();
  const endpoint=base.replace('editor','agent');
  const settings={enabled:true,provider,tools:['assist','research'],facts:'',voice:'',restrictions:''};
  expect((await api(endpoint,admin,{action:'profile',profile:settings})).status).toBe(200);
  expect((await api(endpoint,admin,{action:'schedule',task,intervalHours:24})).status).toBe(200);
  expect((await post(start)).status).toBe(409);
  expect(sqlite.prepare("SELECT enabled FROM site_schedules WHERE kind='assist'").get()?.enabled).toBe(1);
  expect(sqlite.prepare("SELECT COUNT(*) n FROM shared_models").get()?.n).toBe(0);
});

it('shows charge authority to the right user and only includes WordPress aggregates on request',async()=>{
  const {share,api,run,sqlite,prompts}=await fixture();
  await share();
  const root='businesses/caliview/websites/caliview-main/studio/agent';
  const own=await (await api(root,admin)).json();
  expect(own).toMatchObject({billing:{shared:true,canRun:true,model,dailyRuns:null}});
  expect(await (await api(root,owner)).json()).toMatchObject({billing:{shared:true,canRun:false}});
  expect((await api(root,owner,{action:'schedule',task,intervalHours:24})).status).toBe(403);
  const page={id:47,path:'/sample/',title:'Never forward these post labels',words:110,
    modified:'2026-06-02T23:00:00Z',placeholder:'example',hash:'0'.repeat(64),sameTitle:[],samePath:[],sameText:[]};
  const checkedAt='2026-06-05T13:08:00Z';
  const value=JSON.stringify({domain:wp.domain,endpoint:'https://'+wp.domain+'/wp-json/wp/v2/posts',checkedAt,
    reportedTotal:1,limit:100,pages:1,returned:1,excluded:0,rows:[page]});
  const {digest}=await import('../src/worker/policy');
  sqlite.prepare("INSERT INTO wordpress_public_reports VALUES(?,?,'operator',?,?,?)").run(wp.id,wp.domain,value,await digest(value),checkedAt);
  sqlite.prepare("INSERT INTO site_route_checks VALUES(?,?,?,404,?,'operator')").run(wp.id,wp.domain,page.path,checkedAt);
  expect((await run(wp)).state).toBe('completed');
  expect(prompts[0]).not.toContain('public post sample');
  const start=async(purpose:string)=> (await api(root,admin,{action:'run',task:{...task,purpose,useHistory:true}})).json<Job>();
  const res=await start('analysis');
  expect(res.state).toBe('completed');
  expect(prompts[1]).toContain('public post sample');
  expect(prompts[1]).toContain('http404');
  expect(prompts[1]).not.toMatch(/Never forward|sample\/|wp-json/);
  expect((await start('event')).state).toBe('failed');
  expect(prompts).toHaveLength(2);
});

it('gives non-streaming model generation a longer deadline only for the two fixed POST endpoints',async()=>{
  const {env}=mockSite();
  env.PROVIDER_FETCH=async(_url,opt)=>{
    expect(opt?.redirect).toBe('manual');
    expect(opt?.signal).toBeInstanceOf(AbortSignal);
    return Response.json({});
  };
  const timeout=vi.spyOn(AbortSignal,'timeout');
  try{
    const gen='https://api.anthropic.com/v1/messages';
    for(const [url,method,ms] of [[gen,'POST',90_000],['https://api.openai.com/v1/responses','POST',90_000],
      [gen,'GET',20_000],['https://api.anthropic.com/v1/models/claude-test','GET',20_000],
      ['https://api.openai.com/v1/responses/batch','POST',20_000],['https://example.com/v1/messages','POST',20_000]] as const){
      await remote(env,'provider',url,{method});
      expect(timeout).toHaveBeenLastCalledWith(ms);
    }
  }finally{timeout.mockRestore();}
});
it('does not automatically repeat a timed out paid request or report it as free',async()=>{
  const {env,sqlite,run,get,share,api}=await fixture();
  await share();
  let calls=0;
  const timeout=vi.spyOn(AbortSignal,'timeout').mockImplementation(ms=>{
    const controller=new AbortController();
    if(ms===90_000)controller.abort();
    return controller.signal;
  });
  env.PROVIDER_FETCH=async(_url,opts)=>{
    calls++;
    expect(opts?.signal?.aborted).toBe(true);
    throw new Error('private response text');
  };
  try{
    const result=await run(wp);
    expect(result).toMatchObject({state:'failed',attempts:1});
    expect(result.error).toMatch(/timed out.*Check provider usage/);
    expect(result.error).not.toMatch(/private|Try again/);
    await runScheduled(env);
    expect(calls).toBe(1);
    expect(sqlite.prepare('SELECT status,input_tokens,output_tokens FROM model_usage').get()).toMatchObject({
      status:'failed',input_tokens:null,output_tokens:null});
    expect((await get()).models[0]).toMatchObject({count:1,unreported:1});
    const data=await api('businesses/caliview/websites/caliview-main/studio/connections',admin);
    expect((await data.json<{usage:unknown[]}>()).usage).toMatchObject([{calls:1,unreported:1}]);
    expect(sqlite.prepare('SELECT COUNT(*) n FROM blog_posts').get()?.n).toBe(0);
  }finally{timeout.mockRestore();}
});
it('preserves a useful answer when token counts are missing and marks the count as unknown',async()=>{
  const {env,run,share,get,sqlite}=await fixture();
  await share();
  env.PROVIDER_FETCH=async()=>Response.json({usage:{input_tokens:73},content:[{type:'text',text:JSON.stringify({
    summary:'Review the heading',reason:'See source 1',recommendations:['Check the page heading.']})}]});
  const result=await run(wp);
  expect(result.state,result.error??'').toBe('completed');
  expect(result.result?.usage).toBeUndefined();
  expect(sqlite.prepare('SELECT input_tokens,output_tokens FROM model_usage').get()).toMatchObject({input_tokens:73,output_tokens:null});
  expect((await get()).models[0]).toMatchObject({count:1,input:73,unreported:1});
});
