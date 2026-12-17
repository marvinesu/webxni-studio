import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

export async function usePortfolio(suite,fn){
  const base=process.env.WEBXNI_PREVIEW_URL;
  if(!base||new URL(base).hostname!=='127.0.0.1')throw Error('Run this suite inside the disposable browser harness.');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const page=await browser.newPage({viewport:{width:915,height:985},baseURL:base});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400&&r.url().includes('/api/'))errors.push(r.status()+' '+r.url());});
  await page.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.origin===base||!u.protocol.startsWith('http'))return route.continue();
    errors.push('Unexpected external request to '+u.hostname);
    return route.abort();
  });
  page.setDefaultTimeout(7200);
  const button=name=>page.getByRole('button',{name,exact:true});
  async function screens(label,anchor){
    await page.evaluate(()=>document.fonts.ready);
    for(const width of [1440,915,390,320]){
      await page.setViewportSize({width,height:985});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      if(anchor)await anchor.evaluate(n=>n.scrollIntoView({block:'start'}));
      await page.screenshot({path:'artifacts/'+suite+'-'+label+'-'+width+'.png'});
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      if(overflow)console.log(await page.evaluate(()=>Array.from(document.querySelectorAll('body *'))
        .filter(n=>n.getBoundingClientRect().right>innerWidth+2).map(n=>[n.tagName,n.className,n.clientWidth]).slice(0,12)));
      assert.equal(overflow,0,label+' overflow at '+width);
    }
  }
  try{
    await fn({page,button,screens});
    assert.deepEqual(errors,[]);
  }catch(e){
    console.log(errors,(await page.locator('body').innerText()).slice(-490));
    await page.screenshot({path:'artifacts/'+suite+'-failure.png'});
    throw e;
  }finally{await browser.close();}
}
