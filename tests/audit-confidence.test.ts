import {expect,it} from 'vitest';
import {mockSite,html,base} from './sample-site';
import {findSite} from '../src/worker/sites';
import {auditPage} from '../src/worker/audit-site';
import {digest} from '../src/worker/policy';

async function fixture(trap=true){
  const {env,db,api,sqlite}=mockSite(),actor='user-webxni-admin';
  const site=(await findSite(db,'daniels-main'))!;
  const saved=env.SITE_FETCH!;
  const source=html.replace('</main>','<form action="http://forms.example.org/"><input '+(trap?'tabindex="-1"':'')+'></form></main>');
  env.SITE_FETCH=async(input,opts)=>new URL(String(input)).pathname!=='/'?saved(input,opts):
    new Response(source,{headers:{'content-type':'text/html','Strict-Transport-Security':'max-age=31536000','Content-Security-Policy':"frame-ancestors 'none'"}});
  const add=async(device:string,hash?:string)=>{
    const payload={schema:1,tool:'studio-chromium',url:'https://danielslockkey.com/',capturedAt:new Date().toISOString(),
      htmlHash:hash||await digest(source),device,browser:'156.0',width:device==='mobile'?390:1440,height:844,
      timing:{ttfb:200,lcp:300,fcp:220,cls:0,load:270},network:{loaded:4,blocked:1,failed:0,decodedBytes:4520},
      rendering:{h1:1,words:14,main:1,errors:0,overflow:0,brokenImages:0,hiddenUnlabeled:1},
      accessibility:{engine:'4.14.1',passes:40,incomplete:0,violations:[]}};
    const r=await api(base.replace('editor','lab'),actor,payload);
    expect(r.status,await r.clone().text()).toBe(201);
  };
  return {add,run:()=>auditPage(env,site,'/'),sqlite};
}
it('retains the raw label observation while reconciling both trusted widths on exact bytes',async()=>{
  const {add,run,sqlite}=await fixture();
  await add('mobile');
  const prior=await run();
  expect(prior.findings.map(r=>r.code)).toEqual(expect.arrayContaining(['accessible','form-transport','response-policy']));
  expect(prior.page.protections).toMatchObject({framePolicy:true,noSniff:false,transport:true,insecureForms:1});
  await add('desktop');
  const confirmed=await run();
  expect(confirmed.page).toMatchObject({unlabeledControls:1,hiddenUnlabeled:1});
  expect(confirmed.findings.map(r=>r.code)).not.toContain('accessible');
  sqlite.exec("UPDATE browser_reports SET body=json_set(body,'$.network.failed',1) WHERE device='mobile'");
  expect((await run()).findings.map(r=>r.code)).toContain('accessible');
});
it('rejects stale or non-matching evidence and never hides a focusable unlabeled control',async()=>{
  for(const incorrect of [true,false]){
    const {add,run}=await fixture(incorrect);
    await add('mobile');
    await add('desktop',incorrect?'d'.repeat(64):undefined);
    const result=await run();
    expect(result.page.hiddenUnlabeled).toBeUndefined();
    expect(result.findings.map(r=>r.code)).toContain('accessible');
  }
});
