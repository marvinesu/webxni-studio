import {z} from 'zod';
import type * as contract from './astro';

// One request definition for the Worker, its tests, and the downloadable API.
export function taskSchema(pageSchema:typeof contract.pageSchema,publicPath:typeof contract.publicPath){
  const path=publicPath.default('/');
  const sources=z.array(publicPath).max(3).optional();
  const text=z.string().trim().min(4).max(300);
  const uuid=z.uuid();
  return z.discriminatedUnion('kind',[
    z.object({kind:z.literal('audit'),path}).strict(),
    z.object({kind:z.literal('research'),path,sources}).strict(),
    z.object({kind:z.literal('suggest'),auditId:uuid,code:z.string().regex(/^[a-z0-9-]{1,50}$/),doc:uuid.optional(),parent:uuid.nullable().optional()}).strict(),
    z.object({kind:z.literal('draft'),doc:uuid,parent:uuid.nullable(),summary:text,page:pageSchema,
      auditId:uuid,code:z.string().regex(/^[a-z0-9-]{1,50}$/)}).strict(),
    z.object({kind:z.literal('assist'),path,sources,useHistory:z.boolean().optional(),purpose:z.enum(['analysis','article','page','event','leads','media']),
      prompt:z.string().trim().min(5).max(1600),doc:uuid.optional(),parent:uuid.nullable().optional()}).strict(),
    z.object({kind:z.literal('sync'),provider:z.enum(['gsc','ga4','clarity','cloudflare']),days:z.number().int()}).strict(),
    z.object({kind:z.literal('media-summary')}).strict(),
    z.object({kind:z.literal('lead-summary')}).strict(),
  ]);
}
