// Optional integration test. Uses a uniquely named, private Docker network.
// No host ports, customer accounts or external HTTP calls from WordPress.
import {execFileSync} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import {mkdirSync,readFileSync} from 'node:fs';
import {build} from 'esbuild';

const builder=process.argv.includes('--elementor');
const source=process.env.WEBXNI_ELEMENTOR_ZIP;
let version;
if(builder){
  if(!source)throw Error('Set WEBXNI_ELEMENTOR_ZIP to a verified WordPress.org package for this offline test.');
  const checksum=createHash('sha256').update(readFileSync(source)).digest('hex');
  const allow=JSON.parse(readFileSync('tests/wordpress/elementor-checksums.json','utf8'));
  version=Object.keys(allow).find(key=>allow[key]===checksum);
  if(!version)throw Error('Unrecognized Elementor ZIP checksum.');
}
const project='wx-test-'+randomBytes(8).toString('hex');
const env={...process.env,WP_QA_PASSWORD:randomBytes(32).toString('hex')};
const compose=(...args)=>execFileSync('docker',['compose','-p',project,'-f','tests/wordpress/compose.yaml',...args],
  {encoding:'utf8',env,stdio:['ignore','pipe','inherit']}).trim();
const wp=(...args)=>compose('exec','-T','tools','wp',...args);
function install(name,zip){
  const destination='/var/www/html/qa-'+name+'.zip';
  compose('cp',zip,'site:'+destination);
  compose('exec','-T','site','chmod','0644',destination);
  wp('plugin','install',destination,'--activate','--skip-plugins','--user=qa-owner');
  if(wp('plugin','get',name,'--field=status','--skip-plugins')!=='active')throw Error('Could not activate '+name);
}
mkdirSync('artifacts',{recursive:true});
const outfile='artifacts/'+project+'.mjs';
await build({entryPoints:[builder?'tests/wordpress/builder-roundtrip.mjs':'tests/wordpress/roundtrip.mjs'],bundle:true,platform:'node',format:'esm',outfile});
try{
  compose('up','-d','--wait','--wait-timeout','150');
  console.log('WordPress',wp('core','version'));
  wp('core','install','--url=https://wp-qa.example.org','--title=Studio local QA',
    '--admin_user=qa-owner','--admin_email=qa@example.invalid','--skip-email');
  wp('rewrite','structure','/%postname%/','--hard');
  wp('eval',`add_filter("pre_wp_mail","__return_true"); wp_insert_user(["user_login"=>"studio-qa",
    "user_email"=>"qa-editor@example.invalid","user_pass"=>wp_generate_password(46),"role"=>"editor"]);`,'--user=qa-owner');
  const password=wp('user','application-password','create','studio-qa','Studio QA','--porcelain','--user=qa-owner');
  const link='wx1.wp-qa.'+randomBytes(32).toString('base64url');
  if(builder){
    wp('option','update','elementor_allow_tracking','no');
    install('elementor',source);
    if(wp('plugin','get','elementor','--field=version','--skip-plugins')!==version)throw Error('Version mismatch');
    install('webxni-elementor-drafts','public/connectors/webxni-elementor-drafts.zip');
    wp('eval',`$u=get_user_by('login','studio-qa'); update_option('webxni_builder_editor',
      ['site'=>'https://wp-qa.example.org','id'=>$u->ID],false);`,'--user=qa-owner','--skip-plugins');
  }else{
    install('webxni-studio-link','public/connectors/webxni-studio-link.zip');
    wp('option','update','webxni_studio_pairing',link,'--autoload=no');
  }
  const site=compose('ps','-q','site');
  execFileSync(process.execPath,[outfile],{env:{...process.env,WX_QA_SITE:site,WX_QA_TOOLS:compose('ps','-q','tools'),WX_QA_APP_PASSWORD:password,WX_QA_LINK:link},stdio:'inherit'});
}finally{
  compose('down','--volumes');
}
