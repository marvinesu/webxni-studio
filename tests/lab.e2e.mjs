import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {mkdir} from 'node:fs/promises';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Local Studio only.');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
await mkdir('artifacts',{recursive:true});
const fixtures=['mobile','desktop'].map((device,i)=>({name:device+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
  schema:1,tool:'studio-chromium',url:'https://danielslockkey.com/',capturedAt:new Date().toISOString(),htmlHash:'a'.repeat(64),
  device,browser:'156.0.0.0',width:i?1440:390,height:915,
  timing:{ttfb:500,fcp:1100,lcp:1720,cls:.1,load:2400},network:{loaded:35,blocked:4,failed:0,decodedBytes:2500000},
  rendering:{h1:1,main:1,words:280,overflow:0,brokenImages:0,errors:0},
  accessibility:{engine:'4.14.1',violations:[{id:'label',nodes:1,impact:'serious',description:'Test recommendation',elements:['body > main > form > input']}],passes:36,incomplete:4}
}))}));
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:940}});
    const errors=[];
    page.setDefaultTimeout(15000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400&&r.url().includes('/api/'))errors.push(r.status()+' '+new URL(r.url()).pathname);});
    await page.goto(base+'/?site=daniels-main&tab=insights');
    const panel=page.locator('.wx-lab');
    await panel.getByText('Browser checks').waitFor();
    if(width===1440){
      await panel.getByText('Add a browser report').click();
      await panel.locator('input[type="file"]').setInputFiles(fixtures);
      await panel.getByText(/Reports saved/).waitFor();
      await page.reload();
    }
    await panel.getByText(/Mobile · 390/).waitFor();
    await panel.getByText(/Desktop · 1440/).waitFor();
    await panel.locator('summary').filter({hasText:/Rendering and/}).first().click();
    await panel.getByText('Test recommendation').first().waitFor();
    await panel.screenshot({path:'artifacts/lab-'+width+'.png'});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Authorized upload, history and details verified at',width);
  }
}finally{await browser.close();}
