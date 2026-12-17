import {it,expect,beforeAll,afterAll} from 'vitest';
import {generateKeyPairSync} from 'node:crypto';
import {strToU8,zipSync} from 'fflate';
import {saveCredential,nonce} from '../src/worker/vault';
import {digest} from '../src/worker/policy';
import {renderer} from '../src/worker/documents';
import {generate} from './release-sample';
import {mockSite,base,html} from './sample-site';
import {buildContract,encoded} from '../src/worker/github-release';
import {archiveFromGitHub,unpack} from '../src/worker/build-package';
import type {EditorState,Proposed} from '../src/shared/documents';
import type {ReleaseList,BuildView} from '../src/shared/releases';

const endpoint=base.replace(/editor$/,'release');
const host='danielslockkey.com';
const repo='marvinesu/daniellock-key';
const project='daniels-lock-key-preview';
const original='a'.repeat(40),head='b'.repeat(40),tree='c'.repeat(40),merged='d'.repeat(40);
const hashes={...buildContract};
const files=Object.fromEntries(Object.keys(hashes).map(path=>[path,'fictitious reviewed build file '+path]));
beforeAll(async()=>{
  for(const name of Object.keys(hashes) as (keyof typeof hashes)[])buildContract[name]=await digest(files[name]);
});
afterAll(()=>{Object.assign(buildContract,hashes);});
const pair=generateKeyPairSync('rsa',{modulusLength:2048});
const pem=pair.privateKey.export({format:'pem',type:'pkcs8'}).toString();
async function scenario(){
  const app=mockSite();
  const {sqlite,db,env,api}=app;
  sqlite.prepare(`INSERT INTO site_inventory(website_id,platform,domain_verified_at,repository_verified_at,deployment_verified_at,verified_sha)
    VALUES('daniels-main','repository',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,?)`).run(original);
  env.VAULT_KEY=nonce();
  await (await saveCredential(env,'@studio','github','user-webxni-admin',{id:'101',slug:'qa',pem})).run();
  const post=(body:unknown,user?:string)=>api(endpoint,user,body);
  const history=async()=>(await api(endpoint)).json<ReleaseList>();
  const source=await (await api(base,undefined,{action:'inspect'})).json<Proposed>();
  const originalPage=await(await api(base,undefined,{action:'import',sourceHash:source.sourceHash})).json<EditorState>();
  const doc=originalPage.doc.id;
  const page={...originalPage.page,headline:'Fictitious release'};
  const draft=await(await api(base,undefined,{action:'save',doc,page,parent:null,summary:'Fictitious test'})).json<EditorState>();
  const input={doc,hash:draft.revision!.hash,revision:draft.revision!.id};
  const create={action:'prepare',...input,confirmDomain:host,shareFiles:true};
  const decide=async()=>{
    for(const decision of ['review','accepted'])expect((await api(base,undefined,{...input,action:'decision',decision})).status).toBe(200);
  };
  const current={pullHead:head,base:original,branch:'',checked:true,publicCommit:original,changedWorkflow:false,
    selected:true,mergeRequests:0,expired:false,changedArtifact:false,prMerged:false,zipRedirectAuth:false,unexpected:'',stage:'',loseResponse:false};
  const receipt=await generate({page,doc,revision:input.revision,head,host,html,templateHash:source.sourceHash,renderer});
  const store=new Map<string,Uint8Array>();
  env.MEDIA={
    put:async(key:string,data:Uint8Array)=>{store.set(key,data);},
    get:async(key:string,opts?:{range?:{offset:number;length:number}})=>{
      const data=store.get(key);
      if(!data)return null;
      const range=opts?.range;
      return {arrayBuffer:async()=>(range?data.slice(range.offset,range.offset+range.length):data).buffer};
    }
  } as unknown as R2Bucket;
  const site=env.SITE_FETCH!;
  env.SITE_FETCH=async (input,options)=>{
    const path=new URL(String(input)).pathname;
    if(path==='/studio-build.json')return Response.json({...receipt.marker,commit:current.publicCommit,
      pages:current.publicCommit===original?{}:receipt.marker.pages});
    if(path==='/'&&current.publicCommit===merged)return new Response(receipt.html,{headers:{'content-type':'text/html'}});
    return site(input,options);
  };
  env.PROVIDER_FETCH=async (raw,options)=>{
    const u=new URL(String(raw));
    const auth=new Headers(options?.headers).get('authorization');
    if(u.hostname==='qa.blob.core.windows.net'){
      current.zipRedirectAuth=!!auth;
      return new Response(receipt.archive as BodyInit);
    }
    if(u.hostname!=='api.github.com'||!auth)throw Error('Unexpected origin');
    if(u.pathname==='/repos/'+repo+'/installation')return Response.json({id:55,repository_selection:current.selected?'selected':'all',
      account:{login:'marvinesu'},app_id:101,suspended_at:null});
    if(u.pathname==='/app/installations/55/access_tokens'){
      const data=JSON.parse(String(options?.body));
      if(data.repositories.length!==1||data.repositories[0]!=='daniellock-key')throw Error('Extra grant');
      return Response.json({token:'only-one-selected-repo'});
    }
    if(auth!=='Bearer only-one-selected-repo')throw Error('Unexpected token');
    if(u.pathname==='/installation/repositories')return Response.json({repositories:[{full_name:repo}]});
    const path=u.pathname.slice(('/repos/'+repo).length);
    const body=options?.body&&JSON.parse(String(options.body));
    const json=(value:unknown)=>Response.json(value);
    const gh={full_name:repo};
    const pr=()=>({state:current.prMerged?'closed':'open',number:7,merged:current.prMerged,draft:false,mergeable_state:'clean',
      base:{sha:current.base,ref:'main',repo:gh},head:{sha:current.pullHead,ref:current.branch,repo:gh},merge_commit_sha:current.prMerged?merged:null});
    if(!path)return json({...gh,default_branch:'main',archived:false});
    if(path==='/git/ref/heads/main')return json({ref:'refs/heads/main',object:{sha:current.base}});
    if(path.startsWith('/git/commits/')){const id=path.split('/').pop();return json({sha:id,tree:{sha:id===original?'e'.repeat(40):tree},parents:[{sha:original}]});}
    if(path.startsWith('/contents/')){
      const name=path.slice('/contents/'.length);
      const text=name==='webxni.site.json'?JSON.stringify({version:1,businessId:'daniels',websiteId:'daniels-main',
        canonicalDomain:host,adapter:'astro-structured',repository:{fullName:repo,productionBranch:'main'},cloudflare:{type:'workers',project}}):
        current.changedWorkflow&&name.includes('.github')?'unexpected':files[name];
      return json({content:encoded(strToU8(text)),type:'file',path:name,encoding:'base64',size:text.length});
    }
    if(path==='/git/trees'){
      if(body.tree.length!==1||body.base_tree!=='e'.repeat(40)||body.tree[0].path!=='studio/pages/'+await digest('/')+'.json')throw Error('Unexpected diff');
      current.stage=body.tree[0].content;
      return json({sha:tree});
    }
    if(path==='/git/commits')return json({sha:head,parents:[{sha:body.parents[0]}],tree:{sha:body.tree}});
    if(path==='/git/refs'){current.branch=body.ref.slice('refs/heads/'.length);return json({ref:body.ref});}
    if(path==='/pulls'||path==='/pulls/7')return json(pr());
    if(path==='/actions/workflows/studio.yml/runs')return json({workflow_runs:[{id:31,head_sha:head,head_branch:current.branch,
      path:'.github/workflows/studio.yml',status:'completed',conclusion:'success',event:'pull_request',check_suite_id:51,pull_requests:[{number:7}]}]});
    if(path==='/commits/'+head+'/check-runs')return json({total_count:2,check_runs:[
      {name:'Test and build the reviewed commit',head_sha:head,status:'completed',app:{slug:'github-actions'},check_suite:{id:51},conclusion:'success'},
      {name:'Workers Builds: '+project,head_sha:head,status:'completed',app:{slug:'cloudflare-workers-and-pages'},check_suite:{id:52},conclusion:current.checked?'success':'failure'}]});
    if(path==='/commits/'+head+'/status')return json({total_count:0,statuses:[]});
    if(path==='/actions/runs/31/artifacts')return json({artifacts:[{id:98,digest:'sha256:'+(current.changedArtifact?'0'.repeat(64):receipt.hash),
      name:'studio-build-'+head,workflow_run:{id:31,head_sha:head},expired:current.expired,size_in_bytes:receipt.archive.length}]});
    if(path==='/actions/artifacts/98/zip')return new Response(null,{status:302,headers:{location:'https://qa.blob.core.windows.net/sample'}});
    if(path==='/pulls/7/merge'){
      if(body.sha!==head||options?.method!=='PUT')throw Error('Missing SHA');
      current.mergeRequests++;current.base=merged;current.prMerged=true;
      if(current.loseResponse)throw Error('Network lost');
      return json({merged:true,sha:merged});
    }
    current.unexpected=path;return new Response('',{status:404});
  };
  async function open(){
    await decide();
    const r=await post(create);
    expect(r.status,r.ok?'':await r.text()).toBe(201);
    const {id}=await r.json<{id:string}>();
    const refresh={action:'refresh',release:id};
    const a=await post(refresh);
    expect(a.status,a.ok?'':await a.text()).toBe(200);
    const view=await(await post({action:'preview',release:id})).json<BuildView>();
    const args={release:id,sha:head,digest:receipt.hash,confirmDomain:host};
    return {id,view,refresh,approve:{action:'approve',...args,proof:view.proof},publish:{action:'publish',...args,publishNow:true}};
  }
  return {...app,current,open,post,history,create,input,receipt,decide,store,page};
}

it('requires a current acceptance, explicit file consent, selected installation, verified manifest and trusted build code',async()=>{
  const {current,create,decide,post}=await scenario();
  expect((await post(create)).status).toBe(409);
  await decide();
  expect((await post({...create,shareFiles:false})).status).toBe(400);
  expect((await post({...create,confirmDomain:'different.com'})).status).toBe(409);
  current.selected=false;expect((await post(create)).status).toBe(403);
  current.selected=true;current.changedWorkflow=true;
  expect((await post(create)).status).toBe(409);
  expect(current.stage).toBe('');
});
it('pins the tree, archive and approval, locks the revision during publication, verifies public HTML and records a baseline',async()=>{
  const {current,post,open,history,api,sqlite,input,page}=await scenario();
  const {id,view,approve,publish}=await open();
  const entry=(await history()).entries[0];
  expect(entry).toMatchObject({state:'ready',pr:7,head,base:original,revision:input.revision});
  expect(JSON.parse(current.stage)).toMatchObject({revisionId:input.revision,page:{headline:'Fictitious release'}});
  expect(current.zipRedirectAuth).toBe(false);
  expect(view.html).toContain('Fictitious release');expect(view.html).not.toContain('<script');
  expect(view.html).toContain('/studio/build/'+id+'/theme.css');
  expect((await api(endpoint.replace(/release$/,'build/'+id+'/theme.css'))).status).toBe(200);
  expect((await api(endpoint.replace(/release$/,'build/'+id+'/example.js'))).status).toBe(404);
  expect((await post({...approve,proof:nonce()})).status).toBe(409);
  expect((await post(publish)).status).toBe(409);
  expect((await post(approve)).status).toBe(200);
  expect((await post({...publish,sha:original})).status).toBe(409);
  const sent=await post(publish);
  expect(sent.status,sent.ok?'':await sent.text()).toBe(200);
  expect((await post(publish)).status).toBe(409);
  expect(current.mergeRequests).toBe(1);
  expect((await api(base,undefined,{action:'save',doc:input.doc,parent:input.revision,page,summary:'Concurrent edit'})).status).toBe(409);
  expect((await post({action:'verify',release:id})).status).toBe(409);
  expect((await history()).entries[0].state).toBe('deploying');
  current.publicCommit=merged;
  expect((await post({action:'verify',release:id})).status).toBe(200);
  expect((await history()).entries[0]).toMatchObject({state:'live',merge:merged});
  expect(sqlite.prepare('SELECT live_revision FROM site_documents WHERE id=?').get(input.doc)?.live_revision).toBe(input.revision);
  expect(sqlite.prepare('SELECT * FROM measurement_baselines WHERE revision_id=?').get(input.revision)).toBeTruthy();
  expect(sqlite.prepare("SELECT state FROM content_revisions WHERE id=?").get(input.revision)?.state).toBe('published');
  expect((await api(base,undefined,{action:'restore',doc:input.doc,parent:input.revision,revision:null})).status).toBe(201);
  expect(current.unexpected).toBe('');
});
it.each(['base','head','failed check','replaced build','revision','pause'])('invalidates approval after a changed %s',async reason=>{
  const {current,history,post,open,api,input,page}=await scenario();
  const {approve,publish}=await open();
  expect((await post(approve)).status).toBe(200);
  if(reason==='base')current.base='9'.repeat(40);
  if(reason==='head')current.pullHead='8'.repeat(40);
  if(reason==='failed check')current.checked=false;
  if(reason==='replaced build')current.changedArtifact=true;
  if(reason==='revision')expect((await api(base,undefined,{action:'save',doc:input.doc,parent:input.revision,page,summary:'Newer draft'})).status).toBe(201);
  if(reason==='pause'){
    const route=base.replace(/editor$/,'operations');
    for(const action of ['pause','resume'])expect((await api(route,undefined,{action,confirmDomain:host})).status).toBe(200);
  }
  expect((await post(publish)).status).toBe(409);
  expect(current.mergeRequests).toBe(0);
  expect((await history()).entries[0].state).toBe('invalidated');
});
it('reconciles a lost merge response without repeating a merge',async()=>{
  const {current,history,post,open}=await scenario();
  const {id,approve,publish}=await open();
  await post(approve);
  current.loseResponse=true;
  expect((await post(publish)).status).toBe(502);
  expect((await history()).entries[0].state).toBe('merging');
  expect((await post(publish)).status).toBe(409);
  current.publicCommit=merged;
  expect((await post({action:'verify',release:id})).status).toBe(200);
  expect(current.mergeRequests).toBe(1);
});
it('rejects unsafe archive redirects, foreign markers, invalid digests and traversal paths',async()=>{
  const {receipt,env}=await scenario();
  const expected={site:'daniels-main',domain:host,path:'/',head,digest:receipt.hash};
  await expect(unpack(receipt.archive,{...expected,domain:'elsewhere.com'})).rejects.toMatchObject({status:409});
  await expect(unpack(receipt.archive,{...expected,digest:'0'.repeat(64)})).rejects.toMatchObject({status:409});
  const archive=zipSync({'../index.html':strToU8(html)});
  await expect(unpack(archive,{...expected,digest:await digest(archive)})).rejects.toMatchObject({status:422});
  let calls=0;
  env.PROVIDER_FETCH=async()=>{calls++;return new Response('',{status:302,headers:{location:'https://elsewhere.com/zip'}});};
  await expect(archiveFromGitHub({env} as Parameters<typeof archiveFromGitHub>[0],'https://api.github.com/test',{},1024)).rejects.toMatchObject({status:403});
  expect(calls).toBe(1);
});
