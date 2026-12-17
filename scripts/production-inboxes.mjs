import {createHash} from 'node:crypto';

// Digest of the approved set of D1 identifiers and names. The actual list
// lives outside this checkout. Changes require a new source verification.
const approved='62c36fa3582e525e78218b4897f89302a84eb8da9dcf685e5220e2b36c05a4bd';
const blocked=()=>{throw Error('Production deploy blocked. Load the verified WEBXNI_INBOXES list from the private deployment environment. See docs/live-integrations-readiness.md.');};

export function verifiedInboxes(source){
  let rows;
  try{rows=JSON.parse(source??'null');}catch{blocked();}
  if(!Array.isArray(rows)||rows.length<1||rows.length>50)blocked();
  const ids=new Set();
  const canonical=rows.map(row=>{
    if(!row||typeof row!=='object'||Object.keys(row).sort().join(',')!=='id,name'||
      typeof row.id!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(row.id)||
      typeof row.name!=='string'||!/^[a-z0-9_-]{1,64}$/.test(row.name)||ids.has(row.id)||
      ['6cb8bc71-7578-4ed0-97bd-fb14c0202db8','382feecf-e844-455d-9ce7-cc4aee85bf06'].includes(row.id))blocked();
    ids.add(row.id);
    return row.id+' '+row.name;
  });
  if(createHash('sha256').update(canonical.sort().join('\n')).digest('hex')!==approved)blocked();
  return rows;
}
