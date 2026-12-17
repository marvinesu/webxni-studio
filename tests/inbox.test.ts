import {it,expect} from 'vitest';
import {createHmac} from 'node:crypto';
import {database} from './database';
import {nonce} from '../src/worker/vault';
import {handleRequest} from '../src/worker/router';
import {runNotifications} from '../src/worker/notifications';

const root='businesses/daniels/websites/daniels-main/studio/';
const domain='danielslockkey.com';
const form={eventId:crypto.randomUUID(),type:'form',path:'/services/',name:'QA Inquiry',phone:'+12025550101',consent:true,
  service:'Example',message:'Fictional user message',campaign:'Test campaign'};
const call={eventId:crypto.randomUUID(),type:'call',path:'/',status:'missed',consent:true,durationSeconds:2};
const config={action:'notify',recipient:'user-webxni-admin',sender:'qa@'+domain,key:'re_fictitious_test_12345678',authorize:true};
async function setup(kind='form'){
  const {env,api,sqlite}=database();
  env.VAULT_KEY=nonce();
  const settings=(data?:object,user?:string)=>api(root+'inbox',user,data?{confirmDomain:domain,...data}:undefined);
  const rotate={action:'enable',kind,label:'QA source'};
  const auth=await (await settings(rotate)).json<{key:string}>();
  const send=(data:object=kind==='form'?form:call,key=auth.key,time=Math.floor(Date.now()/1000),website='daniels-main',extra={})=>{
    const body=JSON.stringify(data);
    const signature=createHmac('sha256',key).update(time+'.'+website+'.'+body).digest('hex');
    return handleRequest(new Request('http://localhost:3000/api/intake/'+website,{method:'POST',body,
      headers:{'content-type':'application/json','x-studio-timestamp':String(time),'x-studio-signature':signature,...extra}}),env);
  };
  const calls:{id:string|null;body:string}[]=[];
  const provider=crypto.randomUUID();
  const state={fail:false,last:'delivered'};
  env.PROVIDER_FETCH=async(input,init)=>{
    const u=new URL(String(input));
    if(u.hostname!=='api.resend.com')throw Error('Off domain');
    if(u.pathname==='/domains')return Response.json({data:[{name:domain,status:'verified'}]});
    if(init?.method==='POST'&&u.pathname==='/emails'){
      calls.push({id:new Headers(init?.headers).get('idempotency-key'),body:String(init.body)});
      if(state.fail)return new Response('Sensitive provider error',{status:500});
      return Response.json({id:provider});
    }
    if(u.pathname==='/emails/'+provider)return Response.json({id:provider,last_event:state.last});
    throw Error('Unknown path');
  };
  const delivery=()=>sqlite.prepare('SELECT * FROM lead_deliveries').get();
  const tick=async()=>{sqlite.exec('UPDATE lead_deliveries SET next_at=0');await runNotifications(env);};
  return {send,api,env,auth,settings,rotate,sqlite,state,calls,tick,delivery};
}
it('pins every source to its website, signed bytes, event type, consent and generation',async()=>{
  const {settings,auth,send,rotate,sqlite}=await setup();
  expect(auth.key).toHaveLength(43);
  expect(await (await settings()).text()).not.toContain(auth.key);
  expect(JSON.stringify(sqlite.prepare('SELECT * FROM site_credentials').all())).not.toContain(auth.key);
  expect((await send(call)).status).toBe(401);
  expect((await send(form,auth.key,undefined,'gabis-main')).status).toBe(401);
  expect((await send(form,'wrong')).status).toBe(401);
  expect((await send(form,auth.key,Math.floor(Date.now()/1000)-302)).status).toBe(401);
  expect((await send({...form,consent:false})).status).toBe(400);
  expect((await send({...form,path:'https://unrelated.test'})).status).toBe(400);
  expect((await send(form,auth.key,undefined,undefined,{origin:'http://localhost:3000'})).status).toBe(403);
  expect((await send()).status).toBe(201);
  expect(await (await send()).json()).toEqual({stored:true,duplicate:true});
  expect((await send({...form,message:'duplicate id'})).status).toBe(409);
  expect(sqlite.prepare("SELECT count(*) n FROM leads WHERE source='QA source'").get()?.n).toBe(1);
  expect(sqlite.prepare('SELECT count(*) n FROM lead_deliveries').get()?.n).toBe(0);
  expect(JSON.stringify(sqlite.prepare('SELECT * FROM audit_events').all())).not.toContain(form.phone);
  const next=await (await settings(rotate)).json<{key:string}>();
  expect((await send()).status).toBe(401);
  expect((await send(form,next.key)).status).toBe(200);
  await settings({action:'disable',kind:'form'});
  expect((await send(form,next.key)).status).toBe(401);
});
it('keeps call outcomes and inbox assignment within the active site team',async()=>{
  const {send,api,settings,sqlite}=await setup('call');
  sqlite.exec(`INSERT INTO users(id,email,display_name) VALUES('rev','rev@example.test','Reviewer'),('edit','edit@example.test','Editor');
     INSERT INTO site_memberships(id,user_id,business_id,website_id,role) VALUES('r','rev','daniels','daniels-main','reviewer'),
     ('e','edit','daniels','daniels-main','editor');`);
  expect((await settings(undefined,'rev')).status).toBe(403);
  expect((await settings(undefined,'edit')).status).toBe(403);
  expect((await send()).status).toBe(201);
  const data=await (await api('businesses/daniels/workspace?websiteId=daniels-main','edit')).json<{leads:{id:string;source:string}[];leadAssignees:{id:string}[]}>();
  const item=data.leads.find(v=>v.source==='QA source')!;
  expect(item).toMatchObject({callStatus:'missed',durationSeconds:2,path:'/'});
  expect(data.leadAssignees.map(v=>v.id)).toContain('edit');
  expect(data.leadAssignees.map(v=>v.id)).not.toContain('rev');
  const lead='businesses/daniels/leads/'+item.id;
  expect((await api(lead,'rev')).status).toBe(404);
  expect((await api(lead,'edit',{status:'assigned',assignedTo:'rev'})).status).toBe(400);
  expect((await api(lead,'edit',{status:'assigned',assignedTo:'edit'})).status).toBe(200);
  expect((await api(root+'operations',undefined,{action:'pause',confirmDomain:domain})).status).toBe(200);
  expect((await send()).status).toBe(409);
});
it('stores a lead once, retries the same alert, then verifies delivery without disclosing contacts',async()=>{
  const {settings,send,sqlite,state,delivery,tick,calls}=await setup();
  expect((await settings({...config,authorize:false})).status).toBe(400);
  expect((await settings({...config,sender:'test@unrelated.com'})).status).toBe(400);
  expect((await settings(config)).status).toBe(200);
  expect(await (await settings()).text()).not.toContain(config.key);
  expect((await send()).status).toBe(201);
  expect(delivery()?.status).toBe('queued');
  state.fail=true;await tick();
  expect(delivery()?.status).toBe('queued');
  expect(delivery()?.last_error).not.toContain('Sensitive');
  state.fail=false;await tick();
  expect(calls).toHaveLength(2);
  expect(calls[0].id).toBeTruthy();
  expect(calls[1]).toEqual(calls[0]);
  expect(calls[0].body).not.toMatch(/Fictional user|2025550101|QA Inquiry/);
  expect(delivery()?.status).toBe('accepted');
  state.last='delivery_delayed';await tick();expect(delivery()?.status).toBe('delayed');
  state.last='delivered';await tick();expect(delivery()?.status).toBe('delivered');
  await tick();expect(calls).toHaveLength(2);
  expect(sqlite.prepare("SELECT count(*) n FROM leads WHERE source='QA source'").get()?.n).toBe(1);
});
for(const reason of ['revoke','pause','access']){
  it('keeps contact and cancels outstanding alerts on '+reason,async()=>{
    const {settings,send,api,sqlite,tick,calls,delivery}=await setup();
    await settings(config);await send();
    if(reason==='revoke')await settings({action:'silence'});
    if(reason==='pause')await api(root+'operations',undefined,{action:'pause',confirmDomain:domain});
    if(reason==='access')sqlite.exec("UPDATE users SET status='disabled' WHERE id='user-webxni-admin'");
    await tick();
    expect(calls).toHaveLength(0);
    expect(delivery()?.status).toBe('canceled');
    expect(sqlite.prepare("SELECT count(*) n FROM leads WHERE source='QA source'").get()?.n).toBe(1);
  });
}

it('gives the assistant aggregate call outcomes and alert states without event IDs or contact data',async()=>{
  const {api,send,settings}=await setup('call');
  expect((await settings(config)).status).toBe(200);
  expect((await send({...call,phone:'+12025550999'})).status).toBe(201);
  const r=await api(root+'agent','user-webxni-admin',{action:'run',task:{kind:'lead-summary'}});
  expect(r.status).toBe(200);
  const result=await r.json();
  expect(result).toMatchObject({state:'completed',result:{counts:{'calls missed':1,'alerts queued':1}}});
  expect(JSON.stringify(result)).not.toMatch(/12025550999|QA source|qa@/);
  expect(JSON.stringify(result)).not.toContain(call.eventId);
});
