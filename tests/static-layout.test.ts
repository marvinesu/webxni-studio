import {it,expect} from 'vitest';
import {checksum,stageFiles} from '../src/app/build-review';
import {strFromU8,strToU8,unzipSync,zipSync} from 'fflate';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {mockSite} from './sample-site';
import {checkStatic,readStatic,renderStatic} from '../src/shared/static-layout';
import {staticRenderer} from '../src/worker/layout-profile';
import type {Directory,EditorState,Proposed} from '../src/shared/documents';

const host='caliviewlandscape.com',base='businesses/caliview/websites/caliview-landscape/studio/';
const template=`<!doctype html><html lang="en"><head><meta charset="UTF-8">
<title>Example &amp; co.</title><link rel="canonical" href="https://caliviewlandscape.com/"><meta name="description" content="Sample metadata"></head>
<body><nav><a href="/about/" class="a">About</a><a href="tel:1234567890">Phone</a></nav>
<main><section><h1>Fictional <br><em>site name</em></h1><p>Hello world</p><picture><source srcset="/old.webp">
<img src="/old.png" alt="Project" srcset="/other.png 2x"></picture></section><section><h2>Details</h2><p>Details here.</p>
<p>Keep <a href="/x/">inline markup</a>.</p></section>
<form><p>Do not rewrite</p><button>Submit</button></form><script>window.example=true;</script></main></body></html>`;
function site(page=template){
  const app=mockSite();
  app.sqlite.exec("INSERT INTO site_inventory(website_id,platform) VALUES('caliview-landscape','repository')");
  app.env.SITE_FETCH=async input=>{
    const u=new URL(String(input));
    expect(u.hostname).toBe(host);
    if(u.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /');
    if(u.pathname!=='/')return new Response('',{status:404});
    return new Response(page,{headers:{'content-type':'text/html'}});
  };
  const call=(body?:unknown,user?:string)=>app.api(base+'editor',user,body);
  return {...app,call};
}
it('preserves untouched bytes, inline decoration, protected forms and menu attributes in verified static layouts',()=>{
  expect(createHash('sha256').update(readFileSync('src/shared/static-layout.ts')).digest('hex')).toBe(staticRenderer);
  expect(checkStatic(template,'/',host)).toMatchObject({canCreate:true,headingParts:2,hero:true,lossless:true,fields:1});
  const p=readStatic(template,'/');
  expect(renderStatic(template,p,host)).toBe(template);
  p.headline='Fictional revised site name';
  p.navigation[0]={href:'/about-new/',label:'New & current'};
  p.hero={src:'/sample.avif',alt:'Sample "project"'};
  p.sections[0].body='<script>bad()</script>';
  const output=renderStatic(template,p,host);
  expect(output).toContain('<a href="/about-new/" class="a">New &amp; current</a>');
  expect(output).toContain('<em>revised site name</em>');
  expect(output).toContain('alt="Sample &quot;project&quot;"');
  expect(output).toContain('<form><p>Do not rewrite</p>');
  expect(output).toContain('Keep <a href="/x/">inline markup</a>.');
  expect(output).toContain('&lt;script&gt;bad()&lt;/script&gt;');
  expect(output).not.toContain('srcset=');
  expect(readStatic(output,'/').hero).toEqual(p.hero);
  expect(()=>renderStatic(template,{...p,navigation:[]},host)).toThrow('menu');
  expect(()=>renderStatic(template,{...p,sections:[]},host)).toThrow('original');
  expect(()=>renderStatic(template,{...p,headline:'Short'},host)).toThrow('styled');
  expect(()=>checkStatic(template.replace('<main>','<main><h1>Duplicate</h1>'),'/',host)).toThrow('heading');
});
it('enables editing after a lossless site check, validates imports again and blocks publication or mapping changes',async()=>{
  const {api,call,sqlite}=site();
  expect((await call({action:'inspect'})).status).toBe(409);
  const settings=(await (await call({action:'check-layout'})).json<Directory>());
  expect(settings.adapter).toBe('static');
  const input=await (await call({action:'inspect'})).json<Proposed>();
  expect(input.page.title).toBe('Example & co.');
  expect((await call({action:'import',sourceHash:'a'.repeat(64)})).status).toBe(409);
  const data=await (await call({action:'import',sourceHash:input.sourceHash})).json<EditorState>();
  expect(data.doc.adapter).toBe('static');
  expect(data.html).not.toContain('window.example');
  data.page.sections.push({type:'event',date:'2032-01-02',id:'sample',heading:'Event test',link:{href:'/event/',label:'Details'},body:'At the shop.'});
  const saved=await (await call({action:'save',doc:data.doc.id,page:data.page,summary:'Example',parent:null})).json<EditorState>();
  expect(saved.html).toContain('Event test');
  const approved={doc:data.doc.id,revision:saved.doc.head,hash:saved.revision!.hash};
  for(const decision of ['review','accepted'])expect((await call({action:'decision',decision,...approved})).status).toBe(200);
  const pack=await api(base+'review-package',undefined,{...approved,media:false});
  expect(pack.status).toBe(200);
  const files=unzipSync(new Uint8Array(await pack.arrayBuffer()));
  expect(strFromU8(files['changes.json'])).toContain('Event test');
  expect(strFromU8(files['after.json'])).not.toContain('window.example');
  expect(createHash('sha256').update(files['review-input.json']).digest('hex')).toBe(approved.hash);
  const result=await api(base+'release',undefined,{action:'prepare',...approved,shareFiles:true,confirmDomain:host});
  expect(result.status).toBe(409);
  const create=await (await call({action:'create',title:'Sample page',path:'/example/',kind:'new'})).json<EditorState>();
  expect(create.html).toContain('<h1>Sample page</h1>');expect(create.html).not.toContain('Details here');
  sqlite.exec("UPDATE websites SET production_branch='other' WHERE id='caliview-landscape'");
  expect((await api(base+'editor?doc='+data.doc.id)).status).toBe(409);
  expect((await (await call()).json<Directory>()).adapter).toBeNull();
});

const enc=(s:string)=>new TextEncoder().encode(s);
const injected='<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/v'+'a'.repeat(45)+'" integrity="sha512-'+'b'.repeat(88)+
  '" data-cf-beacon=\'{"version":"2024.11.0","token":"'+'c'.repeat(32)+'","r":1,"spa":2}\' crossorigin="anonymous"></script>\n';
async function approvedSite(source:string,article=false){
  const {api,call,sqlite,env}=site(source);
  const id=crypto.randomUUID(),photo=Uint8Array.of(137,80,78,71,13,10,26,10,1,2,3);
  const sum=await checksum(photo);
  sqlite.prepare(`INSERT INTO media_assets(id,business_id,website_id,uploaded_by,r2_key,media_type,filename,mime_type,bytes,alt_text,metadata_json,content_sha256)
    VALUES(?,'caliview','caliview-landscape','user-webxni-admin','private/asset.png','image','private.png','image/png',?,'Project entrance','{}',?)`).run(id,photo.length,sum);
  env.MEDIA={get:async(key:string)=>{
    expect(key).toBe('private/asset.png');
    return {size:photo.length,arrayBuffer:async()=>photo.buffer};
  }} as unknown as R2Bucket;
  expect((await call({action:'check-layout'})).status).toBe(200);
  const {sourceHash}=await (await call({action:'inspect'})).json<Proposed>();
  const {doc,page}=await (await call(article?{action:'create',title:'Another route',path:'/new/',kind:'new'}:{action:'import',sourceHash})).json<EditorState>();
  page.hero={src:'asset:'+id,alt:'New image'};
  page.title='Verified home';
  page.sections.push({type:'text',heading:'A new section',id:'new-section',body:'Review <script>fiction only</script> & confirm.'});
  const result=await (await call({action:'save',doc:doc.id,page,parent:null,summary:'Private test build'})).json<EditorState>();
  const approved={doc:doc.id,revision:result.revision!.id,hash:result.revision!.hash};
  const expected={...approved,domain:host,path:doc.path};
  const request=(buildSource:string,media=true)=>api(base+'review-package',undefined,{...approved,buildSource,media});
  for(const decision of ['review','accepted'])expect((await call({action:'decision',decision,...approved})).status).toBe(200);
  return {call,request,expected,id,photo,sum,sqlite,page};
}

it.each([false,true])('reproduces an accepted static route with matching source and media only inside the browser, new page = %s',async fresh=>{
  const {request,expected,sum,photo,sqlite}=await approvedSite(template.replace('</body>',injected+'</body>'),fresh);
  const hash=await checksum(enc(template));
  expect((await request(hash,false)).status).toBe(400);
  expect((await request('e'.repeat(64))).status).toBe(409);
  const response=await request(hash);
  expect(response.status).toBe(200);
  const zip=await response.arrayBuffer(),source=enc(template).buffer;
  expect(await checksum(zip)).toBe(response.headers.get('x-content-sha256'));
  expect(strFromU8(new Uint8Array(zip),true)).not.toMatch(/window\.example|cloudflareinsights|asset\.png|private\.png/);
  const files=unzipSync(await stageFiles(source,zip,expected));
  const path='files'+expected.path+'index.html';
  expect(Object.keys(files).sort()).toEqual(['README.txt',path,'files/studio-media/'+sum+'.png','receipt.json'].sort());
  const html=strFromU8(files[path]);
  expect(html).toContain('<title>Verified home</title>');
  expect(html).toContain('Review &lt;script&gt;fiction only&lt;/script&gt; &amp; confirm.');
  expect(html).toContain('src="/studio-media/'+sum+'.png"');
  expect(html).not.toContain('cloudflareinsights');
  expect(html).not.toContain('private/');
  expect(files['files/studio-media/'+sum+'.png']).toEqual(photo);
  if(fresh){
    expect(html).toContain('https://'+host+'/new/');
    expect(html).not.toContain('Do not rewrite');
  }else{
    expect(html).toContain('<script>window.example=true;</script>');
    expect(html).toContain('<form><p>Do not rewrite</p>');
  }
  expect(JSON.parse(strFromU8(files['receipt.json']))).toMatchObject({publicationAuthorized:false,domain:host,
    review:expected.hash,template:'/index.html',inputSha256:hash,target:expected.path+'index.html',outputSha256:await checksum(files[path])});
  await expect(stageFiles(enc(template+' ').buffer,zip,expected)).rejects.toThrow(/match/);
  await expect(stageFiles(source,zip,{...expected,domain:'different.example'})).rejects.toThrow(/match/);
  const unpacked=unzipSync(new Uint8Array(zip));
  const modify=(key:string,bytes:Uint8Array)=>zipSync({...unpacked,[key]:bytes},{level:0}).slice().buffer;
  await expect(stageFiles(source,modify('assets/'+sum+'.png',enc('changed')),expected)).rejects.toThrow(/media checksum/);
  const manifest=JSON.parse(strFromU8(unpacked['manifest.json']));
  manifest.build.output='0'.repeat(64);
  await expect(stageFiles(source,modify('manifest.json',strToU8(JSON.stringify(manifest))),expected)).rejects.toThrow(/differs/);
  const row=sqlite.prepare("SELECT details_json FROM audit_events WHERE action='content.export'").get();
  expect(JSON.parse(String(row!.details_json)).build.input).toBe(hash);
  expect(sqlite.prepare("SELECT COUNT(*) total FROM site_releases").get()!.total).toBe(0);
});
it('refuses other changed HTML and ambiguous or modified edge scripts',async()=>{
  const hash=await checksum(enc(template));
  for(const changed of [injected+injected,injected.replace('module','text/javascript'),'<script>other()</script>',' ']){
    const {request}=await approvedSite(template.replace('</body>',changed+'</body>'));
    expect((await request(hash)).status).toBe(409);
  }
});
