import {it,expect} from 'vitest';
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
