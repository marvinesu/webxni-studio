import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Use a local database');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const sourcePaths=['/','/services/','/about/','/apartments/','/locations/'];
const brief={audience:'Example customers',intent:'A service guide',outline:[],primaryKeyword:'Example guide'};
const content={body:'Example guide for the local area.\n## Services\nSee the coverage listed in the service area guide.',metaTitle:'Local service guide',metaDescription:'Learn what to check.'};
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:980}});
    await page.route('https://**/*',route=>route.abort());
    const errors=[];
    page.on('response',async r=>{if(r.url().includes('/api/')&&r.status()>=400)console.log(r.status(),new URL(r.url()).pathname,(await r.json().catch(()=>({}))).error);});
    page.setDefaultTimeout(8500);page.on('pageerror',err=>errors.push(err.message));
    const button=name=>page.getByRole('button',{name,exact:true});
    const title='Fictional review article '+width+' '+Date.now();
    const urls=sourcePaths.slice(0,4).map(p=>'https://danielslockkey.com'+p);
    const write=await page.request.post(base+'/api/businesses/daniels/blog/posts',{data:{
      websiteId:'daniels-main',title,slug:'guide-'+width+'-'+Date.now(),stage:'draft',brief,content,
      research:{notes:'Read the supporting pages.',sources:urls.map(url=>({url}))}
    }});
    assert(write.ok(),String(write.status()));
    const articleId=(await write.json()).post.id,job={id:randomUUID(),state:'completed',kind:'assist',trigger:'manual',
      createdAt:new Date().toISOString(),requestedBy:'Fictional owner',attempts:1,result:{summary:'Fictional blog request',articleId}};
    let created=false,submitted;
    // No live credentials. Only the paid model and its run log use a fixture.
    await page.route('**/studio/agent*',async route=>{
      const req=route.request();
      if(req.method()==='POST'){
        created=true;submitted=req.postDataJSON().task;
        return route.fulfill({json:job});
      }
      if(req.url().includes('job='))return route.fulfill({json:{...job,history:[]}});
      return route.fulfill({json:{profile:{provider:'openai',tools:['assist','draft','research'],facts:'',restrictions:'',voice:'',enabled:true},
        sources:sourcePaths,keys:[],jobs:created?[job]:[],schedules:[]}});
    });
    await page.goto(base+'/?site=daniels-main&tab=agent');
    await page.getByRole('combobox',{name:'Task',exact:true}).selectOption('assist');
    await page.getByRole('combobox',{name:'Request',exact:true}).selectOption('article');
    const choice=page.getByLabel('Supporting pages');
    for(const path of sourcePaths.slice(1,4))await choice.selectOption(path);
    assert(await choice.isDisabled());
    await button('Remove /apartments/').click();
    await choice.selectOption('/apartments/');
    await page.getByLabel('Instructions').fill('Write an article with these tested example sources.');
    const history=page.getByLabel(/latest historical totals/);
    assert.equal(await history.isChecked(),false);
    await history.check();
    await button('Run with openai').click();
    const details=page.locator('.wx-task').first();
    await details.locator('summary').click();
    assert.deepEqual(submitted.sources,sourcePaths.slice(1,4));
    assert.equal(submitted.useHistory,true);
    await button('Review in Blog').click();
    const field=page.getByLabel('Article title');
    await field.waitFor();
    assert.equal(await field.inputValue(),title);
    assert.equal(new URL(page.url()).searchParams.get('post'),articleId);
    await page.reload();
    await field.waitFor();
    assert.equal(await field.inputValue(),title);
    assert.equal(await page.getByLabel('Sources — one URL per line').inputValue(),urls.join('\n'));
    await page.getByRole('combobox',{name:'Stage',exact:true}).selectOption('review');
    await button('Save draft').click();
    await button('Prepare saved article').waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    await page.locator('#blog-editor').screenshot({path:'artifacts/blog-article-'+width+'.png'});
    await button('Prepare saved article').click();
    await page.waitForURL(/doc=/);
    if(width<700)await button('Preview').click();
    await page.frameLocator('iframe[title="Page preview"]').getByText('See the coverage listed in the service area guide.').waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    assert.deepEqual(errors,[]);
    console.log('Source selection, article link, reload, review and editor preview at',width);
    await page.close();
  }
}finally{await browser.close();}
