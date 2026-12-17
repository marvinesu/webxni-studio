import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
const base=process.env.WEBXNI_PREVIEW_URL??'http://127.0.0.1:3100';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
await mkdir('artifacts',{recursive:true});
try {
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:940}});
    const failed=[];
    page.setDefaultTimeout(5500);
    page.on('pageerror',err=>failed.push(err.message));
    await page.route('**/fonts.googleapis.com/**',route=>route.abort());
    await page.goto(base+'/?setup=1');
    await page.getByText('GitHub App',{exact:true}).waitFor({timeout:12000});
    await page.screenshot({path:'artifacts/setup-'+width+'.png'});
    await page.locator('summary').filter({hasText:'Google Search Console'}).click();
    await page.locator('.wx-code').waitFor({timeout:5000});
    assert((await page.locator('.wx-code').innerText()).includes('/api/integrations/google/callback'));
    await page.locator('summary').filter({hasText:'Microsoft Clarity'}).click();
    const input=page.getByLabel('Data Export API token');
    assert.equal(await input.getAttribute('type'),'password');
    await input.fill('discard-on-site-change');
    await page.getByLabel('Website',{exact:true}).selectOption('caliview-main');
    await page.getByText('Data for caliviewbuilders.com',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Data Export API token').inputValue(),'');
    for (const summary of await page.locator('.wx-service>summary').all()) await summary.click();
    await page.screenshot({path:'artifacts/connections-'+width+'.png',fullPage:true});
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    assert.equal(overflow,0,'Overflow at '+width);
    await page.goto(base+'/?setup=clarity&site=unavailable-private-site');
    await page.getByText(/This website is unavailable/).waitFor();
    assert.equal(await page.locator('.wx-service').count(),0);
    await page.goto(base+'/?setup=wordpress');
    await page.getByText(/Choose the website that owns/).waitFor();
    assert.equal(await page.locator('input[type=password]').count(),0);
    await page.getByLabel('Website',{exact:true}).selectOption('caliview-main');
    await page.getByLabel('Application password',{exact:true}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('setup'),'wordpress');
    assert.equal(new URL(page.url()).searchParams.get('site'),'caliview-main');
    await page.getByLabel('Application password',{exact:true}).fill('local-only-example');
    await page.getByLabel('Website',{exact:true}).selectOption('caliview-landscape');
    await page.getByText('Data for caliviewlandscape.com',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Application password',{exact:true}).inputValue(),'');
    assert.deepEqual(failed,[]);
    console.log('Connections verified',width);
    await page.close();
  }
}finally{await browser.close();}
