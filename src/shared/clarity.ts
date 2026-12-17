import {z} from 'zod';
const count=z.number().int().min(0).max(1e12).optional();
const percent=z.number().min(0).max(100).optional();
const state=z.enum(['unavailable','unrecognized','returned']);
const projectId=z.string().regex(/^[a-z0-9]{4,40}$/i);
const domain=z.string().max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
const visits=z.object({sessions:count,users:count,pagesPerSession:z.number().min(0).max(1e5).optional(),botSessions:count,
  scrollDepthPercent:percent,deadClickPercent:percent,rageClickPercent:percent,errorPercent:percent}).strict();
const ai=z.object({citations:count,citedPages:count,aiReferredSessions:count,authorityPercent:percent}).strict();
export const clarityEntry=z.object({project:projectId,domain,dashboard:state,citations:z.union([state,z.literal('skipped')]),visits,ai}).strict()
  .refine(e=>(e.dashboard==='returned')===!!Object.keys(e.visits).length&&(e.citations==='returned')===!!Object.keys(e.ai).length);
const report=z.object({version:z.literal('3.0.0'),captured:z.iso.datetime(),start:z.iso.date(),end:z.iso.date()});
function validPeriod(r:z.infer<typeof report>){
  return r.start>='2020-01-01'&&Date.parse(r.end)-Date.parse(r.start)===6*86400000&&r.end<r.captured.slice(0,10)
    &&Date.parse(r.captured)<=Date.now()+5*60000;
}
export const clarityFile=report.extend({format:z.literal('clarity-mcp.v1'),reports:z.array(clarityEntry).min(1).max(100)}).strict()
  .refine(validPeriod).refine(r=>new Set(r.reports.map(p=>p.domain)).size===r.reports.length&&
    new Set(r.reports.map(p=>p.project.toLowerCase())).size===r.reports.length);
export const clarityReport=report.extend({entry:clarityEntry}).strict().refine(validPeriod);
export type ClarityEntry=z.infer<typeof clarityEntry>;
export type ClaritySnapshot=z.infer<typeof clarityReport>&{id:string;importedAt:string};
export type ClarityList={account:string;sites:{id:string;businessId:string;domain:string;observed:string|null;project:string|null;
  last:string|null;linked:string|null}[]};
export const hasTotals=(entry:ClarityEntry)=>entry.dashboard==='returned'||entry.citations==='returned';
