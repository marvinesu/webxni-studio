import {expect,it} from 'vitest';
import {mockSite,html} from './sample-site';
import {findSite} from '../src/worker/sites';
import {auditPage,publicEvidence} from '../src/worker/audit-site';
import {phoneCounts} from '../src/worker/phone-links';

async function fixture(links:string){
  const {env,db,sqlite}=mockSite();
  const site=(await findSite(db,'daniels-main'))!;
  const saved=env.SITE_FETCH!,requests:URL[]=[];
  env.SITE_FETCH=async(input,options)=>{
    const url=new URL(String(input));
    requests.push(url);
    if(url.pathname!=='/')return saved(input,options);
    return new Response(html.replace('</main>',links+'</main>'),{headers:{'content-type':'text/html'}});
  };
  return {source:async()=>(await publicEvidence(env,site,'/')).stats.phoneLinks,audit:()=>auditPage(env,site,'/'),requests,sqlite};
}

it('records only bounded link positions, masked differences and validated Elementor locations',async()=>{
  const {requests,sqlite,audit}=await fixture(`<div data-elementor-id="327"><div data-id="60af411" data-element_type="widget">
    <a href=" Tel:+1(206)555-0142 "><span>Call (206) 555-0141</span></a></div>
    <a href="tel:%28PHONE%29" hidden>Not visible</a><a href="tel:123456789">Call</a>
    <a href="tel:+1-626-555-0199" aria-label="Call 626.555.0190"><svg></svg></a></div>`);
  const result=await audit();
  const stats=result.page.phoneLinks!;
  expect(stats).toMatchObject({links:4,inspected:4,compared:2,mismatches:2,placeholders:2});
  expect(stats.issues).toEqual([
    {position:1,kind:'mismatch',source:'text',labelEnding:'0141',targetEnding:'0142',template:'327',widget:'60af411'},
    {position:2,kind:'placeholder',template:'327'},{position:3,kind:'placeholder',template:'327'},
    {position:4,kind:'mismatch',source:'aria-label',labelEnding:'0190',targetEnding:'0199',template:'327'}
  ]);
  const found=result.findings.find(f=>f.code==='phone-routing');
  expect(found).toMatchObject({area:'contact links',priority:'high',source:'Public HTML'});
  expect(found?.field).toBeUndefined();
  expect(found?.change).toMatch(/tracking/);
  expect(JSON.stringify([stats,found])).not.toMatch(/555|626|206|tel:|PHONE|123456789/);
  expect(phoneCounts(stats)).toEqual({links:4,inspected:4,compared:2,mismatches:2,placeholders:2});
  expect(requests.every(u=>u.protocol==='https:'&&u.host==='danielslockkey.com')).toBe(true);
  const r=sqlite.prepare('SELECT summary_json body FROM seo_audits WHERE id=?').get(result.id) as {body:string};
  expect(JSON.parse(r.body).page.phoneLinks).toEqual(stats);
});

it('normalizes country prefixes, punctuation, percent encoding and extensions while preserving separate offices',async()=>{
  const {audit}=await fixture(`<a href="tel:(626)%20555-0112">+1 (626) 555-0112</a>
    <a href="tel:+1-206-555-0177;ext=24">Seattle · 206 555 0177 ext. 24</a>
    <a href="tel:16265550112">626.555.0112</a><a href="TEL:%2B1.206.555.0177" aria-label="Office 2065550177"></a>
    <a href="tel:6265550112">Call now</a><a href="mailto:example@example.org">Email us</a>`);
  const result=await audit();
  expect(result.page.phoneLinks).toEqual({links:5,inspected:5,compared:4,placeholders:0,mismatches:0,issues:[]});
  expect(result.findings.some(f=>f.code==='phone-routing')).toBe(false);
});

it('avoids guessing on international, service, vanity, ambiguous, malformed and extension-only inputs',async()=>{
  const {source}=await fixture(`<a href="tel:+442071838750">206 555 0111</a><a href="tel:911">Emergency</a>
    <a href="tel:*101#">Account</a><a href="tel:011-44-2071838750">London</a>
    <a href="tel:+1-800-FLOWERS">206 555 0143</a><a href="tel:5550199">Local</a>
    <a href="tel:%ZZ">Call</a><a href="tel:2065550189">206 555 0141 or 206 555 0142</a>
    <a href="tel:5550189;phone-context=+1-206">206 555 0141</a><a href="tel:+12065550189;ext=555">Ext 555</a>`);
  expect(await source()).toEqual({links:10,inspected:10,compared:0,placeholders:0,mismatches:0,issues:[]});
});

it('limits untrusted links and does not echo raw identifiers, labels or nested markup',async()=>{
  const {source}=await fixture(`<div data-elementor-id="invalid-identifier"><span data-id="ABCDEF" data-element_type="widget">
   <a href="tel:2065550144">Seattle 626 555 0144<script>untrustedText()</script></a></span></div>`+
    '<a href="tel:">CONTACT</a>'.repeat(135));
  const stats=await source();
  expect(stats).toMatchObject({links:136,inspected:128,compared:1,mismatches:1,placeholders:127});
  expect(stats.issues).toHaveLength(8);
  expect(stats.issues[0]).toEqual({kind:'mismatch',position:1,source:'text',labelEnding:'0144',targetEnding:'0144'});
  expect(JSON.stringify(stats)).not.toMatch(/invalid|ABCDEF|untrusted|Seattle|CONTACT|206|626|555/);
});
