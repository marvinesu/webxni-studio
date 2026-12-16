import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {database} from './database';
import {nonce} from '../src/worker/vault';
import {base} from './sample-site';
import type {RuntimeSummary} from '../src/shared/runtime';
const host='danielslockkey.com',path=base.replace('editor','runtime'),site='https://'+host;
export const consent=readFileSync('integrations/wordpress/webxni-studio-link/consent.js','utf8');
const script=readFileSync('integrations/cloudflare/runtime.mjs','utf8')+
  `\nexport default {fetch(request,env){return handleWebsite(request,env,()=>new Response(
    '<!doctype html><html><head><title>Example</title></head><body><h1>Home</h1></body></html>',
    {headers:{'content-type':'text/html; charset=utf-8','etag':'"original"'}}),${JSON.stringify(consent)});}}`;

export async function localWorker(code:string){
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script,compatibilityDate:'2026-12-08',cf:false,d1Databases:['WEBXNI_STATE'],
    bindings:{WEBXNI_HOST:host,WEBXNI_PAIRING:code}}));
  const db=await mf.getD1Database('WEBXNI_STATE');
  await db.prepare(readFileSync('integrations/cloudflare/schema.sql','utf8')).run();
  const local=database();
  local.env.VAULT_KEY=nonce();
  const transport=async(input:RequestInfo|URL,options?:RequestInit)=>{
    const url=String(input);
    if(new URL(url).origin!==site)throw new Error('Site origin mismatch.');
    const res=await mf.dispatchFetch(url,{method:options?.method,body:options?.body as string,headers:options?.headers as Record<string,string>});
    return new Response(await res.arrayBuffer(),{status:res.status,headers:Array.from(res.headers)});
  };
  local.env.SITE_FETCH=local.env.PROVIDER_FETCH=transport;
  const call=(body?:unknown)=>local.api(path,undefined,body);
  const run=async(body?:unknown)=>{
    const r=await call(body);
    if(!r.ok)throw Error(r.status+' '+await r.text());
    return r.json<RuntimeSummary>();
  };
  return {...local,db,transport,call,run,close:()=>mf.dispose()};
}
