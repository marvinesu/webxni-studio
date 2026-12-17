import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Use a local Studio database');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const imports=[1,2,3].map(n=>({id:'report'+n,mapping:'google-notice',importedAt:'2026-04-01',payload:{
  schema:1,kind:'ga4-period',property:'properties/12345',start:'2026-0'+n+'-01',end:'2026-0'+n+'-28',received:'2026-04-01',
  activeUsers:100*n,newUsers:83,engagementSeconds:27,events:815,changePercent:{activeUsers:0,newUsers:22.3,engagementSeconds:null,events:-4.5},
  topPages:[{title:'An example landing page and its description',views:50,activeUsers:42,bounceRate:35.5}]
}})).reverse();
try{
  for(const width of [1440,390,320]){
    const page=await browser.newPage({viewport:{width,height:960}});
    const errors=[];
    page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/studio/measurements*',async route=>{
      const response=await route.fetch();
      await route.fulfill({response,json:{...await response.json(),imports}});
    });
    await page.goto(base+'/?site=daniels-main&tab=insights');
    const panel=page.locator('.wx-digests');
    await panel.getByText('GA4 · active users by report',{exact:true}).waitFor();
    assert.equal(await panel.locator('time').first().textContent(),'2026-01-28');
    await panel.locator('summary').filter({hasText:/300 active users/}).click();
    await panel.getByText(/Domain matched by Google account notice/).first().waitFor();
    await panel.getByText(/35.5% bounce rate/).first().waitFor();
    assert.equal(await panel.getByText('No comparison',{exact:true}).first().isVisible(),true);
    await panel.screenshot({path:'artifacts/ga-history-'+width+'.png'});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Historical GA4 grouping and page metrics at',width);
  }
}finally{await browser.close();}
