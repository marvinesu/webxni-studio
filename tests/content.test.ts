import { it, expect } from 'vitest';
import { database } from './database';
import { changes, type EditorState, type Proposed } from '../src/shared/documents';
import { safeFrame } from '../src/worker/frame';
import { wpFrom,wpMarkup } from '../src/worker/wordpress-editor';
import { readFileSync } from 'node:fs';
import {createHash} from 'node:crypto';
import {renderer} from '../src/worker/documents';

export const html=`<!DOCTYPE html><html lang="en"><head><title>Example Home</title>
<meta name="description" content="Example original">
<link rel="canonical" href="https://danielslockkey.com/"><link rel="stylesheet" href="/theme.css">
</head><body><nav id="nav"><a href="/">Home</a></nav>
<main><section><h1>Original</h1><p class="lede">Example intro</p><div class="banner-photo"><img src="/images/example.jpg" alt="Example"></div></section>
<section><h2>A</h2><p>Example one</p></section><section><h2>B</h2><p>Example two</p></section></main><footer>Example</footer></body></html>`;
const base='businesses/daniels/websites/daniels-main/studio/editor';
export function mockSite(){
  const app=database();
  app.env.SITE_FETCH=async input=>{
    const u=new URL(String(input));
    if(u.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /\nSitemap: https://danielslockkey.com/sitemap.xml');
    if(u.pathname==='/sitemap.xml')return new Response('<urlset><url><loc>https://danielslockkey.com/</loc></url></urlset>',{headers:{'content-type':'application/xml'}});
    return u.pathname==='/'?new Response(html,{headers:{'content-type':'text/html'}}):new Response('',{status:404});
  };
  return app;
}
it('pins the tested renderer, previews exact revisions and keeps restoration in draft',async()=>{
  expect(createHash('sha256').update(readFileSync('src/shared/astro.ts')).digest('hex')).toBe(renderer);
  const {api,sqlite}=mockSite();
  const call=(body?:unknown,user?:string)=>api(base,user,body);
  const inspect=await (await call({action:'inspect'})).json<Proposed>();
  expect(inspect.page.title).toBe('Example Home');
  expect((await call({action:'import',sourceHash:'0'.repeat(64)})).status).toBe(409);
  const init=await call({action:'import',sourceHash:inspect.sourceHash});
  expect(init.status).toBe(201);
  const data=await init.json<EditorState>();
  const doc=data.doc.id;
  expect((await call({action:'import',sourceHash:inspect.sourceHash})).status).toBe(409);
  const page=structuredClone(data.page);
  page.headline='Example updated';
  page.sections.reverse();
  page.sections.unshift({type:'video',id:'movie',src:'/example.mp4',body:'Example video',heading:'Example'});
  page.hero={src:'/images/replacement.png',alt:'Sample project'};
  const save={action:'save',doc,page,parent:null,summary:'Example copy'};
  const draft=await (await call(save)).json<EditorState>();
  expect(draft.changes.map(x=>x.field)).toContain('Section order');
  expect(draft.html).toContain('Example updated');
  expect(draft.html).toContain('https://danielslockkey.com/images/replacement.png');
  expect(draft.html).toContain('https://danielslockkey.com/example.mp4');
  expect(draft.html.indexOf('<h2>B')).toBeLessThan(draft.html.indexOf('<h2>A'));
  expect((await call(save)).status).toBe(409);
  expect((await call({...save,parent:draft.doc.head,page:{...page,path:'/other/'}})).status).toBe(409);
  const decision={action:'decision',doc,revision:draft.doc.head,hash:draft.revision!.hash,decision:'review'};
  sqlite.exec(`INSERT INTO users(id,email,display_name) VALUES('reviewer','review@example.invalid','Reviewer');
    INSERT INTO site_memberships(id,user_id,business_id,website_id,role) VALUES('review','reviewer','daniels','daniels-main','reviewer');`);
  expect((await call(save,'reviewer')).status).toBe(403);
  expect((await call(decision)).status).toBe(200);
  expect((await call({...decision,decision:'accepted',hash:'a'.repeat(64)},'reviewer')).status).toBe(409);
  expect((await call({...decision,decision:'changes'},'reviewer')).status).toBe(400);
  const approved=await (await call({...decision,decision:'accepted'},'reviewer')).json<EditorState>();
  expect(approved.revision?.state).toBe('accepted');
  expect(approved.revision?.feedback[0].user).toBe('Reviewer');
  const restored=await (await call({action:'restore',doc,revision:null,parent:draft.doc.head})).json<EditorState>();
  expect(restored.page).toEqual(data.original);
  expect(restored.revision?.state).toBe('draft');
  expect(restored.versions[1].state).toBe('superseded');
  expect((await call(decision)).status).toBe(409);
  expect(()=>sqlite.prepare('UPDATE content_revisions SET page_json=? WHERE id=?').run('{}',draft.doc.head)).toThrow('immutable');
  expect(changes(page,page)).toHaveLength(0);
});
it('blocks dangerous preview behavior and refuses unregistered pages or cross-site media references',async()=>{
  const body=`<meta http-equiv="refresh" content="0;url=/redirect"><script>leak()</script><base href="https://other.test"><link href="https://badsite.test/a.css" rel="stylesheet">
  <img src="https://other.test/a.png" srcset="https://elsewhere.test/a.png" onerror="bad()"><iframe srcdoc="bad()"></iframe><form action="https://other.test/"><input autofocus></form><svg><a href="javascript:alert(1)">x</a></svg>`;
  const output=safeFrame(body,'danielslockkey.com','https://studio.webxni.com','/api/businesses/daniels/media/');
  expect(output).not.toMatch(/leak|refresh|javascript:|bad\(|other\.test|badsite|elsewhere|<iframe|<script|<form/);
  expect(output).toContain("script-src 'none'");
  const {api}=mockSite();
  const create={action:'create',title:'Example page',kind:'new',path:'/example/'};
  expect((await api(base,undefined,{...create,path:'/api/bad/'})).status).toBe(400);
  expect((await api(base,undefined,{...create,kind:'article',path:'/blog/example/'})).status).toBe(400);
  const state=await (await api(base,undefined,create)).json<EditorState>();
  expect(state.page.path).toBe('/example/');
  const media={src:'asset:'+crypto.randomUUID(),alt:'Example'};
  expect((await api(base,undefined,{action:'preview',doc:state.doc.id,page:{...state.page,hero:media}})).status).toBe(409);
  expect((await api(base.replace('daniels/websites/daniels-main','caliview/websites/caliview-main'),undefined,create)).status).toBe(409);
});
it('edits simple WordPress text without reserializing unrelated Gutenberg markup or adding shortcodes',()=>{
  const source='<!-- wp:paragraph --><p class="a">Hello &amp; hi</p><!-- /wp:paragraph -->\n[builder id="123"]';
  const wp=wpFrom({id:2,title:{raw:'Example'},modified_gmt:'2026',status:'publish',slug:'example',
    content:{raw:source},link:'https://site.com/example/'},'pages');
  expect(wpMarkup(source,wp.page)).toBe(source);
  wp.page.sections[0].body='New & updated';
  expect(wpMarkup(source,wp.page)).toBe(source.replace('Hello &amp; hi','New &amp; updated'));
  wp.page.sections[0].body='[embed]';
  expect(()=>wpMarkup(source,wp.page)).toThrow('shortcodes');
});
