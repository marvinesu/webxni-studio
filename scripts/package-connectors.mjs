import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {zipSync} from 'fflate';

const dest='public/connectors';
const wp='webxni-studio-link/';
const source=file=>readFileSync('integrations/'+file);
const js=source('wordpress/'+wp+'consent.js');
mkdirSync(dest,{recursive:true});
function pack(name,contents){
  const zip=zipSync(contents,{level:9,mtime:new Date(2026,0,1,0,0,0)});
  const digest=createHash('sha256').update(zip).digest('hex');
  writeFileSync(dest+'/'+name+'.zip',zip);
  writeFileSync(dest+'/'+name+'.zip.sha256',digest+'  '+name+'.zip\n');
}
pack('webxni-studio-link',{[wp+'webxni-studio-link.php']:source('wordpress/'+wp+'webxni-studio-link.php'),[wp+'consent.js']:js});
pack('webxni-worker',{'schema.sql':source('cloudflare/schema.sql'),'README.md':source('cloudflare/README.md'),
  'runtime.mjs':source('cloudflare/runtime.mjs'),'visitor-source.mjs':Buffer.from('export default '+JSON.stringify(js.toString())+';\n')});
const clarity=['package.json','package-lock.json','README.md','review.mjs','summary.mjs','review.test.mjs','Start-Windows.cmd','start.sh'];
pack('webxni-clarity',Object.fromEntries(clarity.map(f=>['webxni-clarity/'+f,source('clarity/'+f)])));
const builder='webxni-elementor-drafts/';
pack('webxni-elementor-drafts',Object.fromEntries(['webxni-elementor-drafts.php','fields.php','drafts.php']
  .map(file=>[builder+file,source('wordpress/'+builder+file)])));
