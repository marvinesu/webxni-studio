import {zipSync,strToU8} from 'fflate';
import {renderPage,type PageData} from '../src/shared/astro';
import {digest} from '../src/worker/policy';

export async function generate(v:{page:PageData;doc:string;revision:string;head:string;host:string;html:string;templateHash:string;renderer:string}){
  const html=renderPage(v.html,v.page,v.host);
  const marker={site:'daniels-main',version:1,adapter:'astro-structured',domain:v.host,renderer:v.renderer,commit:v.head,
    pages:{'/':{revisionId:v.revision,hash:await digest(html),templateHash:v.templateHash}}};
  const archive=zipSync({'index.html':strToU8(html),'theme.css':strToU8('body {color:blue}'),'images/example.jpg':new Uint8Array([255,216,255,1]),
    'studio-build.json':strToU8(JSON.stringify(marker)),'example.js':strToU8('No scripts in the preview')});
  return {html,marker,archive,hash:await digest(archive)};
}
