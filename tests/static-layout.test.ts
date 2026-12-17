import {it,expect} from 'vitest';
import {strFromU8,unzipSync} from 'fflate';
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
function site(){
  const app=mockSite();
  app.sqlite.exec("INSERT INTO site_inventory(website_id,platform) VALUES('caliview-landscape','repository')");
  app.env.SITE_FETCH=async input=>{
    const u=new URL(String(input));
    expect(u.hostname).toBe(host);
    if(u.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /');
    if(u.pathname!=='/')return new Response('',{status:404});
    return new Response(template,{headers:{'content-type':'text/html'}});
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
