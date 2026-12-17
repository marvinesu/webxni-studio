import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {unzipSync,strFromU8} from 'fflate';
import {join} from 'node:path';

const base=process.env.WEBXNI_PREVIEW_URL;
if(!base||new URL(base).hostname!=='127.0.0.1')throw Error('Requires disposable Studio.');
const source=await readFile(join(process.env.WEBXNI_TEST_MEDIA,'layout.html'));
const hash=value=>createHash('sha256').update(value).digest('hex');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:980}});
    const errors=[],checks=[];
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://**/*',route=>route.abort());
    page.on('request',r=>{
      if(r.url().endsWith('/review-package'))checks.push(r.postDataJSON());
      if(r.postData()?.includes('originalScriptIsInert'))errors.push('Sent HTML to Studio');
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    await page.goto(base+'/?site=caliview-landscape');
    if(width===1440){
      await button('Check layout').click();
      await button('Review homepage').click();
      await button('Approve and import page').click();
    }else await button('Open editor').click();
    const title='Fictional project in a test build '+width;
    await page.getByLabel('Main heading').fill(title);
    await button('Save draft').click();
    await page.getByText(/Draft saved/).waitFor();
    await button('Review').click();
    await button('Request review').click();
    await button('Accept this revision').click();
    await page.getByText('Prepare files for a test build',{exact:true}).click();
    const input=page.getByLabel('Original build HTML');
    const prepare=button('Verify and prepare files');
    const select=buffer=>input.setInputFiles({name:'index.html',mimeType:'text/html',buffer});
    assert(await prepare.isDisabled());
    await select(Buffer.concat([source,Buffer.from(' ')]));
    await prepare.click();
    await page.getByText(/Build mismatch/).waitFor();
    await select(source);
    const received=page.waitForEvent('download');
    await prepare.click();
    const zip=await received;
    assert.match(zip.suggestedFilename(),/^caliviewlandscape\.com-build-review-[0-9a-f]{12}\.zip$/);
    const files=unzipSync(new Uint8Array(await readFile(await zip.path())));
    const approval=JSON.parse(strFromU8(files['receipt.json']));
    assert.equal(approval.publicationAuthorized,false);
    assert.equal(approval.inputSha256,hash(source));
    assert.equal(approval.outputSha256,hash(files['files/index.html']));
    assert.equal(approval.review,checks[1].hash);
    assert.equal(checks.length,2);
    assert.equal(checks[1].buildSource,hash(source));
    assert(strFromU8(files['files/index.html']).includes('<h1>'+title+'</h1>'));
    assert(strFromU8(files['files/index.html']).includes('window.originalScriptIsInert=true;'));
    assert.equal(await page.evaluate(()=>window.originalScriptIsInert),undefined);
    const frame=page.frameLocator('iframe[title="Page preview"]');
    if(width>700)assert.equal(await frame.locator('script').count(),0);
    await page.getByText(/Build files verified/).waitFor();
    await input.scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    assert.equal(await page.locator('.wx-inspector-body').evaluate(e=>e.scrollWidth>e.clientWidth+1),false);
    await page.screenshot({path:'artifacts/build-proposal-'+width+'.png'});
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Static import, review, drift refusal, local-only HTML and checked output at',width);
  }
}finally{await browser.close();}
