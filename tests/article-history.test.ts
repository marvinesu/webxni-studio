import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { BlogDraft, BlogVersionInfo } from '../src/shared/types';
import type { EditorState } from '../src/shared/documents';
import { articleSections, researchUrl, relatedPages } from '../src/shared/article-text';
import { base, mockSite } from './sample-site';

const admin = 'user-webxni-admin';
const blog = 'businesses/daniels/blog/posts';
const sample = {
  websiteId:'daniels-main', title:'Example local questions', slug:'example-local-questions', stage:'review',
  brief:{audience:'New residents', intent:'Learn about options', outline:['Start here']},
  research:{notes:'Keep notes private',sources:[{url:'https://example.org/topics'}]},
  content:{body:'Read this first.\r\n\r\n## What to check\r\n- **Dates** on files\r\n- Your location',metaTitle:'Search result title'},
};

async function open() {
  const app=mockSite();
  const response=await app.api(blog,admin,sample);
  expect(response.status).toBe(201);
  const {post}=await response.json<{post:BlogDraft}>();
  const path=blog+'/'+post.id;
  const save=(body:unknown)=>app.api(path,admin,body);
  const read=async(query='')=>(await (await app.api(path+query)).json<{post:BlogDraft}>()).post;
  const history=async(query='')=>(await app.api(path+'?history=1'+query)).json<{current:number;before:number|null;versions:BlogVersionInfo[]}>();
  return {...app,post,path,save,read,history};
}

describe('private article history',()=>{
  it('backfills older drafts and maintains an honest baseline during a Worker transition',()=>{
    const db=new DatabaseSync(':memory:');
    for (const file of readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort()) {
      if(file.startsWith('0033_')) {
        db.exec(`INSERT INTO blog_posts(id,website_id,author_id,title,slug,stage) VALUES
          ('a','daniels-main','user-webxni-admin','Existing','existing','review'),
          ('b','daniels-main','user-webxni-admin','Live','live','published'),
          ('c','daniels-main','user-webxni-admin','Other','other','draft');
          UPDATE blog_posts SET brief_json='{"run":"job"}' WHERE id='c';
          INSERT INTO agent_runs(id,website_id,kind,trigger_type,requested_by,run_key,options_json,state,result_json)
            VALUES('job','daniels-main','assist','manual','user-webxni-admin','example-job','{}','completed','{"articleId":"c"}');
          INSERT INTO audit_events(id,organization_id,business_id,actor_id,actor_type,action,target_type,target_id,details_json)
            VALUES('event','webxni','daniels','studio-assistant','agent','article.draft','blog_post','c','{"job":"job"}');`);
      }
      db.exec(readFileSync('migrations/'+file,'utf8'));
    }
    db.exec("UPDATE blog_posts SET title='Updated by old version' WHERE id='a'");
    expect(db.prepare('SELECT post_id,version,title,origin FROM blog_versions ORDER BY post_id,version').all())
      .toEqual([{post_id:'a',version:1,title:'Existing',origin:'baseline'},
        {post_id:'a',version:2,title:'Updated by old version',origin:'baseline'},
        {post_id:'c',version:1,title:'Other',origin:'agent'}]);
    expect(()=>db.exec("UPDATE blog_versions SET title='Changed'")).toThrow(/immutable/);
    db.close();
  });

  it('requires the version that was opened, rejects overlapping saves and restores the exact older input as a new draft',async()=>{
    const {post,save,read,history,sqlite}=await open();
    expect(post.version).toBe(1);
    expect((await save(sample)).status).toBe(409);
    const race=await Promise.all(['New version','Simultaneous save'].map(title=>save({...post,title,brief:{},research:{},stage:'idea'})));
    expect(race.map(r=>r.status).sort()).toEqual([200,409]);
    const winner=await read();
    expect(winner.version).toBe(2);
    expect((await save({...post,restoreVersion:1})).status).toBe(409);
    expect((await save({...winner,restoreVersion:2})).status).toBe(409);
    expect((await save({...winner,restoreVersion:1,title:'Injected text',stage:'published'})).status).toBe(200);
    const restored=await read();
    expect(restored).toMatchObject({...post,updatedAt:restored.updatedAt,version:3,stage:'draft'});
    expect(await read('?version=1')).toEqual(post);
    expect(await read('?version=2')).toEqual(winner);
    expect((await history()).versions).toMatchObject([
      {version:3,origin:'restored',restoredFrom:1,stage:'draft'},
      {version:2,origin:'user',stage:'idea'}, {version:1,stage:'review'},
    ]);
    const log=sqlite.prepare("SELECT action FROM audit_events WHERE target_id=? ORDER BY rowid").all(post.id);
    expect(log.map(r=>r.action)).toEqual(['blog.post.create','blog.post.update','blog.post.restore']);
    expect(()=>sqlite.prepare(`UPDATE blog_posts SET draft_version=4,restored_version=1,title='Wrong' WHERE id=?`).run(post.id)).toThrow(/Stale article/);
  });

  it('paginates revision metadata without bodies and only returns saved records from the selected website',async()=>{
    const {post,history,path,save,api}=await open();
    for(let v=1;v<=21;v++) expect((await save({...post,version:v,title:'Example '+v})).status).toBe(200);
    const latest=await history();
    expect(latest.before).toBe(3);
    expect(latest.versions).toHaveLength(20);
    expect(JSON.stringify(latest)).not.toMatch(/Keep notes private|Read this first|example\.org|user-webxni-admin/);
    const earlier=await history('&before='+latest.before);
    expect(earlier.versions.map(v=>v.version)).toEqual([2,1]);
    expect(earlier.before).toBeNull();
    for(const query of ['?version=-1','?version=2.5','?history=1&before=NaN'])expect((await api(path+query)).status).toBe(400);
    expect((await api(path+'?version=23')).status).toBe(404);
    expect((await api(path.replace('daniels','demo-alpha')+'?version=2')).status).toBe(404);
  });

  it('separates reviewers, site editors, users of another site and paused operations',async()=>{
    const {api,sqlite}=mockSite();
    const websiteId='demo-alpha-main', basePath='businesses/demo-alpha/';
    const add=async(role:string,site=websiteId)=>{
      const response=await api(basePath+'settings/members',admin,{name:'Example '+role,email:role+site+'@example.test',role,websiteId:site});
      return (await response.json<{member:{userId:string}}>()).member.userId;
    };
    const reviewer=await add('reviewer'),editor=await add('editor'),other=await add('editor','demo-alpha-secondary');
    const response=await api(basePath+'blog/posts',editor,{...sample,websiteId});
    const {post}=await response.json<{post:BlogDraft}>();
    const path=basePath+'blog/posts/'+post.id;
    expect((await api(path,editor,{...post,stage:'draft'})).status).toBe(200);
    for(const query of ['','?history=1','?version=1']) {
      expect((await api(path+query,reviewer)).status).toBe(200);
      expect((await api(path+query,other)).status).toBe(404);
    }
    expect((await api(basePath+'blog/posts?topics='+websiteId,other)).status).toBe(404);
    const restore={websiteId,version:2,restoreVersion:1};
    expect((await api(path,reviewer,restore)).status).toBe(403);
    expect((await api(path,other,restore)).status).toBe(404);
    expect((await api(path,admin,{...restore,websiteId:'demo-alpha-secondary'})).status).toBe(404);
    sqlite.exec(`INSERT INTO site_operations(website_id,state,updated_by) VALUES('demo-alpha-main','paused','user-webxni-admin')
      ON CONFLICT(website_id) DO UPDATE SET state='paused'`);
    expect((await api(path,editor,restore)).status).toBe(409);
    expect((await api(path,editor)).status).toBe(200);
    expect(sqlite.prepare('SELECT max(version) v FROM blog_versions WHERE post_id=?').get(post.id)?.v).toBe(2);
  });

  it('rejects malformed data, credential URLs and direct publication',async()=>{
    const {post,save}=await open();
    for(const input of [{title:42},{stage:'published'},{brief:{intent:[]}}, {content:{body:[1]}},
      ...['file:///tmp/no','javascript:alert(0)','https://owner:secret@example.test/','https://example.org/\ta',
      'https://example.org:3000/','https://example.org/'+'x'.repeat(1001)].map(url=>({research:{sources:[{url}]}}))]){
      const response=await save({...post,...input});
      expect(response.status).toBe(400);
      expect(await response.text()).not.toContain('secret');
    }
    expect(researchUrl('http://example.org/')).toBe(true);
    expect(researchUrl('http://example.org/',true)).toBe(false);
  });

  it('prepares the same plain text shown in the reading view without fetching or executing markup',async()=>{
    const {post,api}=await open();
    const sections=articleSections(post.content.body);
    expect(sections.map(s=>s.body)).toEqual(['Read this first.','• Dates on files\n\n• Your location']);
    expect(articleSections('2 * 4 = 8.\n\nUse a **label**.\n<script>bad()</script>')[0].body).toBe('2 * 4 = 8.\n\nUse a label.\n<script>bad()</script>');
    const action={action:'article',postId:post.id};
    expect((await api(base,admin,{...action,version:2})).status).toBe(409);
    const prepared=await api(base,admin,{...action,version:1});
    expect(prepared.status).toBe(201);
    const data=await prepared.json<EditorState>();
    expect(data.page.sections).toEqual(sections);
    expect(data.html).toContain('• Dates on files');
    expect(data.html).not.toContain('Keep notes private');
    expect(data.revision?.articleVersion).toBe(1);
  });
});


async function accepted() {
  const app=await open();
  const {api,post,sqlite}=app;
  const state=await (await api(base,admin,{action:'article',postId:post.id,version:1})).json<EditorState>();
  const doc=state.doc.id, first=state.revision!;
  const manual=await (await api(base,admin,{action:'save',doc,parent:first.id,page:{...state.page,headline:'A later headline'},summary:'Updated headline'})).json<EditorState>();
  expect(manual.revision?.articleVersion).toBe(1);
  const {id:revision,hash}=manual.revision!;
  for (const decision of ['review','accepted']) {
    const response=await api(base,admin,{action:'decision',doc,revision,hash,decision});
    expect(response.status).toBe(200);
  }
  sqlite.prepare(`INSERT INTO site_releases(id,website_id,document_id,revision_id,content_hash,kind,state,path,domain,
    head_sha,artifact_digest,created_by) VALUES('test-release','daniels-main',?,?,?,'content','ready',?,'danielslockkey.com',
    'test-head','example-package','user-webxni-admin')`).run(doc,revision,hash,manual.page.path);
  sqlite.exec(`UPDATE site_releases SET state='approved',approved_by='user-webxni-admin',
    approved_sha=head_sha,approved_digest=artifact_digest WHERE id='test-release'`);
  return {...app,doc,revision,page:manual.page};
}

it('invalidates acceptance and exact build approval on a blog change even inside the same second',async()=>{
  const {sqlite,api,save,post,doc,revision,page}=await accepted();
  const response=await save({...post,content:{...post.content,body:'Different copy already.'}});
  expect(response.status).toBe(200);
  const release=sqlite.prepare("SELECT state FROM site_releases WHERE id='test-release'").get();
  expect(release?.state).toBe('invalidated');
  expect(sqlite.prepare('SELECT state FROM content_revisions WHERE id=?').get(revision)?.state).toBe('superseded');
  const obsolete=await api(base,admin,{action:'save',doc,parent:revision,page,summary:'Save from an open tab'});
  expect(obsolete.status).toBe(409);
  expect((await obsolete.json<{error:string}>()).error).toContain('current version from Blog');
  const latest=await api(base,admin,{action:'article',postId:post.id,version:2});
  expect(latest.status).toBe(201);
  expect(await latest.json()).toMatchObject({revision:{state:'draft',articleVersion:2},page:{sections:[{body:'Different copy already.'}]}});
});

it('locks the source while publishing and releases the lock when publication fails',async()=>{
  const {sqlite,save,post}=await accepted();
  sqlite.exec("UPDATE site_releases SET state='merging' WHERE id='test-release'");
  expect((await save(post)).status).toBe(409);
  expect(sqlite.prepare('SELECT draft_version FROM blog_posts WHERE id=?').get(post.id)?.draft_version).toBe(1);
  sqlite.exec("UPDATE site_releases SET state='failed' WHERE id='test-release'");
  expect((await save(post)).status).toBe(200);
});

it('updates the article stage only on a confirmed matching publication and retains the reviewed draft',async()=>{
  const {sqlite,post,save}=await accepted();
  sqlite.exec(`UPDATE site_releases SET state='merging' WHERE id='test-release';
    UPDATE site_releases SET state='deploying' WHERE id='test-release';`);
  expect((await save(post)).status).toBe(409);
  sqlite.exec("UPDATE site_releases SET state='live' WHERE id='test-release'");
  expect(sqlite.prepare('SELECT stage FROM blog_posts WHERE id=?').get(post.id)?.stage).toBe('published');
  expect(sqlite.prepare('SELECT stage FROM blog_versions WHERE post_id=?').get(post.id)?.stage).toBe('review');
  expect((await save(post)).status).toBe(404);
});

it('ranks exact addresses ahead of shared terms and excludes generic words from topic hints',()=>{
  const page={postIds:[],repeatedText:false};
  const index={domain:'example.org',scanDate:null,wordpressDate:null,pages:[
    {...page,path:'/generic/',title:'How to tell when the time is right'},
    {...page,path:'/service/',title:'Home service in San José'},
    {...page,path:'/blog/guide/',title:'Another subject'},
    {...page,path:'/local/',title:'San Jose signage guide'},
  ]};
  const results=relatedPages(index,'How to find the right signage','San Jose','guide');
  expect(results.map(p=>p.path)).toEqual(['/blog/guide/','/local/','/service/']);
  expect(results[0].samePath).toBe(true);
  expect(results[2].shared).toEqual(['san','jose']);
  expect(relatedPages(index,'How to find the right signage','','')).toEqual([]);
});
