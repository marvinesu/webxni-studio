import {usePortfolio} from './portfolio-browser.mjs';
import assert from 'node:assert/strict';

await usePortfolio('public-posts',async({page,button,screens})=>{
  const open=async()=>{
    await page.goto('/?site=example-posts&tab=insights#wordpress-posts');
    await page.getByText('2 need review',{exact:true}).waitFor();
    await page.getByLabel('Filter public posts').selectOption('repeat');
    await page.getByLabel('Search public posts').fill('sample-1');
    const row=page.locator('.wx-post-row');
    assert.equal(await row.count(),1);
    await row.locator('summary').click();
    await page.getByText('Matching body · #2').waitFor();
  };
  await open();
  await screens('review');
  const save=async()=>{
    await button('Save research brief').click();
    const notes=page.getByLabel('Research notes');
    await notes.waitFor();
    assert.match(await notes.inputValue(),/WordPress post 1 · https:\/\/posts\.example\.com\/sample-1\//);
    assert.match(await notes.inputValue(),/normalized body also appeared in posts 2/);
    assert.match(await page.getByLabel('Sources — one URL per line').inputValue(),/\/sample-2\//);
    const id=new URL(page.url()).searchParams.get('post');
    assert.match(id,/^[a-f0-9-]{36}$/);
    return id;
  };
  const id=await save();
  await page.reload();await page.getByLabel('Research notes').waitFor();
  await open();
  assert.equal(await save(),id);
  console.log('WordPress filtering, original evidence, persistent brief and deduplication verified.');
});
