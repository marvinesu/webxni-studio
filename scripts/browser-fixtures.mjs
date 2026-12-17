// Local process only. Do not import this module in the Worker.
import {html} from '../tests/sample-site';
import {renderer} from '../src/worker/documents';
import {unpack,buildKey} from '../src/worker/build-package';
import {digest} from '../src/worker/policy';
import {randomUUID} from 'node:crypto';
import {zipSync} from 'fflate';
import {readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

export const site='daniels-main',domain='danielslockkey.com',head='5'.repeat(40);
export function createDemo(dir){
  mkdirSync(join(dir,'images'),{recursive:true});
  const still=join(dir,'fixture.png');
  // Small, synthetic color bars. The suite never needs real customer media.
  for(const [out,opts] of [[still,['-frames:v','1','-threads','1']], [join(dir,'fixture.mp4'),['-t','1','-vcodec','mpeg4']]]){
    execFileSync('ffmpeg',['-nostdin','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x240:rate=24',...opts,out]);
  }
  writeFileSync(join(dir,'images/example.png'),readFileSync(still));
  writeFileSync(join(dir,'index.html'),html.replace('example.jpg','example.png').replace('<body>','<body><div class="hamburger-lines"><i></i></div>'));
  writeFileSync(join(dir,'layout.html'),html.replaceAll('danielslockkey.com','caliviewlandscape.com')
    .replace('</body>','<script>window.originalScriptIsInert=true;</script></body>'));
  writeFileSync(join(dir,'theme.css'),'body{margin:0;font:18px system-ui} main{padding:20px} img,video{max-width:100%}.hamburger-lines i{display:block;width:20px;height:3px;background:#00424a}');
  writeFileSync(join(dir,'studio-build.json'),JSON.stringify({version:1,site,domain,adapter:'astro-structured',renderer,commit:head,pages:{}}));
}

export async function seed(mf,dist){
  const db=await mf.getD1Database('WEBXNI_DB');
  const sql=JSON.parse(execFileSync('python3',['-c',`import pathlib,sqlite3,json
out=[]
for f in sorted(pathlib.Path("migrations").glob("*.sql")):
  s=""
  for line in f.read_text().splitlines(True):
    s+=line
    if sqlite3.complete_statement(s):
      out.append(s)
      s=""
  assert not s.strip(),f
print(json.dumps(out))`]));
  for(const statement of sql)await db.prepare(statement).run();
  await db.prepare("INSERT INTO site_inventory(website_id,platform) VALUES('caliview-landscape','repository')").run();
  const root='http://127.0.0.1:3100/api/businesses/daniels/websites/'+site;
  const api=async(path,body)=>{
    const response=await mf.dispatchFetch(root+path,{method:body?'POST':'GET',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    if(!response.ok)throw Error('Local test seed failed for '+path+' · '+response.status+' '+(await response.text()).slice(0,140));
    return response.json();
  };
  const path='/studio/editor';
  const {sourceHash}=await api(path,{action:'inspect'});
  await api(path,{action:'import',sourceHash});
  await api('/onboarding/discovery');
  const parts=Object.create(null);
  for(const name of readdirSync(dist,{recursive:true,withFileTypes:true})){
    if(!name.isFile())continue;
    const file=join(name.parentPath,name.name);
    const key=file.slice(dist.length+1).replaceAll('\\','/');
    if(/^(?:index\.html|studio-build\.json)$|\.(?:css|woff2?|jpeg|jpg|gif|webp|avif|png|mp4|webm)$/i.test(key))
      parts[key]=new Uint8Array(readFileSync(file));
  }
  const commit=JSON.parse(readFileSync(join(dist,'studio-build.json'),'utf8')).commit;
  const archive=zipSync(parts,{level:0}),hash=await digest(archive);
  const {bundle,manifest,htmlHash}=await unpack(archive,{site,domain,path:'/',head:commit,digest:hash});
  const release=randomUUID(),bucket=await mf.getR2Bucket('MEDIA');
  await bucket.put(buildKey(site,release,hash),bundle);
  await db.prepare(`INSERT INTO site_releases(id,website_id,kind,state,path,domain,repository,target_branch,created_by,
    head_sha,artifact_digest,html_hash,manifest_json,content_hash) VALUES(?,?,'adapter','ready','/',?,'marvinesu/daniellock-key','main','user-webxni-admin',?,?,?,?,?)`)
    .bind(release,site,domain,commit,hash,htmlHash,JSON.stringify(manifest),renderer).run();
}
