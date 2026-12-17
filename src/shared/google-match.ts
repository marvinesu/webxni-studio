export type WebEvidence={ids:string[];observed:string|null;check:'different'|'matches'|'unknown'};
export type GoogleMatch={
  site:string;provider:'ga4'|'gsc';property:string;label:string;proof:string;web?:WebEvidence;
};
export type GoogleMatches={
  matches:GoogleMatch[];eligible:number;examined:number;total:number;next:number|null;warnings:string[];
};
export type GoogleLinked={empty:boolean;daily:boolean};
