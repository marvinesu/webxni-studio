export type ImportedContact={
  name:string;phone:string;email:string;service:string;message:string;postcode:string;company:string;
  path:string;received:string;status:string;
};
export type InboxConnection={
  enabled:boolean;ready:boolean;mixed:boolean;imported:number;review:number;dismissed:number;
  checkedAt:string;lastSuccess:string|null;lastIssue:string|null;nextRun:number;
};
export type InboxStatus={source:InboxConnection|null;pending?:{id:string;received:string}[];contact?:ImportedContact};
