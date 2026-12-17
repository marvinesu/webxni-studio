import {expect,it} from 'vitest';
import {database} from './database';
import type {WPRecord} from '../src/worker/wordpress';
import type {EditorState,Proposed} from '../src/shared/documents';
import type {BuildView,ReleaseList} from '../src/shared/releases';
import {nonce} from '../src/worker/vault';

const base='businesses/gabis/websites/gabis-main/studio/';
const domain='gabislocksmithservices.com',root='https://'+domain;
const old='<!-- wp:paragraph --><p>Fictional old text</p><!-- /wp:paragraph -->';
const updated=old.replace('old','new');
const original:WPRecord={id:26,slug:'example',status:'publish',link:root+'/example/',title:{raw:'Sample page'},
  content:{raw:old},type:'page',modified_gmt:'2026-01-01',excerpt:{raw:'Example'},featured_media:91};
async function fakeWP(options:{permalink?:string;alter?:boolean;create?:boolean;lost?:boolean;media?:boolean}={}){
  const {env,api,sqlite}=database();
  const posts=new Map<number,WPRecord>([[26,structuredClone(original)]]);
  const writes:{id:number;body:Record<string,string>}[]=[];
  let cache='',uploads=0;
  env.VAULT_KEY=nonce();
  env.PROVIDER_FETCH=async(input,init)=>{
    const url=new URL(String(input));
    expect(url.hostname).toBe(domain);
    expect(init?.redirect).toBe('manual');
    if(url.pathname==='/wp-json/')return Response.json({namespaces:['wp/v2'],url:root,home:root,authentication:{'application-passwords':{}}});
    expect(new Headers(init?.headers).get('authorization')).toContain('Basic ');
    const action=url.pathname.split('/wp-json/wp/v2/')[1];
    if(action==='users/me')return Response.json({id:2,capabilities:{edit_pages:true,publish_pages:true,upload_files:true}});
    if(action==='media'||action==='media/9'){
      if(init?.method==='POST')uploads++;
      return Response.json({id:9,source_url:root+'/wp-content/uploads/example.png'});
    }
    const [,id]=action.match(/^pages(?:\/(\d+))?$/)??[];
    if(init?.method==='POST'){
      const body=JSON.parse(String(init.body)) as Record<string,string>;
      const n=Number(id||posts.size+50);
      const prior=posts.get(n);
      const slug=body.slug||prior!.slug;
      const link=body.status==='draft'?root+'/?page_id='+n:root+'/'+slug+'/';
      posts.set(n,{type:'page',id:n,slug,link,status:body.status,title:{raw:body.title},excerpt:{raw:body.excerpt},
        content:{raw:body.content+(options.alter?'changed':''),rendered:body.content+'<script>evil()</script>'},
        permalink_template:root+(options.permalink||'/%pagename%/'),modified_gmt:'2026-02-02',featured_media:prior?.featured_media});
      writes.push({id:n,body});
      if(body.status==='publish'&&options.lost)throw new Error('response lost');
      return Response.json({id:n});
    }
    return Response.json(posts.get(Number(id)));
  };
  env.SITE_FETCH=async input=>{
    const url=new URL(String(input));
    if(url.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /\n');
    if(!cache)return new Response('',{status:404});
    return new Response('<main><h1>Sample page</h1>'+cache+'</main>',{headers:{'content-type':'text/html'}});
  };
  const edit=(b:unknown)=>api(base+'editor',undefined,b);
  const call=(b?:unknown)=>api(base+'release',undefined,b);
  expect((await api(base+'connections',undefined,{action:'wordpress',host:domain,username:'tester',password:'123456789012345678901234'})).status).toBe(200);
  const wp={postId:26,type:'pages'};
  const source=await (await edit({action:'inspect',wp})).json<Proposed>();
  const initial=await (await edit(options.create?{action:'create',path:'/test/',kind:'new',title:'Sample page'}:
    {action:'import',wp,sourceHash:source.sourceHash})).json<EditorState>();
  const save=async(initial:EditorState)=>{
    const {page,doc}=initial;
    if(options.create)page.sections.push({type:'text',id:'a',heading:'Example',body:'Fictional new text'});
    else page.sections[0].body='Fictional new text';
    if(options.media){
      const asset=crypto.randomUUID();
      const bytes=new Uint8Array([1,2,3]);
      env.MEDIA={get:async()=>({arrayBuffer:async()=>bytes.buffer})} as unknown as R2Bucket;
      const {digest}=await import('../src/worker/policy');
      sqlite.prepare(`INSERT INTO media_assets(id,business_id,uploaded_by,r2_key,media_type,filename,mime_type,bytes,alt_text,website_id,content_sha256)
        VALUES(?,'gabis','user-webxni-admin','file','image','example.png','image/png',3,'Demo','gabis-main',?)`).run(asset,await digest(bytes));
      page.sections.push({type:'image',id:'new',heading:'Sample',body:'',image:{src:'asset:'+asset,alt:'Sample'}});
    }
    const saved=await (await edit({action:'save',doc:doc.id,page,summary:'Example change',parent:doc.head})).json<EditorState>();
    const details={doc:doc.id,revision:saved.doc.head,hash:saved.revision!.hash};
    for(const decision of ['review','accepted'])expect((await edit({action:'decision',decision,...details})).status).toBe(200);
    return {action:'wordpress',...details,confirmDomain:domain,shareFiles:true,publicMedia:false};
  };
  const stage=await save(initial);
  const prepare=async()=>{
    const response=await call({...stage,publicMedia:!!options.media});
    expect(response.status,await response.clone().text()).toBe(201);
    const [r]=(await (await call()).json<ReleaseList>()).entries;
    const snap=await (await call({action:'preview',release:r.id})).json<BuildView>();
    expect(snap.html).toContain('Fictional new text');
    expect(snap.html).not.toContain('evil');
    const confirm={release:r.id,sha:r.head,digest:r.digest,confirmDomain:domain};
    return {r,approve:()=>call({...confirm,action:'approve',proof:snap.proof}),publish:()=>call({...confirm,action:'publish',publishNow:true}),
      verify:()=>call({action:'verify',release:r.id})};
  };
  return {sqlite,call,posts,writes,stage,prepare,setCache:(html:string)=>cache=html,uploads:()=>uploads};
}
it('backs up the original and stages a separate WordPress draft before updating and verifying the original ID',async()=>{
  const {prepare,posts,writes,sqlite,setCache}=await fakeWP();
  const {r,approve,publish,verify}=await prepare();
  expect(posts.get(26)).toEqual(original);
  expect(r.wordpress?.draft).not.toBe(26);
  expect(r.wordpress?.target).toBe(26);
  expect(writes.length).toBe(1);
  expect((await publish()).status).toBe(409);
  expect((await approve()).status).toBe(200);
  expect((await publish()).status).toBe(200);
  expect(writes[1]).toEqual({id:26,body:{status:'publish',content:updated,excerpt:'Example',title:'Sample page'}});
  expect((await verify()).status).toBe(409);
  setCache(updated);
  expect((await verify()).status).toBe(200);
  const row=sqlite.prepare('SELECT * FROM wordpress_exports').get()!;
  expect(JSON.parse(String(row.source_backup))).toMatchObject(original);
  expect(row.published_at).toBeTruthy();
  expect(sqlite.prepare('SELECT live_revision FROM site_documents').get()?.live_revision).toBe(r.revision);
});
for(const change of ['draft','source']){
  it('invalidates a WordPress approval on external '+change+' changes',async()=>{
    const {prepare,posts,writes,sqlite}=await fakeWP();
    const {r,approve,publish}=await prepare();
    expect((await approve()).status).toBe(200);
    posts.get(change==='draft'?r.wordpress!.draft:26)!.title.raw='Outside change';
    expect((await publish()).status).toBe(409);
    expect(writes.length).toBe(1);
    expect(sqlite.prepare('SELECT state FROM site_releases').get()?.state).toBe('invalidated');
  });
}
it('blocks changed draft bytes and path collisions and retains no publication permission',async()=>{
  const a=await fakeWP({alter:true});
  expect((await a.call(a.stage)).status).toBe(409);
  expect(a.sqlite.prepare('SELECT state FROM site_releases').get()?.state).toBe('failed');
  const b=await fakeWP({create:true,permalink:'/other/%pagename%/'});
  const {r,approve}=await b.prepare();
  expect(r.wordpress?.reason).toContain('permalink');
  expect((await approve()).status).toBe(409);
});
it('publishes a new page only on a matching permalink, reconciles a lost response without a second POST',async()=>{
  const {writes,prepare,setCache}=await fakeWP({create:true,lost:true});
  const {approve,publish,verify}=await prepare();
  expect((await approve()).status).toBe(200);
  expect((await publish()).status).toBe(502);
  expect((await publish()).status).toBe(409);
  setCache('<h2>Example</h2>'+updated);
  expect((await verify()).status).toBe(200);
  expect(writes.length).toBe(2);
  expect(writes[0].id).toBe(writes[1].id);
});
it('requires explicit public media sharing before sending new files',async()=>{
  const {call,stage,writes,prepare,uploads}=await fakeWP({media:true});
  expect((await call(stage)).status).toBe(403);
  expect(uploads()).toBe(0);
  const {approve}=await prepare();
  expect(uploads()).toBe(1);
  expect(writes[0].body.content).toContain('/wp-content/uploads/example.png');
  expect((await approve()).status).toBe(200);
});
