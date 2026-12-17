export type PostSample={
  id:number;path:string;title:string;modified:string;words:number;
  hash:string;placeholder:'welcome'|'example'|null;
  sameTitle:number[];sameText:number[];samePath:number[];
};
export type WordPressPublic={
  domain:string;endpoint:string;checkedAt:string;reportedTotal:number|null;limit:number;pages:number;
  returned:number;excluded:number;rows:PostSample[];
};
export type WordPressCheck=WordPressPublic&{source:'operator'|'worker';checksum:string};
export function postCounts(sample:WordPressPublic){
  const rows=sample.rows;
  return {checked:rows.length,placeholders:rows.filter(r=>r.placeholder).length,
    repeated:rows.filter(r=>r.sameText.length).length,repeatedTitles:rows.filter(r=>r.sameTitle.length).length,
    sharedPaths:rows.filter(r=>r.samePath.length).length,flagged:rows.filter(postFlag).length};
}
export function postFlag(row:PostSample){
  return !!(row.placeholder||row.sameText.length||row.sameTitle.length||row.samePath.length);
}
