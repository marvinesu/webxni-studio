import assert from'node:assert/strict';
import {spawnSync}from'node:child_process';
import {randomBytes}from'node:crypto';
import {database} from'../database.ts';
export const host='wp-qa.example.org';
const php=`$in=json_decode(stream_get_contents(STDIN),true);
$context=stream_context_create(["http"=>["method"=>$in['method'],"follow_location"=>0,"ignore_errors"=>true,
"header"=>array_merge(["Host: wp-qa.example.org"],$in['headers']),"content"=>base64_decode($in['body']),"timeout"=>12]]);
$body=file_get_contents("http://127.0.0.1".$in['path'],false,$context);
echo json_encode([$http_response_header,base64_encode($body)]);`;
export async function fixture(input,options={}){
 const u=new URL(String(input));assert.equal(u.origin,'https://'+host);
 const headers=Array.from(new Headers(options.headers)).map(([k,v])=>k+': '+v);
 const row={method:options.method||'GET',path:u.pathname+u.search,headers,body:Buffer.from(options.body||'').toString('base64')};
 const r=spawnSync('docker',['exec','-i',process.env.WX_QA_SITE,'php','-r',php],{input:JSON.stringify(row),encoding:'utf8',timeout:20000,maxBuffer:8e6});
 if(r.status!==0)throw Error('Local server unavailable.');
 const [raw,encoded]=JSON.parse(r.stdout);
 const status=Number(raw.shift().split(' ')[1]);const incoming=new Headers();
 for(const line of raw){const n=line.indexOf(':');incoming.append(line.slice(0,n),line.slice(n+1).trim());}
 const result=new Response(Buffer.from(encoded,'base64'),{headers:incoming,status});
 console.log(row.method,u.pathname,status);
 if(status>=400&&u.pathname.startsWith('/wp-json'))console.log((await result.clone().json().catch(()=>null))?.code);
 return result;
}
export const base='businesses/daniels/websites/wp-qa/studio/';
const password=process.env.WX_QA_APP_PASSWORD;
export async function site(){
 const {api,env,sqlite}=database();
 env.VAULT_KEY=randomBytes(32).toString('base64url');
 env.PROVIDER_FETCH=fixture;env.SITE_FETCH=fixture;
 sqlite.exec(`INSERT INTO websites(id,business_id,name,canonical_domain,repository_full_name,adapter,status)
  VALUES('wp-qa','daniels','WordPress QA','wp-qa.example.org','','custom','active');
  INSERT INTO site_permissions(website_id,authorized_host,authorized_by) VALUES('wp-qa','wp-qa.example.org','user-webxni-admin');
  INSERT INTO site_inventory(website_id,platform) VALUES('wp-qa','wordpress');`);
 const request=async(path,body)=>{
  const r=await api(base+path,undefined,body);
  const value=await r.json();
  if(!r.ok)throw Error(path+' '+body?.action+' '+r.status+' '+value.error);
  return value;
 };
 await request('connections',{action:'wordpress',username:'studio-qa',host,password});
 return {api,env,sqlite,request};
}
