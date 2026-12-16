import {it,expect} from 'vitest';
import {localWorker,consent} from './runtime-fixture';
import {nonce} from '../src/worker/vault';
import {base} from './sample-site';
import {cleanPolicy,type RuntimeChange} from '../src/shared/runtime';

const host='danielslockkey.com';
const path=base.replace('editor','runtime');
const code='wx1.daniels-main.'+nonce();
const pair={action:'pair',host,kind:'worker',code};
const inspect={action:'inspect'};
const site='https://'+host;
const sample={analytics:'G-FICTION123',ads:'AW-1234567',clarity:'example123',meta:'123456789'};
const approve=(p:RuntimeChange)=>({action:'approve',id:p.id,confirmDomain:host,fingerprint:p.fingerprint,applyNow:true});
const start=()=>localWorker(code);
it('requires verified ownership, exact-domain signatures and explicit review before live changes',async()=>{
  const {api,sqlite,run,call,transport,close,env}=await start();
  try{
    sqlite.exec(`INSERT INTO users(id,email,display_name) VALUES('other','other@example.invalid','Editor');
      INSERT INTO site_memberships(id,user_id,business_id,website_id,role) VALUES('other','other','daniels','daniels-main','editor');`);
    expect((await api(path,'other')).status).toBe(403);
    expect((await api(path,'other',pair)).status).toBe(403);
    expect((await call({...pair,host:'unrelated.example.org'})).status).toBe(403);
    expect((await call({...pair,code:'wx1.daniels-main.'+nonce()})).status).toBe(502);
    expect((await call({...pair,code:'wx1.other.'+nonce()})).status).toBe(409);
    expect((await transport(site+'/.well-known/webxni-runtime',{method:'POST',body:'{}'})).status).toBe(403);
    const linked=await run(pair);
    expect(linked.paired).toMatchObject({policy:cleanPolicy(),visible:true,publicStatus:200});
    expect(JSON.stringify(linked)).not.toContain(code);
    expect(JSON.stringify(sqlite.prepare("SELECT * FROM site_credentials WHERE provider='runtime'").all())).not.toContain(code);
    const request={action:'tracking',version:'initial',tags:sample};
    expect((await call({...request,tags:{...sample,meta:'<script>'}})).status).toBe(400);
    const p=(await run(request)).changes[0];
    expect(p.state).toBe('ready');
    expect(()=>sqlite.prepare("UPDATE runtime_proposals SET after_policy='{}'").run()).toThrow(/immutable/);
    expect((await call({...approve(p),fingerprint:'2'.repeat(64)})).status).toBe(409);
    expect((await call({...approve(p),confirmDomain:'wrong.example.org'})).status).toBe(409);
    const before=await transport(site+'/');
    expect(await before.text()).not.toContain('data-wx-tags');
    const result=await run(approve(p));
    expect(result.paired).toMatchObject({version:p.fingerprint,publicStatus:200,visible:true,policy:{tags:sample}});
    expect(result.changes[0].state).toBe('confirmed');
    expect((await call(approve(p))).status).toBe(409);
    const html=await transport(site+'/');
    expect(html.headers.has('etag')).toBe(false);
    expect(await html.text()).toContain('data-wx-tags');
    expect(await (await transport(site+'/.well-known/webxni-consent.js')).text()).toBe(consent);
    expect((await api(path.replace('runtime','operations'),undefined,{action:'delete',confirmDomain:host})).status).toBe(409);
    expect(JSON.stringify(sqlite.prepare("SELECT * FROM audit_events").all())).not.toContain(code);
    env.PROVIDER_FETCH=async()=>Response.json({payload:btoa('untrusted'),mac:'1'.repeat(64)});
    expect((await call(inspect)).status).toBe(502);
    expect((await run()).paired?.visible).toBe(false);
  }finally{await close();}
},25000);
it('ties a public pause to the exact reviewed date and recovers a lost response without replay',async()=>{
  const {api,call,run,env,transport,close}=await start();
  try{
    await run(pair);
    const setDate=(renewOn:string)=>api(path.replace('runtime','operations'),undefined,
      {action:'subscription',renewOn:null,dnsRenewOn:renewOn,alignDns:true,pauseOnExpiry:true});
    const proposal={action:'availability',version:'initial',paused:false,pauseOn:'2190-07-01'};
    expect((await call(proposal)).status).toBe(409);
    expect((await setDate(proposal.pauseOn)).status).toBe(200);
    const p=(await run(proposal)).changes[0];
    await setDate('2190-08-01');
    expect((await call(approve(p))).status).toBe(409);
    const pause=(await run({...proposal,paused:true,pauseOn:null})).changes[0];
    let sent=0;
    env.PROVIDER_FETCH=async(url,opts)=>{
      const result=await transport(url,opts);
      if(JSON.parse(String(opts?.body)).op==='apply'){sent++;throw Error('Lost response');}
      return result;
    };
    expect((await call(approve(pause))).status).toBe(502);
    expect((await run()).changes[0].state).toBe('uncertain');
    expect((await call(approve(pause))).status).toBe(409);
    expect(sent).toBe(1);
    const recovered=await run(inspect);
    expect(recovered.paired).toMatchObject({publicStatus:503,visible:true,policy:{paused:true}});
    expect(recovered.changes[0].state).toBe('confirmed');
    expect((await transport(site+'/anything')).headers.get('retry-after')).toBe('3600');
    env.PROVIDER_FETCH=transport;
    const pending=await run({...proposal,pauseOn:'2190-08-01',version:pause.fingerprint});
    const up=await run(approve(pending.changes[0]));
    expect(up.paired).toMatchObject({publicStatus:200,visible:true,policy:{paused:false,pauseOn:'2190-08-01'}});
    const disconnected=await run({action:'detach',confirmDomain:host,keepWebsiteSettings:true});
    expect(disconnected.paired).toBeNull();
    expect((await call(inspect)).status).toBe(409);
  }finally{await close();}
},25000);
