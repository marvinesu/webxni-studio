import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Use local test sites');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const sha='c'.repeat(40),version='fictional-version',branch='sample-branch',receipt='a'.repeat(64);
const sourceEvidence={sha,version,branch,receipt,checkedAt:'2026-05-01T00:00:00Z',attempted:6,exact:0,stylesheetDifference:true};
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:930}});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    let stale=false;
    await page.route('**/api/portfolio',async route=>{
      const response=await route.fetch(),json=await response.json();
      const site=json.sites.find(s=>s.id==='daniels-main');
      Object.assign(site,{branch,verifiedSha:null,deployedVersion:stale?'other-version':version,
        observed:{...site.observed,sourceHead:sha,sourceEvidence}});
      await route.fulfill({response,json});
    });
    await page.goto(base+'/?tab=coverage');
    await page.getByLabel('Search connections').fill('danielslockkey.com');
    await page.getByLabel('Filter connections').selectOption('candidates');
    const item=page.locator('.wx-coverage-item');
    await item.locator('.wc-title').click();
    await item.getByText('0 of 6 exact HTML matches').waitFor();
    await item.getByText('Unconfirmed',{exact:true}).waitFor();
    const downloaded=page.waitForEvent('download');
    await page.getByRole('button',{name:'Export CSV',exact:true}).click();
    const csv=await readFile(await (await downloaded).path(),'utf8');
    assert.ok(csv.includes('"'+sha+'","6","0"')&&csv.includes(receipt));
    await item.getByText('Build comparison').click();
    await page.getByText(/one extra rule/).waitFor();
    const link=page.getByRole('link',{name:/Inspect candidate/});
    assert.equal(await link.getAttribute('href'),'https://github.com/marvinesu/daniellock-key/commit/'+sha);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    stale=true;
    await page.reload();
    await page.getByText('Site record',{exact:true}).waitFor();
    assert.equal(await link.count(),0);
    assert.deepEqual(errors,[]);
    console.log('Sample, pending release, CSV and version change at',width);
    await page.close();
  }
}finally{await browser.close();}
