// Optional integration test. Uses a uniquely named, private Docker network.
// No host ports, customer accounts or external HTTP calls from WordPress.
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {build} from 'esbuild';

const project='wx-test-'+randomBytes(8).toString('hex');
const env={...process.env,WP_QA_PASSWORD:randomBytes(32).toString('hex')};
const compose=(...args)=>execFileSync('docker',['compose','-p',project,'-f','tests/wordpress/compose.yaml',...args],
  {encoding:'utf8',env,stdio:['ignore','pipe','inherit']}).trim();
const wp=(...args)=>compose('exec','-T','tools','wp',...args);
mkdirSync('artifacts',{recursive:true});
const outfile='artifacts/'+project+'.mjs';
await build({entryPoints:['tests/wordpress/roundtrip.mjs'],bundle:true,platform:'node',format:'esm',outfile});
try{
  compose('up','-d','--wait','--wait-timeout','150');
  console.log('WordPress',wp('core','version'));
  wp('core','install','--url=https://wp-qa.example.org','--title=Studio local QA',
    '--admin_user=qa-owner','--admin_email=qa@example.invalid','--skip-email');
  wp('rewrite','structure','/%postname%/','--hard');
  wp('user','create','studio-qa','qa-editor@example.invalid','--role=editor','--porcelain');
  const password=wp('user','application-password','create','studio-qa','Studio QA','--porcelain','--user=qa-owner');
  const site=compose('ps','-q','site');
  execFileSync(process.execPath,[outfile],{env:{...process.env,WX_QA_SITE:site,WX_QA_APP_PASSWORD:password},stdio:'inherit'});
}finally{
  compose('down','--volumes');
}
