import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('Use a local Studio database');
const id=process.env.WEBXNI_TEST_SITE||'daniels-main';
const example=[1,3].map(n=>({schema:1,kind:'search-console-month',property:'https://danielslockkey.com/',
  month:'2026-0'+n,received:'2026-0'+(n+1)+'-01',clicks:20*n,impressions:'1.5K',firstPages:n,desktop:6*n,mobile:14*n,tablet:0,
  topPages:[{path:'/',clicks:15*n}]}));
const data=process.env.WEBXNI_TEST_REPORTS?JSON.parse(await readFile(process.env.WEBXNI_TEST_REPORTS,'utf8')):example;
const domain=new URL(data[0].property).hostname;
await mkdir('artifacts',{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:980}});
    const errors=[];
    page.setDefaultTimeout(12000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400&&r.url().includes('/api/'))errors.push(r.status()+' '+new URL(r.url()).pathname);});
    const panel=page.locator('.wx-digests');
    await page.goto(base+'/?site='+id+'&tab=insights');
    if(width===1440){
      await panel.getByText('Import historical reports').click();
      await panel.getByLabel('Report file').setInputFiles({name:'reports.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
      await panel.getByRole('button',{name:'Import for '+domain}).click();
      await panel.getByText(/already on file/).waitFor();
      await page.reload();
    }
    await panel.getByText('Historical reports',{exact:true}).waitFor();
    assert.equal(await panel.locator('summary').filter({hasText:/web clicks/}).count(),data.length);
    await panel.getByText('No report',{exact:true}).first().waitFor();
    await panel.locator('summary').filter({hasText:/web clicks/}).first().click();
    await panel.getByText('Top pages by web clicks').first().waitFor();
    await panel.screenshot({path:'artifacts/imports-'+width+'.png'});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Per-site historical summaries verified',width);
  }
}finally{await browser.close();}
