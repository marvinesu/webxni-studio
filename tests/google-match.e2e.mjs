import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
  for(const width of [1440,390,320]){
    const page=await browser.newPage({viewport:{width,height:980}});
    const errors=[],calls=[];
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/api/portfolio?view=coverage',async route=>{
      const response=await route.fetch();
      const json=await response.json();
      await route.fulfill({response,json:{...json,googleConsent:true,setup:{...json.setup,google:true}}});
    });
    await page.route('**/api/portfolio?view=google',async route=>{
      const body=route.request().postDataJSON();
      calls.push(body);
      if(body.action==='link')return route.fulfill({json:{empty:body.proof==='gsc-www',daily:body.daily}});
      const gsc=(property,proof)=>({property,provider:'gsc',site:'daniels-main',label:property,proof});
      const matches=body.offset===0?[gsc('sc-domain:danielslockkey.com','gsc-domain'),gsc('https://www.danielslockkey.com/','gsc-www')]:
        [{site:'daniels-main',property:'properties/101',label:'Test Analytics property with a long account name',provider:'ga4',proof:'ga4',
          web:{observed:'G-TAGTEST001',ids:[width===320?'G-TAGTEST002':'G-TAGTEST001'],check:width===320?'different':'matches'}}];
      return route.fulfill({json:{matches,eligible:2,examined:body.offset?14:12,total:14,next:body.offset?null:12,warnings:[]}});
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    const overflow=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    await page.goto(base+'/?tab=coverage');
    await button('Review Google matches').click();
    await page.getByText(/14 Analytics properties checked/).waitFor();
    assert(await button('Connect selected (0)').isDisabled());
    if(width===320)assert(await button('Select unambiguous matches').isDisabled());
    else await button('Select unambiguous matches').click();
    assert.equal(await page.locator('#match-daniels-main-gsc').inputValue(),'');
    if(width===320){
      await page.getByText(/The IDs differ/).waitFor();
      assert.equal(await page.locator('#match-daniels-main-ga4').inputValue(),'');
      await page.locator('#match-daniels-main-ga4').selectOption('ga4');
    }else await page.getByText(/The public tag matches/).waitFor();
    assert(await button('Connect selected (1)').isVisible());
    await page.locator('#match-daniels-main-gsc').selectOption('gsc-www');
    await page.getByLabel(/Refresh the selected reports/).check();
    await overflow();
    await page.locator('.wc-google').screenshot({path:'artifacts/google-match-'+width+'.png'});
    await button('Connect selected (2)').click();
    await button('Show 2 updated connections').waitFor();
    await overflow();
    assert.deepEqual(calls,[{action:'match',offset:0},{action:'match',offset:12},{action:'link',proof:'gsc-www',daily:true},{action:'link',proof:'ga4',daily:true}]);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Review, choose, refresh, import at',width);
  }
}finally{await browser.close();}
