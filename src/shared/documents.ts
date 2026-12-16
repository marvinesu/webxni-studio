import type { PageData,SectionData } from './astro';

export type Changes={field:string;before:string;after:string};
export type Editable={intro:boolean;hero:boolean;originals:Record<string,{heading:boolean;body:boolean}>};
export type EditorDoc={id:string;path:string;adapter:'astro'|'wordpress';title:string;sourceUrl:string;head:string|null;live:string|null;
  updated:string;state:string|null;blogId?:string|null};
export type Evidence={url:string;observation:string;source:string};
export type Decision={decision:string;feedback:string;user:string;createdAt:string};
export type Version={id:string;authorType:'agent'|'user';author:string;requestedBy:string;createdAt:string;summary:string;state:string;
  hash:string;parent:string|null;restoredFrom:string|null;feedback:Decision[]};
export type EditorState={doc:EditorDoc;page:PageData;original:PageData;editable:Editable;changes:Changes[];evidence:Evidence[];
  versions:Version[];revision:Version|null;html:string};
export type Directory={documents:EditorDoc[];adapter:'astro'|'wordpress'|null;blocks:{id:string;label:string;block:SectionData}[]};
export type Proposed={page:PageData;url:string;sourceHash:string;adapter:'astro'|'wordpress';path:string};

export function changes(before:PageData,after:PageData){
  const differences:Changes[]=[];
  const compare=(field:string,a:unknown,b:unknown)=>{
    if(JSON.stringify(a)===JSON.stringify(b))return;
    if(a!==null&&typeof a==='object'&&b!==null&&typeof b==='object'){
      if(Array.isArray(a)&&Array.isArray(b)&&field==='sections'){
        const left=new Map(a.map(s=>[s.id,s]));
        const right=new Map(b.map(s=>[s.id,s]));
        compare('Section order',a.map(s=>s.id).join(' · '),b.map(s=>s.id).join(' · '));
        for(const id of new Set([...left.keys(),...right.keys()]))compare('Section '+id,left.get(id),right.get(id));
        return;
      }
      const old=a as Record<string,unknown>,current=b as Record<string,unknown>;
      for(const k of new Set([...Object.keys(a),...Object.keys(b)]))compare(field?field+'.'+k:k,old[k],current[k]);
      return;
    }
    const describe=(value:unknown)=>value===undefined||value===null?'':typeof value==='string'?value:JSON.stringify(value);
    differences.push({field,before:describe(a),after:describe(b)});
  };
  compare('',before,after);
  return differences;
}
