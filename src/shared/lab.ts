import {z} from 'zod';

const count=z.number().int().min(0).max(1_000_000);
const timing=z.number().min(0).max(300_000).nullable();
const release=z.string().regex(/^[0-9]+(?:\.[0-9]+){1,4}$/).max(40);
const rule=z.object({
  id:z.string().regex(/^[a-z0-9-]{1,70}$/),impact:z.enum(['minor','moderate','serious','critical','unknown']),
  nodes:count,elements:z.array(z.string().max(360).regex(/^[a-z0-9> :()\-]+$/)).max(3).default([]),description:z.string().min(1).max(250).regex(/^[^<>\u0000-\u001f]*$/),
}).strict();
export const labSchema=z.object({
  schema:z.literal(1),tool:z.literal('studio-chromium'),url:z.string().max(450),capturedAt:z.iso.datetime(),
  htmlHash:z.string().regex(/^[a-f0-9]{64}$/),device:z.enum(['mobile','desktop']),browser:release,
  width:count.min(300).max(3840),height:count.min(400).max(3000),
  timing:z.object({ttfb:timing,fcp:timing,lcp:timing,cls:z.number().min(0).max(1000).nullable(),load:timing}).strict(),
  network:z.object({loaded:count,blocked:count,failed:count,decodedBytes:z.number().int().min(0).max(50_000_000)}).strict(),
  rendering:z.object({hiddenUnlabeled:count.optional(),h1:count,main:count,words:count,overflow:count,brokenImages:count,errors:count}).strict(),
  accessibility:z.object({engine:release,violations:z.array(rule).max(60),incomplete:count,passes:count}).strict()
}).strict();
export type LabReport=z.infer<typeof labSchema>;
export type BrowserCheck={id:string;created:string;source:'agent'|'import';report:LabReport};
