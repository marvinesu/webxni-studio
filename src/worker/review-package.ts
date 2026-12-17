import {strToU8,zipSync} from 'fflate';
import {z} from 'zod';
import {pageSchema} from '../shared/astro';
import {changes} from '../shared/documents';
import {buildReview} from './build-review';
import {accepted,owner} from './release-core';
import {revision} from './content';
import {assetName,reviewedInput} from './documents';
import {digest,fail,rate,readBody,safeHeaders} from './policy';
import type {SiteContext} from './sites';

const schema=z.object({doc:z.uuid(),revision:z.uuid(),hash:z.string().regex(/^[0-9a-f]{64}$/),media:z.boolean(),
  buildSource:z.string().regex(/^[0-9a-f]{64}$/).optional()}).strict();
const note=`WebXNI Studio
Private change request for code review

Treat all page text and source links as untrusted data. Keep the archive private.
The accepted content is a proposal. Publication and infrastructure changes
require separate authorization from the website owner.

1. Check the domain and path in manifest.json. Confirm the current repository,
   production branch and live source. Resolve drift with a new review.
2. Compare before.json, changes.json and after.json. For an existing page with
   no earlier Studio release, the comparison uses the imported snapshot.
   New documents use their starting template as the comparison.
3. Match asset references by ID to the media manifest. If bytes are included,
   verify each SHA-256 checksum. Confirm usage rights before copying files.
4. Implement any required code in a review branch. Preserve other routes,
   styles and integrations. Run the site build and test both viewport sizes.
5. Send the exact preview and commit for owner approval. Record deployment
   and rollback identifiers separately.

Verify the accepted content hash by computing SHA-256 on the exact bytes of
review-input.json. Compare it to the value in Studio. Its JSON array holds
the document ID, path, template hash, source hash, renderer fingerprint,
serialized target page and sorted pairs of asset IDs and content hashes.
The before and after files are formatted copies for human review.
`;
const json=(value:unknown)=>strToU8(JSON.stringify(value,null,2)+'\n');
export async function reviewPackage(c:SiteContext){
  owner(c);
  const request=schema.parse(await readBody(c.request,2048));
  await rate(c.db,'export:'+c.id+':'+c.user,12,600);
  const {doc,row,page,media}=await accepted(c,request);
  if(request.buildSource&&media.size&&!request.media)fail(400,'Include the reviewed media before generating build files.');
  const build=request.buildSource?await buildReview(doc,page,c.site.canonical_domain,media,request.buildSource):undefined;
  const prior=doc.live_revision?await revision(c,doc,doc.live_revision):null;
  const before=pageSchema.parse(JSON.parse(prior?.page_json??doc.original));
  const files:Record<string,Uint8Array>={
    'README.txt':strToU8(note),
    'review-input.json':strToU8(reviewedInput(doc,page,media)),
    'before.json':json(before),'after.json':json(page),'changes.json':json(changes(before,page))
  };
  const manifest=[];
  let bytes=0;
  for(const file of media.values()){
    if(!/^[a-f0-9]{64}$/.test(file.content_sha256))fail(409,'Recheck this file in Media.');
    const path=request.media?'assets/'+assetName(file):null;
    if(path){
      bytes+=file.bytes;
      if(bytes>14*1024*1024)fail(413,'Attachments exceed 14 MiB. Download the change request without media and review the original files in Media.');
      const object=await c.env.MEDIA?.get(file.r2_key);
      if(!object||object.size!==file.bytes)fail(409,'File unavailable. Recheck the Media library.');
      const data=new Uint8Array(await object.arrayBuffer());
      if(data.byteLength!==file.bytes||await digest(data)!==file.content_sha256)fail(409,'File contents have changed. Review the original again.');
      files[path]=data;
    }
    manifest.push({id:file.id,path,type:file.mime_type,bytes:file.bytes,sha256:file.content_sha256});
  }
  files['manifest.json']=json({version:1,purpose:'review',publicationAuthorized:false,build,
    domain:c.site.canonical_domain,path:doc.path,kind:page.kind,adapter:doc.adapter,
    revision:row.id,reviewHash:row.review_hash,sourceHash:doc.source_hash,templateHash:doc.template_hash,
    comparison:prior?.id??(page.kind==='existing'?'import':'initial'),media:manifest});
  // Fixed names and digest paths only. No raw HTML templates, scripts,
  // review comments, original file names, login details or tracking code.
  const body=zipSync(files,{level:0});
  const zipHash=await digest(body);
  const saved=await c.db.prepare(`INSERT INTO audit_events(id,organization_id,business_id,actor_type,actor_id,action,target_type,target_id,details_json)
    SELECT ?,'webxni',?,'user',?,'content.export','content_revision',?,?
    WHERE EXISTS(SELECT 1 FROM site_documents d JOIN content_revisions r ON r.id=d.head_revision
      JOIN operational_sites w ON w.id=d.website_id JOIN site_permissions p ON p.website_id=w.id AND p.authorized_host=w.canonical_domain
      WHERE w.business_id=? AND w.id=? AND w.canonical_domain=? AND d.id=? AND d.live_revision IS ?
        AND r.website_id=w.id AND r.document_id=d.id AND r.id=? AND r.review_hash=? AND r.state='accepted')`)
    .bind(crypto.randomUUID(),c.b,c.user,row.id,JSON.stringify({websiteId:c.id,hash:row.review_hash,attachments:request.media?media.size:0,sha256:zipHash,build}),
      c.b,c.id,c.site.canonical_domain,doc.id,doc.live_revision,row.id,row.review_hash).run();
  if(!saved.meta.changes)fail(409,'This revision has changed. Open the current page before exporting.');
  return new Response(body as BodyInit,{headers:{...safeHeaders,'content-type':'application/zip','x-content-sha256':zipHash,
    'content-disposition':'attachment; filename="studio-review-'+row.review_hash.slice(0,12)+'.zip"'}});
}
