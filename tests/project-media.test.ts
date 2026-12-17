import {it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {strFromU8,unzipSync} from 'fflate';
import {mockSite,base} from './sample-site';
import type {EditorState,Proposed} from '../src/shared/documents';

const id=crypto.randomUUID();
const endpoint=base.replace('/editor','/media-details');
const original={description:'Previous description',project:'Phase 1'};
const edit={id,project:'Phase 2',description:'Completed demo entrance',previous:original};
function photoSite(){
  const site=mockSite();
  site.sqlite.exec(`INSERT INTO users(id,email,display_name) VALUES('editor','editor@example.invalid','Editor'),('rev','review@example.invalid','Reviewer');
    INSERT INTO site_memberships(id,user_id,business_id,website_id,role) VALUES('qa-1','editor','daniels','daniels-main','editor'),('qa-2','rev','daniels','daniels-main','reviewer');`);
  site.sqlite.prepare(`INSERT INTO media_assets(id,business_id,website_id,uploaded_by,r2_key,media_type,filename,mime_type,bytes,alt_text,metadata_json,content_sha256)
    VALUES(?,'daniels','daniels-main','editor','demo/path.png','image','entrance.png','image/png',120,?,?,?)`)
    .run(id,original.description,JSON.stringify({project:original.project,sourceUrl:'https://example.invalid/photo.png'}),'f'.repeat(64));
  return site;
}

it('limits file changes to a site editor and preserves provenance and the original bytes',async()=>{
  const {api,sqlite}=photoSite();
  expect((await api(endpoint,'rev',edit)).status).toBe(403);
  expect((await api(endpoint.replace('daniels/websites/daniels-main','gabis/websites/gabis-main'),undefined,edit)).status).toBe(404);
  expect((await api(endpoint,'editor',{...edit,description:' '})).status).toBe(400);
  expect((await api(endpoint,'editor',{...edit,sourceUrl:'https://example.invalid'})).status).toBe(400);
  expect((await api(endpoint,'editor',edit)).status).toBe(200);
  expect((await api(endpoint,'editor',{...edit,description:'Late concurrent update'})).status).toBe(409);
  const record=sqlite.prepare('SELECT * FROM media_assets WHERE id=?').get(id)!;
  expect(JSON.parse(String(record.metadata_json))).toEqual({project:edit.project,sourceUrl:'https://example.invalid/photo.png'});
  expect(record).toMatchObject({alt_text:edit.description,r2_key:'demo/path.png',content_sha256:'f'.repeat(64)});
  const events=sqlite.prepare("SELECT * FROM audit_events WHERE action='media.details'").all();
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({actor_id:'editor',target_id:id});
  expect(events[0].details_json).not.toContain('entrance');
  sqlite.prepare("UPDATE media_assets SET status='archived' WHERE id=?").run(id);
  expect((await api(endpoint,'editor',edit)).status).toBe(404);
});

it('keeps descriptions and preview text pinned to a saved revision after a library edit',async()=>{
  const {api}=photoSite();
  const call=(body?:unknown)=>api(base,'editor',body);
  const {sourceHash}=await (await call({action:'inspect'})).json<Proposed>();
  const {page,doc}=await (await call({action:'import',sourceHash})).json<EditorState>();
  page.sections.push({id:'gallery',type:'gallery',heading:'Project gallery',body:'',images:[{src:'asset:'+id,alt:original.description}]});
  const saved=await call({action:'save',page,doc:doc.id,parent:null,summary:'Review original description'});
  expect(saved.status).toBe(201);
  const version=await saved.json<EditorState>();
  expect((await api(endpoint,'editor',edit)).status).toBe(200);
  const after=await (await api(base+'?doc='+doc.id,'rev')).json<EditorState>();
  expect(after.revision?.hash).toBe(version.revision?.hash);
  expect(after.html).toContain(original.description);
  expect(after.html).not.toContain(edit.description);
  expect(after.page).toEqual(version.page);
});

const sum=(value:Uint8Array)=>createHash('sha256').update(value).digest('hex');
it('exports only an owner-selected accepted revision, verifies media and refuses stale or incorrect content',async()=>{
  const {api,env,sqlite}=photoSite();
  const bytes=new Uint8Array([137,80,78,71,13,10,26,10,51,53,50]);
  sqlite.prepare('UPDATE media_assets SET content_sha256=?, bytes=? WHERE id=?').run(sum(bytes),bytes.length,id);
  const call=(data:unknown)=>api(base,undefined,data);
  const {sourceHash}=await (await call({action:'inspect'})).json<Proposed>();
  const {page,doc}=await (await call({action:'import',sourceHash})).json<EditorState>();
  page.hero={src:'asset:'+id,alt:'Fictional project'};
  const save={action:'save',page,doc:doc.id,parent:null,summary:'Fictional project'};
  const draft=await (await call(save)).json<EditorState>();
  const accepted={doc:doc.id,revision:draft.revision!.id,hash:draft.revision!.hash};
  const download=(media:boolean,user?:string,hash=accepted.hash)=>api(base.replace('editor','review-package'),user,{...accepted,hash,media});
  expect((await download(false)).status).toBe(409);
  for(const decision of ['review','accepted'])expect((await call({action:'decision',...accepted,decision,feedback:'Keep this comment private.'})).status).toBe(200);
  for(const user of ['rev','editor'])expect((await download(true,user)).status).toBe(403);
  expect((await download(false,undefined,'a'.repeat(64))).status).toBe(409);
  const without=await download(false);
  expect(without.status).toBe(200);
  expect(without.headers.get('cache-control')).toContain('no-store');
  const binary=new Uint8Array(await without.arrayBuffer());
  expect(sum(binary)).toBe(without.headers.get('x-content-sha256'));
  const files=unzipSync(binary);
  expect(sum(files['review-input.json'])).toBe(accepted.hash);
  expect(JSON.parse(strFromU8(files['after.json']))).toEqual(draft.page);
  expect(JSON.parse(strFromU8(files['changes.json']))).toEqual(draft.changes);
  const manifest=JSON.parse(strFromU8(files['manifest.json']));
  expect(manifest).toMatchObject({publicationAuthorized:false,reviewHash:accepted.hash,media:[{id,path:null,sha256:sum(bytes)}]});
  expect(strFromU8(binary,true)).not.toMatch(/Keep this comment|demo\/path|review@example|<script>|Fictional project\.png/);
  expect((await download(true)).status).toBe(409);
  let corrupt=true;
  env.MEDIA={get:async(key:string)=>{
    expect(key).toBe('demo/path.png');
    return {size:bytes.length,arrayBuffer:async()=>corrupt?new ArrayBuffer(bytes.length):bytes.buffer};
  }} as unknown as R2Bucket;
  expect((await download(true)).status).toBe(409);
  corrupt=false;
  const included=unzipSync(new Uint8Array(await (await download(true)).arrayBuffer()));
  expect(included['assets/'+sum(bytes)+'.png']).toEqual(bytes);
  await call({...save,parent:accepted.revision,page:{...page,title:'New draft'}});
  expect((await download(false)).status).toBe(409);
  expect(sqlite.prepare("SELECT count(*) n FROM audit_events WHERE action='content.export'").get()?.n).toBe(2);
  expect(sqlite.prepare('SELECT count(*) n FROM site_releases').get()?.n).toBe(0);
});
