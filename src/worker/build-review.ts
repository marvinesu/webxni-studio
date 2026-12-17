import type {PageData} from '../shared/astro';
import {renderStatic} from '../shared/static-layout';
import {assetName,type Asset,type Doc} from './documents';
import {digest,fail} from './policy';

// The 40 checked public snapshots all have this extra edge tag just before
// </body>. The private *pre-edge* file supplied by the owner must match every
// other byte, or the review cannot be reproduced. Nothing on the host changes.
// Refuse a second tag or a new format. Never return scripts or embed the token.
const edge=/<script type="module" src="https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js\/v[a-f0-9]{45}" integrity="sha512-[a-zA-Z0-9+/=]{88}" data-cf-beacon='\{"version":"2024\.11\.0","token":"[a-f0-9]{32}","r":1,"spa":2\}' crossorigin="anonymous"><\/script>\n(?=<\/body>)/;
export async function buildReview(doc:Pick<Doc,'template'|'template_hash'|'adapter'|'path'>,page:PageData,
  domain:string,media:Map<string,Asset>,checksum:string){
  if(doc.adapter!=='static'||doc.path!==page.path||await digest(doc.template)!==doc.template_hash)
    fail(409,'Reopen the current static page before checking a local build.');
  const template=doc.template.replace(edge,'');
  if(template.includes('static.cloudflareinsights.com/beacon.min.js')||await digest(template)!==checksum)
    fail(409,'Build mismatch. Choose the unchanged HTML from the matching site build. If the source changed, request a fresh review.');
  const paths=new Map([...media].map(([id,file])=>[id,'/studio-media/'+assetName(file)]));
  const output=renderStatic(template,page,domain,paths);
  return {inputPath:page.kind==='existing'?page.path:'/',input:checksum,
    output:await digest(output),path:page.path,format:'directory-index-v1'};
}
