// A closed network with a fresh, disposable WP installation is required.
// The only published page here is a synthetic fixture created by WP CLI.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {site,fixture,base,host} from './transport.mjs';

const wp=(...args)=>execFileSync('docker',['exec','-u','33:33',process.env.WX_QA_TOOLS,'wp',...args],{encoding:'utf8'}).trim();
const data=readFileSync('tests/wordpress/builder-fixture.php','utf8').replace(/^<\?php/,'');
const f=JSON.parse(wp('eval',data,'--user=qa-owner'));
assert.equal(wp('option','get','home'),'https://'+host);
assert.equal(wp('option','get','elementor_allow_tracking'),'no');
const {api,request,sqlite}=await site();
const catalog=await request('wordpress?type=pages&page=1');
const original=catalog.items.find(item=>item.id===f.page);
assert.equal(original?.builder,true);
assert.equal(original.status,'publish');
const inspect={action:'inspect',wp:{postId:f.page,type:'pages'}};
assert.equal((await api(base+'editor',undefined,inspect)).status,409);
const getPage=async()=>(await request('elementor?page='+f.page)).source;
const source=await getPage();
assert.equal(source.version,f.version);
assert.equal(source.link,'https://'+host+f.path);
assert.deepEqual(source.widgets.map(v=>v.kind),['heading','paragraph','button','image','button']);
const {library,thumbnails}=await request('elementor?library=1');
assert.ok(thumbnails[f.second]?.startsWith('data:image/png;base64,'));
const photo=library.items.find(item=>item.image.id===f.second);
assert.ok(photo?.thumbnail.startsWith(source.origin+'/wp-content/uploads/'));
assert.equal(photo.image.id,f.second);
assert.deepEqual((await request('elementor?image='+f.second)).image,photo.image);
const edits=source.widgets.map(w=>w.kind==='image'?{...w,image:photo.image}:
  w.kind==='heading'?{...w,tag:'h1',text:'Proposed heading'}:w.kind==='paragraph'?{...w,text:'Updated paragraph.'}:
  w.id==='321a32c'?{...w,href:'tel:+12065550170'}:{...w,text:'View photos',href:'/gallery/'});
const post=body=>request('elementor',body);
const rejected=async(body,status=409)=>assert.equal((await api(base+'elementor',undefined,body)).status,status);
const propose=async()=>{
  const {review}=await post({action:'propose',source:source.digest,page:f.page,edits,reason:'Clarify the heading and show the new project.'});
  assert.equal(review.state,'review');
  assert.deepEqual(review.plan.changes.map(x=>x.after),edits);
  assert.deepEqual((await request('elementor')).reviews[0],review);
  return {id:review.id,digest:review.digest};
};
const draftCount=()=>Number(wp('post','list','--post_type=page','--post_status=draft','--format=count'));
const live=async()=>{
  const r=await fixture(source.link);
  assert.equal(r.status,200);
  const html=await r.text();
  for(const t of ['Existing service','Original introduction.','Our work','/projects/','tel:+12065550142','first-','rich text'])assert(html.includes(t),'original missing '+t);
  for(const t of ['Proposed heading','Updated paragraph.','tel:+12065550170'])assert(!html.includes(t),'unexpected public edit '+t);
  assert.equal(wp('post','get',String(f.page),'--field=post_status'),'publish');
  const hash=wp('eval',`echo hash('sha256',get_post_meta(${f.page},'_elementor_data',true));`);
  assert.equal(hash,f.dataHash);
};
const before=draftCount();
await live();
const cancelled=await propose();
assert.equal((await post({...cancelled,action:'dismiss'})).review.state,'dismissed');
const create={action:'create',confirm:'separate-unpublished-draft'};
await rejected({...cancelled,...create});
const ref=await propose();
await rejected({...ref,...create,digest:'e'.repeat(64)});
assert.equal(draftCount(),before);
const {review}=await post({...ref,...create});
assert.equal(review.state,'draft');
const draft=String(review.draftId);
assert.notEqual(review.draftId,f.page);
assert.equal(review.preview,source.origin+'/?page_id='+draft+'&preview=true');
assert.equal(wp('post','get',draft,'--field=post_status'),'draft');
assert.equal(wp('post','meta','get',draft,'_webxni_source_page'),String(f.page));
assert.equal((await post({...ref,action:'verify'})).review.state,'draft');
await rejected({...ref,...create});
const path=source.origin+'/wp-json/webxni-drafts/v1/pages/'+f.page;
const headers={'authorization':'Basic '+Buffer.from('studio-qa:'+process.env.WX_QA_APP_PASSWORD).toString('base64'),'x-webxni-builder':'1','content-type':'application/json'};
assert.equal((await fixture(path)).status,403);
assert.equal((await fixture(path,{headers:{'authorization':headers.authorization}})).status,403);
const submit=(id,edits)=>fixture(path+'/drafts/'+id,{method:'POST',headers,body:JSON.stringify({source:source.digest,edits})});
const replay=await submit(ref.id,edits);
assert.equal(replay.status,200);
assert.equal((await replay.json()).draft,review.draftId);
assert.equal((await submit(ref.id,edits.slice(0,1))).status,409);
for(const invalid of [{...edits[0],text:'[template]'},{...edits[0],text:'<b>test</b>'},{...edits[2],href:'https://outside.example/'},
  {...edits[3],image:{...photo.image,url:source.origin+'/wp-content/uploads/wrong.png'}},{...edits[4],href:'tel:555'}]){
  assert.equal((await submit(randomUUID(),[invalid])).status,422);
}
assert.equal(draftCount(),before+1);
assert.deepEqual(await getPage(),source);
await live();
const native=wp('eval',`echo \\Elementor\\Plugin::instance()->frontend->get_builder_content_for_display(${draft},true);`,'--user=studio-qa');
for(const t of ['<h1','Proposed heading','Updated paragraph.','<strong>rich text</strong>','View photos','/gallery/','tel:+12065550170','second-'])assert(native.includes(t),'native copy missing '+t);
assert(!native.includes('Existing service'));
const preview=await fixture(review.preview);
assert(!(await preview.text()).includes('Proposed heading'),'A draft must remain private');
assert.equal((await api(base+'editor',undefined,{...inspect,wp:{...inspect.wp,postId:review.draftId}})).status,409);
const conflict=await propose();
wp('post','update',draft,'--post_title=Independent native edit','--user=studio-qa');
await rejected({...ref,action:'verify'});
const stale=(await request('elementor')).reviews.find(v=>v.id===ref.id);
assert.equal(stale.state,'changed');
assert.equal(stale.preview,null);
assert.deepEqual(await getPage(),source);
wp('post','update',String(f.page),'--post_title=Independent source edit','--user=qa-owner');
await rejected({...conflict,...create});
assert.equal(draftCount(),before+1);
assert.equal(sqlite.prepare('SELECT count(*) n FROM site_releases').get().n,0);
assert.equal(sqlite.prepare("SELECT count(*) n FROM audit_events WHERE action='builder.draft'").get().n,1);
wp('option','delete','webxni_builder_editor','--user=qa-owner');
assert.equal((await fixture(path,{headers})).status,403);
console.log('WORDPRESS_BUILDER_PASS',JSON.stringify({version:f.version,wordpress:wp('core','version'),source:f.dataHash,
  draftRender:createHash('sha256').update(native).digest('hex'),widgets:edits.length,extraDrafts:1,publicEdits:0,
  isolated:true,unauthorizedBlocked:true,sourcePreserved:true,changedSourceBlocked:true,staleCopyHidden:true,duplicateBlocked:true}));
