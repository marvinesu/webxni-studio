import {usePortfolio} from './portfolio-browser.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

await usePortfolio('priorities',async({page,screens,button})=>{
  const writes=[];
  page.on('request',request=>{
    if(request.method()!=='GET')writes.push(request.method()+' '+new URL(request.url()).pathname);
  });
  await page.goto('/');
  await page.getByRole('link',{name:'Site priorities',exact:true}).click();
  const website=page.getByRole('article',{name:'priorities.example.org'});
  await website.waitFor();
  const search=page.getByRole('searchbox',{name:'Find website'});
  await search.fill('unknown.example.xyz');
  await page.getByText(/No sites match/).waitFor();
  await search.fill('PRIORITY EXAMPLE');
  await page.getByRole('button',{name:/^Homepage errors/}).click();
  assert.equal(new URL(page.url()).searchParams.get('topic'),'availability');
  assert.equal(await page.getByRole('article').count(),1);
  const evidence=await website.innerText();
  for(const value of ['6 of 600','HTTP 500 · 5','HTTP 522 · 1','Highest error count · 5','HTTP 200','60% good','sampled estimates'])
    assert(evidence.includes(value),value);
  await screens('homepage');
  await page.evaluate(readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'),'utf8'));
  assert.deepEqual(await page.evaluate(async()=>{
    const r=await window.axe.run(document.querySelector('.wpq'),{
      runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']},
    });
    return r.violations.map(v=>[v.id,v.nodes.map(n=>n.target)]);
  }),[]);
  await page.reload();
  await website.waitFor();
  assert.equal(await page.getByRole('button',{name:/^Homepage errors/}).getAttribute('aria-pressed'),'true');
  await website.getByRole('link',{name:'Prepare AI request'}).click();
  const request=page.getByLabel('Instructions');
  assert.match(await request.inputValue(),/homepage reliability/);
  assert.equal(new URL(page.url()).searchParams.get('site'),'priority-example');
  assert.equal(await page.getByLabel(/latest historical totals/).isChecked(),false);
  assert.equal(await page.getByLabel('Frequency').inputValue(),'0');
  await request.fill('Edited private review');
  await button('Run with anthropic').waitFor();
  await page.goBack();
  await page.getByRole('button',{name:/^Loading speed/}).click();
  await website.getByText(/Check main content loading/).waitFor();
  await button('Reload saved data').click();
  await website.getByRole('link',{name:'Prepare AI request'}).click();
  assert.match(await request.inputValue(),/mobile speed/);
  await page.goto('/?tab=priorities&topic=contact');
  await website.getByText('Verify phone destinations').waitFor();
  assert.equal(await page.getByRole('button',{name:/^Phone links/}).getAttribute('aria-pressed'),'true');
  assert(!(await website.innerText()).includes('0140'));
  await website.getByRole('link',{name:'SEO & insights'}).click();
  const current=new URL(page.url());
  assert.equal(current.searchParams.get('site'),'priority-example');
  assert.match(current.searchParams.get('audit'),/^[a-f0-9-]{36}$/);
  const flag=page.getByText('Phone link 1 · Elementor document 21 · Widget abc7890');
  await flag.waitFor();
  await page.getByText(/Link text ends in 0140.*ending in 0159/).waitFor();
  await page.getByText('The destination is empty or looks like an example number.').waitFor();
  assert.equal(await page.locator('a[href^="tel:"]').count(),0);
  assert(!(await page.locator('body').innerText()).includes('2065550159'));
  await flag.scrollIntoViewIfNeeded();
  await screens('phone-links');
  await page.goBack();
  await website.getByRole('link',{name:'Prepare AI request'}).click();
  assert.match(await request.inputValue(),/phone-link observations/);
  assert.equal(await page.getByLabel(/latest historical totals/).isChecked(),false);
  assert.equal(await page.getByLabel('Frequency').inputValue(),'0');
  await page.goto('/?site=priority-example&tab=agent&focus=untrusted');
  await button('Run now').waitFor();
  assert.equal(await request.count(),0);
  assert.deepEqual(writes,[]);
  console.log('Priorities, read-only links, scoped homepage evidence, accessible filters and editable requests verified.');
});
