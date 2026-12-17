import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const base=process.env.WEBXNI_PREVIEW_URL;
if(!base||new URL(base).hostname!=='127.0.0.1')throw Error('Use a disposable local database.');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const site='daniels-main',host='danielslockkey.com';
const hosts=[host,'www.'+host],key='fictional-portfolio-token',proof='fictional-opaque-choice';
try{
  for(const width of [1440,390,320]){
    const page=await browser.newPage({viewport:{width,height:990}});
    const errors=[],actions=[];
    page.setDefaultTimeout(8500);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://**/*',r=>r.abort());
    await page.route('**/api/portfolio?view=cloudflare',async route=>{
      const body=route.request().postDataJSON();actions.push(body);
      return route.fulfill({json:body.action==='match'?{eligible:3,expires:Date.now()+1200000,truncated:false,
        matches:[{site,hosts,zoneName:host,proof},{site:'gone',hosts:['missing.example.org'],zoneName:'example.org',proof}]}:
        {daily:body.daily,browser:'reported',empty:false}});
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    await page.goto(base+'/?tab=coverage');
    await button('Match Cloudflare zones').click();
    const input=page.getByLabel('Cloudflare portfolio token');
    assert.equal(await input.getAttribute('type'),'password');
    await input.fill(key);
    await button('Check zones').click();
    const choice=page.getByLabel('Include '+host,{exact:true});await choice.waitFor();
    assert.deepEqual(actions,[{action:'match',key}]);
    assert(!await choice.isChecked());
    assert.equal(await button('Connect websites (0)').isDisabled(),true);
    assert.equal(await page.getByText('missing.example.org').count(),0);
    assert.equal(await input.count(),0);
    assert(!await page.evaluate(([key,proof])=>[document.body.innerHTML,location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)]
      .some(v=>v.includes(key)||v.includes(proof)),[key,proof]));
    await button('Select all matched sites').click();
    assert(await choice.isChecked());
    await button('Clear site selection').click();
    await choice.check();
    const daily=page.getByLabel('Refresh the latest 28 days daily',{exact:false});
    assert(!await daily.isChecked());
    if(width!==390)await daily.check();
    await page.locator('.wc-zones').screenshot({path:'artifacts/cloudflare-match-'+width+'.png'});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    await button('Connect websites (1)').click();
    await page.getByText(/1 connected. 0 need attention/).waitFor();
    assert.deepEqual(actions[1],{action:'link',site,hosts,proof,daily:width!==390});
    assert(await choice.isDisabled());
    await button('Show updated connections').click();
    await button('Match Cloudflare zones').waitFor();
    assert.equal(actions.length,2);
    assert.deepEqual(errors,[]);
    console.log('Cloudflare review, selection and schedule',width);
    await page.close();
  }
}finally{await browser.close();}
