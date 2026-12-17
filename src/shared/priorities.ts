import type {ErrorSummary} from './home-errors';
export type HomeSample={
  starts:string; ends:string; sampled:boolean; requests:number; serverErrors:number;
  errorSummary?:ErrorSummary;codes:Record<string,number>|null; peak:{date:string; count:number}|null;
};
export const publicChecks=['indexing','robots-conflict','visible-text','response-policy','form-transport','delivery','phone-routing'] as const;
export type SiteSignals={
  id:string; domain:string; home:HomeSample|null;
  response:{checkedAt:string; status:number}|null;
  speed:{starts:string; ends:string; good:number; total:number; sampled:boolean}|null;
  audit:{id:string; checkedAt:string; noindex:boolean; accessibility:boolean; flags:typeof publicChecks[number][]; responseMs:number|null; htmlBytes:number|null}|null;
  broken:number; brokenAt:string|null;
  posts:{checkedAt:string; flagged:number; checked:number}|null;
  inbox:{fresh:number; pending:number; deliveryIssues:number};
  drafts:number;
  agent:boolean;
};
export type PriorityView={asOf:string; sites:SiteSignals[]};

export const requests={
  contact:'Review the homepage phone-link observations. Distinguish possible placeholders from conflicting numbers. Describe how to inspect the rendered buttons and confirm tracking with the owner. Do not assume which number is correct, place a call or infer any missed inquiries.',
  availability:'Review homepage reliability. Separate homepage 5xx responses from host totals and the most recent HTTP check. Identify the first two hosting or application checks and the seven-day indicator to monitor. Do not infer downtime, visitor counts or lost inquiries.',
  speed:'Prioritize one mobile speed improvement. Distinguish dated browser observations from lab evidence. Explain how to verify it on mobile, preserve the site design and compare the next 28 days.',
  security:'Review the public homepage form destinations and browser protection headers. Distinguish observations from verified risks. Recommend one change for preview and describe how to test it with synthetic data. Keep security checks passive.',
  discovery:'Review homepage indexability, internal navigation, accessibility and contact paths. Give the evidence for each concern, the safest next edit and how to verify it. Confirm owner intent before changing any indexing directive.',
  content:'Review the evidence from public WordPress posts and checked URLs. Flag gaps, repeated text and potential overlaps. Suggest one update to an existing page before adding a new post. Request search and backlink evidence before proposing redirects.',
};
export type ReviewFocus=keyof typeof requests;
export function reviewFocus(value:string|null): ReviewFocus|undefined {
  return value && Object.hasOwn(requests,value) ? value as ReviewFocus : undefined;
}
