import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:960}}),errors=[];
    page.setDefaultTimeout(7500);
    page.on('pageerror',e=>errors.push(e.message));
    const domain='managed-'+Date.now().toString(36)+'.example.test';
    await page.route('**/studio/connections',async route=>{
      const response=await route.fetch();
      const json=await response.json();
      const hosts=[{domain,wordpress:1,annualDate:'2032-04-09'},
        {domain:'alias.example.test',websiteId:'daniels-main',matchedDomain:'danielslockkey.com',match:'alias'},
        {domain:'danielslockkey.com',websiteId:'daniels-main',wordpress:1,matchedDomain:'danielslockkey.com',match:'domain'}];
      await route.fulfill({response,json:{...json,platform:{...json.platform,hosts,hostinger:true}}});
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    await page.goto(base+'/?setup=1&site=daniels-main');
    await page.locator('.wx-service>summary').filter({hasText:'Hostinger'}).click();
    await page.getByText(/Alias of danielslockkey/).waitFor();
    assert.equal(await button('Start onboarding').count(),1);
    await page.locator('.wx-service').filter({hasText:'Find a hosted website'}).screenshot({path:'artifacts/hosting-'+width+'.png'});
    await page.getByLabel('Find a hosted website').fill('managed');
    await button('Start onboarding').click();
    const popup=page.getByRole('dialog');
    await popup.getByLabel('Business',{exact:true}).selectOption('demo-alpha');
    const input=popup.getByLabel('Domain',{exact:true});
    assert.equal(await input.inputValue(),domain);assert(!(await input.isEditable()));
    await popup.getByLabel('Website name').fill('Sample managed root');
    await button('Save onboarding draft').click();
    await button('Approve details').click();
    await button('Register website').click();
    await page.getByText(/custom · registered/).waitFor();
    await popup.getByText('Open site settings',{exact:true}).click();
    await page.getByText('Verify your domain',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Hostinger to onboarding, registration and verification at',width);
  }
}finally{await browser.close();}
