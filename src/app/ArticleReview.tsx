import { useEffect, useState } from 'react';
import type { BlogDraft, BlogVersionInfo } from '../shared/types';
import { articleSections, researchUrl, relatedPages, type TopicIndex } from '../shared/article-text';
import { api } from './api';
import { time } from './live';
import './article-review.css';

type Copy = Pick<BlogDraft,'title'|'slug'|'brief'|'research'|'content'|'stage'>;

function copyFields(post: Copy) {
  return {
    Title: post.title, Slug: post.slug, Stage: post.stage, Audience: post.brief.audience,
    'Search intent': post.brief.intent, 'Primary keyword': post.brief.primaryKeyword,
    Outline: post.brief.outline.join('\n'), 'Research notes': post.research.notes,
    Sources: post.research.sources.map(s => s.url).join('\n'), 'Article body': post.content.body,
    'Meta title': post.content.metaTitle, 'Meta description': post.content.metaDescription,
  };
}

function Comparison({from,to}: {from: BlogDraft; to: BlogDraft}) {
  const a = copyFields(from), b = copyFields(to);
  const fields = (Object.keys(a) as Array<keyof typeof a>).filter(key => a[key] !== b[key]);
  return <section className="article-compare" aria-label="Compare saved versions">
    <h3>Version {from.version} compared with version {to.version}</h3>
    {!fields.length && <p>These two versions contain the same text and settings.</p>}
    {fields.map(key => <section key={key}>
      <h4>{key}</h4>
      <div className="article-pair">
        <div><strong>Version {from.version}</strong><p>{a[key] || 'Empty'}</p></div>
        <div><strong>Version {to.version}</strong><p>{b[key] || 'Empty'}</p></div>
      </div>
    </section>)}
  </section>;
}

type Site = Pick<BlogDraft,'businessId'|'websiteId'>;

function ExistingPages({post,domain,businessId,websiteId}:Site & {post:Copy; domain:string}) {
  const [index,setIndex] = useState<TopicIndex|null>();
  useEffect(()=>{
    let active = true;
    setIndex(undefined);
    api.blogTopics(businessId,websiteId).then(result=>{
      if(active) setIndex(result.domain===domain ? result : null);
    }).catch(()=>{ if(active) setIndex(null); });
    return ()=>{ active=false; };
  },[websiteId,businessId,domain]);

  if(index===undefined) return <p role="status">Checking saved page titles…</p>;
  if(!index || !index.pages.length || index.domain!==domain) return <section>
    <h3>Related pages</h3><p>Run discovery or a public WordPress review for this site to compare page topics.</p>
  </section>;
  const related=relatedPages(index,post.title,post.brief.primaryKeyword,post.slug);
  const matches=related.filter(r=>r.repeatedText || r.postIds.length>1);
  return <section className="article-overlap">
    <h3>Related pages</h3>
    {related.length ? <>
      <p>{related.length} of {index.pages.length} saved paths share a title, address or at least two terms. Check whether an existing page already answers this question.</p>
      {matches.length>0 && <p className="article-warning">WordPress lists repeated text or a shared address. Compare those records before adding a post.</p>}
      <ul>{related.slice(0,5).map(p=><li key={p.path}>
        <a href={'https://'+domain+p.path} target="_blank" rel="noreferrer noopener">{p.path}</a>
        <span>{p.samePath ? 'Same address' : p.sameName ? 'Same title' : 'Shared terms · '+p.shared.join(', ')}</span>
        {p.postIds.length>1 && <strong>{p.postIds.length} posts share this address</strong>}
        {p.repeatedText && <strong>Repeated post text</strong>}
      </li>)}</ul>
      {related.length>5 && <p>Showing the first five matches.</p>}
      <p>Check the existing page’s purpose before choosing an update or a separate article. Word matches alone cannot prove duplication.</p>
    </> : <p>No close title or path match among {index.pages.length} saved paths. The sample may be incomplete.</p>}
    {index.scanDate && <span>Discovery · {time(index.scanDate)}</span>}
    {index.wordpressDate && <span>WordPress · {time(index.wordpressDate)}</span>}
    {matches.length>0 && <a href={'/?site='+encodeURIComponent(websiteId)+'&tab=insights'}>Review WordPress posts</a>}
  </section>;
}

export function ArticleReader({post,domain,dirty,businessId,websiteId}: Site & {post:Copy; domain:string; dirty?:boolean}) {
  const {content, research, brief} = post;
  const sections = articleSections(content.body);
  const words = sections.reduce((n,s) => n + (s.body.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0), 0);
  const issues = [
    (!post.title.trim() || !post.slug.trim()) && 'Complete the title and slug.',
    content.body.trim().length < 10 && 'Write at least ten characters in the article body.',
    (sections.length > 42 || sections.some(s => s.body.length > 6000 || !s.heading || s.heading.length > 200)) &&
      'Use up to 42 sections with a heading and at most 6,000 characters each.',
    (research.sources.length < 1 || research.sources.length > 15 || research.sources.some(s=>!researchUrl(s.url,true))) &&
      'Use one to 15 HTTPS sources before preparing a page.',
    !content.metaDescription.trim() && 'Write a short description for search previews.',
    !content.metaTitle.trim() && 'The article title will also serve as the page title.',
  ].filter((item):item is string => !!item);
  return <div className="article-review">
    <div className="article-context">
      <strong>{dirty ? 'Unsaved copy' : 'Private reading view'}</strong>
      <span>{domain} · {words.toLocaleString()} body words · {research.sources.length} sources</span>
      <p>Page preparation applies the site layout. This view shows the text that transfers to the page.</p>
    </div>
    <div className="article-columns">
      <article className="article-page" aria-label="Private article">
        <h3>{post.title || 'Untitled article'}</h3>
        {content.body.trim() ? sections.map(s => <section key={s.id}>
          <h4>{s.heading}</h4>
          {s.body.split(/\n\n+/).map((p,i) => <p key={i}>{p}</p>)}
        </section>) : <p>There is no article text yet.</p>}
      </article>
      <aside className="article-annotations" aria-label="Article checks">
        <section>
          <h3>Search preview</h3>
          <div className="article-snippet">
            <span>{domain}/blog/{post.slug || '…'}/</span>
            <strong>{content.metaTitle || post.title || 'Page title'}</strong>
            <p>{content.metaDescription || 'No description yet'}</p>
          </div>
          <p>{(content.metaTitle || post.title).length} title characters · {content.metaDescription.length} description characters</p>
          <p>Search engines may show other text. WordPress uses the post title and the site’s permalink settings.</p>
        </section>
        {issues.length > 0 && <section><h3>Before review</h3><ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul></section>}
        <ExistingPages key={websiteId} post={post} domain={domain} businessId={businessId} websiteId={websiteId}/>
        <section className="article-sources">
          <h3>Sources</h3>
          <p>Check each claim against the linked pages. The research notes stay private.</p>
          {research.sources.length > 0 && <ol>{research.sources.map(({url},i) => <li key={i}>{researchUrl(url,true)
            ? <a href={url} target="_blank" rel="noreferrer noopener">{url}</a> : <span>Check source {i+1} in the original.</span>}</li>)}</ol>}
          <details><summary>Brief and notes</summary>
            {Object.entries(copyFields(post)).slice(3,8).map(([name,value]) => value && <div key={name}><strong>{name}</strong><p>{value}</p></div>)}
          </details>
        </section>
      </aside>
    </div>
  </div>;
}

type HistoryProps = {
  post:BlogDraft; domain:string; dirty:boolean; busy:boolean;
  restore?:(version:number)=>void; reload:(latest:BlogDraft)=>void;
};

export function ArticleHistory({post,domain,dirty,busy,restore,reload}: HistoryProps) {
  const [entries,setEntries] = useState<BlogVersionInfo[]>([]);
  const [before,setBefore] = useState<number|null>(null);
  const [current,setCurrent] = useState(post.version);
  const [prior,setPrior] = useState<BlogDraft>();
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  useEffect(() => {
    let active = true;
    api.blogHistory(post.businessId,post.id).then(result=>{
      if (!active) return;
      setEntries(result.versions);
      setCurrent(result.current);
      setBefore(result.before);
    }).catch(e=>{ if (active) setError(e.message); }).finally(()=>{ if (active) setLoading(false); });
    return () => { active = false; };
  }, [post.id,post.businessId,post.version]);

  async function more() {
    if (!before) return;
    setLoading(true); setError('');
    try {
      const result = await api.blogHistory(post.businessId,post.id,before);
      setEntries(previous=>[...previous,...result.versions]);
      setCurrent(result.current); setBefore(result.before);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load older versions.'); }
    finally { setLoading(false); }
  }

  async function select(version?: number) {
    setLoading(true); setError('');
    try {
      const {post: selected} = await api.blogVersion(post.businessId,post.id,version);
      if (version) setPrior(selected);
      else reload(selected);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not read this article.'); }
    finally { setLoading(false); }
  }

  const changed = current !== post.version;
  return <div className="article-review article-history">
    <h3>Saved versions</h3>
    <p>Compare a saved version with version {post.version}. Restoring creates a new draft and resets page review.</p>
    {dirty && <p role="status">Your unsaved changes are outside this comparison. Save or discard them before restoring.</p>}
    {changed && <div className="article-context"><p>Someone saved a newer version. Copy any unsaved changes before reloading.</p>
      <button type="button" disabled={loading || busy} className="wx-btn" onClick={()=>{
        if (!dirty || window.confirm('Discard your unsaved changes and reload this draft?')) void select();
      }}>Load current version</button></div>}
    {error && <p role="alert">{error}</p>}
    <ol className="article-timeline">
      {entries.map(v => <li key={v.version}>
        <div>
          <strong>Version {v.version} · {v.stage}</strong>
          <span>{v.origin==='agent' ? 'Studio assistant' : v.editor || 'Existing draft'}
            {v.restoredFrom && ' · Restored from version '+v.restoredFrom} · {time(v.savedAt)}</span>
          <span>{v.title}</span>
        </div>
        {v.version===post.version ? <strong>Open in editor</strong> :
          <button type="button" className="wx-btn" disabled={loading||busy} aria-pressed={prior?.version===v.version}
            onClick={()=>void select(v.version)}>Compare version {v.version}</button>}
      </li>)}
    </ol>
    {loading && <p role="status">Loading saved versions…</p>}
    {before && <button className="wx-btn" disabled={loading || busy} type="button" onClick={()=>void more()}>Older versions</button>}
    {prior && <div className="article-selected">
      {restore && prior.version && prior.version < (post.version??0) &&
        <button className="wx-btn" type="button" disabled={loading || busy || dirty || changed}
          onClick={()=>restore(prior.version!)}>Restore version {prior.version} as draft</button>}
      <Comparison from={prior} to={post}/>
      <details><summary>Read version {prior.version}</summary><ArticleReader post={prior} domain={domain} businessId={post.businessId} websiteId={post.websiteId}/></details>
    </div>}
  </div>;
}
