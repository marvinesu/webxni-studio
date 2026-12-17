type SourceEvidence={sha:string;branch:string;version:string;checkedAt:string;attempted:number;exact:number;stylesheetDifference:boolean;receipt:string};
export type SiteRow = {
 id:string;businessId:string;business:string;name:string;domain:string;repository:string;branch:string;deployment:string|null;
 adapter:string;status:string;platform:'repository'|'wordpress'|'preview'|'parked'|'unconfirmed'|null;
 aliases:string[];observed:{home?:number;stack?:string;source?:string;wpRest?:boolean;observedTag?:string;observedClarity?:string;sourceHead?:string;sourceEvidence?:SourceEvidence};
 notes:string;domainVerifiedAt:string|null;repositoryVerifiedAt:string|null;deploymentVerifiedAt:string|null;
 adapterVerifiedAt:string|null;verifiedSha:string|null;deployedVersion:string|null;checkedAt:string|null;authorized:number;
 registryDomain?:string|null;registryExpires?:string|null;registryChecked?:string|null;
 liveStatus:number|null;liveVisible:number|null;liveChecked:string|null;livePauseOn:string|null;livePaused:number|null;
 deletedAt?:string|null;hasSnapshot?:number;
 enabled:number;state:'active'|'paused'|'deleted';renewOn:string|null;dnsRenewOn:string|null;alignDns:number;pauseOnExpiry:number;reason:string|null;
};
// A sampled build is useful for narrowing down the source. It never confers a release grant.
export function sourceComparison(s:SiteRow){
  const e=s.observed.sourceEvidence;
  if(!e||s.verifiedSha||e.sha!==s.observed.sourceHead||e.version!==s.deployedVersion||s.branch!==e.branch||
    !/^[a-f0-9]{40}$/.test(e.sha)||!Number.isInteger(e.attempted)||!Number.isInteger(e.exact)||
    e.attempted<1||e.exact<0||e.exact>e.attempted||!Number.isFinite(Date.parse(e.checkedAt))||
    !/^[\w-]+\/[\w.-]+$/.test(s.repository)||s.repository.endsWith('/..')||s.repository.endsWith('/.'))return null;
  return e;
}
export type SiteRef=Pick<SiteRow,'id'|'businessId'|'domain'>;
export const endpoint=(site:SiteRef,resource:string)=>'/api/businesses/'+site.businessId+'/websites/'+site.id+'/studio/'+resource;
export async function call<T>(url:string,body?:unknown,signal?:AbortSignal):Promise<T>{
  const r=await fetch(url,{method:body===undefined?'GET':'POST',body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body),
    headers:body===undefined||body instanceof FormData?{}:{'content-type':'application/json'},signal,redirect:'error',cache:'no-store'});
  const data=await r.json().catch(()=>null);
  if(!data||!r.ok)throw new Error(data?.error||'Request failed. Refresh to check your session.');
  return data as T;
}
export const within=<T>(site:SiteRef,route:string,body?:unknown,signal?:AbortSignal)=>call<T>(endpoint(site,route),body,signal);
export const errorMessage=(e:unknown)=>e instanceof Error?e.message:'Request failed';
export const time=(v:string|null)=>v?new Date(/Z|[+-]\d\d:\d\d$/.test(v)?v:v.replace(' ','T')+'Z').toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'No sync yet';
export type Connection={provider:string;state:string;config:Record<string,string|boolean|number|null>;lastSync:string|null;lastError:string|null};
export type HostingerRow={domain:string;annualDate:string|null;websiteId:string|null;match:'domain'|'alias'|'trash'|null;matchedDomain:string|null;maintenance:string|null;wordpress:number;checkedAt:string};
export type Summary={connections:Connection[];callback:string;secure:boolean;environment:string;googleConfigured:boolean;googleConsent:boolean;googleIdentity?:boolean;expectedGoogle?:string;
  usage?:{provider:string;calls:number;lastCall:string;today:number;input:number;output:number;unreported:number}[];
  platform:{hints?:{agency:string;clarity:string};github:string|null;hostinger:boolean;hosts:HostingerRow[]}|null};
