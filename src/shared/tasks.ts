export const scopes=['site:read','analytics:read','audit:run','lab:write','research:run','draft:write','media:read','media:upload','leads:summary','model:run'] as const;
export type Scope=typeof scopes[number];
export type JobKind='audit'|'research'|'suggest'|'draft'|'assist'|'sync'|'media-summary'|'lead-summary';
export type AccessKey={id:string;label:string;scopes:Scope[];state:string;lastSeen:string|null;expiresAt:number};
export type JobResult={
  summary:string;notes?:string;url?:string;auditId?:string;doc?:string;revision?:string;hash?:string;
  proposal?:{title:string;field:string;before:string;after:string;metric:string};articleId?:string;
  evidence?:{url:string;source:string;observation:string}[];
  usage?:{input:number;output:number};counts?:Record<string,number>;suggestions?:string[];
};
export type Job={id:string;kind:JobKind;state:string;trigger:string;requestedBy:string;agentId:string|null;
  attempts:number;nextAttempt:number;createdAt:string;finishedAt:string|null;error:string|null;result:JobResult|null;
  history?:{number:number;started:string;ended:string|null;error:string|null}[]};
export type Schedule={id:string;kind:JobKind;intervalHours:number;enabled:number;nextRun:number;options:Record<string,string|number|boolean|string[]>};
export type Profile={facts:string;voice:string;restrictions:string;provider:'openai'|'anthropic'|'none';
  tools:JobKind[];enabled:boolean};
export type AgentState={billing?:{shared:boolean;canRun:boolean;model:string;dailyRuns:number|null}|null;sources?:string[];keys:AccessKey[];jobs:Job[];schedules:Schedule[];profile:Profile};
