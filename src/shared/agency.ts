import {z} from 'zod';

export const modelProvider=z.enum(['anthropic','openai']);
export type ModelProvider=z.infer<typeof modelProvider>;
export const destination=z.object({id:z.string().regex(/^[a-z0-9-]{1,128}$/),businessId:z.string().regex(/^[a-z0-9-]{1,128}$/),
  domain:z.string().trim().min(3).max(253)}).strict();
export const destinations=z.array(destination).min(1).max(100)
  .refine(items=>new Set(items.map(x=>x.id)).size===items.length&&new Set(items.map(x=>x.domain)).size===items.length);
export const modelName=z.string().trim().regex(/^[A-Za-z0-9_.:-]{2,120}$/);
export const dailyBudget=z.number().int().min(1).max(100000).nullable();
export type Target=z.infer<typeof destination>;
export type ModelSource={provider:ModelProvider;id:string;revision:string;model:string};
export type SharedAccount={provider:ModelProvider;model:string;generation:string;dailyLimit:number|null;count:number;
  input:number;output:number;unreported:number;active:number;domains:Target[];managed:number};
export type AgencyInfo={agency:string;clarity:string;models:SharedAccount[];sources:ModelSource[];
  available:(Target&{platform:string;configured:string[]})[]};
