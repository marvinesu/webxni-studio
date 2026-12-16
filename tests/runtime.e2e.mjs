// The Studio UI runs locally. The /runtime handler and test website are both
// real compiled modules on isolated databases. Never contact the public domain.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {unzipSync} from 'fflate';

const base=process.env.WEBXNI_PREVIEW_URL??'http://127.0.0.1:3100';
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('Local testing only.');
await mkdir('artifacts',{recursive:true});
await build({bundle:true,platform:'node',format:'esm',entryPoints:['tests/runtime-fixture.ts'],external:['miniflare'],outfile:'artifacts/runtime.mjs'});
const {localWorker}=await import('../artifacts/runtime.mjs');
const host='danielslockkey.com';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
const visitors=async(transport,width)=>{
  const observed=[];
  const page=await browser.newPage({viewport:{width,height:840}});
  page.setDefaultTimeout(5500);
  const issues=[];
  page.on('pageerror',err=>issues.push(err.message));
  if(width===390)await page.addInitScript(()=>Object.defineProperty(navigator,'globalPrivacyControl',{value:true}));
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.hostname===host){
      const res=await transport(u.href);
      return route.fulfill({status:res.status,contentType:res.headers.get('content-type'),body:await res.text()});
    }
    observed.push(u.hostname);
    await route.fulfill({status:200,contentType:'text/javascript',body:'/* isolated vendor double */'});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto('https://'+host+'/');
  await button('Reject optional').waitFor();
  await page.screenshot({path:'artifacts/consent-'+width+'.png'});
  assert.deepEqual(observed,[]);
  await button('Reject optional').click();await page.reload();
  await button('Privacy choices').click();
  assert.deepEqual(observed,[]);
  await page.getByLabel(/Analytics/).check();
  await button('Save choices').click();
  await page.waitForFunction(()=>!!window.gtag&&!!window.clarity);
  assert.equal(await page.evaluate(()=>!!window.fbq),false);
  await page.reload();
  await button('Privacy choices').click();
  assert(observed.includes('www.googletagmanager.com')&&observed.includes('www.clarity.ms'));
  assert(!observed.includes('connect.facebook.net'));
  if(width!==390)await Promise.all([page.waitForEvent('load'),button('Accept all').click()]);
  else await button('Accept all').click();
  if(width!==390)assert(observed.includes('connect.facebook.net'));
  else assert(!observed.includes('connect.facebook.net'));
  await button('Privacy choices').click();
  await Promise.all([page.waitForEvent('load'),button('Reject optional').click()]);
  const count=observed.length;
  await page.reload();
  assert.equal(observed.length,count);
  assert.equal(await page.evaluate(()=>!!(window.gtag||window.clarity||window.fbq)),false);
  assert.deepEqual(issues,[]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  await page.close();
};
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:960}});
    const button=name=>page.getByRole('button',{name,exact:true});
    const failed=[];
    let app;
    page.setDefaultTimeout(9000);
    page.on('pageerror',err=>failed.push(err.message));
    try{
      await page.route('**/studio/runtime',async route=>{
        const body=route.request().postDataJSON();
        if(body?.action==='pair')app=await localWorker(body.code);
        if(!app)return route.fulfill({json:{allowed:true,paired:null,changes:[]}});
        const response=await app.call(body??undefined);
        const json=await response.json();
        if(!response.ok)failed.push(json.error);
        return route.fulfill({status:response.status,json});
      });
      await page.goto(base+'/?site=daniels-main&tab=runtime');
      await button('Generate pairing code').waitFor();
      await page.screenshot({path:'artifacts/connector-'+width+'.png',fullPage:true});
      await page.getByLabel('Connector',{exact:true}).selectOption('wordpress');
      const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('link',{name:'Download plugin'}).click()]);
      const wp=unzipSync(await readFile(await download.path()));
      assert(wp['webxni-studio-link/webxni-studio-link.php']&&wp['webxni-studio-link/consent.js']);
      await page.getByLabel('Connector',{exact:true}).selectOption('worker');
      await button('Generate pairing code').click();
      assert.equal(await page.locator('input[autocomplete="off"]').getAttribute('type'),'password');
      await button('Verify installed connector').click();
      await page.getByText('Homepage verified').waitFor();
      for(const [label,value] of [['Google Analytics 4','G-FICTION123'],['Microsoft Clarity','example123'],['Google Ads','AW-12345678'],['Meta Pixel','123456789']]){
        await page.getByLabel(label,{exact:true}).fill(value);
      }
      await button('Review tracking changes').click();
      await page.getByText('Review visitor tracking',{exact:true}).waitFor();
      const confirm=page.getByLabel('Type '+host+' to approve');
      assert(await button('Approve tracking changes').isDisabled());
      await page.screenshot({path:'artifacts/review-tracking-'+width+'.png',fullPage:true});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
      await confirm.fill(host);
      await button('Approve tracking changes').click();
      await page.getByText('Configured',{exact:true}).waitFor();
      await visitors(app.transport,width);
      await page.getByLabel(/Pause immediately/).check();
      await button('Review availability change').click();
      await confirm.fill(host);await button('Approve and pause website').click();
      await page.getByText('HTTP 503').waitFor();
      await page.reload();
      await page.getByText('HTTP 503').waitFor();
      await page.getByLabel(/Pause immediately/).uncheck();
      await button('Review availability change').click();
      await confirm.fill(host);await button('Approve availability changes').click();
      await page.getByText('HTTP 200').waitFor();
      assert.deepEqual(failed,[]);
      console.log('Connector, review, local worker, consent, pause and restore verified',width);
    }catch(e){
      await page.screenshot({path:'artifacts/runtime-failed.png',fullPage:true});
      if(failed.length)console.log(failed);
      throw e;
    }finally{
      if(app)await app.close();
      await page.close();
    }
  }
}finally{await browser.close();}
