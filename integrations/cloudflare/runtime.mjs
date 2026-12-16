// Optional wrapper for the customer's existing Worker. No calls to Studio on a
// visitor request. A dedicated D1 binding is the only runtime state dependency.
const enc=new TextEncoder();
const signature=async(secret,text)=>{
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(text))),v=>v.toString(16).padStart(2,'0')).join('');
};
function matches(a,b){
  if(typeof a!=='string'||a.length!==b.length)return false;
  let diff=0;
  for(let i=0;i<b.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
const digest=/^[0-9a-f]{64}$/;
const patterns={analytics:/^(?:G-[A-Z0-9]{4,20})?$/,ads:/^(?:AW-[0-9]{5,18})?$/,clarity:/^[a-z0-9]{5,24}$|^$/,meta:/^[0-9]{5,24}$|^$/};
function valid(p) {
  return p&&Object.keys(p).length===3&&typeof p.paused==='boolean'&&(p.pauseOn===null||
    (typeof p.pauseOn==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(p.pauseOn)&&Number.isFinite(Date.parse(p.pauseOn))&&
       new Date(p.pauseOn).toISOString().slice(0,10)===p.pauseOn))&&p.tags&&Object.keys(p.tags).length===4&&
    Object.entries(patterns).every(([k,pattern])=>typeof p.tags[k]==='string'&&pattern.test(p.tags[k]));
}
const off=()=>({paused:false,pauseOn:null,tags:{analytics:'',ads:'',clarity:'',meta:''}});
const read=async(db,host)=>{
  const row=await db.prepare('SELECT version,policy FROM webxni_runtime WHERE host=?').bind(host).first();
  if(!row)return {version:'initial',policy:off()};
  const policy=JSON.parse(row.policy);
  if(!valid(policy)||!digest.test(row.version))throw Error('Invalid settings');
  return {version:row.version,policy};
};
const error=(status=403)=>new Response('Unavailable',{status,headers:{'cache-control':'no-store'}});
async function endpoint(request,db,host,token){
  if(request.method!=='POST'||!request.headers.get('content-type')?.startsWith('application/json')||
    !/^[0-9a-f]{64}$/.test(request.headers.get('x-webxni-signature')||''))return error();
  const reader=request.body?.getReader();
  if(!reader)return error();
  let size=0,raw='';const decoder=new TextDecoder();
  for(;;){
    const {value,done}=await reader.read();if(done)break;
    size+=value.byteLength;
    if(size>4096){await reader.cancel();return error(413);}
    raw+=decoder.decode(value,{stream:true});
  }
  raw+=decoder.decode();
  if(!matches(request.headers.get('x-webxni-signature'),await signature(token,'wx-policy-in\n'+raw)))return error();
  const data=JSON.parse(raw);
  if(data.v!==1||data.site!==token.split('.')[1]||data.host!==host||!Number.isSafeInteger(data.time)||
    Math.abs(Date.now()/1000-data.time)>90||!/^[\w-]{24}$/.test(data.nonce)||!['apply','inspect'].includes(data.op))return error();
  if(data.op==='apply'){
    if(!valid(data.policy)||!digest.test(data.version)||data.version===data.base)return error();
    const payload=JSON.stringify(data.policy);
    const cmd=data.base==='initial'?
      db.prepare('INSERT OR IGNORE INTO webxni_runtime(version,policy,host) VALUES(?,?,?)').bind(data.version,payload,host):
      db.prepare('UPDATE webxni_runtime SET version=?,policy=? WHERE host=? AND version=?').bind(data.version,payload,host,data.base);
    const result=await cmd.run();
    if(result.meta.changes!==1)return error(409);
  }
  const state=await read(db,host);
  const payload=btoa(JSON.stringify({v:1,site:data.site,host,nonce:data.nonce,kind:'worker',...state}));
  return Response.json({payload,mac:await signature(token,'wx-policy-out\n'+payload)},{headers:{'cache-control':'private, no-store'}});
}
/**
 * Call first in your worker, passing the original handler as next. Pass the
 * first-party script from visitor-source.mjs included in the connector bundle.
 */
export async function handleWebsite(request,env,next,visitorScript) {
  const url=new URL(request.url),host=env.WEBXNI_HOST,token=env.WEBXNI_PAIRING;
  const control=url.pathname==='/.well-known/webxni-runtime';
  if(!host||!/^wx1\.[a-z0-9-]{1,128}\.[\w-]{43}$/.test(token)||!env.WEBXNI_STATE||
      url.protocol!=='https:'||url.host.replace(/^www\./,'')!==host.replace(/^www\./,''))return control?error(404):next();
  if(control){
    if(url.host!==host||url.search)return error();
    try{return await endpoint(request,env.WEBXNI_STATE,host,token);}catch{return error(503);}
  }
  if(url.pathname==='/.well-known/webxni-consent.js')return new Response(visitorScript,
    {headers:{'content-type':'text/javascript; charset=utf-8','cache-control':'no-cache','x-content-type-options':'nosniff'}});
  let state;
  // A loss of the optional settings store must never take a functioning site
  // offline or introduce tracking without a confirmed policy.
  try{state=await read(env.WEBXNI_STATE,host);}catch{return next();}
  const {policy,version}=state;
  if(policy.paused||(policy.pauseOn&&policy.pauseOn<=new Date().toISOString().slice(0,10))){
    return new Response(request.method==='HEAD'?null:'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Temporarily unavailable</title><main><h1>Temporarily unavailable</h1><p>Please try again later.</p></main></html>',{
      status:503,headers:{'retry-after':'3600','cache-control':'no-store','content-type':'text/html; charset=utf-8','x-webxni-policy':version}
    });
  }
  const original=await next();
  if(!original.ok||!/^text\/html\b/i.test(original.headers.get('content-type')||''))return original;
  const response=new Response(original.body,original);
  response.headers.set('x-webxni-policy',version);
  if(!Object.values(policy.tags).some(Boolean)||request.method!=='GET')return response;
  const config=btoa(JSON.stringify(policy.tags));
  const script='<script defer src="/.well-known/webxni-consent.js" data-wx-tags="'+config+'"></script>';
  for(const key of ['etag','content-length','content-md5','last-modified','digest'])response.headers.delete(key);
  response.headers.set('cache-control','private, no-cache');
  return new HTMLRewriter().on('head',{element(e){e.append(script,{html:true});}}).transform(response);
}
