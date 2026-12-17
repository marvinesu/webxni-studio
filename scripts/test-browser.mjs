// Disposable, local-only Studio. No Cloudflare login, developer database or
// provider keys. Serve the app over an ephemeral loopback port.
import {build} from 'esbuild';
import {builderFixture} from './elementor-fixture.mjs';
import {build as viteBuild} from 'vite';
import react from '@vitejs/plugin-react';
import {Miniflare,convertV4MiniflareOptions,Response} from 'miniflare';
import {existsSync,readFileSync,readdirSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {resolve,join,extname} from 'node:path';
import {pathToFileURL} from 'node:url';

const cases=readdirSync('tests').filter(f=>f.endsWith('.e2e.mjs')).map(f=>f.replace('.e2e.mjs','')).sort();
const selected=process.argv.slice(2);
if(selected.some(v=>!cases.includes(v)))throw Error('Choose from '+cases.join(', '));
const chromium=process.env.CHROMIUM_PATH??'/usr/bin/chromium';
if(!existsSync(chromium))throw Error('Provide the absolute Chromium executable in CHROMIUM_PATH.');
mkdirSync('artifacts',{recursive:true});
const tmp=mkdtempSync(resolve('artifacts/disposable-'));
const extra=join(tmp,'demo');
const web=join(tmp,'app');
await build({entryPoints:['scripts/browser-fixtures.mjs'],bundle:true,platform:'node',format:'esm',outfile:join(tmp,'seed.mjs')});
const {seed,seedPortfolio,seedPriorities,seedBuilder,createDemo,domain}=await import(pathToFileURL(join(tmp,'seed.mjs')).href);
createDemo(extra);
const dist=resolve(process.env.WEBXNI_PILOT_DIST||extra);
if(!existsSync(join(dist,'studio-build.json')))throw Error('Provide the pilot build directory with its release marker.');
await viteBuild({configFile:false,mode:'settings-test',envFile:false,plugins:[react()],logLevel:'error',build:{outDir:web}});
// Only test the draft write against the synthetic provider. No runtime
// flag or request header can supply this transport on a deployed Worker.
const entry=`import app from './src/worker/index.ts';
export default {fetch(request,env){
  const test=env.APP_ENV==='test'&&new URL(request.url).pathname.startsWith('/api/businesses/daniels/websites/wp-builder-example/studio/');
  return app.fetch(request,test?{...env,PROVIDER_FETCH:(url,init)=>fetch(url,init)}:env);
}};`;
const worker=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'browser',format:'esm',target:'es2022',write:false});
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.zip':'application/zip',
  '.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.md':'text/markdown'};
function serve(root,key){
  const file=resolve(root,'.'+(key==='/'?'/index.html':key));
  if(!file.startsWith(root+'/')||!Object.hasOwn(types,extname(file))||!existsSync(file))return new Response('Missing fixture',{status:404});
  return new Response(readFileSync(file),{headers:{'content-type':types[extname(file)]}});
}
const mf=new Miniflare(convertV4MiniflareOptions({
  modules:true,script:worker.outputFiles[0].text,compatibilityDate:'2026-12-08',cf:false,
  host:'127.0.0.1',port:0,d1Databases:['WEBXNI_DB'],r2Buckets:['MEDIA'],
  bindings:{APP_ENV:'test',VAULT_KEY:randomBytes(32).toString('base64url')},
  serviceBindings:{ASSETS:req=>serve(web,new URL(req.url).pathname)},
  outboundService:request=>{
    const url=new URL(request.url);
    if(url.href==='https://api.anthropic.com/v1/models/claude-fixture'&&request.method==='GET'&&
        request.headers.get('x-api-key')==='example-private-model-test-value')
      return Response.json({id:'claude-fixture'});
    if(url.origin==='https://builder.example.org')return builderFixture(request);
    if(url.origin==='https://priorities.example.org'){
      if(url.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /');
      if(url.pathname==='/')return new Response(
        '<!doctype html><html lang="en"><title>Priority example</title><main><h1>Priority example</h1>'+
        '<div data-elementor-id="21"><div data-element_type="widget" data-id="abc7890"><a href="tel:+12065550159">(206) 555-0140</a></div></div>'+
        '<a href="tel:123456789">Call</a></main></html>',{headers:{'content-type':'text/html'}});
      return new Response('No document',{status:404});
    }
    if(url.origin==='https://caliviewlandscape.com'){
      if(url.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /');
      if(url.pathname==='/')return serve(extra,'/layout.html');
      return new Response('Missing test page',{status:404});
    }
    if(url.origin!=='https://'+domain)return new Response('Outbound access disabled',{status:403});
    if(url.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /\nSitemap: '+url.origin+'/sitemap.xml');
    if(url.pathname==='/sitemap.xml')return new Response('<urlset><url><loc>'+url.origin+'/</loc></url></urlset>',{headers:{'content-type':'application/xml'}});
    return serve(dist,url.pathname);
  }
}));
const results=[];
try{
  const url=await mf.ready;
  if(url.hostname!=='127.0.0.1')throw Error('Test runtime must be local.');
  await seed(mf,dist);
  const pending=selected.length?selected:cases;
  if(pending.some(t=>['agency','recovery','public-posts'].includes(t)))await seedPortfolio(mf,pending);
  console.log('Disposable Studio ready · '+(dist===extra?'fictional layout':'caller-supplied build'));
  for(const test of pending){
    if(test==='priorities')await seedPriorities(mf);
    if(test==='elementor')await seedBuilder(mf);
    const started=Date.now();
    const code=await new Promise((ok,fail)=>{
      const child=spawn(process.execPath,['tests/'+test+'.e2e.mjs'],{stdio:'inherit',
        env:{PATH:process.env.PATH,HOME:process.env.HOME,LANG:process.env.LANG,CHROMIUM_PATH:chromium,
          WEBXNI_PREVIEW_URL:url.origin,WEBXNI_TEST_MEDIA:extra,WEBXNI_PILOT_DIST:dist}});
      child.once('error',fail);child.once('close',ok);
    });
    results.push({test,passed:code===0,ms:Date.now()-started});
    console.log(code===0?'PASS':'FAIL',test);
    if(code!==0)process.exitCode=1;
    writeFileSync(join(tmp,'results.json'),JSON.stringify(results,null,2));
  }
  console.log(results.filter(x=>x.passed).length+' of '+results.length+' browser suites passed.');
}finally{await mf.dispose();}
