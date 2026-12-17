import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Local tests only.');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
await mkdir('artifacts',{recursive:true});
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:920}});
    const button=name=>page.getByRole('button',{name,exact:true});
    const writes=[],errors=[];
    let saved=false;
    page.setDefaultTimeout(9000);
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/studio/connections',async route=>{
      const req=route.request();
      if(req.method()==='GET'){
        const response=await route.fetch();
        const json=await response.json();
        return route.fulfill({response,json:{...json,googleConfigured:saved,googleConsent:false}});
      }
      writes.push(req.postDataJSON());saved=true;
      return route.fulfill({status:200,json:{ok:true}});
    });
    await page.goto(base+'/?setup=google&site=daniels-main');
    const upload=page.getByLabel('Google web client JSON');
    await upload.waitFor();
    const callback=await page.locator('.wx-code').textContent();
    assert.match(callback,/\/api\/integrations\/google\/callback$/);
    const secret='fake-long-secret';
    const id='123.apps.googleusercontent.com';
    const web={client_id:id,client_secret:secret,project_id:'irrelevant',redirect_uris:[callback]};
    const choose=async payload=>{
      await upload.setInputFiles({name:'fictitious.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
      await button('Check and save client').click();
      assert.equal(await upload.inputValue(),'');
    };
    await choose({installed:web});
    await page.getByText(/Choose the JSON for/).waitFor();
    await choose({web:{...web,redirect_uris:['https://example.invalid/']}});
    await page.getByText(/missing this exact redirect URI/).waitFor();
    await choose({web:{...web,redirect_uris:[callback,'https://example.invalid'+new URL(callback).pathname]}});
    await page.getByText(/separate Google web client/).waitFor();
    assert.deepEqual(writes,[]);
    await choose({web,extra:'unrelated'});
    await button('Continue with Google').waitFor();
    assert.deepEqual(writes,[{action:'google-client',clientId:id,clientSecret:secret}]);
    assert.equal((await page.content()).includes(secret),false);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    assert.deepEqual(errors,[]);
    await page.screenshot({path:'artifacts/client-setup-'+width+'.png'});
    await page.goto(base+'/?setup=google&site=daniels-main&google=account-mismatch');
    await page.getByText(/Google did not confirm your Studio email/).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    console.log('Local client setup and account mismatch · '+width);
    await page.close();
  }
}finally{await browser.close();}
