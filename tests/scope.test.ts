import { describe, it, expect } from 'vitest';
import { database } from './database';
import { publicGet, publicDomain, robotsPolicy } from '../src/worker/public-site';
import { discoverExistingWebsite } from '../src/worker/site-onboarding';
import { signatureMatches } from '../src/worker/media';

describe('real migrations and request authorization', () => {
  it('separates site readers, site editors and unrelated businesses including direct object access',async () => {
    const {sqlite,api} = database();
    const prefix = 'businesses/demo-alpha/';
    const site = 'demo-alpha-main', other = 'demo-alpha-secondary';
    const add = (role:string,websiteId:string) => api(prefix+'settings/members',undefined,
      { name:'Example user',email:'limited@example.test',role,websiteId });
    expect((await add('reviewer','demo-beta-main')).status).toBe(404);
    const grant = await add('reviewer',site);
    expect(grant.status).toBe(201);
    const {member} = await grant.json<{member:{ userId:string; membershipId:string }}>();
    const user = member.userId;
    sqlite.exec(`INSERT INTO leads(id,business_id,website_id,source,name) VALUES ('lead-a','demo-alpha','${site}','example','Private A'),('lead-b','demo-alpha','${other}','example','Private B');
      INSERT INTO blog_posts(id,website_id,author_id,title,slug,stage) VALUES ('abcdef','${other}','user-webxni-admin','Other site','other','draft');
      INSERT INTO media_assets(id,business_id,website_id,uploaded_by,r2_key,media_type,filename,mime_type,bytes)
      VALUES ('abcd','demo-alpha','${other}','user-webxni-admin','example','image','not-yours.png','image/png',1);`);
    const result = await api(prefix+'workspace',user);
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ websites:[{id:site,canEdit:false,canReview:true}], drafts:[],leads:[],leadAssignees:[] });
    expect((await api(prefix+'leads/lead-a',user)).status).toBe(404);
    expect((await api(prefix+'blog/posts/abcdef',user)).status).toBe(404);
    for (const endpoint of [prefix+'websites/'+other+'/revisions', prefix+'reporting?websiteId='+other,
      'businesses/daniels/workspace',prefix+'onboarding',prefix+'leads/export.csv']) {
      expect((await api(endpoint,user)).status,endpoint).toBe(403);
    }
    expect((await api(prefix+'websites/'+site+'/revisions',user,{})).status).toBe(403);
    expect((await add('editor',other)).status).toBe(201);
    expect((await api(prefix+'leads/lead-a',user)).status).toBe(404);
    expect((await api(prefix+'websites/'+site+'/revisions',user,{})).status).toBe(403);
    expect((await api(prefix+'leads/lead-b',user)).status).toBe(200);
    const revoke=prefix+'settings/members/'+member.membershipId+'/revoke';
    expect((await api(revoke)).status).toBe(405);
    expect((await api(revoke,undefined,{})).status).toBe(200);
    expect((await api(prefix+'websites/'+site+'/revisions',user)).status).toBe(403);
    expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('does not follow unknown redirects or crawl disallowed paths and detects video sources', async () => {
    const seen: string[] = [];
    await expect(publicGet(async (input,options) => {
      seen.push(String(input)); expect(options?.redirect).toBe('manual');
      return new Response(null,{status:308,headers:{location:'https://outside.example.net/video'}});
    },new URL('https://danielslockkey.com/photo'),'danielslockkey.com','image/png')).rejects.toThrow('Cross-domain');
    expect(seen).toHaveLength(1);
    for (const domain of ['example.local','0x7f.0x01','127.1','foo..com','foo:443','h.example.test','foo.internal']) {
      expect(publicDomain(domain)).toBe(false);
    }
    const policy = robotsPolicy('User-agent: *\nDisallow: /account/\nAllow: /account/contact\nUser-agent: Specific\nDisallow: /');
    expect(policy('/account/data')).toBe(false); expect(policy('/account/contact')).toBe(true);
    const discovery = await discoverExistingWebsite({website:{id:'test',domain:'danielslockkey.com'},fetcher:async input => {
      const path = new URL(String(input)).pathname;
      seen.push(path);
      if(path==='/robots.txt') return new Response('User-agent: *\nDisallow: /private/');
      if(path.endsWith('.xml')) return new Response('<urlset><loc>https://danielslockkey.com/private/</loc></urlset>');
      return new Response('<html><video><source src="/project.mp4"></video></html>',{headers:{'content-type':'text/html'}});
    }});
    expect(seen).not.toContain('/private/');
    expect(discovery.media[0]).toMatchObject({kind:'video',sameHost:true});
    expect(signatureMatches('image/png',new TextEncoder().encode('<svg></svg>'))).toBe(false);
  });
});
