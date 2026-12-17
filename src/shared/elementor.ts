import {z} from 'zod';

const plain=(max:number)=>z.string().min(1).max(max).refine(v=>v===v.trim()&&new TextEncoder().encode(v).length<=max&&
  !/[<>\[\]{}\u0000-\u001F\u007F]/u.test(v)&&!/&(?:lt|gt|lbrack|rbrack|lbrace|rbrace|#\d+|#x[\da-f]+);/i.test(v),
  'Use plain text without markup, shortcodes or extra spaces.');
export const builderId=z.number().int().min(1).max(999999999);
export const builderHash=z.string().regex(/^[a-f0-9]{64}$/);
export const builderUrl=z.url({protocol:/^https$/}).max(640);
export const builderImage=z.object({id:builderId,url:builderUrl,alt:z.union([plain(360),z.literal('')])}).strict();
export const headingTags=['h1','h2','h3','h4','h5','h6','div','span','p'] as const;
const id=z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/);
export const builderWidget=z.discriminatedUnion('kind',[
  z.object({id,kind:z.literal('heading'),text:plain(250),tag:z.enum(headingTags)}).strict(),
  z.object({id,kind:z.literal('paragraph'),text:plain(1800)}).strict(),
  z.object({id,kind:z.literal('button'),text:plain(140),href:z.string().min(1).max(240)}).strict(),
  z.object({id,kind:z.literal('image'),image:builderImage}).strict(),
]);
export const builderSource=z.object({version:z.string().regex(/^\d+\.\d+(?:\.\d+)?$/),origin:builderUrl,account:builderId,page:builderId,
  title:z.string().min(1).max(600),link:builderUrl,digest:builderHash,widgets:z.array(builderWidget).max(120),elements:z.number().int().min(0).max(2000)}).strict();
export const builderPlan=builderSource.omit({widgets:true}).extend({
  changes:z.array(z.object({before:builderWidget,after:builderWidget}).strict()).min(1).max(10),reason:z.string().trim().min(3).max(400)
}).strict();
export const builderLibrary=z.object({origin:builderUrl,account:builderId,page:z.number().int().min(1).max(999),
  items:z.array(z.object({image:builderImage,thumbnail:builderUrl}).strict()).max(12),more:z.boolean()}).strict();
export type BuilderLibrary=z.infer<typeof builderLibrary>;
export type BuilderImage=z.infer<typeof builderImage>;
export type Widget=z.infer<typeof builderWidget>;
export type BuilderSource=z.infer<typeof builderSource>;
export type BuilderPlan=z.infer<typeof builderPlan>;
export type BuilderReview={
  id:string;digest:string;plan:BuilderPlan;createdAt:string;decidedAt:string|null;checkedAt:string|null;
  state:'review'|'creating'|'unconfirmed'|'dismissed'|'draft'|'changed';draftId:number|null;preview:string|null;
};
export const equivalent=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export function allowedButton(href:string,origin:string){
  const value=href.startsWith(origin+'/')?href.slice(origin.length):href;
  return /^tel:\+?[0-9(). -]{7,26}$/i.test(href)||/^\/(?!wp-|admin\b|api\b|login\b|logout\b|cart\b|checkout\b|account\b)(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/i.test(value);
}
export function validEdit(before:Widget,after:Widget,origin:string){
  if(before.kind!==after.kind||before.id!==after.id||equivalent(before,after))return false;
  if(before.kind==='image'&&after.kind==='image')return !!after.image.alt&&before.image.id!==after.image.id;
  if(before.kind==='button'&&after.kind==='button'){
    const wasPhone=/^tel:/i.test(before.href);
    return allowedButton(after.href,origin)&&wasPhone===/^tel:/i.test(after.href)&&
      (!wasPhone||before.href===after.href||/^tel:\+[1-9]\d{7,14}$/.test(after.href));
  }
  return true;
}
