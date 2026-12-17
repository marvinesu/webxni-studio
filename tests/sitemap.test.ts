import {expect,it} from 'vitest';
import {observe,recommendations} from '../src/worker/audit-site';
import {findSite} from '../src/worker/sites';
import {mockSite,html} from './sample-site';
import {discoverExistingWebsite} from '../src/worker/site-onboarding';

const website={id:'daniels-main',domain:'danielslockkey.com'},host='https://'+website.domain;
const xml=(text:string)=>new Response(text,{headers:{'content-type':'application/xml'}});
const page=()=>new Response(html,{headers:{'content-type':'text/html'}});
const good=()=>xml('<?xml version="1.0"?>\n<!--generated--><urlset><url><loc>'+host+'/</loc></url></urlset>');
const probe=async(robots:string,load:(path:string)=>Response)=>{
  const {env,db}=mockSite(),seen:string[]=[];
  env.SITE_FETCH=async input=>{
    const u=new URL(String(input));
    seen.push(u.origin===host?u.pathname+u.search:u.href);
    return u.pathname==='/robots.txt'?new Response(robots):u.pathname==='/'?page():load(u.pathname);
  };
  const site=await findSite(db,website.id);
  const report=await observe(env,site!);
  return {report,codes:recommendations(report).map(f=>f.code),seen,fetcher:env.SITE_FETCH};
};
it('finds a generator index when the conventional URL is missing and explains conflicting wildcard rules',async()=>{
  const {report,codes,seen}=await probe('User-agent: *\nAllow: /\nUser-agent: GPTBot\nDisallow: /\nUser-agent: *\nDisallow: /',
    path=>path==='/sitemap-index.xml'?xml('<sitemapindex><sitemap><loc>'+host+'/sitemap-0.xml</loc></sitemap></sitemapindex>'):
      new Response('Missing',{status:404}));
  expect(report.sitemap).toEqual({index:true,status:200,locations:1,url:host+'/sitemap-index.xml',declared:false});
  expect(report.robots.agents.GPTBot).toBe(false);
  expect(codes).toContain('robots-conflict');
  expect(codes).toContain('sitemap-declaration');
  expect(codes).not.toContain('sitemap');
  expect(seen).toEqual(['/robots.txt','/','/sitemap.xml','/sitemap-index.xml']);
});
it('prioritizes multiple allowed XML declarations and rejects HTML, off-site files, parameters and disallowed children',async()=>{
  const {seen,report,codes,fetcher}=await probe('User-agent: *\nDisallow: /hidden/\nSitemap: https://other.example.com/unsafe.xml\nSitemap: '+host+'/map.xml?session=demo\nSitemap: /hidden/file.xml\nSitemap: /empty.xml\nSitemap: /working.xml',
    path=>path==='/empty.xml'?xml('<html><body><loc>Wrong</loc></body></html>'):
     path==='/working.xml'?xml('<sitemapindex><sitemap><loc>'+host+'/hidden/child.xml</loc></sitemap><sitemap><loc>'+host+'/pages.xml</loc></sitemap></sitemapindex>'):good());
  expect(seen).toEqual(['/robots.txt','/','/empty.xml','/working.xml']);
  expect(codes).not.toContain('sitemap-declaration');
  expect(codes).not.toContain('robots-conflict');
  expect(report.sitemap?.declared).toBe(true);
  const result=await discoverExistingWebsite({website,fetcher});
  expect(result.sitemapUrls).toEqual([host+'/working.xml',host+'/pages.xml']);
  expect(seen).not.toContain('/hidden/child.xml');
});
it('supports default WordPress paths in both workflows and stops on throttling',async()=>{
  const first=await probe('User-agent: *\nAllow: /',p=>p==='/wp-sitemap.xml'?good():new Response('',{status:404}));
  expect(first.report.sitemap?.url).toBe(host+'/wp-sitemap.xml');
  expect((await discoverExistingWebsite({website,fetcher:first.fetcher})).sitemapUrls).toEqual([host+'/wp-sitemap.xml']);
  const limited=await probe('User-agent: *\nAllow: /',()=>new Response('',{status:429}));
  expect(limited.seen).toEqual(['/robots.txt','/','/sitemap.xml']);
  expect(limited.codes).toContain('sitemap');
});
it('tests only the HTTPS equivalent of a same-site HTTP sitemap declaration',async()=>{
  const {seen,report,codes}=await probe('Sitemap: http://danielslockkey.com/sitemap_index.xml',()=>good());
  expect(seen).toEqual(['/robots.txt','/','/sitemap_index.xml']);
  expect(report.sitemap).toMatchObject({declared:true,upgraded:true,url:host+'/sitemap_index.xml'});
  expect(codes).toContain('sitemap-https');
  expect(codes).not.toContain('sitemap');
});
