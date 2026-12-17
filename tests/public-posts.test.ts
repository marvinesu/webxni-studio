import {expect,it} from 'vitest';
import {mockSite,base} from './sample-site';
import {publicPosts} from '../src/worker/post-sample';
import {postCounts,type WordPressCheck} from '../src/shared/public-posts';
import {publicPostMetrics} from '../src/worker/public-posts';
import {knownPage} from '../src/worker/lab';
const domain='danielslockkey.com',site='daniels-main',admin='user-webxni-admin',endpoint=base.replace('editor','wordpress-public');
const long='Lorem ipsum dolor sit amet. '+('Example words in a draft. '.repeat(8))+' Sensitive content from a public request.';
const post=(id:number,path='/topic-'+id+'/',title='Sample title',body=long)=>({id,link:'https://'+domain+path,status:'publish',
  modified_gmt:'2026-01-01T09:00:00',title:{rendered:title},content:{rendered:'<p>'+body+'</p><script>external()</script>',protected:false}});
const feed=[post(1),post(2,'/topic-1/','sample title!'),post(3,'/start/','Hello World!','Welcome to WordPress.'),
  post(4,'/private/'),post(5,'/ignore/'),post(6,'/safe/?secret=1'),{...post(7),status:'draft'},
  {...post(8),link:'https://not-authorized.example/'},{...post(9),content:{rendered:long,protected:true}}];
const robots=()=>new Response('User-agent: *\nDisallow: /ignore/\n');
function fixture(){
  const x=mockSite(),calls:string[]=[];
  x.sqlite.prepare('INSERT INTO site_inventory(website_id,platform,domain_verified_at) VALUES(?,?,CURRENT_TIMESTAMP)').run(site,'wordpress');
  x.env.SITE_FETCH=async(input,options)=>{
    const url=new URL(String(input));
    expect(url.hostname).toBe(domain);expect(options?.redirect).toBe('manual');
    expect(new Headers(options?.headers).get('authorization')).toBeNull();calls.push(url.pathname);
    if(url.pathname==='/robots.txt')return robots();
    expect(url.pathname).toBe('/wp-json/wp/v2/posts');
    expect(url.searchParams.get('status')).toBe('publish');
    return Response.json(feed,{headers:{'X-WP-Total':String(feed.length)}});
  };
  const refresh=()=>x.api(endpoint,admin,{action:'refresh'});
  const report=async()=>(await (await x.api(base.replace('editor','measurements'))).json<{posts:WordPressCheck|null}>()).posts;
  return {...x,refresh,report,calls};
}
it('reviews public posts without collecting post bodies or reading unrelated links',async()=>{
  const {refresh,report,api,sqlite,db,calls}=fixture();
  expect((await api(endpoint,'fixture-agent-owner',{action:'refresh'})).status).toBe(403);
  expect((await refresh()).status).toBe(200);
  expect(calls).toEqual(['/robots.txt','/wp-json/wp/v2/posts']);
  const data=(await report())!;
  expect(data.returned).toBe(9);expect(data.excluded).toBe(6);
  expect(postCounts(data)).toEqual({checked:3,flagged:3,placeholders:3,repeated:2,repeatedTitles:2,sharedPaths:2});
  expect(JSON.stringify(publicPostMetrics(data))).not.toMatch(/Sample title|external|Sensitive content|secret/);
  expect(JSON.stringify(sqlite.prepare('SELECT * FROM wordpress_public_reports').all())).not.toContain('Sensitive content');
  await knownPage(db,site,'/topic-1/');
  await expect(knownPage(db,site,'/ignore/')).rejects.toMatchObject({status:403});
  await expect(knownPage(db,'caliview-main','/topic-1/')).rejects.toMatchObject({status:403});
  const brief={action:'brief',post:1,checksum:data.checksum};
  expect((await api(endpoint,admin,{...brief,checksum:'f'.repeat(64)})).status).toBe(409);
  expect((await api(endpoint,admin,{...brief,post:9})).status).toBe(404);
  const written=await api(endpoint,admin,brief);expect(written.status).toBe(201);
  const {id}=await written.json<{id:string}>();
  const row=sqlite.prepare('SELECT * FROM blog_posts WHERE id=?').get(id)!;
  expect(row.stage).toBe('research');expect(row.website_id).toBe(site);
  expect(String(row.research_json)).toContain(data.checksum);
  expect(JSON.parse(String(row.research_json)).sources).toEqual([{url:'https://'+domain+'/topic-1/'}]);
  sqlite.prepare("UPDATE blog_posts SET title='Reviewed draft' WHERE id=?").run(id);
  expect(await (await api(endpoint,admin,brief)).json()).toEqual({id,created:false});
  expect(sqlite.prepare('SELECT title FROM blog_posts').all()).toEqual([{title:'Reviewed draft'}]);
  sqlite.prepare("UPDATE wordpress_public_reports SET checksum=?").run('0'.repeat(64));
  expect(await report()).toBeNull();
});
it('rejects mismatched redirects, exclusions, partial feeds and revoked authority',async()=>{
  const {refresh,report,env,sqlite}=fixture();
  await refresh();const original=await report();
  env.SITE_FETCH=async()=>new Response('User-agent: *\nDisallow: /wp-json/\n');
  expect((await refresh()).status).toBe(502);
  env.SITE_FETCH=async i=>String(i).endsWith('robots.txt')?robots():new Response(null,{status:302,headers:{location:'/other/'}});
  expect((await refresh()).status).toBe(502);
  env.SITE_FETCH=async i=>String(i).endsWith('robots.txt')?robots():Response.json([post(1)],{headers:{'X-WP-Total':'33'}});
  expect((await refresh()).status).toBe(502);
  expect((await report())?.checksum).toBe(original?.checksum);
  expect((await refresh()).status).toBe(429);
  sqlite.prepare("DELETE FROM site_permissions WHERE website_id=?").run(site);
  expect(await report()).toBeNull();expect((await refresh()).status).toBe(403);
});
it('follows at most five fixed pages and excludes arbitrary off-domain input',async()=>{
  const pages:number[]=[];
  const data=await publicPosts(async input=>{
    const u=new URL(String(input));if(u.pathname==='/robots.txt')return robots();
    const p=Number(u.searchParams.get('page')??1);pages.push(p);
    return Response.json(Array.from({length:20},(_,i)=>post(20*(p-1)+i+1)),{headers:{'X-WP-Total':'120'}});
  },domain);
  expect(pages).toEqual([1,2,3,4,5]);expect(data.rows.length).toBe(100);expect(data.reportedTotal).toBe(120);
});

it('uses approved site paths and verified same-site WordPress samples for article comparisons without new requests',async()=>{
  const {refresh,api,sqlite,calls}=fixture();
  expect((await refresh()).status).toBe(200);
  const endpoint='businesses/daniels/blog/posts?topics='+site;
  const scan={websiteId:site,domain,state:'ready',checkedAt:'2026-12-01T00:00:00Z',pages:[
    {url:'https://'+domain+'/topic-1/',path:'/topic-1/',title:'From discovery'},
    {url:'https://www.'+domain+'/more-info/',path:'/more-info/',title:'A similar topic'},
    {url:'https://invalid.example/other/',path:'/other/',title:'Outside site'},
    {url:'https://'+domain+'/private/',path:'/private/',title:'Non-public'},
    {url:'https://'+domain+'/wp-admin/',path:'/wp-admin/',title:'Non-public'},
    {url:'https://'+domain+'/more/?key=example',path:'/more/',title:'Query'},
  ]};
  sqlite.prepare('INSERT INTO discovery_reports(id,website_id,requested_by,report) VALUES(?,?,?,?)').run('sample',site,admin,JSON.stringify(scan));
  const result=await api(endpoint);
  expect(result.status).toBe(200);
  const topics=await result.json<import('../src/shared/article-text').TopicIndex>();
  expect(topics.pages).toHaveLength(3);
  expect(topics.pages[0]).toMatchObject({path:'/topic-1/',postIds:[1,2],repeatedText:true});
  expect(topics.pages[1]).toMatchObject({path:'/more-info/',postIds:[],repeatedText:false});
  expect(JSON.stringify(topics)).not.toMatch(/Outside site|Non-public|Query|Sensitive content|@|secret/);
  expect((await api(endpoint.replace('daniels/','demo-alpha/'))).status).toBe(404);
  sqlite.prepare('UPDATE wordpress_public_reports SET checksum=?').run('0'.repeat(64));
  const old=await (await api(endpoint)).json<import('../src/shared/article-text').TopicIndex>();
  expect(old.wordpressDate).toBeNull();
  expect(old.pages[0].postIds).toEqual([]);
  sqlite.prepare('DELETE FROM site_permissions WHERE website_id=?').run(site);
  expect((await api(endpoint)).status).toBe(404);
  expect(calls).toEqual(['/robots.txt','/wp-json/wp/v2/posts']);
});
