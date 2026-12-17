/// <reference types="node" />
import {expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {base,mockSite} from './sample-site';
import {scopes} from '../src/shared/tasks';
const route='/api/v1/sites/daniels-main';
const owner='user-webxni-admin';
const auth=base.replace('editor','agent');
const contract=JSON.parse(readFileSync('public/openapi.json','utf8'));

it('documents the deployed authentication scheme, supported task types and capabilities',()=>{
  expect(contract.security).toEqual([{AccessClient:[],AccessSecret:[],SiteAgent:[]}]);
  expect(contract.servers.map((s:{url:string})=>new URL(s.url).pathname)).toEqual(['/api/v1','/api/v1']);
  expect(contract.components.schemas.Website.properties.scopes.items.enum).toEqual([...scopes]);
  const kinds=contract.components.schemas.JobRequest.oneOf.map((x:{properties:{kind:{const:string}}})=>x.properties.kind.const);
  expect(kinds).toEqual(['audit','research','suggest','draft','assist','media-summary','lead-summary']);
  expect(Object.keys(contract.paths)).toHaveLength(13);
  expect(contract.paths['/sites/{siteId}/drafts'].get).toBeUndefined();
  expect(JSON.stringify(contract.paths)).not.toContain('/publish');
});
it('runs the example through the Worker and retains an exact review-only draft',async()=>{
  const {api,sqlite}=mockSite();
  const run='sample-demo-17';
  const profile={enabled:true,provider:'none',facts:'',voice:'',restrictions:'',tools:['audit','draft','suggest']};
  await api(auth,owner,{action:'profile',profile});
  const {token}=await (await api(auth,owner,{action:'issue',label:'Example',days:2,
    scopes:['site:read','analytics:read','audit:run','draft:write']})).json<{token:string}>();
  const {sourceHash}=await (await api(base,owner,{action:'inspect'})).json<{sourceHash:string}>();
  await api(base,owner,{action:'import',sourceHash});
  const modulePath='../examples/review-site.mjs';
  const {reviewSite,studioAgent}=await import(modulePath);
  const credentials={WEBXNI_AGENT_KEY:token,CF_ACCESS_CLIENT_ID:'sample.access',CF_ACCESS_CLIENT_SECRET:'local-secret'};
  const input={site:'daniels-main',run,path:'/',preview:true};
  const calls:string[]=[];
  vi.stubGlobal('fetch',async (url:string,options:RequestInit)=>{
    const u=new URL(url);
    expect(options.redirect).toBe('error');
    expect(u.origin).toBe('https://webxni-studio-preview.emarketwizdigit.workers.dev');
    expect(u.pathname.startsWith(route)).toBe(true);
    const headers=new Headers(options.headers);
    expect(headers.get('CF-Access-Client-Id')).toBe(credentials.CF_ACCESS_CLIENT_ID);
    expect(headers.get('CF-Access-Client-Secret')).toBe(credentials.CF_ACCESS_CLIENT_SECRET);
    calls.push(url);
    return api(u.pathname.slice(5)+u.search,owner,options.body?JSON.parse(String(options.body)):undefined,
      {authorization:headers.get('authorization')!,'idempotency-key':headers.get('idempotency-key')??''});
  });
  try{
    const first=await reviewSite(input,credentials);
    expect(first.findings.some((x:{code:string})=>x.code==='title-test')).toBe(true);
    expect(sqlite.prepare('SELECT count(*) n FROM content_revisions').get()?.n).toBe(0);
    const second=await reviewSite({...input,draft:'title-test'},credentials);
    expect(second.auditId).toBe(first.auditId);
    expect(new URL(second.draftReview).searchParams.get('revision')).toBe(second.revision);
    expect(sqlite.prepare('SELECT state,review_hash FROM content_revisions').all()).toEqual([{state:'draft',review_hash:second.reviewHash}]);
    expect(sqlite.prepare("SELECT count(*) n FROM agent_runs WHERE kind='audit'").get()?.n).toBe(1);
    expect(sqlite.prepare('SELECT count(*) n FROM site_releases').get()?.n).toBe(0);
    expect(JSON.stringify([calls,first,second])).not.toMatch(/local-secret|wxa_|sample\.access/);
    const client=studioAgent('daniels-main',{credentials});
    await expect(client.request('//somewhere.invalid/')).rejects.toThrow('supported gateway');
  }finally{vi.unstubAllGlobals();}
});
