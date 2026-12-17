import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Local tests only.');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
await mkdir('artifacts',{recursive:true});
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:960}});
    const button=name=>page.getByRole('button',{name,exact:true});
    const errors=[];
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.url().includes('/api/')&&r.status()>=400)errors.push(r.status()+' '+new URL(r.url()).pathname);});
    const text='Test query '+Date.now().toString(36);
    const panel=page.locator('summary').filter({hasText:'Keyword targets'});
    await page.goto(base+'/?site=daniels-main&tab=insights');
    await panel.click();
    await page.getByLabel('Search phrase').fill(text);
    await page.getByLabel('Target market').fill('Sample market');
    await page.getByLabel('Target page path').fill('/');
    await button('Add keyword').click();
    await page.getByText('Keyword saved for this website.').waitFor();
    await page.reload();
    await panel.click();
    const row=page.locator('article').filter({hasText:text});
    await row.getByText('Connect Search Console to check this keyword.').waitFor();
    await row.getByText('Archive keyword').click();
    await row.waitFor({state:'detached'});
    await button('Archived targets').click();
    await row.getByText('Restore keyword').click();
    await row.waitFor({state:'detached'});
    await button('Active targets').click();
    await page.getByLabel('Reporting period').selectOption('90');
    await page.getByText(/over 90 days/).waitFor();
    await row.scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    await page.screenshot({path:'artifacts/keywords-'+width+'.png'});
    await row.getByText('Archive keyword').click();
    await row.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
    console.log('Verified keyword targets · '+width);
    await page.close();
  }
}finally{await browser.close();}
