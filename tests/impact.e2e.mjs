import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Use an isolated database');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:940}}),errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('response',r=>{if(r.url().includes('/api/')&&r.status()>=400)errors.push(r.status()+' '+r.url());});
    page.setDefaultTimeout(6500);
    const label='Example page review '+Date.now().toString(36);
    const item=page.locator('#wx-track details').filter({hasText:label});
    await page.goto(base+'/?site=daniels-main&tab=insights');
    await page.getByLabel('Reporting period').selectOption('7');
    await page.getByLabel('Comparison scope').selectOption('/');
    await page.getByLabel('Change to measure').fill(label);
    await page.getByRole('button',{name:'Start 7-day comparison'}).click();
    await item.waitFor();
    await page.reload();
    await item.locator('summary').click();
    await item.getByText(/Only signed events/).waitFor();
    await page.evaluate(()=>document.getElementById('wx-track').scrollIntoView());
    await page.screenshot({path:'artifacts/impact-'+width+'.png'});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    page.once('dialog',d=>d.accept());
    await item.getByRole('button',{name:'Stop comparison'}).click();
    await item.locator('summary').filter({hasText:'Stopped'}).waitFor();
    await page.reload();await item.locator('summary').filter({hasText:'Stopped'}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('Exact path, window, access and stop verified',width);
    await page.close();
  }
}finally{await browser.close();}
