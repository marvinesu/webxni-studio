export type SavedFile={path:string;bytes:number;blob:string;sha256:string};
export type SavedTree={
  sha:string;tree:string;hash:string;bytes:number;files:SavedFile[];
  source:'worker'|'operator';preparedAt:string;restoredAt:string|null;
};
export type Recovery={cycle:number;sha:string;repository:string;branch:string;archive:SavedTree|null};
export function githubSource(repository:string,sha:string){
  return /^[A-Za-z0-9][\w-]{0,38}\/[\w-][\w.-]{0,99}$/.test(repository)&&!repository.endsWith('.')&&
    !repository.includes('..')&&/^[0-9a-f]{40}$/.test(sha);
}
