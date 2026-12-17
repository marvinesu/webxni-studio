export type ReleaseKind='content'|'adapter'|'wordpress'|'tracking';
export type ReleaseState='preparing'|'opened'|'ready'|'approved'|'merging'|'deploying'|'live'|'invalidated'|'failed'|'abandoned';
export type BuildCheck={name:string;status:string;source:string};
export type ReleaseInfo={
  id:string;kind:ReleaseKind;state:ReleaseState;doc:string|null;revision:string|null;hash:string;path:string;
  repository:string|null;branch:string|null;base:string|null;head:string|null;pr:number|null;run:number|null;
  digest:string|null;htmlHash:string|null;merge:string|null;checks:BuildCheck[];error:string|null;
  created:string;author:string;approvedBy:string|null;approvedAt:string|null;submittedBy:string|null;publishedAt:string|null;
  previous:string|null;canPreview:boolean;
  wordpress?:{path:string;draft:number;target:number;type:'pages'|'posts';preview:string;canPublish:boolean;reason:string|null};
};
export type ReleaseList={entries:ReleaseInfo[];app:boolean;adapter:'astro'|'wordpress'|'static'|null;environment:string;
  canPublish:boolean;targetVerified:boolean;wordpress?:{publishPages:boolean;publishPosts:boolean;upload:boolean}};
export type BuildView={html:string;head:string;digest:string;proof?:string;expires?:number};
