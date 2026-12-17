import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const base=process.env.WEBXNI_PREVIEW_URL;
if(!base||new URL(base).hostname!=='127.0.0.1')throw Error('Use a disposable local database.');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const edge={requests:410,notFound:43,clientErrors:60,serverErrors:7,visits:55,bytes:50000};
const vitals={clsPoor:0,clsGood:5,clsNeedsImprovement:0,lcpPoor:1,lcpNeedsImprovement:1,lcpGood:3,inpGood:0,inpPoor:0,inpNeedsImprovement:0};
const path='/articles/example-of-a-long-missing-page-in-a-site-map/';
const host='danielslockkey.com',id='daniels-main';
try{
  for(const width of [1440,390,320]){
    const page=await browser.newPage({viewport:{width,height:980}});
    const errors=[];
    page.setDefaultTimeout(8500);
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('https://**/*',r=>r.abort());
    const button=name=>page.getByRole('button',{name,exact:true});
    let checked=false;
    await page.route('**/studio/measurements*',async route=>{
      const req=route.request();
      if(req.method()==='POST'){
        assert.deepEqual(req.postDataJSON(),{action:'check-route',path});
        checked=true;
        return route.fulfill({json:{status:200,path}});
      }
      const days=Number(new URL(req.url()).searchParams.get('days'));
      const cloudflare=days===90?null:{days,hosts:[host],starts:days===28?'2026-03-04':'2026-03-25',ends:'2026-03-31',origin:'operator',
        capturedAt:'2026-04-01T03:22:45Z',checksum:'a'+days,edge,browserSampled:true,edgeSampled:true,
        browser:days===7?'unavailable':'reported',pageLoads:days===7?undefined:5,vitals:days===7?undefined:vitals,
        daily:[{date:'2026-03-31',edge}],routes:{checked:3,sampled:true,pages:[
          {path,requests:113,visits:33,notFound:43,serverErrors:0,ok:50},{path:'/',requests:50,visits:9,notFound:0,serverErrors:0,ok:50}]}};
      return route.fulfill({json:{days,channels:[],leads:{total:0},cloudflare,baselines:[],imports:[],
        checks:[{path,status:checked?200:404,checkedAt:'2026-04-01T03:44:10Z',source:'worker'}]}});
    });
    await page.goto(base+'/?site='+id+'&tab=insights');
    const panel=page.getByRole('region',{name:'Cloudflare Analytics'});
    await panel.getByText('1 public path needs review').waitFor();
    assert.equal(await panel.locator('.wx-series button').count(),28);
    await panel.locator('.wx-series button').first().click();
    await panel.getByText('No edge sample').waitFor();
    await panel.getByText('60% good').waitFor();
    await panel.getByText('No sample',{exact:true}).waitFor();
    await panel.getByText(/Public page activity/).click();
    await panel.getByLabel('404 or server errors').check();
    assert.equal(await panel.locator('.wx-paths .wx-row').count(),1);
    await button('Check again').click();
    await panel.getByText(/Public check · HTTP 200/).waitFor();
    assert.equal(await button('Check again').count(),0);
    await button('Review path').click();
    assert.equal(await page.getByLabel('Path to audit').inputValue(),path);
    const period=page.getByLabel('Reporting period');
    await period.selectOption('7');
    await panel.getByText('Unavailable',{exact:true}).waitFor();
    assert.equal(await panel.locator('.wx-series button').count(),7);
    await period.selectOption('90');
    await panel.getByText(/Choose 7 or 28 days for Cloudflare/).waitFor();
    await button('Connect for future reports').click();
    const key=page.getByLabel('Cloudflare read-only API token');
    await key.waitFor();
    assert.equal(await key.getAttribute('type'),'password');
    await page.route('**/studio/registry',route=>route.fulfill({json:{
      registeredDomain:host,expiresOn:'2033-01-12',checkedAt:'2026-04-01T03:27:43Z'}}));
    await page.goto(base+'/?site='+id+'&tab=settings');
    await button('Check registry').click();
    await button('Use registry date').click();
    const dns=page.getByLabel('Domain renewal date',{exact:true});
    assert.equal(await dns.inputValue(),'2033-01-12');
    await page.getByLabel('Match the domain renewal date').check();
    assert.equal(await page.getByLabel('Subscription renewal date').inputValue(),'2033-01-12');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    await page.reload();
    await dns.waitFor();
    assert.equal(await dns.inputValue(),'');
    assert.deepEqual(errors,[]);
    console.log('Traffic, browser samples, public response and unsaved registry suggestion at',width);
    await page.close();
  }
}finally{await browser.close();}
