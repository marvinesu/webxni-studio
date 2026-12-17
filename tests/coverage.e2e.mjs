import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Use local test sites');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
  for(const width of [1440,390,320]){
    const page=await browser.newPage({viewport:{width,height:990}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400&&r.url().includes('/api/'))errors.push(r.status()+' '+r.url());});
    page.setDefaultTimeout(7000);
    const button=name=>page.getByRole('button',{name,exact:true});
    await page.goto(base);
    await button('Connections by website').click();
    await page.locator('.wx-coverage-item').first().waitFor();
    assert.match(page.url(),/tab=coverage/);
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:'artifacts/coverage-'+width+'.png'});
    if(width===1440){
      const cells=await page.locator('.wx-coverage-item').first().locator('.wx-coverage-grid>button').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().top));
      assert.equal(cells.length,8);
      assert.equal(new Set(cells).size,1,'One row for all services and publication');
    }
    const overflow=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    await overflow();
    await page.getByLabel('Search connections').fill('danielslockkey.com');
    const selected=page.locator('.wx-coverage-item');
    await selected.locator('.wc-title').click();
    await page.getByText('Latest audit',{exact:true}).waitFor();
    assert.equal(await selected.count(),1);
    await page.screenshot({path:'artifacts/coverage-open-'+width+'.png'});
    await overflow();
    const downloaded=page.waitForEvent('download');await button('Export CSV').click();
    const data=await readFile(await (await downloaded).path(),'utf8');
    assert.match(data,/danielslockkey.com/);assert.equal(data.split('\r\n').length,2);
    await page.getByLabel('Filter connections').selectOption('needsWP');assert.equal(await selected.count(),0);
    await page.getByLabel('Filter connections').selectOption('all');
    await selected.locator('.wc-service').first().click();
    await page.locator('.wx-service').first().waitFor();
    assert.match(page.url(),/site=daniels-main&tab=connections/);
    await page.goBack();await selected.first().waitFor();
    assert.deepEqual(errors,[]);
    console.log('Owner inventory, links, filters and CSV at',width);
    await page.close();
  }
}finally{await browser.close();}
