import type {DefaultTreeAdapterMap} from 'parse5';
import type {PhoneIssue,PhoneLinks} from '../shared/audits';

type Element=DefaultTreeAdapterMap['element'];
const attr=(el:Element,key:string)=>el.attrs.find(a=>a.name===key)?.value??'';
const withoutCountry=(digits:string)=>digits.replace(/^1(?=\d{10}$)/,'');
const examples=new Set(['123456789','1234567890','0123456789','0000000000']);

// A conservative comparison for North American numbers only. Decline
// ambiguous, local, vanity and unsupported international formats. Never
// follow a URI or persist the label, complete destination or extension.
function inspectTarget(raw:string){
  if(raw.length>192)return;
  let value=raw.trim();
  try{value=decodeURIComponent(value).trim();}catch{return;}
  if(!value||/^(?:[\[(<{]*\s*(?:(?:your[ _-]*)?(?:tel(?:ephone)?|phone)(?:[ _-]*(?:number|here))?|number|placeholder)\s*[\])>}]*|[xX()\s.+-]{7,})$/i.test(value))return 'placeholder';
  value=value.replace(/(?:;ext=|[ ]+(?:ext\.?|x)\s*)\d{1,8}$/i,'').trim();
  if(!/^\+?[\d\s().-]+$/.test(value))return;
  const digits=value.replace(/\D/g,'');
  const national=withoutCountry(digits);
  if(examples.has(digits)||examples.has(national)||/^0{7,15}$/.test(digits))return 'placeholder';
  if(value.startsWith('+')&&!/^\+1[\s(.-]*[2-9]/.test(value))return;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(national)?national:undefined;
}

function labelNumbers(label:string){
  const values=new Set<string>();
  if(label.length>360)return values;
  const numbers=/(?:^|[^\d+])((?:\+?1[\s.-]{0,3})?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]{0,3}[2-9]\d{2}[\s.-]{0,3}\d{4})(?!\d)/g;
  for(const m of label.matchAll(numbers))values.add(withoutCountry(m[1].replace(/\D/g,'')));
  return values;
}

function location(anchor:Element){
  let widget:string|undefined,template:string|undefined;
  let p:Element|undefined=anchor;
  for(let depth=0;p&&depth<20;depth++){
    const id=attr(p,'data-id'),page=attr(p,'data-elementor-id');
    if(!widget&&/^[a-f0-9]{6,8}$/i.test(id)&&attr(p,'data-element_type')==='widget')widget=id;
    if(/^[1-9]\d{0,8}$/.test(page)){template=page;break;}
    p=p.parentNode&&'tagName'in p.parentNode?p.parentNode:undefined;
  }
  return template?{template,widget}:{};
}

export function inspectPhoneLinks(anchors:Element[],text:(el:Element)=>string):PhoneLinks{
  const result:PhoneLinks={links:0,inspected:0,compared:0,placeholders:0,mismatches:0,issues:[]};
  for(const a of anchors){
    const href=attr(a,'href').trim();
    if(!/^tel:/i.test(href))continue;
    const position=++result.links;
    if(position>128)continue;
    result.inspected++;
    const target=inspectTarget(href.slice(4));
    if(!target)continue;
    let issue:PhoneIssue;
    if(target==='placeholder'){
      result.placeholders++;
      issue={position,kind:'placeholder'};
    }else{
      const label=labelNumbers(text(a)),aria=labelNumbers(attr(a,'aria-label'));
      if(label.size>1||(!label.size&&aria.size!==1))continue;
      const source=label.size?'text':'aria-label';
      const [stated]=label.size?label:aria;
      result.compared++;
      if(stated===target)continue;
      result.mismatches++;
      issue={position,kind:'mismatch',source,labelEnding:stated.slice(-4),targetEnding:target.slice(-4)};
    }
    if(result.issues.length<8)result.issues.push({...issue,...location(a)});
  }
  return result;
}

export function phoneCounts({links,inspected,compared,placeholders,mismatches}:PhoneLinks){
  return {links,inspected,compared,placeholders,mismatches};
}
