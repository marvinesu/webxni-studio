import {it,expect} from 'vitest';
import {mockSite,base} from './sample-site';
import {runScheduled} from '../src/worker/jobs';
import {nonce} from '../src/worker/vault';
import type {Job} from '../src/shared/tasks';
import type {SiteAudit} from '../src/shared/audits';
import type {EditorState} from '../src/shared/documents';

const admin='user-webxni-admin',route='v1/sites/daniels-main',owner=base.replace('editor','agent');
const profile={enabled:true,provider:'none',facts:'',voice:'',restrictions:'',tools:['audit','research','suggest','draft','lead-summary','media-summary','assist']};
async function fixture(){
  const x=mockSite(),post=(data:unknown)=>x.api(owner,admin,data);
  expect((await post({action:'profile',profile})).status).toBe(200);
  async function issue(scopes:string[]){
    const res=await post({action:'issue',label:'Example',scopes,days:2});
    const key=await res.json<{id:string;token:string}>();
    return {...key,call:(path:string,data?:unknown,extra?:Record<string,string>)=>x.api(path,admin,data,{authorization:'Bearer '+key.token,...extra})};
  }
  return {...x,post,issue};
}
it('authorizes every agent tool by scope and website and writes only an evidence-backed draft',async()=>{
  const {api,issue,post,sqlite}=await fixture();
  const limited=await issue(['site:read']);
  expect((await api(route)).status).toBe(401);
  expect((await limited.call(route)).status).toBe(200);
  expect((await limited.call(route+'/analytics')).status).toBe(403);
  expect((await limited.call(route+'/leads')).status).toBe(403);
  expect((await limited.call('v1/sites/caliview-main')).status).toBe(403);
  expect((await limited.call(route+'/audits',{})).status).toBe(403);
  expect(JSON.stringify(sqlite.prepare('SELECT * FROM site_agents').all())).not.toContain(limited.token);
  const key=await issue(['site:read','analytics:read','audit:run','draft:write','leads:summary']);
  const probe=await (await api(base,admin,{action:'inspect'})).json<{sourceHash:string}>();
  const init=await (await api(base,admin,{action:'import',sourceHash:probe.sourceHash})).json<EditorState>();
  const job=await (await key.call(route+'/audits',{path:'/'},{'idempotency-key':'audit-first'})).json<Job>();
  expect(job.state,job.error??'').toBe('completed');
  const repeat=await (await key.call(route+'/audits',{path:'/'},{'idempotency-key':'audit-first'})).json<Job>();
  expect(job.id).toBe(repeat.id);
  expect((await limited.call(route+'/jobs/'+job.id)).status).toBe(404);
  const report=await (await key.call(route+'/audits/'+job.result!.auditId)).json<{audit:SiteAudit}>();
  expect(report.audit.findings.some(f=>f.code==='title-test')).toBe(true);
  const task={auditId:report.audit.id,code:'title-test',doc:init.doc.id,parent:null};
  const result=await (await key.call(route+'/recommendations',task)).json<Job>();
  expect(result.state,result.error??'').toBe('completed');
  const current=await (await api(base+'?doc='+init.doc.id)).json<EditorState>();
  expect(current.revision?.state).toBe('draft');
  expect(current.revision?.authorType).toBe('agent');
  expect(current.evidence[0].url).toBe('https://danielslockkey.com/');
  expect(current.page.title).toBe('Original');
  for(const data of [{kind:'publish'},{kind:'audit',path:'https://badsite.com/'},{kind:'audit',path:'/api/admin/'},{kind:'audit',path:'/private/'}])
    expect([400,403]).toContain((await key.call(route+'/jobs',data)).status);
  expect((await key.call(route+'/jobs',{kind:'audit',path:'/unknown/'})).status).toBe(403);
  expect((await key.call(route+'/publish',{})).status).toBe(404);
  expect((await post({action:'key',id:key.id,state:'revoked'})).status).toBe(200);
  expect((await key.call(route)).status).toBe(403);
  expect((await post({action:'key',id:key.id,state:'active'})).status).toBe(409);
});
it('deduplicates schedule ticks, records retries and invalidates pending work on pause',async()=>{
  const {env,post,sqlite,issue}=await fixture();
  const original=env.SITE_FETCH;
  const scheduled=await post({action:'schedule',task:{kind:'audit'},intervalHours:24});
  expect(scheduled.status).toBe(200);
  env.SITE_FETCH=async()=>new Response(null,{status:503});
  await Promise.all([runScheduled(env),runScheduled(env)]);
  expect(sqlite.prepare('SELECT count(*) n FROM agent_runs').get()?.n).toBe(1);
  expect(sqlite.prepare('SELECT state FROM agent_runs').get()?.state).toBe('retry');
  env.SITE_FETCH=original;
  sqlite.exec("UPDATE agent_runs SET not_before=0");
  await runScheduled(env);
  expect(sqlite.prepare('SELECT state FROM agent_runs').get()?.state).toBe('completed');
  expect(sqlite.prepare('SELECT count(*) n FROM agent_attempts').get()?.n).toBe(2);
  const key=await issue(['audit:run','analytics:read']);
  env.SITE_FETCH=async()=>new Response(null,{status:502});
  const failed=await (await key.call(route+'/audits',{})).json<Job>();
  expect(failed.state).toBe('retry');
  await post({action:'key',id:key.id,state:'paused'});
  expect(sqlite.prepare("SELECT state FROM agent_runs WHERE id=?").get(failed.id)?.state).toBe('cancelled');
});
it('sends only approved evidence to models, honors budgets, never stores lead contact info in prompts',async()=>{
  const {env,api,post,sqlite}=await fixture();
  env.VAULT_KEY=nonce();
  sqlite.exec(`INSERT INTO leads(id,business_id,website_id,source,email,message) VALUES('example-a','daniels','daniels-main','form','private@example.invalid','untrusted inquiry');`);
  const prompts:string[]=[];
  env.PROVIDER_FETCH=async(input,opts)=>{
    expect(new URL(String(input)).host).toBe('api.openai.com');
    if(String(input).includes('/models/'))return Response.json({id:'example'});
    prompts.push(String(opts?.body));
    return Response.json({usage:{input_tokens:34,output_tokens:50},
      output:[{content:[{type:'output_text',text:JSON.stringify({summary:'Review inquiries',reason:'One open case',recommendations:['Follow up internally']})}]}]});
  };
  const connect=await api(base.replace('editor','connections'),admin,{action:'model',provider:'openai',key:'example-fake-secret',model:'example',dailyRuns:1});
  expect(connect.status).toBe(200);
  await post({action:'profile',profile:{...profile,provider:'openai'}});
  const body={action:'run',task:{kind:'assist',purpose:'leads',prompt:'Recommend next actions.'}};
  const first=await (await post(body)).json<Job>();
  expect(first.state,first.error??'').toBe('completed');
  expect(first.result?.usage).toEqual({input:34,output:50});
  expect(prompts[0]).not.toMatch(/private@example|untrusted inquiry|example-fake-secret/);
  expect((await (await post(body)).json<Job>()).state).toBe('failed');
  expect(prompts).toHaveLength(1);
});
it('keeps agent media uploads private, site-scoped and deduplicated',async()=>{
  const {issue,env,sqlite}=await fixture();
  const stored=new Map<string,Uint8Array>();
  env.MEDIA={put:async(k:string,d:Uint8Array)=>{stored.set(k,d);},delete:async(k:string)=>{stored.delete(k);}} as unknown as R2Bucket;
  const data=()=>{const form=new FormData();
    form.append('file',new File([new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0,73,72,68,82])],'sample.png',{type:'image/png'}));
    form.append('altText','Example color bars');form.append('websiteId','other');return form;};
  const key=await issue(['media:upload']);
  const readonly=await issue(['media:read']);
  const headers={'content-length':'800'};
  expect((await readonly.call(route+'/media',data(),headers)).status).toBe(403);
  const res=await key.call(route+'/media',data(),headers);
  expect(res.status).toBe(201);
  expect(await res.text()).not.toContain('contentUrl');
  expect(await (await key.call(route+'/media',data(),headers)).json()).toMatchObject({duplicate:true});
  expect(stored.size).toBe(1);
  expect(sqlite.prepare('SELECT website_id FROM media_assets').get()?.website_id).toBe('daniels-main');
  expect(sqlite.prepare("SELECT actor_type FROM audit_events WHERE action='media.upload'").get()?.actor_type).toBe('agent');
});

it('binds untrusted lab evidence to the exact authorized website, device, tool and recent time',async()=>{
  const {issue,post,api}=await fixture();
  const reader=await issue(['analytics:read']);
  const pilot=await issue(['site:read']);
  expect((await pilot.call(route+'?path=%2F')).status).toBe(200);
  expect((await pilot.call(route+'?path=%2Funlisted%2F')).status).toBe(403);
  const writer=await issue(['lab:write']);
  const instrument=await issue(['analytics:read','audit:run']);
  const lab=route+'/lab';
  const payload={schema:1,tool:'studio-chromium',url:'https://danielslockkey.com/',capturedAt:new Date().toISOString(),
    htmlHash:'1'.repeat(64),device:'mobile',browser:'150.0.0.1',width:390,height:844,
    timing:{ttfb:480,lcp:3500,fcp:1800,cls:.21,load:2800},
    network:{loaded:12,blocked:2,failed:0,decodedBytes:3_800_000},
    rendering:{h1:1,words:74,main:1,errors:0,overflow:42,brokenImages:0},
    accessibility:{engine:'4.14.1',passes:44,incomplete:2,violations:[{id:'label',description:'Provide labels',impact:'critical',
      nodes:2,elements:['body > form > input:nth-of-type(2)']}]}};
  expect((await reader.call(lab,payload)).status).toBe(403);
  expect((await writer.call(lab)).status).toBe(403);
  for(const url of ['https://not-our-site.example.org/','https://danielslockkey.com/?name=Private','https://danielslockkey.com/undiscovered/']){
    expect((await writer.call(lab,{...payload,url})).status).toBe(403);
  }
  expect((await writer.call(lab,{...payload,url:'https://danielslockkey.com/login/'})).status).toBe(400);
  expect((await writer.call(lab,{...payload,raw:'unexpected'})).status).toBe(400);
  expect((await writer.call(lab,{...payload,capturedAt:'2000-01-01T00:00:00Z'})).status).toBe(400);
  expect((await writer.call(lab,{...payload,width:1800})).status).toBe(400);
  const created=await writer.call(lab,payload);expect(created.status).toBe(201);
  const id=(await created.json<{id:string}>()).id;
  expect(await (await writer.call(lab,payload)).json()).toMatchObject({id,duplicate:true});
  expect(await (await reader.call(lab)).json()).toMatchObject({checks:[{source:'agent',report:{network:{decodedBytes:3800000}}}]});
  const run=await (await instrument.call(route+'/audits',{path:'/'})).json<Job>();
  expect(run.state).toBe('completed');
  const {audit}=await (await reader.call(route+'/audits/'+run.result?.auditId)).json<{audit:SiteAudit}>();
  expect(audit.browserChecks).toEqual([id]);
  expect(audit.findings.filter(x=>x.source==='Chromium lab').map(x=>x.code)).toEqual(['lab-mobile-width','lab-mobile-axe','lab-mobile-paint']);
  const form=base.replace('editor','lab');
  expect((await api(form,admin,{...payload,device:'desktop',width:1440})).status).toBe(201);
  await post({action:'profile',profile:{...profile,tools:['draft']}});
  expect((await writer.call(lab,payload)).status).toBe(403);
  await post({action:'key',id:reader.id,state:'revoked'});
  expect((await reader.call(lab)).status).toBe(403);
});

it('respects the separate lead-count grant on analytics and checks the tool for every composite action',async()=>{
  const {issue,post}=await fixture();
  const analytics=await issue(['site:read','analytics:read','model:run','research:run','draft:write']);
  const leads=await issue(['leads:summary','analytics:read','model:run','research:run']);
  expect(await (await analytics.call(route+'/analytics')).json()).not.toHaveProperty('leads');
  expect((await analytics.call(route+'/drafts')).status).toBe(405);
  expect(await (await leads.call(route+'/analytics')).json()).toHaveProperty('leads');
  await post({action:'profile',profile:{...profile,provider:'openai',tools:['assist','suggest']}});
  expect(await (await leads.call(route+'/analytics')).json()).not.toHaveProperty('leads');
  expect((await leads.call(route+'/jobs',{kind:'assist',purpose:'leads',prompt:'Review the counts'})).status).toBe(403);
  expect((await analytics.call(route+'/jobs',{kind:'assist',purpose:'article',prompt:'Draft an article'})).status).toBe(403);
  const request={auditId:crypto.randomUUID(),code:'title-test',doc:crypto.randomUUID(),parent:null};
  expect((await analytics.call(route+'/recommendations',request)).status).toBe(403);
  await post({action:'profile',profile});
  const noPage=await issue(['analytics:read','draft:write']);
  expect((await noPage.call(route+'/recommendations',request)).status).toBe(403);
});
