// Nothing from a project is evaluated as instructions. Drop names, queries,
// recordings, URLs, dimensions, user IDs, unknown fields and ambiguous totals.
export const idPattern=/^[a-z0-9]{4,40}$/i;
export function host(value) {
  if(typeof value!=='string'||value.length>270)return null;
  const h=value.trim().toLowerCase().replace(/^https?:\/\//,'').replace(/\/$/,'').replace(/^www\./,'');
  if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(h)||h.length>253)return null;
  return h;
}
export function projectsFor(data) {
  if(!Array.isArray(data?.projects)||data.projects.length>5000)throw Error('Project list unavailable');
  const unique=new Map();
  for(const p of data.projects){
    const domain=host(p?.hostname);
    if(typeof p?.projectId!=='string'||!idPattern.test(p.projectId)||!domain)continue;
    const id=p.projectId.toLowerCase();
    unique.set(id,unique.has(id)?null:{project:p.projectId,domain});
  }
  return [...unique.values()].filter(Boolean).sort((a,b)=>a.domain.localeCompare(b.domain));
}
const labels={
  visits:{sessions:'sessions',sessioncount:'sessions',totalsessions:'sessions',sessionscount:'sessions',distinctusers:'users',users:'users',uniqueusers:'users',
    pagespersession:'pagesPerSession',averagepagespersession:'pagesPerSession',botsessions:'botSessions',
    averagescrolldepthpercentage:'scrollDepthPercent',scrolldepthpercentage:'scrollDepthPercent',averagescrolldepthpercent:'scrollDepthPercent',
    deadclickpercentage:'deadClickPercent',deadclickspercentage:'deadClickPercent',rageclickpercentage:'rageClickPercent',rageclickspercentage:'rageClickPercent',
    javascripterrorpercentage:'errorPercent',errorpercentage:'errorPercent'},
  ai:{citations:'citations',totalcitations:'citations',citationcount:'citations',totalcitationcount:'citations',citedpagescount:'citedPages',
    aireferredsessions:'aiReferredSessions',aireferredsessionscount:'aiReferredSessions',shareofauthoritypercentage:'authorityPercent'}
};
export function aggregate(body,group) {
  const out=new Map(),blocked=new Set();
  const rows=[body];let steps=0;
  while(rows.length&&++steps<64) {
    const row=rows.pop();
    if(!row||typeof row!=='object')continue;
    if(Array.isArray(row)){if(row.length===1)rows.push(row[0]);continue}
    if(Object.keys(row).length>120||Object.keys(row).some(k=>/^(device|path|url|browser|country|date|userId|region|operatingSystem|city|pageUrl|query|referrer)$/i.test(k)))continue;
    for(const [key,value] of Object.entries(row)){
      const label=key.toLowerCase().replace(/[\s_-]/g,'');
      if(/^(data|total|totals|metrics|overview|traffic|summary|results?|current|information|analytics|dashboard)$/.test(label)){
        if(typeof value==='object')rows.push(value);
        continue;
      }
      if(!Object.hasOwn(labels[group],label))continue;
      const field=labels[group][label];
      const number=typeof value==='number'?value:typeof value==='string'&&/^\d{1,12}(\.\d{1,8})?$/.test(value)?Number(value):NaN;
      if(!Number.isFinite(number)||number<0||number>1e12||(field.endsWith('Percent')?number>100:field!=='pagesPerSession'&&!Number.isInteger(number)))continue;
      if(out.has(field)&&out.get(field)!==number)blocked.add(field);
      out.set(field,number);
    }
  }
  for(const k of blocked)out.delete(k);
  return Object.fromEntries(out);
}
export function dates(now=new Date()){
  const next=Date.parse(now.toISOString().slice(0,10));
  return {start:new Date(next-7*86400000).toISOString().slice(0,10),end:new Date(next-86400000).toISOString().slice(0,10)};
}
export async function projectReport(call,project,period,includeCitations) {
  const projectId=project.project;
  const query=`Show only the total number of sessions, distinct users and pages per session for ${period.start} through ${period.end} inclusive, UTC. A single total row for the entire interval, no dimensions or identifiers.`;
  const report={...project,visits:{},ai:{},dashboard:'unavailable',citations:includeCitations?'unavailable':'skipped'};
  try {
    report.visits=aggregate(await call('query-analytics-dashboard',{projectId,query}),'visits');
    report.dashboard=Object.keys(report.visits).length?'returned':'unrecognized';
  }catch{ /* Keep a visible unavailable state. */ }
  if(includeCitations)try{
    report.ai=aggregate(await call('get-citation-overview',{projectId,filters:{date:{
      start:period.start+'T00:00:00.000Z',end:period.end+'T23:59:59.999Z'},queryType:'all'}}),'ai');
    report.citations=Object.keys(report.ai).length?'returned':'unrecognized';
  }catch{ /* A site may have no verified AI Visibility domain. */ }
  return report;
}
