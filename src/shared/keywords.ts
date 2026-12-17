export type KeywordResult={
  clicks:number|null;impressions:number|null;position:number|null;ctr:number|null;
  checked:string;starts:string;ends:string;property:string;
  segments:{device:string;country:string;clicks:number;impressions:number;position:number}[];
};
export type SearchTarget={
  id:string;keyword:string;location:string;target:string;active:number;
  current:KeywordResult|null;previous:KeywordResult|null;
};
export type TargetList={days:number;connected:boolean;targets:SearchTarget[]};
