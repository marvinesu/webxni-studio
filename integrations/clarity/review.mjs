import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createInterface} from 'node:readline/promises';
import {stdin,stdout} from 'node:process';
import {writeFile,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dates,host,projectsFor,projectReport} from './summary.mjs';

const permitted=new Set(['login','login-status','list-projects','query-analytics-dashboard','get-citation-overview']);
const command=process.argv[2]??'export';
const mode=command==='--check'?'check':command==='export'?'export':null;
if(!mode)throw Error('Run with npm start or node review.mjs --check');
const client=new Client({name:'webxni-clarity-review',version:'1.0.0'});
const commandLine=createInterface({input:stdin,output:stdout});
const server=fileURLToPath(new URL('node_modules/@microsoft/clarity-mcp-server/dist/cli.js',import.meta.url));
const env=Object.fromEntries(['PATH','Path','HOME','LANG','DISPLAY','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS',
  'LOCALAPPDATA','APPDATA','USERPROFILE','SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TZ'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
const transport=new StdioClientTransport({command:process.execPath,args:[server],env,stderr:'ignore'});
async function call(name,args={}) {
  if(!permitted.has(name))throw Error('Read-only client');
  const response=await client.callTool({name,arguments:args});
  const data=response.content.filter(i=>i.type==='text').map(i=>i.text).join('\n');
  if(response.isError||!data||data.length>3000000)throw Error('Could not read '+name);
  return name==='login'?data:JSON.parse(data);
}
async function run(){
  console.log('WebXNI Studio    /    Microsoft Clarity');
  await client.connect(transport);
  const {name,version}=client.getServerVersion()??{};
  const tools=(await client.listTools()).tools;
  if(name!=='@microsoft/clarity-mcp-server'||version!=='3.0.0'||![...permitted].every(k=>tools.find(t=>t.name===k)))throw Error('Check installed server');
  console.log('Server '+version+' ready. This helper can sign in, list projects and request two aggregate reports.');
  if(mode==='check'){
    console.log('Checked '+tools.length+' tool definitions. No sign-in or report requested.');return;
  }
  let sites=null;
  try {
    const config=JSON.parse(await readFile(new URL('studio-websites.json',import.meta.url),'utf8'));
    if(config?.format!=='webxni-sites.v1'||!Array.isArray(config.domains)||config.domains.length>500)throw Error();
    sites=new Set(config.domains.map(host).filter(Boolean));
    if(!sites.size)throw Error();
  }catch(error){if(error.code!=='ENOENT')throw Error('Check the website list');}
  let status=await call('login-status');
  if(!status.signedIn){
    console.log('Use the Microsoft account selected for Clarity in Studio. Enter credentials in the Microsoft browser window only.');
    const response=await call('login');
    const link=new URL(response.match(/https:\/\/clarity\.microsoft\.com\/oauth\/authorize\?[^\s]+/)?.[0]);
    const redirect=new URL(link.searchParams.get('redirect_uri'));
    if(link.origin!=='https://clarity.microsoft.com'||redirect.hostname!=='127.0.0.1'||redirect.protocol!=='http:')throw Error('Check the login page');
    console.log('If the browser did not open, open this link on this computer within 10 minutes.\n'+link.href+'\n');
    do {status=await call('login-status');}while(status.loginPending&&!status.lastLoginError);
  }
  if(!status.signedIn||status.activeCredential!=='Clarity sign-in')throw Error('Microsoft sign-in is incomplete');
  console.log(status.signInRemembered?'Microsoft can remember this sign-in in the operating system credential store.':'Sign in again next time. No operating system credential store was available.');
  const projects=projectsFor(await call('list-projects',{refresh:true})).filter(p=>!sites||sites.has(p.domain));
  if(!projects.length){console.log('No eligible domains found. Check account access, project hostname and the Studio website list.');return;}
  console.log('Review the projects. The MCP server does not verify your email for Studio.');
  projects.forEach((p,i)=>console.log(String(i+1).padStart(3)+'   '+p.domain+'    '+p.project));
  const choice=(await commandLine.question('Enter the numbers to read, separated by commas, or type ALL for the displayed list. Enter cancels. ')).trim();
  if(!choice)return;
  if(choice!=='ALL'&&!/^\d+(?:\s*,\s*\d+)*$/.test(choice))throw Error('Check your selection');
  const picked=choice==='ALL'?projects:[...new Set(choice.split(',').map(v=>projects[Number(v)-1]))];
  if(!picked.length||picked.length>100||picked.some(p=>!p)||new Set(picked.map(p=>p.domain)).size!==picked.length){
    console.log('Choose one project per website, up to 100 projects at a time.');return;
  }
  const extra=(await commandLine.question('Also request AI citations for verified Clarity domains? Type Y to include them. ')).trim().toUpperCase()==='Y';
  const period=dates(),reports=[];
  console.log('Reading the seven completed UTC days from '+period.start+' through '+period.end+'.');
  for(const p of picked){
    const report=await projectReport(call,p,period,extra);
    console.log(p.domain+'    Analytics '+report.dashboard+'    Citations '+report.citations);
    reports.push(report);
  }
  // Stop if access or host membership changed during the run.
  const after=projectsFor(await call('list-projects',{refresh:true}));
  if(picked.some(p=>!after.some(a=>a.project===p.project&&a.domain===p.domain)))throw Error('Project access changed');
  const captured=new Date().toISOString(),file='clarity-'+captured.replace(/\D/g,'')+'.json';
  await writeFile(new URL(file,import.meta.url),JSON.stringify({format:'clarity-mcp.v1',version,captured,...period,reports},null,2),{mode:0o600,flag:'wx'});
  console.log('Saved '+file+' in this folder. Review the file and import it in Studio under Connections by website > Clarity MCP.');
  console.log('No files were uploaded. Each report requires your approval in Studio.');
}
try{await run()}catch(error){
  const known=['Check installed server','Check the website list','Check the login page','Microsoft sign-in is incomplete','Check your selection','Project access changed'];
  console.error(known.includes(error?.message)?error.message:'Could not finish. Check Node, the network and your Clarity account. No credential is needed in this window.');process.exitCode=1;
}finally{commandLine.close();await client.close()}
