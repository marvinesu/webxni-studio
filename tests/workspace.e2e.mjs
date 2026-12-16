import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Use a local test database for workspace tests');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
await mkdir('artifacts',{recursive:true});
const pilot=process.env.WEBXNI_PILOT_DIST;
export function button(page,label){return page.getByRole('button',{name:label,exact:true});}
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:940}});
    const buttonFor=name=>button(page,name);
    const bad=[];
    page.on('pageerror',e=>bad.push(e.message));
    page.on('response',r=>{if(r.url().includes('/api/')&&r.status()>=400)bad.push(r.status()+' '+new URL(r.url()).pathname);});
    page.setDefaultTimeout(7000);
    if(pilot)await page.route('https://danielslockkey.com/**',async route=>{
      const path=resolve(pilot,'.'+new URL(route.request().url()).pathname);
      if(!path.startsWith(resolve(pilot)+'/'))return route.abort();
      return route.fulfill({path}).catch(()=>route.abort());
    });
    const shot=async name=>{
      await page.evaluate(()=>document.fonts.ready);
      await page.screenshot({path:'artifacts/'+name+'-'+width+'.png'});
      const over=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      if(over>0)bad.push(name+' horizontal overflow '+over);
    };
    await page.goto(base);
    await page.getByRole('heading',{name:'Websites',exact:true}).waitFor();
    await shot('portfolio');
    const query=page.getByLabel('Find website');
    await query.fill('danielslockkey.com');
    await page.locator('.wx-dir-row').filter({hasText:'danielslockkey.com'}).first().click();
    await page.getByRole('heading',{name:'Pages',exact:true}).waitFor();
    await shot('pages');
    for(const [tab,heading] of [['Discovery',''],['SEO & insights','Site metrics'],['Assistant','Run history'],['Releases','Releases'],['Media','Project library'],['Blog','Blog workspace'],['Leads','Leads'],['Settings','Annual subscription'],['Connections',''],['Team & activity','Business activity']]){
      await buttonFor(tab).click();
      if(heading)await page.getByRole('heading',{name:heading,exact:true}).first().waitFor();
      if(tab==='SEO & insights')await page.getByText('Studio leads',{exact:true}).first().waitFor();
      if(tab==='Discovery'&&pilot)await buttonFor('Scan again').waitFor();
      if(tab==='Connections')await page.locator('.wx-service').first().waitFor();
      await page.waitForLoadState('networkidle');
      await shot('workspace-'+tab.toLowerCase().split(' ')[0]);
    }
    await buttonFor('Website').click();
    if(pilot){
      await buttonFor('Open editor').first().click();
      await page.getByRole('dialog',{name:'Page editor'}).waitFor();
      if(width<850)await buttonFor('Preview').click();
      const frame=page.frameLocator('iframe[title="Page preview"]');
      await frame.locator('h1').first().waitFor();
      await page.waitForLoadState('networkidle');
      assert(await frame.locator('script').count()===0);
      await shot('studio-editor');
      await buttonFor('Mobile').click();
      await shot('studio-mobile');
      if(width<850)await buttonFor('Edit').click();
      await buttonFor('Sections').click();
      await shot('studio-sections');
      await buttonFor('Review').click();
      await shot('studio-review');
      await buttonFor('Close page editor').click();
    }
    await buttonFor('Websites').click();
    await page.getByRole('heading',{name:'Websites',exact:true}).waitFor();
    console.log('Workspace flow',width,bad);
    assert.deepEqual(bad,[]);
    await page.close();
  }
}catch(e){
  const page=browser.contexts().at(-1)?.pages().at(-1);
  if(page){
    console.log((await page.locator('body').innerText()).slice(0,400));
    await page.screenshot({path:'artifacts/workspace-error.png'});
  }
  throw e;
}finally{await browser.close();}
