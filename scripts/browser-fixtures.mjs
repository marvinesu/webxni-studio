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

import {commit,recoverySite,recoveryBusiness,host,repository,sampleTree} from '../tests/recovery-fixture';
import {snapshotKey} from '../src/worker/recovery';
import {publicPosts} from '../src/worker/post-sample';
export async function seedPortfolio(mf,pending){
  const db=await mf.getD1Database('WEBXNI_DB');
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  if(pending.includes('recovery')){
    const built=await (await sampleTree()).pack(),bucket=await mf.getR2Bucket('MEDIA');
    await run(`INSERT INTO websites(id,business_id,name,canonical_domain,repository_full_name,adapter,status)
      VALUES(?,?,'Saved Example',?,?,'static-html','archived')`,recoverySite,recoveryBusiness,host,repository);
    await run(`INSERT INTO site_inventory(website_id,platform,verified_sha,repository_verified_at)
      VALUES(?,'repository',?,CURRENT_TIMESTAMP)`,recoverySite,commit);
    await run(`INSERT INTO site_operations(website_id,state,previous_status,deleted_at,deletion_cycle)
      VALUES(?,'deleted','active',CURRENT_TIMESTAMP,1)`,recoverySite);
    await bucket.put(snapshotKey(recoveryBusiness,recoverySite,commit,built.hash),built.archive);
    await run(`INSERT INTO github_snapshots(website_id,business_id,domain,repository,branch,commit_sha,tree_sha,manifest,
      zip_hash,bytes,source,prepared_by) VALUES(?,?,?,?,'main',?,?,?,?,?,'operator','fixture')`,
      recoverySite,recoveryBusiness,host,repository,commit,built.tree,JSON.stringify(built.files),built.hash,built.bytes);
  }
  if(!pending.some(t=>['agency','public-posts'].includes(t)))return;
  const blog='example-posts',domain='posts.example.com';
  await run(`INSERT INTO websites(id,business_id,name,canonical_domain,repository_full_name,adapter,status)
    VALUES(?,'caliview','Editorial Example',?,'','custom','active')`,blog,domain);
  await run(`INSERT INTO site_inventory(website_id,platform,domain_verified_at) VALUES(?,'wordpress',CURRENT_TIMESTAMP)`,blog);
  await run(`INSERT INTO site_permissions(website_id,authorized_host,authorized_by) VALUES(?,?,'user-webxni-admin')`,blog,domain);
  const report=await publicPosts(async input=>{
    const u=new URL(String(input));
    if(u.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /');
    if(u.pathname!=='/wp-json/wp/v2/posts'||u.hostname!==domain)throw Error('Unexpected sample feed');
    return Response.json([1,2,3].map(id=>({id,link:'https://'+domain+'/sample-'+id+'/',status:'publish',
      modified_gmt:'2026-02-01T08:00:00',title:{rendered:'Service article '+id},content:{protected:false,
        rendered:id===3?'A unique service description.':'Lorem ipsum dolor sit amet. '+('Common example copy. '.repeat(8))}})),
      {headers:{'X-WP-Total':'3'}});
  },domain);
  const value=JSON.stringify(report);
  await run(`INSERT INTO wordpress_public_reports(website_id,domain,source,report,checksum,checked_at)
    VALUES(?,?,'operator',?,?,?)`,blog,domain,value,await digest(value),report.checkedAt);
  if(!pending.includes('agency'))return;
  const second='example-model';
  await run(`INSERT INTO websites(id,business_id,name,canonical_domain,repository_full_name,adapter,status)
    VALUES(?,'daniels','Agency Example','agency.example.com','example/fixture','static-html','active')`,second);
  await run(`INSERT INTO site_inventory(website_id,platform,domain_verified_at) VALUES(?,'repository',CURRENT_TIMESTAMP)`,second);
  await run(`INSERT INTO site_permissions(website_id,authorized_host,authorized_by) VALUES(?,'agency.example.com','user-webxni-admin')`,second);
  const response=await mf.dispatchFetch('http://127.0.0.1:3100/api/businesses/daniels/websites/'+second+'/studio/connections',
    {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'model',provider:'anthropic',
      key:'example-private-model-test-value',model:'claude-fixture',dailyRuns:1})});
  if(!response.ok)throw Error('Verify model fixture '+response.status+' '+(await response.text()).slice(0,140));
}

// Added immediately before the isolated priorities suite so it does not
// alter the scope of any earlier agency authorization exercise.
export async function seedPriorities(mf){
  const db=await mf.getD1Database('WEBXNI_DB');
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  const id='priority-example',domain='priorities.example.org';
  await run(`INSERT INTO websites(id,business_id,name,canonical_domain,repository_full_name,adapter,status)
    VALUES(?,'daniels','Priority example',?,'example/repository','static-html','active')`,id,domain);
  await run(`INSERT INTO site_inventory(website_id,platform,domain_verified_at) VALUES(?,'repository',CURRENT_TIMESTAMP)`,id);
  await run(`INSERT INTO site_permissions(website_id,authorized_host,authorized_by) VALUES(?,?,'user-webxni-admin')`,id,domain);
  const now=Date.now(),day=days=>new Date(now-days*86400_000).toISOString().slice(0,10);
  const captured=new Date(now).toISOString();
  for(const days of [7,28]){
    const report={starts:day(days),ends:day(1),days,hosts:[domain],daily:[],edgeSampled:true,browserSampled:true,
      browser:'reported',vitals:{lcpGood:120,lcpPoor:40,lcpNeedsImprovement:40,clsGood:200,clsPoor:0,clsNeedsImprovement:0,inpGood:0,inpNeedsImprovement:0,inpPoor:0},
      routes:{sampled:true,checked:1,pages:[{path:'/',requests:days===7?600:2800,serverErrors:6,visits:100,ok:500,notFound:0}]}};
    const json=JSON.stringify(report),key='test-report-'+days,hash=await digest(json);
    await run(`INSERT INTO cloudflare_reports VALUES(?,?,?,?,'operator',?,?,?,?,?,?)`,
      key,id,domain,JSON.stringify(report.hosts),report.starts,report.ends,days,json,hash,captured);
    if(days===7){
      const counts=JSON.stringify({starts:day(7),ends:day(1),hosts:[domain],codes:{500:5,522:1},requests:600,serverErrors:6,days:{[day(5)]:5,[day(4)]:1}});
      await run('INSERT INTO homepage_error_evidence VALUES(?,?,?,?,?,?)',key,id,hash,counts,await digest(counts),captured);
      const minutes=[
        {utc:day(5)+'T09:14:00Z',status:500,origin:500,count:3},
        {utc:day(5)+'T09:15:00Z',status:500,origin:500,count:2},
        {utc:day(4)+'T16:23:00Z',status:522,origin:null,count:1}
      ].map(v=>({...v,method:'GET',host:domain}));
      const detail=JSON.stringify({starts:day(7),ends:day(1),hosts:[domain],requests:600,serverErrors:6,observedAt:captured,sampled:true,minutes});
      await run('INSERT INTO homepage_error_windows VALUES(?,?,?,?,?,?,?)',key,id,hash,await digest(counts),detail,await digest(detail),captured);
    }
  }
  await run(`INSERT INTO site_route_checks VALUES(?,?,'/',200,?,'operator')`,id,domain,captured);
  const post=async (path,body)=>{
    const res=await mf.dispatchFetch('http://127.0.0.1:3100/api/businesses/daniels/websites/'+id+'/studio/'+path,
      {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    if(!res.ok)throw Error('Local model fixture '+path+' '+res.status+' '+(await res.text()).slice(0,140));
  };
  await post('connections',{action:'model',provider:'anthropic',key:'example-private-model-test-value',model:'claude-fixture',dailyRuns:1});
  await post('agent',{action:'profile',profile:{provider:'anthropic',enabled:true,facts:'',voice:'',restrictions:'',tools:['research','assist','audit']}});
  await post('agent',{action:'run',task:{kind:'audit'}});
}

export async function seedBuilder(mf){
  const db=await mf.getD1Database('WEBXNI_DB');
  const run=(sql,...values)=>db.prepare(sql).bind(...values).run();
  const id='wp-builder-example',domain='builder.example.org';
  await run(`INSERT INTO websites(id,business_id,name,canonical_domain,repository_full_name,adapter,status)
    VALUES(?,'daniels','Garden design',?,'','custom','active')`,id,domain);
  await run(`INSERT INTO site_inventory(website_id,platform,domain_verified_at) VALUES(?,'wordpress',CURRENT_TIMESTAMP)`,id);
  await run(`INSERT INTO site_permissions(website_id,authorized_host,authorized_by) VALUES(?,?,'user-webxni-admin')`,id,domain);
  const response=await mf.dispatchFetch('http://127.0.0.1:3100/api/businesses/daniels/websites/'+id+'/studio/connections',
    {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'wordpress',username:'studio-qa',host:domain,password:'0123456789abcdefghijklmn'})});
  if(!response.ok)throw Error('Verify WordPress fixture '+response.status+' '+(await response.text()).slice(0,120));
}
