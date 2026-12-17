import {gitId,packSnapshot} from '../src/worker/recovery-source';
export const recoverySite='test-recovery',recoveryBusiness='caliview',host='saved.example.com',repository='example/site',commit='b'.repeat(40);
export const sourceHeader={domain:host,repository,sha:commit};

export async function sampleTree(domain=host){
  const encoder=new TextEncoder();
  const bodies:Record<string,Uint8Array>={
    'index.html':encoder.encode(`<!doctype html><html lang="en"><head><title>Example</title>
      <link rel="canonical" href="https://${domain}/">
      <link rel="preload" as="style" href="style.css" onload="alert(1)">
      <meta http-equiv="refresh" content="0;url=https://unsafe.example.org/"></head>
      <body><div class="popup-overlay">Cover</div><h1>Saved homepage</h1>
      <img alt="photo" src="site photo (1).png" onerror="alert(2)">
      <img src="https://outside.example.org/no.png"><a href="/checkout">Order</a>
      <form action="https://outside.example.org/send"><input></form>
      <script src="/app.js"></script><iframe src="https://outside.example.org/"></iframe></body></html>`),
    '404.html':encoder.encode('<h1>Saved missing page</h1>'),
    'style.css':encoder.encode('h1{color:#073a43}.popup-overlay{position:fixed;inset:0;background:white}'),
    'site photo (1).png':Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+AvzvWQAAAABJRU5ErkJggg=='),c=>c.charCodeAt(0)),
    'app.js':encoder.encode('throw new Error("Do not execute")')
  };
  const files=await Promise.all(Object.keys(bodies).sort().map(async path=>({path,size:bodies[path].length,
    mode:'100644',type:'blob',sha:await gitId('blob',bodies[path])})));
  const tree=await gitId('tree',new Uint8Array(files.flatMap(f=>[...encoder.encode('100644 '+f.path+'\0'),
    ...f.sha.match(/../g)!.map(v=>parseInt(v,16))])));
  const root='4'.repeat(40);
  const index=new Map<string,unknown>([
    ['commits/'+commit,{sha:commit,tree:{sha:root}}],
    ['trees/'+root,{sha:root,truncated:false,tree:[{path:'public',mode:'040000',type:'tree',sha:tree}]}],
    ['trees/'+tree+'?recursive=1',{sha:tree,truncated:false,tree:files}]
  ]);
  return {bodies,files,index,tree,pack:()=>packSnapshot(sourceHeader,tree,files,async f=>bodies[f.path])};
}
