import {database} from './database';
export const html=`<!DOCTYPE html><html lang="en"><head><title>Example Home</title>
<meta name="description" content="Example original">
<link rel="canonical" href="https://danielslockkey.com/"><link rel="stylesheet" href="/theme.css">
</head><body><nav id="nav"><a href="/">Home</a></nav>
<main><section><h1>Original</h1><p class="lede">Example intro</p><div class="banner-photo"><img src="/images/example.jpg" alt="Example"></div></section>
<section><h2>A</h2><p>Example one</p></section><section><h2>B</h2><p>Example two</p></section></main><footer>Example</footer></body></html>`;
export const base='businesses/daniels/websites/daniels-main/studio/editor';
export function mockSite(){
  const app=database();
  app.env.SITE_FETCH=async input=>{
    const u=new URL(String(input));
    if(u.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /\nSitemap: https://danielslockkey.com/sitemap.xml');
    if(u.pathname==='/sitemap.xml')return new Response('<urlset><url><loc>https://danielslockkey.com/</loc></url></urlset>',{headers:{'content-type':'application/xml'}});
    return u.pathname==='/'?new Response(html,{headers:{'content-type':'text/html'}}):new Response('',{status:404});
  };
  return app;
}
