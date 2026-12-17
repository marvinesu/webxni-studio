export type Period={starts:string;ends:string};
export type MetricTotals=Record<string,number>;
export type SnapshotChannel=Period&{
  provider:string;property:string;days:number;syncTime:string|null;totals:MetricTotals;
  segments:Record<string,string|number>[];notice?:string;
};
export type ImpactData={
  channels:SnapshotChannel[];leads:MetricTotals;days:number;
  window?:Period;planned?:Period;path?:string;domain?:string;
  cloudflare?:{capturedAt:string;checksum:string;hosts:string[];totals:MetricTotals};
  audit?:{id:string;checkedAt:string;totals:MetricTotals};
};
export type ImpactRow={
  id:string;title:string;createdAt:string;dueOn:string;measuredAt:string|null;before:ImpactData;after:ImpactData|null;
  message:string|null;attempts:number;stoppedAt:string|null;retryAt:number;revision:string|null;
};
