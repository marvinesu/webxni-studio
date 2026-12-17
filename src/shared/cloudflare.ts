import type {ErrorWindows,ErrorSummary} from './home-errors';
export type Vitals={lcpGood:number;lcpNeedsImprovement:number;lcpPoor:number;
  clsGood:number;clsNeedsImprovement:number;clsPoor:number;inpGood:number;inpNeedsImprovement:number;inpPoor:number};
export type EdgeTraffic={requests:number;bytes:number;visits:number;notFound:number;clientErrors:number;serverErrors:number};
export type EdgeDaily={date:string;edge?:EdgeTraffic;pageLoads?:number;vitals?:Vitals};
export type RouteActivity={path:string;requests:number;visits:number;ok:number;notFound:number;serverErrors:number};
export type PageTraffic={checked:number;sampled:boolean;pages:RouteActivity[];homeErrors?:Record<string,number>;errorWindows?:ErrorWindows};
export type EdgeData={
  starts:string;ends:string;days:number;hosts:string[];daily:EdgeDaily[];
  edge?:EdgeTraffic;pageLoads?:number;vitals?:Vitals;browser:'reported'|'empty'|'unavailable';
  edgeSampled:boolean;browserSampled:boolean;routes?:PageTraffic|null;
};
export type CloudReport=EdgeData&{capturedAt:string;origin:'operator'|'connection';checksum:string;errorSummary?:ErrorSummary;errorWindows?:ErrorWindows};
export const vitalNames={lcp:'Largest contentful paint',inp:'Interaction to next paint',cls:'Cumulative layout shift'} as const;
export function vitalCounts(data:Vitals,key:keyof typeof vitalNames){
  const good=data[`${key}Good`],middle=data[`${key}NeedsImprovement`],poor=data[`${key}Poor`];
  return {good,middle,poor,total:good+middle+poor};
}
export function edgeTotals(report:EdgeData){
  return {...report.edge,...report.vitals,...(typeof report.pageLoads==='number'?{pageLoads:report.pageLoads}:{})};
}

export type RouteCheck={path:string;status:number;checkedAt:string;source:'operator'|'worker'};

export type ZoneMatch={site:string;hosts:string[];zoneName:string;proof:string};
export type ZoneMatches={matches:ZoneMatch[];eligible:number;expires:number;truncated:boolean};
export type ZoneLinked={daily:boolean;empty:boolean;browser:EdgeData['browser']};
