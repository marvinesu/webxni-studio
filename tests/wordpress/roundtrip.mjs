import {site,host,fixture}from'./transport.mjs';
import {policyProof} from './policy.mjs';
import assert from'node:assert/strict';
import {createHash}from'node:crypto';
import fs from'node:fs';
const {request,sqlite,env}=await site();
const editor=data=>request('editor',data);
const release=data=>request('release',data);
const sha=s=>createHash('sha256').update(s).digest('hex');
const selector={wp:{type:'pages',postId:2}};
const raw=async()=>await (await fixture('https://'+host+'/wp-json/wp/v2/pages/2?_fields=id,content,title,slug')).json();
const run=Date.now().toString(36);
const before=await raw(),original=sha(JSON.stringify(before));
const proposed=await editor({action:'inspect',...selector});
const imported=await editor({action:'import',...selector,sourceHash:proposed.sourceHash});
const proof={version:'7.2',scope:'Isolated WordPress installation with real REST, local database and test account',original,stages:[]};
async function publish(state,media=false){
 const record={doc:state.doc.id,revision:state.revision.id,hash:state.revision.hash};
 for(const decision of ['review','accepted'])await editor({...record,action:'decision',decision});
 const {id}=await release({...record,action:'wordpress',confirmDomain:host,shareFiles:true,publicMedia:media});
 const item=(await release()).entries.find(v=>v.id===id);
 console.log('stage',item.wordpress);
 assert(item.wordpress.canPublish);
 const snapshot=await release({action:'preview',release:id});assert(snapshot.proof&&snapshot.html&&!snapshot.html.includes('<script'));
 const confirm={release:id,sha:item.head,digest:item.digest,confirmDomain:host};
 if(item.wordpress.path!==item.path){
   await assert.rejects(()=>release({action:'approve',proof:snapshot.proof,...confirm}),/exact WordPress permalink/);
   confirm.confirmPath=item.wordpress.path;
 }
 await release({action:'approve',proof:snapshot.proof,...confirm});
 await release({action:'publish',publishNow:true,...confirm});
 const verified=await release({action:'verify',release:id});
 assert.equal(verified.release.state,'live');
 proof.stages.push({id,...record,draft:item.wordpress.draft,target:item.wordpress.target,live:verified.release.merge,path:item.wordpress.path,status:verified.release.state});
 console.log('Verified',item.wordpress.path,verified.release.merge.slice(0,16));
 return verified;
}
{
 const page=structuredClone(imported.page);
 page.sections[0].body='Fictional example for website editor testing. '+run;
 const state=await editor({action:'save',doc:imported.doc.id,parent:null,page,summary:'QA edit'});
 await publish(state);
 const edited=await raw();
 assert(edited.content.rendered.includes(run));assert.equal(before.slug,edited.slug);
 proof.edited=sha(JSON.stringify(edited));
 const revert=await editor({action:'restore',revision:null,doc:imported.doc.id,parent:state.revision.id});
 await publish(revert);
 proof.recovered=sha(JSON.stringify(await raw()));
 assert.equal(proof.recovered,original);
 console.log('Exact recovery confirmed.');
}
const create=await editor({action:'create',path:'/sample-'+run+'/',kind:'new',title:'Fictional page '+run});
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=','base64');
const id=crypto.randomUUID();
env.MEDIA={get:async()=>({arrayBuffer:async()=>image.buffer.slice(image.byteOffset,image.byteOffset+image.byteLength)})};
sqlite.prepare(`INSERT INTO media_assets(id,business_id,uploaded_by,r2_key,media_type,filename,mime_type,bytes,alt_text,website_id,content_sha256)
  VALUES(?,'daniels','user-webxni-admin','qa','image','image.png','image/png',?,'Sample color bars','wp-qa',?)`).run(id,image.length,sha(image));
create.page.sections.push({type:'image',id:'media',heading:'Our project',image:{src:'asset:'+id,alt:'Sample color bars'},body:'A test image.'});
const next=await editor({action:'save',doc:create.doc.id,parent:null,page:create.page,summary:'QA page with image'});
await publish(next,true);
const attachment=sqlite.prepare('SELECT source_url,attachment_id FROM wordpress_media').get();
const asset=await fixture(attachment.source_url);
proof.image={id:attachment.attachment_id,bytes:image.length,digest:sha(Buffer.from(await asset.arrayBuffer()))};
assert.equal(proof.image.digest,sha(image));
const article=await editor({action:'create',kind:'article',title:'Fictional article '+run,path:'/blog/post-'+run+'/',sources:['https://wp-qa.example.org/sample-page/']});
article.page.sections.push({type:'text',id:'article',heading:'Sample section',body:'Fictional copy for research review.'});
await publish(await editor({action:'save',doc:article.doc.id,parent:null,page:article.page,summary:'Fictional article with source'}));
assert.equal(proof.stages.at(-1).path,'/post-'+run+'/');
proof.connector=await policyProof(request,process.env.WX_QA_LINK);
fs.mkdirSync('artifacts',{recursive:true});
fs.writeFileSync('artifacts/wordpress-local.json',JSON.stringify(proof,null,2));
