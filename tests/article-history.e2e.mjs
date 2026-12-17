import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const base=process.env.WEBXNI_PREVIEW_URL;
if (!base || !['127.0.0.1','localhost'].includes(new URL(base).hostname)) throw Error('Local Studio only');
const axe=createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const brief={intent:'Compare text without losing the original.',audience:'Example customers'};
const initial='Get a written estimate.\r\n\r\n## Before you call\r\n- **Check** the address\r\n- Read the terms\r\n\r\n<script>window.unwanted=true</script>';
const content={body:initial,metaTitle:'Reader test',metaDescription:'Compare two versions safely.'};
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const editor=page=>page.locator('#blog-editor');
const byLabel=(page,name)=>page.getByLabel(name);
async function validate(page) {
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  const violations=await page.evaluate(async()=>{
    const result=await window.axe.run(document.querySelector('#blog-editor'),{
      runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},
    });
    return result.violations.map(row=>({id:row.id,nodes:row.nodes.map(item=>item.target)}));
  });
  assert.deepEqual(violations,[]);
}
try {
  for (const width of [1440,915,390,320]) {
    const context=await browser.newContext({viewport:{width,height:970},bypassCSP:true});
    const errors=[], external=[];
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==new URL(base).origin){external.push(url.hostname);return route.abort();}
      return route.continue();
    });
    const title='Fictional comparison '+width;
    const post=await context.request.post(base+'/api/businesses/daniels/blog/posts',{data:{
      websiteId:'daniels-main',title,slug:'history-'+randomUUID(),stage:'draft',brief,content,
      research:{notes:'Private working notes',sources:[{url:'https://example.org/facts'}]},
    }});
    assert.equal(post.status(),201);
    const {id}=(await post.json()).post;
    async function open() {
      const page=await context.newPage();
      page.setDefaultTimeout(9500);
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(base+'/?site=daniels-main&tab=blog&post='+id);
      try { await byLabel(page,'Article body').waitFor(); }
      catch(error) {
        console.log({external,errors,location:new URL(page.url()).search,article:await editor(page).count(),
          notice:await page.getByRole('alert').allTextContents()});
        throw error;
      }
      await page.addScriptTag({path:axe});
      return page;
    }
    const page=await open();
    await button(page,'Reading view').click();
    const article=page.getByRole('article',{name:'Private article'});
    await article.getByText('• Check the address',{exact:true}).waitFor();
    assert(!(await article.innerText()).includes('**'));
    assert.equal(await article.locator('script, img, a').count(),0);
    assert.equal(await page.evaluate(()=>window.unwanted),undefined);
    assert.equal(await page.getByRole('link',{name:'https://example.org/facts'}).getAttribute('rel'),'noreferrer noopener');
    await validate(page);
    await button(page,'Edit draft').click();
    const original=initial.replace(/\r\n/g,'\n');
    assert.equal(await byLabel(page,'Article body').inputValue(),original);
    const other=width===390 ? await open() : undefined;
    const updated='A replacement paragraph with the new ' + 'x'.repeat(165);
    await byLabel(page,'Article body').fill(updated);
    if(width===1440){
      assert(await page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true}))));
      let guarded=false;
      page.once('dialog',async dialog=>{guarded=dialog.type()==='confirm';await dialog.dismiss();});
      await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Media'}).click();
      assert(guarded);
      assert.equal(await byLabel(page,'Article body').inputValue(),updated);
    }
    await button(page,'Reading view').click();
    await editor(page).getByText('Unsaved copy').waitFor();
    await button(page,'Edit draft').click();
    await button(page,'Save draft').click();
    await editor(page).getByText('Version 2 · draft',{exact:true}).waitFor();
    assert(await page.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))));
    await button(page,'Saved versions').click();
    await button(page,'Compare version 1').click();
    const compare=page.getByLabel('Compare saved versions');
    await compare.getByText(updated,{exact:true}).waitFor();
    assert((await compare.innerText()).includes('**Check**'));
    await validate(page);
    if(other) {
      const pending='Unsaved local changes';
      const field=byLabel(other,'Article body');
      await field.fill(pending);
      await button(other,'Save draft').click();
      await editor(other).getByRole('alert').filter({hasText:/draft has changed/}).waitFor();
      assert.equal(await field.inputValue(),pending);
      await button(other,'Saved versions').click();
      other.once('dialog',dialog=>dialog.accept());
      await button(other,'Load current version').click();
      await field.waitFor();
      assert.equal(await field.inputValue(),updated);
      await other.close();
    }
    page.once('dialog',dialog=>dialog.accept());
    await button(page,'Restore version 1 as draft').click();
    await editor(page).getByText('Version 1 restored as draft version 3. Nothing was published.').waitFor();
    await page.reload();
    await editor(page).getByText('Version 3 · draft',{exact:true}).waitFor();
    assert.equal(await byLabel(page,'Article body').inputValue(),original);
    assert.equal(await byLabel(page,'Research notes').inputValue(),'Private working notes');
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    console.log('Private reading view and version comparison, restore, reload, layout and accessibility at',width);
    await context.close();
  }
} finally { await browser.close(); }
