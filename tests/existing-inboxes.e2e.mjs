import {chromium} from 'playwright-core';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
const base=process.env.WEBXNI_PREVIEW_URL||'http://127.0.0.1:3100';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw Error('Local only');
await mkdir('artifacts',{recursive:true});
const output=await build({entryPoints:['src/worker/index.ts'],bundle:true,write:false,platform:'browser',format:'esm',target:'es2022'});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
const sql=JSON.parse(execFileSync('python3',['-c',`import sqlite3, pathlib,json
statements=[]
for f in sorted(pathlib.Path('migrations').glob('*.sql')):
 s=''
 for line in f.read_text().splitlines(True):
  s+=line
  if sqlite3.complete_statement(s):
   statements.append(s)
   s=''
 assert not s.strip(),f
print(json.dumps(statements))`]));
const key='a'.repeat(64),inbox='INBOX_'+key;
try{
  for(const width of [1440,390]){
    const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:output.outputFiles[0].text,compatibilityDate:'2026-12-08',
      cf:false,d1Databases:['WEBXNI_DB',inbox],bindings:{APP_ENV:'test',VAULT_KEY:randomBytes(32).toString('base64url')}}));
    const page=await browser.newPage({viewport:{width,height:960}}),errors=[];
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>errors.push(e.message));
    try{
      const db=await mf.getD1Database('WEBXNI_DB'),src=await mf.getD1Database(inbox);
      for(const stmt of sql)await db.prepare(stmt).run();
      await db.prepare(`INSERT INTO site_inventory(website_id,platform,domain_verified_at,deployment_verified_at) VALUES('daniels-main','repository',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`).run();
      await db.prepare(`INSERT INTO existing_inboxes(website_id,business_id,domain,project,source_key,template,mixed,enabled,approved_at,approved_by)
        VALUES('daniels-main','daniels','danielslockkey.com','daniels-lock-key-preview',?,'service',1,1,CURRENT_TIMESTAMP,'user-webxni-admin')`).bind(key).run();
      await src.prepare('CREATE TABLE website_leads(id TEXT PRIMARY KEY,created_at TEXT,name TEXT,phone TEXT,email TEXT,postal_code TEXT,service TEXT,message TEXT,source_path TEXT,ip_hash TEXT,status TEXT)').run();
      await src.prepare(`INSERT INTO website_leads VALUES ('test-a','2026-06-13T19:22:44Z','Sample Visitor','555-0100','test@example.test','12345','Sample service','Synthetic inquiry','/contact/','hidden','new'),
        ('test-b','2026-06-15T17:45:55Z','Example Visitor','555-0102','example@example.test','12345','Example service','Another inquiry','/contact/','hidden','new')`).run();
      await page.route('**/api/**',async route=>{
        const request=route.request(),url=new URL(request.url());
        const r=await mf.dispatchFetch('http://localhost:3100'+url.pathname+url.search,{method:request.method(),headers:{'content-type':'application/json'},body:request.postData()??undefined});
        const json=await r.json();
        if(!r.ok)errors.push([r.status,json.error]);
        await route.fulfill({status:r.status,json});
      });
      const button=name=>page.getByRole('button',{name,exact:true});
      await page.goto(base+'/?site=daniels-main&tab=inbox');
      await button('Check now').click();
      await page.getByText('Review submissions · 2').waitFor();
      assert.equal(await page.getByText('Sample Visitor').count(),0);
      await button('Review privately').first().click();
      await page.getByText('Sample Visitor').waitFor();
      await page.locator('#existing').evaluate(el=>el.scrollIntoView());
      await page.screenshot({path:'artifacts/queue-'+width+'.png'});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
      page.on('dialog',d=>d.accept());
      await button('Add to Leads').click();await page.getByText('Review submissions · 1').waitFor();
      await button('Review privately').click();
      await button('Dismiss submission').click();
      await page.getByText(/Dismissed. The original/).waitFor();
      await button('Pause imports').click();await button('Resume imports').waitFor();
      await page.reload();await button('Resume imports').waitFor();
      await button('Resume imports').click();await button('Pause imports').waitFor();
      await button('Check now').click();await page.getByText('Checked for new submissions.').waitFor();
      await button('Leads').click();
      await page.getByText('Sample Visitor').first().waitFor();
      assert.equal(await page.getByText('Example Visitor').count(),0);
      assert.equal(await db.prepare("SELECT count(*) n FROM leads WHERE id LIKE 'import-%'").first('n'),1);
      assert.equal(await db.prepare('SELECT count(*) n FROM lead_deliveries').first('n'),0);
      assert.equal(await src.prepare('SELECT count(*) n FROM website_leads').first('n'),2);
      assert.deepEqual(errors,[]);
      console.log('Independent D1 source, private review, approve, dismiss, pause, resume, repeated sync and lead list at',width);
    }catch(err){
      console.error(errors);await page.screenshot({path:'artifacts/queue-failure.png'});throw err;
    }finally{await page.close();await mf.dispose();}
  }
}finally{await browser.close();}
