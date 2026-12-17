export const methods=['GET','HEAD','POST','OPTIONS','PATCH','PUT','DELETE','Other'] as const;
export type ErrorMinute={
  host:string;utc:string;method:typeof methods[number];status:number;origin:number|null;count:number;
};
export type ErrorWindows={
  starts:string;ends:string;hosts:string[];requests:number;serverErrors:number;
  observedAt:string;sampled:boolean;minutes:ErrorMinute[];
};
export type ErrorSummary={
  originErrors:number;noOriginStatus:number;otherOrigin:number;peakUtc:string;peakCount:number;
  minuteCount:number;sampled:boolean;observedAt:string;
};
export function summarizeErrors(detail:ErrorWindows):ErrorSummary{
  const buckets=new Map<string,number>();
  let originErrors=0,noOriginStatus=0,otherOrigin=0;
  for(const m of detail.minutes){
    if(m.origin===null)noOriginStatus+=m.count;
    else if(m.origin>=500&&m.origin<600)originErrors+=m.count;
    else otherOrigin+=m.count;
    buckets.set(m.utc,(buckets.get(m.utc)||0)+m.count);
  }
  const [peakUtc,peakCount]=[...buckets].sort(([a,x],[b,y])=>y-x||a.localeCompare(b))[0];
  return {originErrors,noOriginStatus,otherOrigin,peakUtc,peakCount,minuteCount:buckets.size,sampled:detail.sampled,observedAt:detail.observedAt};
}
export function logAdvice(m:ErrorMinute){
  if(m.origin===503)return 'Check maintenance, rate limits and resource usage at the origin.';
  if(m.origin!==null&&m.origin>=500&&m.origin<600)return 'Match the application and server errors to changes or resource usage at this time.';
  if(m.status===521)return 'Check whether the web server accepted connections from Cloudflare.';
  if(m.status===522||m.status===524)return 'Check origin response times, connection timeouts and hosting capacity.';
  if(m.status===525||m.status===526)return 'Check the origin certificate and TLS handshake. Keep certificate verification enabled.';
  if(m.status===520)return 'Check application logs, connection resets and the origin response format.';
  return 'Compare the hosting logs with Cloudflare events for this hostname and minute.';
}
export function errorCsv(detail:ErrorWindows){
  const line=(cells:(string|number)[])=>cells.map(v=>{
    const value=String(v).replace(/[\r\n\t]/g,' ').replaceAll('"','""');
    return '"'+(/^\s*[-+=@]/.test(value)?"'":"")+value+'"';
  }).join(',');
  return '\ufeff'+[line(['Host','Path','Minute UTC','Method','Cloudflare status','Origin status','Estimated requests','Suggested check',
    'Period start UTC','Period end UTC','Captured UTC','Sampled detail']),
    ...detail.minutes.map(m=>line([m.host,'/',m.utc,m.method,m.status,m.origin??'No code reported',m.count,logAdvice(m),
      detail.starts,detail.ends,detail.observedAt,detail.sampled?'Yes':'No']))].join('\r\n')+'\r\n';
}
