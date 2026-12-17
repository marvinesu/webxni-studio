import {unzipSync,zipSync,strToU8,strFromU8} from 'fflate';
import {assetIds,pageSchema} from '../shared/astro';
import {renderStatic} from '../shared/static-layout';

export async function checksum(bytes:ArrayBuffer|Uint8Array){
  const digest=await crypto.subtle.digest('SHA-256',bytes as BufferSource);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
type Expected={doc:string;revision:string;hash:string;domain:string;path:string};
const invalid='Files do not match this accepted revision. Reopen the current page in Studio.';
const note=`Private build review

These files are for an isolated copy of the matching build. No deployment
is authorized. The files/ directory contains the proposed HTML and any
selected Studio media. The rest of the original build is still required.
Check the domain, path and SHA-256 values in receipt.json before using it.

1. Inspect the changes in Studio and in a code review. HTML can run existing
   scripts. Do not open files directly. Keep network access, forms, alerts
   and tracking disabled when testing locally.
2. In a disposable build, confirm the input hash and verify that a new route
   is free. Check media rights. Reject conflicting files. Apply only the
   files/ subtree. Verify links, scripts, canonical URLs, structured data,
   forms, accessibility and desktop and mobile layout.
3. Adapt the source or the build process in a reviewed repository change.
   Confirm the deployment target, checks, preview and rollback before the
   owner authorizes an exact commit. Use a separate approval for tracking.
   Never deploy this ZIP as a complete website.
`;

// Only the authenticated Worker's own stored ZIP enters this function.
// Local build HTML is parsed as text and stays in the browser. No DOM import,
// eval, public upload, or execution of existing site scripts is permitted.
export async function stageFiles(source:ArrayBuffer,review:ArrayBuffer,expected:Expected){
  if(!source.byteLength||source.byteLength>850000||review.byteLength>17*1024*1024)throw Error(invalid);
  let size=0,count=0;
  const files=unzipSync(new Uint8Array(review),{filter:f=>{
    if(f.compression!==0||f.size!==f.originalSize||(size+=f.size)>17*1024*1024||++count>48)throw Error(invalid);
    return true;
  }});
  const m=JSON.parse(strFromU8(files['manifest.json']));
  const input=files['review-input.json'];
  const hash=await checksum(input);
  if(m.adapter!=='static'||m.publicationAuthorized!==false||m.purpose!=='review'||m.domain!==expected.domain||
    m.revision!==expected.revision||m.path!==expected.path||m.reviewHash!==expected.hash||hash!==expected.hash||
    m.build?.format!=='directory-index-v1'||m.build.path!==m.path||m.build.input!==await checksum(source))throw Error(invalid);
  const [id,path,template,origin,,data,assets]=JSON.parse(strFromU8(input));
  const page=pageSchema.parse(JSON.parse(data));
  if(id!==expected.doc||path!==expected.path||page.path!==path||template!==m.templateHash||origin!==m.sourceHash||
    page.kind!==m.kind||m.build.inputPath!==(page.kind==='existing'?path:'/'))throw Error(invalid);
  const urls=new Map<string,string>(),references=assetIds(page);
  const output:Record<string,Uint8Array>={'README.txt':strToU8(note)};
  const media:{path:string;sha256:string;bytes:number}[]=[];
  if(assets.length!==m.media?.length||references.size!==assets.length)throw Error(invalid);
  for(const [key,value] of assets){
    const file=m.media.find((f:{id:string})=>f.id===key);
    if(!file||!references.has(key)||urls.has(key)||file.sha256!==value||typeof file.path!=='string'||
      !/^assets\/[0-9a-f]{64}\.(jpg|png|webp|gif|avif|mp4|webm)$/.test(file.path)||
      !file.path.startsWith('assets/'+value+'.'))throw Error(invalid);
    const bytes=files[file.path];
    if(!bytes||bytes.length!==file.bytes||await checksum(bytes)!==value)throw Error('A media checksum failed. Recheck the library.');
    const name='studio-media/'+file.path.slice(7);
    output['files/'+name]=bytes;
    urls.set(key,'/'+name);
    media.push({path:name,sha256:value,bytes:bytes.length});
  }
  const html=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(source);
  const rendered=strToU8(renderStatic(html,page,expected.domain,urls));
  if(await checksum(rendered)!==m.build.output)throw Error('The local result differs from the accepted build. Refresh Studio and check the source.');
  output['files'+page.path+'index.html']=rendered;
  output['receipt.json']=strToU8(JSON.stringify({publicationAuthorized:false,domain:expected.domain,review:hash,
    revision:m.revision,kind:page.kind,template:m.build.inputPath+'index.html',inputSha256:m.build.input,
    target:page.path+'index.html',outputSha256:m.build.output,media},null,2)+'\n');
  return zipSync(output,{level:0});
}
