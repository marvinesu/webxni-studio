// Node 24. The large nested request types come directly from the Worker.
import {readFile,writeFile} from 'node:fs/promises';
import {z} from 'zod';
import {pageSchema,publicPath} from '../src/shared/astro.ts';
import {labSchema} from '../src/shared/lab.ts';
import {digestSchema} from '../src/shared/digests.ts';
import {scopes} from '../src/shared/tasks.ts';
import {taskSchema} from '../src/shared/agent-requests.ts';

const fromZod=s=>{const {$schema,...definition}=z.toJSONSchema(s,{io:'input'});return definition;};
const ref=name=>({$ref:'#/components/schemas/'+name});
const obj=(properties,required=Object.keys(properties))=>({type:'object',properties,...(required.length?{required}:{})});
const list=items=>({type:'array',items});
const choice=(...entries)=>({type:'string',enum:entries});
const optional=s=>({anyOf:[s,{type:'null'}]});
const str={type:'string'},uuid={...str,format:'uuid'},bool={type:'boolean'},num={type:'number'},int={type:'integer'};
const counts={type:'object',additionalProperties:num};
const path={...fromZod(publicPath),description:'A discovered, imported or root public path on this one website. End the path with a slash.'};
const reference={...str,format:'uri'};
const definitions={
  Error:obj({error:str}),
  Page:fromZod(pageSchema),BrowserReport:fromZod(labSchema),HistoricalReport:fromZod(digestSchema),
  Website:obj({id:str,domain:str,name:str,path:optional(path),adapter:optional(choice('astro','static','wordpress')),
    verified:bool,sources:list(path),scopes:list(choice(...scopes)),tools:list(str),reviewRequired:{const:true},expiresAt:int}),
  Pages:obj({pages:list(obj({id:uuid,path,title:str,parent:optional(uuid)}))}),
  Document:obj({id:uuid,parent:optional(uuid),page:ref('Page')}),
  Channel:obj({provider:choice('gsc','ga4','clarity'),property:str,starts:str,ends:str,syncTime:str,days:int,totals:counts,
    segments:list({type:'object',additionalProperties:{anyOf:[str,num]}})}),
  Cloudflare:obj({origin:choice('operator','connection'),capturedAt:str,checksum:str,days:{type:'integer',enum:[7,28]},starts:str,ends:str,
    hosts:list(str),browser:choice('reported','empty','unavailable'),edgeSampled:bool,browserSampled:bool,
    edge:counts,vitals:counts,pageLoads:num,daily:list(obj({date:str,edge:counts,pageLoads:num,vitals:counts},['date'])),
    errorSummary:obj({originErrors:int,noOriginStatus:int,otherOrigin:int,peakUtc:str,peakCount:int,minuteCount:int,sampled:bool,observedAt:str}),
    routes:optional(obj({checked:int,sampled:bool,homeErrors:counts,
      pages:list(obj({path,requests:num,visits:num,ok:num,notFound:num,serverErrors:num}))},['checked','sampled','pages']))},
    ['origin','capturedAt','checksum','days','starts','ends','hosts','browser','edgeSampled','browserSampled','daily']),
  RouteCheck:obj({path,status:int,checkedAt:str,source:choice('operator','worker')}),
  PublicPosts:obj({checkedAt:str,source:choice('operator','worker'),reportedTotal:optional(int),returned:int,excluded:int,
    checksum:str,checked:int,flagged:int,placeholders:int,repeated:int,repeatedTitles:int,sharedPaths:int,
    findings:list(obj({id:int,path,placeholder:optional(choice('welcome','example')),matchingBodies:list(int),matchingTitles:list(int),matchingPaths:list(int)}))}),
  ClaritySnapshot:obj({id:uuid,importedAt:str,captured:str,start:str,end:str,version:str,
    entry:obj({project:str,domain:str,visits:counts,ai:counts,dashboard:str,citations:str})}),
  Analytics:obj({days:int,claritySnapshots:list(ref('ClaritySnapshot')),publicPosts:ref('PublicPosts'),channels:list(ref('Channel')),leads:obj({total:int,won:int}),cloudflare:ref('Cloudflare'),checks:list(ref('RouteCheck')),
    imports:list(obj({id:uuid,importedAt:str,mapping:optional(choice('verified-stream','google-notice','owner-confirmed')),payload:ref('HistoricalReport')}))},['days','channels','imports']),
  BrowserChecks:obj({checks:list(obj({id:uuid,source:choice('agent','import'),created:str,report:ref('BrowserReport')}))}),
  BrowserReceipt:obj({id:uuid,duplicate:bool}),
  MediaReceipt:obj({asset:obj({id:uuid,mediaType:choice('image','video')}),duplicate:bool}),
  MediaUpload:obj({file:{type:'string',format:'binary',description:'JPEG, PNG, WebP, AVIF, GIF, MP4 or WebM. Maximum 20 MiB.'},
    altText:{...str,maxLength:240,description:'Images require at least three characters.'},project:{...str,maxLength:100}},['file']),
  Finding:obj({code:str,priority:choice('high','medium','low'),area:str,source:str,url:reference,title:str,evidence:str,
    change:str,metric:str,field:choice('title','description'),value:str,reference:str},['code','priority','area','source','url','title','evidence','change','metric']),
  PhoneLinks:obj({links:int,inspected:int,compared:int,placeholders:int,mismatches:int,
    issues:list(obj({position:int,kind:choice('placeholder','mismatch'),source:choice('text','aria-label'),labelEnding:str,targetEnding:str,
      template:str,widget:str},['position','kind']))}),
  Snapshot:obj({htmlHash:str,hiddenUnlabeled:int,phoneLinks:ref('PhoneLinks'),protections:obj({https:bool,transport:bool,noSniff:bool,framePolicy:bool,referrerPolicy:bool,insecureForms:int}),
    url:reference,checkedAt:str,status:int,title:str,description:str,headline:str,canonical:str,
    robots:obj({status:int,agents:{type:'object',additionalProperties:bool}}),noindex:bool,redirects:int,htmlBytes:int,
    responseMs:num,words:int,headings:int,main:bool,language:str,structuredTypes:list(str),invalidStructured:int,
    sitemap:optional(obj({url:str,status:int,locations:int,index:bool})),internalLinks:int,
    linkSample:list(obj({path:str,status:int,canonical:str,heading:str,words:int,redirects:int})),
    images:int,missingAlt:int,unlabeledControls:int,contactLink:bool,serviceLink:bool,locationLink:bool},
    ['url','checkedAt','status','title','description','headline','canonical','robots','noindex','redirects','htmlBytes','responseMs','words','headings',
      'main','language','structuredTypes','invalidStructured','sitemap','internalLinks','linkSample','images','missingAlt','unlabeledControls','contactLink','serviceLink','locationLink']),
  Audit:obj({id:uuid,score:num,browserChecks:list(uuid),page:ref('Snapshot'),findings:list(ref('Finding'))},['id','score','page','findings']),
  AuditResponse:obj({audit:optional(ref('Audit'))}),
  Recommendations:obj({auditId:optional(uuid),recommendations:list(ref('Finding'))}),
  JobResult:obj({summary:str,notes:str,url:reference,auditId:uuid,doc:uuid,revision:uuid,hash:str,articleId:uuid,
    proposal:obj({title:str,field:str,before:str,after:str,metric:str}),usage:obj({input:int,output:int}),counts,
    evidence:list(obj({url:reference,source:str,observation:str})),suggestions:list(str)},['summary']),
  Job:obj({id:uuid,kind:str,state:choice('queued','running','retry','failed','completed','cancelled'),trigger:str,requestedBy:str,
    agentId:optional(uuid),createdAt:str,finishedAt:optional(str),attempts:int,nextAttempt:int,error:optional(str),
    result:optional(ref('JobResult')),history:list(obj({number:int,started:str,ended:optional(str),error:optional(str)}))},
    ['id','kind','state','trigger','requestedBy','agentId','createdAt','finishedAt','attempts','nextAttempt','error','result'])
};
const jobs=[];
for(const schema of taskSchema(pageSchema,publicPath).options){
  const kind=schema.shape.kind.value;
  if(kind==='sync')continue;
  const withKind=fromZod(schema),body=fromZod(schema.omit({kind:true}));
  if(kind==='draft')withKind.properties.page=body.properties.page=ref('Page');
  if(kind==='assist'){
    withKind.description='The site must allow source review. Supply up to three distinct supporting sources from the known public site paths. Set useHistory only to include the latest dated aggregate per report type. Page and event edits require the imported doc UUID and its current parent, including null. Omit both fields for other purposes.';
    withKind.if={properties:{purpose:{enum:['page','event']}}};
    withKind.then={required:['doc','parent']};
    withKind.else={not:{anyOf:[{required:['parent']},{required:['doc']}]}};
  }
  jobs.push(withKind);
  if(['audit','suggest','draft'].includes(kind))definitions[kind+'Request']=body;
}
definitions.JobRequest={oneOf:jobs};
const parameters={
  siteId:{name:'siteId',in:'path',required:true,schema:{...str,pattern:'^[a-z0-9-]+$'}},
  path:{name:'path',in:'query',schema:path},
  days:{name:'days',in:'query',schema:{...int,enum:[7,28,90],default:28}},
  key:{name:'Idempotency-Key',in:'header',required:false,schema:{...str,pattern:'^[a-zA-Z0-9_.-]{8,90}$'},
    description:'Reuse only for the identical request from the same website and agent.'}
};
for(const name of ['auditId','doc','job'])parameters[name]={name,in:'path',required:true,schema:uuid};
const parameter=name=>({$ref:'#/components/parameters/'+name});
const json=name=>({'application/json':{schema:ref(name)}});
const paths={};
function endpoint(method,suffix,operationId,summary,required,response,options={}){
  const {body,description,query=[],job=false,upload=false,tool}=options;
  const params=[...Array.from(suffix.matchAll(/\{(\w+)\}/g),m=>m[1]),...query,...(job?['key']:[])];
  const path='/sites/{siteId}'+suffix;
  const resource=paths[path]??={parameters:[parameter('siteId')]};
  const success={description:upload?'Duplicate already stored':response==='Job'?'Check the job state and error before using its result.':'Success',content:json(response)};
  resource[method]={operationId,summary,description:[description,required.length?'Requires '+required.join(' and ')+'.':'',tool?'The owner must enable '+tool+'.':''].filter(Boolean).join(' '),
    'x-studio-scopes':required,...(tool?{'x-studio-tool':tool}:{}),parameters:params.map(parameter),
    ...(body?{requestBody:{required:true,content:body==='MediaUpload'?{'multipart/form-data':{schema:ref(body)}}:json(body)}}:{}),
    responses:{200:success,...(upload?{201:{description:'Stored',content:json(response)}}:{}),
      302:{description:'Cloudflare Access did not accept the service credentials. Do not follow the redirect.'},
      default:{description:'Studio errors use JSON. The outer access policy can return a separate denial.',content:json('Error')}}};
}
endpoint('get','','getSite','Read website access and capabilities',['site:read'],'Website',{query:['path']});
endpoint('get','/pages','listPages','List up to 500 imported or created pages',['site:read'],'Pages');
endpoint('get','/pages/{doc}','getPage','Read the editable page and its current revision ID',['site:read'],'Document');
endpoint('get','/analytics','getAnalytics','Read saved reports for this hostname',['analytics:read'],'Analytics',
  {query:['days'],description:'Clarity retains its own reporting window. Lead totals require leads:summary and the lead-summary tool. Imported summaries are separate from live connections.'});
endpoint('get','/lab','listBrowserReports','Read recent browser reports',['analytics:read'],'BrowserChecks',{query:['path']});
endpoint('post','/lab','uploadBrowserReport','Submit one recent browser report',['lab:write'],'BrowserReceipt',
  {tool:'audit',body:'BrowserReport',upload:true,description:'Up to 32,000 bytes. Use the approved public URL and a capture from the last seven days.'});
endpoint('get','/audits','latestAudit','Read the latest completed audit',['analytics:read'],'AuditResponse');
endpoint('get','/audits/{auditId}','getAudit','Read a specific audit',['analytics:read'],'AuditResponse');
endpoint('post','/audits','runAudit','Audit a known site path',['analytics:read','audit:run'],'Job',{tool:'audit',body:'auditRequest',job:true});
endpoint('get','/recommendations','getRecommendations','Read findings from the latest audit',['analytics:read'],'Recommendations');
endpoint('post','/recommendations','prepareRecommendation','Explain a finding or draft a supported change',['analytics:read','draft:write'],'Job',
  {tool:'suggest',body:'suggestRequest',job:true,description:'Omit doc for a proposal only. Providing doc requires site:read, the draft tool and the exact parent.'});
endpoint('post','/drafts','createDraft','Save a page draft tied to a recent finding',['site:read','analytics:read','draft:write'],'Job',
  {tool:'draft',body:'draftRequest',job:true,description:'Send a complete page, the exact parent and a finding on the same path within 30 days. No publication.'});
endpoint('post','/jobs','requestJob','Run an enabled task',[],'Job',{job:true,body:'JobRequest',
  description:'Scopes depend on kind. See the agent guide. Model jobs can incur charges. Sync, scheduling, approval and publication are unavailable.'});
endpoint('get','/jobs/{job}','getJob','Read an attempt history',[],'Job',{description:'Only the requesting agent may retrieve the job.'});
endpoint('get','/media','mediaSummary','Count media and missing image descriptions',['media:read'],'Job',{job:true,tool:'media-summary'});
endpoint('post','/media','uploadMedia','Add private media to this site',['media:upload'],'MediaReceipt',{tool:'media-summary',upload:true,body:'MediaUpload',description:'Send a multipart form with Content-Length. The response contains an asset ID and media type.'});
endpoint('get','/leads','leadSummary','Count lead stages for the last 28 days',['leads:summary'],'Job',{job:true,tool:'lead-summary',description:'Counts only. Contact details and messages are excluded.'});
const document={
  openapi:'3.1.0',info:{title:'WebXNI Studio agent API',version:'1.0.0',
    description:'One site per key. Send all three authorization headers over HTTPS with redirects disabled. All changes require human review.'},
  servers:[{url:'https://studio.webxni.com/api/v1',description:'Production'},
    {url:'https://webxni-studio-preview.emarketwizdigit.workers.dev/api/v1',description:'Isolated preview'}],
  security:[{AccessClient:[],AccessSecret:[],SiteAgent:[]}],paths,
  components:{securitySchemes:{AccessClient:{type:'apiKey',name:'CF-Access-Client-Id',in:'header'},
    AccessSecret:{type:'apiKey',name:'CF-Access-Client-Secret',in:'header'},SiteAgent:{type:'http',scheme:'bearer'}},parameters,schemas:definitions}
};
const file=new URL('../public/openapi.json',import.meta.url),result=JSON.stringify(document,null,2)+'\n';
if(process.argv.includes('--check')){
  if(await readFile(file,'utf8')!==result)throw Error('Regenerate public/openapi.json with npm run api:generate');
}else await writeFile(file,result);
console.log(Object.keys(paths).length+' gateway paths verified');
