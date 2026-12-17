// Node 24 client. No dependencies, token parameters in URLs, or external redirects.
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';

export function studioAgent(site,{preview=false,credentials=process.env}={}){
  if(!/^[a-z0-9-]{1,128}$/.test(site||''))throw Error('Provide --site with the registered website ID.');
  const origin=preview?'https://webxni-studio-preview.emarketwizdigit.workers.dev':'https://studio.webxni.com';
  const base=origin+'/api/v1/sites/'+site;
  const {WEBXNI_AGENT_KEY:token,CF_ACCESS_CLIENT_ID:client,CF_ACCESS_CLIENT_SECRET:secret}=credentials;
  if(!/^wxa_[\w-]{43}$/.test(token||'')||!client||!secret)throw Error('Supply the three gateway credentials through your secret manager.');
  async function request(path='',body,requestId){
    if(!/^(?:\/(?:audits|analytics|pages|recommendations|leads|media|jobs|drafts|lab)(?:\/[a-f0-9-]{36})?)?(?:\?[\w%=&.-]*)?$/.test(path))
      throw Error('Choose a supported gateway resource.');
    const response=await fetch(base+path,{
      method:body===undefined?'GET':'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(90000),
      headers:{'CF-Access-Client-Id':client,'CF-Access-Client-Secret':secret,Authorization:'Bearer '+token,
        Accept:'application/json',...(requestId?{'Idempotency-Key':requestId}:{}),
        ...(body===undefined||body instanceof FormData?{}:{'content-type':'application/json'})},
      body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)
    });
    const data=await response.json().catch(()=>null);
    if(!response.ok||!data)throw Error('Studio returned HTTP '+response.status+'. Check your Access grant, scopes and input.');
    return data;
  }
  const reviewUrl=({doc,revision,audit})=>{
    const query=new URLSearchParams({site});
    if(doc&&revision){query.set('doc',doc);query.set('revision',revision);}
    else if(audit){query.set('tab','insights');query.set('audit',audit);}
    return origin+'/?'+query.toString();
  };
  return {request,reviewUrl};
}

export async function reviewSite({site,path='/',preview=false,run,draft},credentials=process.env){
  if(!/^[a-zA-Z0-9_-]{8,54}$/.test(run||''))throw Error('Give this run a stable 8–54 character --run ID.');
  const {request,reviewUrl}=studioAgent(site,{preview,credentials});
  const info=await request('?path='+encodeURIComponent(path));
  if(info.id!==site||info.path!==path||!info.verified)throw Error('The website or page is unavailable.');
  const completed=job=>{
    if(job.state!=='completed'||!job.result)throw Error('Job '+job.id+' is '+job.state+'. Check its history before requesting more work.');
    return job.result;
  };
  const {auditId}=completed(await request('/audits',{path},run+'.audit'));
  const {audit}=await request('/audits/'+auditId);
  const evidence={site,path,auditId,review:reviewUrl({audit:auditId}),
    findings:audit.findings.map(({code,priority,source,title,field,value})=>({code,priority,source,title,draftAvailable:!!field&&!!value}))};
  if(!draft)return evidence;
  const item=audit.findings.find(v=>v.code===draft);
  if(!item?.field||!item.value)throw Error('Select a finding that offers a field and a replacement value.');
  const {pages}=await request('/pages');
  const doc=pages.find(p=>p.path===path);
  if(!doc)throw Error('Ask an editor to import this page first.');
  const current=await request('/pages/'+doc.id);
  if(current.page[item.field]!==audit.page[item.field])throw Error('The current field differs from the audit. Review it in Studio.');
  const saved=completed(await request('/recommendations',{auditId,code:item.code,doc:doc.id,parent:current.parent},run+'.draft'));
  if(!saved.revision||saved.doc!==doc.id||!saved.hash)throw Error('Check the run history for a saved draft.');
  return {...evidence,revision:saved.revision,reviewHash:saved.hash,draftReview:reviewUrl(saved)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const {values}=parseArgs({options:{site:{type:'string'},path:{type:'string',default:'/'},preview:{type:'boolean'},
    run:{type:'string'},draft:{type:'string'}}});
  try{console.log(JSON.stringify(await reviewSite(values),null,2));}
  catch(e){console.error(e.message);process.exitCode=1;}
}
