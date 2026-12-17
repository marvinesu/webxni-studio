import {chromium} from 'playwright-core';
import {mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
const url=new URL(base);
if(!['localhost','127.0.0.1'].includes(url.hostname))throw Error('Use a local database with the verified CI artifact installed.');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
await mkdir('artifacts',{recursive:true});
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:940}});
    const errors=[];
    page.setDefaultTimeout(7500);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+new URL(r.url()).pathname);});
    page.on('request',r=>{if(new URL(r.url()).origin!==url.origin&&!r.url().startsWith('data:'))errors.push('External request');});
    const button=name=>page.getByRole('button',{name,exact:true});
    await page.goto(base+'/?site=daniels-main&tab=releases');
    await button('View compiled preview').first().waitFor();
    await page.screenshot({path:'artifacts/releases-'+width+'.png'});
    await button('View compiled preview').first().click();
    const frame=page.frameLocator('iframe[title="Compiled site"]');
    await frame.locator('h1').waitFor();
    await frame.locator('.banner-photo img').first().evaluate(img=>img.decode());
    await page.screenshot({path:'artifacts/compiled-'+width+'.png'});
    if(width===390)await frame.locator('.hamburger-lines i').first().waitFor();
    assert.equal(await frame.locator('script,form,iframe,a[href]').count(),0);
    assert.equal(await frame.locator('body').evaluate(el=>getComputedStyle(el).marginTop),'0px');
    const hero=frame.locator('.banner-photo img').first();
    assert(await hero.evaluate(img=>img.naturalWidth>0),'Missing hero asset.');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await button('Close release preview').click();
    assert.deepEqual(errors,[]);
    console.log('Verified private compiled artifact and isolated requests',width);
    await page.close();
  }
}finally{await browser.close();}
