export interface Finding {
  code:string;priority:'high'|'medium'|'low';area:'indexing'|'content'|'accessibility'|'performance'|'structured data'|'discoverability'|'security'|'contact links';
  source:'Public HTML'|'HTTPS response'|'Chromium lab'|'Search Console'|'Google Analytics'|'Microsoft Clarity'|'Studio leads';
  url:string;title:string;evidence:string;change:string;metric:string;field?:'title'|'description';value?:string;
  reference?:string;
}
export type CrawlSample={path:string;status:number;canonical:string;heading:string;words:number;redirects:number};
export type PhoneIssue={
  position:number;kind:'placeholder'|'mismatch';source?:'text'|'aria-label';
  labelEnding?:string;targetEnding?:string;widget?:string;template?:string;
};
export type PhoneLinks={
  links:number;inspected:number;compared:number;placeholders:number;mismatches:number;issues:PhoneIssue[];
};
export type Snapshot={
  url:string;checkedAt:string;status:number;title:string;description:string;headline:string;canonical:string;
  robots:{status:number;agents:Record<string,boolean>;conflictingRoot?:boolean};noindex:boolean;redirects:number;htmlBytes:number;responseMs:number;
  words:number;headings:number;main:boolean;language:string;structuredTypes:string[];invalidStructured:number;
  sitemap:{url:string;status:number;locations:number;index:boolean;declared?:boolean;upgraded?:boolean}|null;internalLinks:number;linkSample:CrawlSample[];
  phoneLinks?:PhoneLinks;
  htmlHash?:string;hiddenUnlabeled?:number;untabbableUnlabeled?:number;
  protections?:{https:boolean;transport:boolean;noSniff:boolean;framePolicy:boolean;referrerPolicy:boolean;insecureForms:number};
  images:number;missingAlt:number;unlabeledControls:number;contactLink:boolean;serviceLink:boolean;locationLink:boolean;
};
export type SiteAudit={id:string;browserChecks?:string[];page:Snapshot;findings:Finding[];score:number};
