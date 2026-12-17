import {expect,it} from 'vitest';
import {database} from './database';
import {nonce} from '../src/worker/vault';
import {context} from '../src/worker/sites';
import {elementor} from '../src/worker/elementor';
import type {BuilderReview,BuilderSource,Widget} from '../src/shared/elementor';
const admin='user-webxni-admin';
const base='businesses/daniels/websites/wp-builder/studio/',route=base+'elementor';
const host='builder.example.org',origin='https://'+host;
const title:Widget={kind:'heading',id:'e7d3aa2',text:'Current heading',tag:'h2'};
const photo={id:300,url:origin+'/wp-content/uploads/photo.jpg',alt:'Project exterior'};
const newPhoto={id:444,url:origin+'/wp-content/uploads/photo-sample.jpg',alt:'Project interior'};
const button:Widget={kind:'button',id:'789abcd',text:'Contact us',href:'/contact/'};
const tel:Widget={kind:'button',id:'111abc1',text:'Call',href:'tel:+12065550170'};
const changes:Widget[]=[{...title,text:'Proposed new heading',tag:'h1'},{...button,text:'View our work',href:'/projects/'},
  {kind:'image',id:'bb74433',image:newPhoto}];
const source:BuilderSource={version:'4.4.3',origin,account:123,page:41,link:origin+'/services/',digest:'b'.repeat(64),
  elements:16,title:'Page title',widgets:[title,button,tel,{kind:'image',id:'bb74433',image:photo}]};
const proposal={action:'propose',page:41,source:source.digest,reason:'Clarify the service and show a newer project.',edits:changes};

async function fixture(){
  const {api,sqlite,env}=database();
  env.VAULT_KEY=nonce();
  const page=structuredClone(source),writes:object[]=[];
  const library={origin,account:123,page:1,items:[{image:newPhoto,thumbnail:origin+'/wp-content/uploads/photo-small.png'}],more:false};
  const options={lost:false,modified:false,redirect:false,wrongProof:false,wrongHost:false,alterMedia:false,noPlugin:false};
  let saved:Record<string,unknown>|undefined;
  sqlite.exec(`INSERT INTO websites(id,business_id,name,canonical_domain,repository_full_name,adapter,status)
    VALUES('wp-builder','daniels','Example WordPress site','builder.example.org','','custom','active');
    INSERT INTO site_permissions(website_id,authorized_host,authorized_by) VALUES('wp-builder','builder.example.org','user-webxni-admin');
    INSERT INTO site_inventory(website_id,platform) VALUES('wp-builder','wordpress');`);
  env.PROVIDER_FETCH=async (input,init)=>{
    const url=new URL(String(input));
    expect(url.origin).toBe(origin);expect(init?.redirect).toBe('manual');
    if(url.pathname==='/wp-json/')return Response.json({namespaces:['wp/v2'],url:origin,home:origin,authentication:{'application-passwords':{}}});
    const headers=new Headers(init?.headers);
    expect(headers.get('authorization')).toMatch(/^Basic /);
    if(url.pathname.endsWith('users/me'))return Response.json({id:123,capabilities:{edit_pages:true,edit_posts:true,upload_files:true}});
    if(url.pathname==='/wp-json/wp/v2/pages/41')return Response.json({id:41,type:'page',slug:'test',status:'publish',modified_gmt:'2026-01-01',
      title:{raw:'Demo'},content:{raw:'<p>Cached body</p>',rendered:'<div data-elementor-type="wp-page"></div>'},link:page.link});
    expect(headers.get('x-webxni-builder')).toBe('1');
    expect(url.pathname.startsWith('/wp-json/webxni-drafts/v1/')).toBe(true);
    if(options.noPlugin)return new Response('',{status:404});
    if(url.pathname.endsWith('/pages/41'))return Response.json(page);
    if(url.pathname.endsWith('/library/1'))return Response.json(library);
    if(url.pathname.endsWith('/images/444'))return Response.json(options.alterMedia?{...newPhoto,url:'https://other.test/private.jpg'}:newPhoto);
    const key=url.pathname.split('/').at(-1);
    if(init?.method==='POST'){
      const payload=JSON.parse(String(init.body));writes.push(payload);
      expect(payload).toEqual({source:source.digest,edits:changes});
      saved={key,page:41,source:source.digest,account:123,origin,draft:52,proof:'f'.repeat(64),preview:origin+'/?page_id=52&preview=true',
        edits:payload.edits,status:'draft'};
      if(options.lost)throw Error('Interrupted');
    }
    if(!saved||options.modified)return new Response('',{status:409});
    if(options.redirect)return Response.redirect('https://other.test/');
    return Response.json({...saved,...(options.wrongProof?{proof:'d'.repeat(64)}:{}),...(options.wrongHost?{preview:'https://other.test/?page_id=52&preview=true'}:{})});
  };
  const connect=await api(base+'connections',admin,{action:'wordpress',host,username:'builder-qa',password:'123456789012345678901234'});
  expect(connect.status,await connect.clone().text()).toBe(200);
  async function grant(role:'reviewer'|'editor'){
    const res=await api('businesses/daniels/settings/members',admin,{name:'Example '+role,email:'test-'+role+'@example.org',role,websiteId:'wp-builder'});
    expect(res.ok,await res.clone().text()).toBe(true);
    return (await res.json<{member:{userId:string}}>()).member.userId;
  }
  async function propose(user=admin){
    const r=await api(route,user,proposal);
    expect(r.status,await r.clone().text()).toBe(201);
    const {review}=await r.json<{review:BuilderReview}>();
    const ref={id:review.id,digest:review.digest};
    return {row:review,create:{...ref,action:'create',confirm:'separate-unpublished-draft'},verify:{...ref,action:'verify'},dismiss:{...ref,action:'dismiss'}};
  }
  async function list(user=admin){
    const r=await api(route,user);expect(r.status).toBe(200);
    return (await r.json<{reviews:BuilderReview[]}>()).reviews;
  }
  return {api,env,sqlite,writes,page,options,grant,propose,list,library};
}

it('persists a site-bound diff, limits reviews by role and authorizes only one new private draft',async()=>{
  const {api,sqlite,writes,grant,propose,list}=await fixture();
  const editor=await grant('editor'),reviewer=await grant('reviewer');
  expect((await api(route+'?page=41',reviewer)).status).toBe(403);
  expect((await api(route+'?image=444',reviewer)).status).toBe(403);
  expect((await api(route,reviewer,proposal)).status).toBe(403);
  const read=await api(route+'?page=41',editor);expect(read.status).toBe(200);expect(await read.json()).toEqual({source});
  expect(await (await api(route+'?image=444',editor)).json()).toEqual({image:newPhoto});
  const {row,create,verify}=await propose(editor);
  expect(row.state).toBe('review');
  expect((await list(reviewer))[0]).toEqual(row);
  expect(row.plan.changes.map(x=>x.after)).toEqual(changes);
  expect((await api(route,editor,create)).status).toBe(403);
  expect((await api(route,reviewer,create)).status).toBe(403);
  expect((await api(route,admin,{...create,digest:'f'.repeat(64)})).status).toBe(409);
  expect((await api(route,admin,{...create,confirm:'publish'})).ok).toBe(false);
  expect(writes).toHaveLength(0);
  const sent=await api(route,admin,create);
  expect(sent.status,await sent.clone().text()).toBe(200);
  expect((await list())[0]).toMatchObject({state:'draft',draftId:52,preview:origin+'/?page_id=52&preview=true'});
  expect((await api(route,admin,create)).status).toBe(409);
  expect((await api(route,admin,verify)).status).toBe(200);
  expect(writes).toHaveLength(1);
  expect(()=>sqlite.exec("UPDATE elementor_reviews SET plan_json='{}'")).toThrow();
  expect(()=>sqlite.exec("UPDATE elementor_reviews SET draft_id=55")).toThrow();
  expect(sqlite.prepare('SELECT created_by,decided_by FROM elementor_reviews').get()).toMatchObject({created_by:editor,decided_by:admin});
  expect(sqlite.prepare("SELECT count(*) n FROM audit_events WHERE action LIKE 'builder.%'").get()?.n).toBe(4);
  expect(sqlite.prepare('SELECT count(*) n FROM site_releases').get()?.n).toBe(0);
});

it('refuses mismatched sources, unsupported widgets, shortcodes, foreign links and unverified artwork',async()=>{
  const {api,page,writes,propose,options}=await fixture();
  for(const edits of [[title],[changes[0],changes[0]],[{...title,kind:'html'}],[{...title,text:'[my-template]'}],
    [{...title,text:'<i>Original</i>'}],[{...button,href:'https://example.org/'}],[{...button,href:'/wp-admin/'}],
    [{...tel,href:'tel:1234'}],[{...tel,href:'/contact/'}],[{...button,href:'//other.example.org/'}],
    [{...changes[2],image:{...newPhoto,alt:'Incorrect'}}],[{...changes[0],id:'absent'}]]){
    const r=await api(route,admin,{...proposal,edits});
    expect(r.status,JSON.stringify(edits)).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
  }
  expect((await api(base+'editor',admin,{action:'inspect',wp:{type:'pages',postId:41}})).status).toBe(409);
  const {create}=await propose();
  page.digest='c'.repeat(64);
  expect((await api(route,admin,create)).status).toBe(409);
  page.digest=source.digest;page.widgets[0]={...title,text:'Unexpected'};
  expect((await api(route,admin,create)).status).toBe(409);
  options.alterMedia=true;
  expect((await api(route+'?image=444')).status).toBe(409);
  page.origin='https://other.example.org';
  expect((await api(route+'?page=41')).status).toBe(409);
  expect(writes).toHaveLength(0);
});

it('recovers a lost response by reading the existing draft and removes stale preview links',async()=>{
  const {api,options,writes,list,propose}=await fixture();
  const {create,verify}=await propose();
  options.lost=true;
  expect((await api(route,admin,create)).status).toBe(409);
  expect((await list())[0]).toMatchObject({state:'unconfirmed',preview:null});
  expect((await api(route,admin,create)).status).toBe(409);
  expect((await api(route,admin,verify)).status).toBe(200);
  expect((await list())[0]).toMatchObject({state:'draft',draftId:52});
  for(const mode of ['wrongProof','wrongHost','redirect','modified'] as const){
    options[mode]=true;
    expect((await api(route,admin,verify)).status).toBe(409);
    expect((await list())[0]).toMatchObject({state:'changed',preview:null});
    options[mode]=false;
    expect((await api(route,admin,verify)).status).toBe(200);
  }
  expect(writes).toHaveLength(1);
});

it('prevents preparation after dismissal, disconnection, pause or change in domain or account scope',async()=>{
  const {api,sqlite,grant,writes,propose,list}=await fixture();
  const reviewer=await grant('reviewer');
  const {dismiss,create}=await propose();
  expect((await api(route,reviewer,dismiss)).status).toBe(200);
  expect((await api(route,admin,create)).status).toBe(409);
  expect((await list())[0].state).toBe('dismissed');
  const second=await propose();
  sqlite.exec("UPDATE site_connections SET public_config=json_set(public_config,'$.account',124) WHERE provider='wordpress'");
  expect(await list()).toHaveLength(0);
  expect((await api(route,admin,second.create)).status).toBe(409);
  sqlite.exec("UPDATE site_connections SET state='disconnected' WHERE provider='wordpress'");
  expect((await api(route,admin,second.create)).status).toBeGreaterThanOrEqual(400);
  sqlite.exec("INSERT INTO site_operations(website_id,state) VALUES ('wp-builder','paused')");
  expect((await api(route,admin,second.create)).status).toBe(409);
  expect(writes).toHaveLength(0);
});

it('limits gallery reads to the verified WordPress account, media folder and page',async()=>{
  const {api,grant,library,writes,env}=await fixture();
  const reads:string[]=[];
  let answer=()=>new Response(Uint8Array.from([137,80,78,71,13,10,26,10]),{headers:{'content-type':'image/png'}});
  env.SITE_FETCH=async (url,init)=>{
    expect(init?.redirect).toBe('manual');
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
    expect(new Headers(init?.headers).has('cookie')).toBe(false);
    reads.push(String(url));return answer();
  };
  const reviewer=await grant('reviewer'),editor=await grant('editor');
  const path=route+'?library=1';
  expect((await api(path,reviewer)).status).toBe(403);
  expect(await (await api(path,editor)).json()).toEqual({library,thumbnails:{444:'data:image/png;base64,iVBORw0KGgo='}});
  for(const value of [()=>new Response('<html>invalid</html>',{headers:{'content-type':'image/png'}}),
    ()=>Response.redirect(origin+'/wp-admin/'),()=>new Response('redirect',{status:302}),
    ()=>new Response('<svg/>',{headers:{'content-type':'image/svg+xml'}}),
    ()=>new Response(new Uint8Array(96*1024+1),{headers:{'content-type':'image/png'}})]){
    answer=value;
    expect(await (await api(path,editor)).json()).toEqual({library,thumbnails:{444:null}});
  }
  expect((await api(path+'&image=444',editor)).status).toBe(400);
  for(const q of ['?page=0','?image=0','?library=1000','?link=https://other.example.org/'])expect((await api(route+q)).ok).toBe(false);
  const original=structuredClone(library);
  for(const override of [{account:555},{page:2},{origin:'https://other.example.org'}]){
    Object.assign(library,original,override);
    expect((await api(path)).status).toBe(409);
  }
  Object.assign(library,structuredClone(original));
  for(const thumbnail of ['https://other.example.org/wp-content/uploads/photo.jpg',origin+'/wp-admin/example.png',
    origin+'/wp-content/uploads/image.svg',origin+'/wp-content/uploads/private.jpg?id=123']){
    library.items[0].thumbnail=thumbnail;
    expect((await api(path)).status).toBe(409);
  }
  expect(reads).toEqual(Array(6).fill(original.items[0].thumbnail));
  expect(writes).toHaveLength(0);
});

it('blocks service identities, changed roles, an unverified domain and a preview environment from creating drafts',async()=>{
  const {env,sqlite,writes,propose,api}=await fixture();
  const {create}=await propose();
  const req=()=>new Request('http://localhost:3000/api/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(create)});
  const session={userId:admin,email:'qa@example.org',displayName:'Owner',memberships:[{businessId:null,role:'webxni_admin' as const}]};
  const ctx=await context(req(),env,session,'daniels','wp-builder');
  await expect(elementor({...ctx,session:{...session,service:true}})).rejects.toMatchObject({status:403});
  await expect(elementor({...ctx,request:req(),env:{...env,APP_ENV:'preview'}})).rejects.toMatchObject({status:403});
  await expect(elementor({...ctx,request:req(),owner:false})).rejects.toMatchObject({status:403});
  sqlite.exec("DELETE FROM site_permissions WHERE website_id='wp-builder'");
  expect((await api(route,admin,create)).status).toBe(403);
  expect(sqlite.prepare('SELECT state FROM elementor_reviews').get()?.state).toBe('review');
  expect(writes).toHaveLength(0);
});

it('keeps the approval, receipt and original document protected against replay and ambiguous fields',async()=>{
  const {api,page,options,sqlite,propose,writes}=await fixture();
  const {create}=await propose();
  page.widgets.push({...title});
  expect((await api(route+'?page=41')).status).toBe(409);
  page.widgets.pop();
  options.noPlugin=true;
  expect((await api(route+'?page=41')).status).toBe(502);
  expect((await api(route,admin,create)).status).toBe(502);
  options.noPlugin=false;
  const result=await Promise.all([api(route,admin,create),api(route,admin,create)]);
  expect(result.map(r=>r.status).sort()).toEqual([200,409]);
  expect(writes).toHaveLength(1);
  for(const statement of ["state='review',decided_at=NULL,decided_by=NULL,draft_id=NULL,draft_digest=NULL,preview=NULL",
    "state='creating',draft_id=NULL,draft_digest=NULL,preview=NULL","decided_at='2026-01-01'","page_id=52","domain='wrong.example.org'"]){
    expect(()=>sqlite.exec('UPDATE elementor_reviews SET '+statement)).toThrow();
  }
});
