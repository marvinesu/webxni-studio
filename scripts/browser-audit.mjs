// Chromium lab measurements for an explicitly chosen public page. Each device
// gets a new isolated browser context. Browser requests never carry gateway keys.
import {parseArgs} from 'node:util';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import axe from 'axe-core';
import {labSchema} from '../src/shared/lab.ts';
import {publicDomain,publicGet,robotsFor,inScope,hostKey} from '../src/worker/public-site.ts';

const {values:o}=parseArgs({options:{domain:{type:'string'},path:{type:'string',default:'/'},device:{type:'string',default:'both'},
  site:{type:'string'},preview:{type:'boolean'},submit:{type:'boolean'},out:{type:'string',default:'artifacts/lab'}}});
const origin=o.preview?'https://webxni-studio-preview.emarketwizdigit.workers.dev':'https://studio.webxni.com';
const gateway=async(resource='',data)=>{
  const {WEBXNI_AGENT_KEY:key,CF_ACCESS_CLIENT_ID:client,CF_ACCESS_CLIENT_SECRET:secret}=process.env;
  if(!key||!client||!secret||!/^[a-z0-9-]{1,128}$/.test(o.site||''))throw Error('Provide --site and the three dedicated gateway credentials.');
  const r=await fetch(origin+'/api/v1/sites/'+o.site+resource,{redirect:'error',method:data?'POST':'GET',
    headers:{Authorization:'Bearer '+key,'CF-Access-Client-Id':client,'CF-Access-Client-Secret':secret,'content-type':'application/json'},
    body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error('Studio returned '+r.status+'. Check this site, key, Assistant permissions and Cloudflare Access.');
  return r.json();
};
if(o.submit&&!o.site)throw Error('Submitting requires an authorized --site.');
if(o.site&&o.domain)throw Error('A site agent uses the domain registered in Studio.');
const granted=o.site?await gateway('?path='+encodeURIComponent(o.path)):null;
if(o.site&&(!granted.verified||granted.id!==o.site||granted.path!==o.path||!granted.scopes?.includes('site:read')||
    o.submit&&(!granted.scopes.includes('lab:write')||!granted.tools?.includes('audit'))))throw Error('Missing site or report grant.');
const host=hostKey(granted?.domain||o.domain||'');
const path=o.path;
const forbidden=/^\/(?:wp-admin|wp-login|api|admin|account|checkout|logout|auth|unsubscribe|cart|login|private|cdn-cgi)\b/i;
if(!publicDomain(host)||path.length>180||!/^\/(?:[a-z0-9][a-z0-9-]*\/)*$/.test(path)||forbidden.test(path)||/^\/wp-/i.test(path))
  throw Error('Choose one permitted public hostname and a relative page path such as /services/.');
if(!['mobile','desktop','both'].includes(o.device))throw Error('Use mobile, desktop or both.');
const robots=await robotsFor(fetch,host);
if(!robots.allows(path))throw Error('Page excluded by robots.txt.');
const permitsPage=p=>p===path&&robots.allows(p);
const asset=/\.(?:css|js|mjs|webp|jpg|jpeg|avif|png|gif|svg|ico|woff2?|ttf|otf)$/i;
const permitsAsset=p=>!forbidden.test(p)&&asset.test(p.split('?')[0])&&robots.allows(p)&&
    !/[%\\]/.test(p.split('?')[0])&&(!p.includes('?')||/^\?(?:v|ver|version|w|width|height|h|quality|q|format)=[a-zA-Z0-9_.-]{1,64}(?:&(?:w|width|height|h|quality|q|format)=[a-zA-Z0-9_.-]{1,64})*$/.test(p.slice(p.indexOf('?'))));
const {finalUrl,response}=await publicGet(fetch,new URL('https://'+host+path),host,'text/html','page',permitsPage);
if(!response.ok||!/^text\/html\b/i.test(response.headers.get('content-type')||''))throw Error('The approved page did not return public HTML.');
await response.body?.cancel();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',env:{PATH:process.env.PATH,LANG:'en_US.UTF-8'},
  args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--disable-sync','--disable-extensions','--disable-quic']});
await mkdir(o.out,{recursive:true});
async function measure(device){
  const mobile=device==='mobile',width=mobile?390:1440,height=mobile?844:960;
  const context=await browser.newContext({viewport:{width,height},locale:'en-US',timezoneId:'UTC',isMobile:mobile,hasTouch:mobile,
    serviceWorkers:'block',permissions:[],acceptDownloads:false,userAgent:'Mozilla/5.0 '+(mobile?'(Linux; Android 13; Mobile)':'(X11; Linux x86_64)')+
      ' AppleWebKit/537.36 (KHTML, like Gecko) Chrome/'+browser.version()+' Safari/537.36 WebXNI-Studio/2.0'});
  let htmlHash='',errors=0,requests=0,reading=false;
  const network={loaded:0,blocked:0,failed:0,decodedBytes:0};
  context.setDefaultTimeout(20000);
  const page=await context.newPage();
  page.on('pageerror',()=>errors++);
  await context.routeWebSocket('**/*',socket=>socket.close());
  await context.route('**/*',async route=>{
    const request=route.request(),u=new URL(request.url());
    const doc=request.isNavigationRequest()&&request.frame()===page.mainFrame()&&!reading&&u.href===finalUrl.href;
    if(request.method()!=='GET'||!inScope(u,host)||!doc&&(!['script','image','stylesheet','font'].includes(request.resourceType())||
        !permitsAsset(u.pathname+u.search))||++requests>110||network.decodedBytes>45_000_000){
      network.blocked++;return route.abort().catch(()=>{});
    }
    if(doc)reading=true;
    try{
      const {response:r}=await publicGet(fetch,u,host,doc?'text/html':'*/*','page',doc?permitsPage:permitsAsset);
      if(!r.ok||!r.body)throw Error();
      const limit=doc?1_600_000:6_000_000;
      const reader=r.body.getReader(),chunks=[];let bytes=0;
      for(;;){
        const row=await reader.read();if(row.done)break;
        bytes+=row.value.length;
        if(bytes>limit||network.decodedBytes+bytes>50_000_000){await reader.cancel();throw Error();}
        chunks.push(row.value);
      }
      const body=Buffer.concat(chunks),type=r.headers.get('content-type')||'';
      if(doc){
        if(!/^text\/html\b/i.test(type))throw Error();
        htmlHash=createHash('sha256').update(body).digest('hex');
      }
      const headers={'content-type':type};
      for(const name of ['content-security-policy','cross-origin-resource-policy','access-control-allow-origin','x-content-type-options']){
        if(r.headers.has(name))headers[name]=r.headers.get(name);
      }
      network.decodedBytes+=body.length;network.loaded++;
      await route.fulfill({body,status:r.status,headers});
    }catch{network.failed++;await route.abort().catch(()=>{});}
  });
  await page.addInitScript(()=>{
    const v={lcp:null,cls:null};
    Object.defineProperty(window,'__wxLab',{value:v});
    if(PerformanceObserver.supportedEntryTypes.includes('largest-contentful-paint')){
      new PerformanceObserver(rows=>{for(const item of rows.getEntries())v.lcp=item.startTime;}).observe({type:'largest-contentful-paint',buffered:true});
    }
    if(PerformanceObserver.supportedEntryTypes.includes('layout-shift')){
      let start=0,last=0,sum=0;v.cls=0;
      new PerformanceObserver(rows=>{
        for(const row of rows.getEntries())if(!row.hadRecentInput){
          if(!last||row.startTime-last>1000||row.startTime-start>5000){start=row.startTime;sum=0;}
          sum+=row.value;last=row.startTime;v.cls=Math.max(v.cls,sum);
        }
      }).observe({type:'layout-shift',buffered:true});
    }
  });
  try{
    const capturedAt=new Date().toISOString();
    const r=await page.goto(finalUrl.href,{waitUntil:'load',timeout:45000});
    if(!r?.ok()||!htmlHash||page.url()!==finalUrl.href)throw Error('Browser did not render the verified page.');
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    // Capture a stable post-load interval, without clicks or synthetic traffic.
    await page.waitForTimeout(1300);
    const rendered=await page.evaluate(()=>{
      const n=performance.getEntriesByType('navigation')[0],v=window.__wxLab;
      const ms=value=>Number.isFinite(value)?Math.round(value):null;
      const visible=e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true})&&e.getClientRects().length>0;
      const count=selector=>Array.from(document.querySelectorAll(selector)).filter(visible).length;
      // Count only controls which are statically unnamed, untabbable and
      // removed from layout. Do not collect values, selectors or form data.
      const hiddenUnlabeled=Array.from(document.querySelectorAll('input,select,textarea')).filter(el=>
        !el.hidden&&!['hidden','submit','reset','button'].includes(el.type)&&el.tabIndex<0&&
        !el.getAttribute('aria-label')?.trim()&&!el.getAttribute('aria-labelledby')?.trim()&&!el.labels?.length&&
        getComputedStyle(el).display==='none'&&el.getClientRects().length===0).length;
      const words=(document.querySelector('main')||document.body).innerText.trim().split(/\s+/).filter(Boolean).length;
      return {timing:{ttfb:ms(n.responseStart),load:ms(n.loadEventEnd),fcp:ms(performance.getEntriesByName('first-contentful-paint')[0]?.startTime),
        lcp:ms(v.lcp),cls:v.cls===null?null:Math.round(v.cls*10000)/10000},
        rendering:{hiddenUnlabeled,h1:count('h1'),main:count('main'),words,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
          brokenImages:Array.from(document.images).filter(e=>e.complete&&!e.naturalWidth&&visible(e)).length}};
    });
    const capturedNetwork={...network},capturedErrors=errors;
    await page.evaluate(axe.source);
    const accessibility=await page.evaluate(async()=>{
      const data=await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa','best-practice']},iframes:false});
      const locate=n=>{
        if(!Array.isArray(n.target)||n.target.length!==1||typeof n.target[0]!=='string')return '';
        let el;
        try{el=document.querySelector(n.target[0]);}catch{return '';}
        const steps=[];
        for(let count=0;el&&el.localName!=='html'&&count<20;count++,el=el.parentElement){
          if(!/^[a-z][a-z0-9-]{0,30}$/.test(el.localName)||!el.parentElement)return '';
          const siblings=Array.from(el.parentElement.children).filter(x=>x.localName===el.localName);
          steps.unshift(el.localName+(siblings.length>1?':nth-of-type('+(siblings.indexOf(el)+1)+')':''));
        }
        const locator=steps.join(' > ');
        return locator.length<=360?locator:'';
      };
      return {engine:data.testEngine.version,incomplete:data.incomplete.length,passes:data.passes.length,violations:data.violations.slice(0,60).map(v=>({
        id:v.id,impact:v.impact??'unknown',nodes:v.nodes.length,elements:v.nodes.slice(0,3).map(locate).filter(Boolean),description:v.help.replace(/[<>\u0000-\u001f]/g,' ').slice(0,250)}))};
    });
    if(page.url()!==finalUrl.href)throw Error('Unexpected navigation.');
    return labSchema.parse({schema:1,tool:'studio-chromium',url:finalUrl.href,capturedAt,htmlHash,device,browser:browser.version(),width,height,
      timing:rendered.timing,rendering:{...rendered.rendering,errors:capturedErrors},network:capturedNetwork,accessibility});
  }finally{await context.close();}
}
try{
  for(const device of o.device==='both'?['mobile','desktop']:[o.device]){
    const report=await measure(device);
    const file=host+'-'+(path==='/'?'home':path.replaceAll('/','-').slice(1,-1))+'-'+device+'-'+Date.parse(report.capturedAt)+'.json';
    await writeFile(join(o.out,file),JSON.stringify(report,null,2),{flag:'wx'});
    const result=o.submit?await gateway('/lab',report):undefined;
    console.log(JSON.stringify({file,loaded:report.network.loaded,blocked:report.network.blocked,failed:report.network.failed,
      rules:report.accessibility.violations.length,lcp:report.timing.lcp,reportId:result?.id}));
  }
}finally{await browser.close();}
