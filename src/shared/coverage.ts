export type LinkHealth = {state:'pending'|'connected'|'error'; lastSync:string|null; empty:boolean};
export type LinkProvider = 'google'|'gsc'|'ga4'|'clarity'|'cloudflare'|'wordpress'|'openai'|'anthropic'|'resend';
export type ReleaseGate = 'inactive'|'verify-domain'|'connect-wp'|'verify-layout'|'drafts-only'|'map-target'|'github'|'access'|'preview'|'review';
export type Coverage = {
  id:string; adapter:'astro'|'static'|'wordpress'|null; create:boolean;
  gate:ReleaseGate; release:string|null; studioActive:boolean;
  providers:Partial<Record<LinkProvider,LinkHealth>>; historical:number; clarityAt?:string|null; edgeAt?:string|null; hostinger:boolean|null;
  discovery:string|null; audit:string|null; pages:number;
  agent:boolean; schedules:number; keys:number; lastJob:string|null;
  forms:boolean; calls:boolean; importing:'active'|'paused'|'error'|null; pendingReview:number; runtime:'paired'|'error'|'missing';
};
export type ConnectionsView = {
  sites:Coverage[]; production:boolean; googleConsent:boolean;
  setup:{google:boolean;github:boolean;hostinger:boolean}|null;
};
