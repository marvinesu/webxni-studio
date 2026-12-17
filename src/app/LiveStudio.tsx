import {Component,lazy,Suspense,useEffect,useState,useRef,type ReactNode,type RefObject} from 'react';
import {api,type Workspace,type SessionInfo} from './api';
import {call,within,errorMessage,type SiteRow} from './live';
import {Portfolio,SiteSettings,Team,canOwn} from './Portfolio';
import {Pages} from './Pages';
import {GlobeIcon,ImageIcon,BlogIcon,LeadsIcon,SettingsIcon,ChevronIcon,ExternalIcon,SparkIcon} from './icons';
import type {Directory,EditorState} from '../shared/documents';

const Priorities=lazy(()=>import('./Priorities'));
const CoverageView=lazy(()=>import('./Coverage').then(({CoverageView})=>({default:CoverageView})));
const Runtime=lazy(()=>import('./Runtime').then(({Runtime})=>({default:Runtime})));
const ExistingInbox=lazy(()=>import('./ExistingInbox').then(({ExistingInbox})=>({default:ExistingInbox})));
const InboxSettings=lazy(()=>import('./InboxSettings').then(({InboxSettings})=>({default:InboxSettings})));
const BlogSection=lazy(()=>import('./App').then(({BlogSection})=>({default:BlogSection})));
const LeadsSection=lazy(()=>import('./App').then(({LeadsSection})=>({default:LeadsSection})));
const Connections=lazy(()=>import('./Connections').then(({Connections})=>({default:Connections})));
const MediaLibrary=lazy(()=>import('./Media').then(({MediaLibrary})=>({default:MediaLibrary})));
const Assistant=lazy(()=>import('./Assistant').then(({Assistant})=>({default:Assistant})));
const Insights=lazy(()=>import('./Insights').then(({Insights})=>({default:Insights})));
const Editor=lazy(()=>import('./Editor').then(({Editor})=>({default:Editor})));
const Releases=lazy(()=>import('./Releases').then(({Releases})=>({default:Releases})));
// An older open tab can reference an expired asset after a deployment.
// Keep navigation available without an automatic refresh.
export class Panel extends Component<{children:ReactNode}>{
  state={error:false};
  static getDerivedStateFromError(){return {error:true};}
  render(){
    if(this.state.error)return <div className="wx wx-note" role="alert">
      <p>The panel could not load. Refresh this tab to try again.</p>
      <button className="wx-btn" onClick={()=>location.reload()}>Refresh Studio</button>
    </div>;
    return <Suspense fallback={<p className="wx wx-note" role="status">Opening workspace…</p>}>{this.props.children}</Suspense>;
  }
}

const navigation=[['Website','pages',GlobeIcon],['Media','media',ImageIcon],['Blog','blog',BlogIcon],
  ['Leads','leads',LeadsIcon],['Settings','settings',SettingsIcon]] as const;
const websiteTabs=[['pages','Pages'],['discovery','Discovery'],['insights','SEO & insights'],['agent','Assistant'],['releases','Releases']];
const preferences=[['settings','Site & renewal'],['runtime','Live site'],['connections','Connections'],['inbox','Forms & alerts'],['team','Team & activity']];
type Destination={site:string;tab:string;doc?:string;revision?:string;audit?:string;post?:string};
type Go=(tab:string,params?:Partial<Omit<Destination,'site'|'tab'>>)=>void;
function readLocation():Destination{
  const query=new URLSearchParams(location.search);
  return {site:query.get('site')||'',tab:query.get('tab')||'pages',doc:query.get('doc')||undefined,
    revision:query.get('revision')||undefined,audit:query.get('audit')||undefined,post:query.get('post')||undefined};
}
function navigate(where:Destination,replace=false){
  const query=new URLSearchParams();
  for(const [k,v] of Object.entries(where))if(v&&!(k==='tab'&&v==='pages'))query.set(k,v);
  history[replace?'replaceState':'pushState'](null,'',query.size?'/?'+query:'/');
  window.scrollTo({top:0});
}
const preview=location.hostname.endsWith('.workers.dev')||import.meta.env.DEV;
function Brand(){return <a href="/" className="wx-brand"><span className="brand-mark">W</span><span>WebXNI <b>Studio</b></span>
  {preview&&<span className="wx-preview">Preview</span>}</a>;}
function Account({session}:{session:SessionInfo}){
  const name=session.displayName||session.email||'Reviewer';
  return <div className="wx-person"><span>{name[0].toUpperCase()}</span><div><strong>{name}</strong>
    <small>{session.email||'Limited access'}</small></div></div>;
}
function narrow(w:Workspace,id:string):Workspace{
  const match=(x:{websiteId:string})=>x.websiteId===id;
  return {...w,websites:w.websites.filter(x=>x.id===id),drafts:w.drafts.filter(match),leads:w.leads.filter(match),
    seoKeywords:w.seoKeywords.filter(match),seoInsights:w.seoInsights.filter(match)};
}
const noAccess=<div className="wx wx-empty"><strong>Access restricted</strong><p>Ask an owner for access to this feature.</p></div>;

function SiteWorkspace({site,session,where,go,back,refresh,leaveGuard}:{leaveGuard:RefObject<(()=>boolean)|null>;site:SiteRow;session:SessionInfo;where:Destination;go:Go;back:()=>void;refresh:()=>void}){
  const [workspace,setWorkspace]=useState<Workspace>();
  const [directory,setDirectory]=useState<Directory>();
  const [editor,setEditor]=useState<EditorState>();
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  const [seq,bump]=useState(0);
  const owner=canOwn(session,site.businessId);
  const admin=session.memberships.some(m=>m.role==='webxni_admin');
  const inactive=site.state!=='active'||!site.enabled;
  const runtime=owner&&site.state!=='deleted';
  const tab=inactive&&!(runtime&&where.tab==='runtime')?'settings':where.tab;
  const details=workspace?.websites[0];
  const edit=!!details?.canEdit&&!inactive;
  const review=!!details?.canReview&&!inactive;
  const main=preferences.some(([id])=>id===tab)?'settings':navigation.some(([,id])=>id===tab)?tab:'pages';
  const tabs=main==='settings'?(owner&&!inactive?preferences:preferences.slice(0,runtime?2:1)):main==='pages'?websiteTabs:[];
  useEffect(()=>{
    let mounted=true;
    setError('');setLoading(true);
    if(inactive){setLoading(false);return;}
    Promise.all([api.workspace(site.businessId,site.id),within<Directory>(site,'editor')]).then(([w,d])=>{
      if(!mounted)return;
      setWorkspace(narrow(w,site.id));setDirectory(d);
    }).catch(e=>{if(mounted)setError(errorMessage(e));}).finally(()=>{if(mounted)setLoading(false);});
    return ()=>{mounted=false;};
  },[site.id,inactive,seq,main]);
  useEffect(()=>{
    let mounted=true;
    if(!where.doc||tab!=='pages'||inactive){setEditor(undefined);return;}
    const params=new URLSearchParams({doc:where.doc});
    if(where.revision)params.set('revision',where.revision);
    within<EditorState>(site,'editor?'+params).then(value=>{if(mounted)setEditor(value);})
      .catch(e=>{if(mounted)setError(errorMessage(e));});
    return ()=>{mounted=false;};
  },[where.doc,where.revision,site.id,tab,inactive]);
  useEffect(()=>{document.title=site.name+' · WebXNI Studio';},[site.name]);
  const open=(value:EditorState)=>{setEditor(value);go('pages',{doc:value.doc.id});};
  const view=(doc:string,revision?:string)=>go('pages',{doc,revision});
  async function prepare(postId:string,version?:number){
    setError('');
    try{open(await within<EditorState>(site,'editor',{action:'article',postId,version}));}
    catch(e){setError(errorMessage(e));}
  }
  function content(){
    if(tab==='settings')return <SiteSettings site={site} owner={owner} admin={admin} refresh={refresh}/>;
    if(tab==='runtime')return runtime?<Runtime site={site} refresh={refresh}/>:noAccess;
    if(tab==='connections')return owner?<Connections site={site} onUpdate={()=>{refresh();bump(n=>n+1);}}/>:noAccess;
    if(tab==='inbox')return owner?<InboxSettings site={site}/>:noAccess;
    if(tab==='team')return owner?<Team site={site}/>:noAccess;
    if(!workspace||!directory||loading)return !error&&<p className="wx wx-note" role="status">Opening {site.domain}…</p>;
    if(tab==='media')return <MediaLibrary site={site} edit={edit}/>;
    if(tab==='blog')return <BlogSection workspace={workspace} leaveGuard={leaveGuard} selected={where.post} readOnly={!edit} prepare={edit&&directory.adapter&&(directory.adapter!=='static'||directory.layout?.canCreate)?prepare:undefined}/>;
    if(tab==='leads')return edit?<>{owner&&<ExistingInbox site={site} compact/>}<LeadsSection workspace={workspace} site={site.id}/></>:noAccess;
    if(tab==='agent')return <Assistant {...{site,directory,owner,edit,view,go}}/>;
    if(tab==='insights')return <Insights {...{site,directory,owner,edit,view,go}} auditId={where.audit}/>;
    if(tab==='releases')return <Panel><Releases {...{site,directory,owner,view,go}} selected={where.doc}/></Panel>;
    return <Pages key={tab} leaveGuard={leaveGuard} site={site} edit={edit} owner={owner} review={review} directory={directory} open={open} scan={tab==='discovery'} go={go}/>;
  }
  if(editor&&directory&&!inactive&&tab==='pages'&&where.doc===editor.doc.id){
    return <Panel><Editor key={editor.doc.id} site={site} directory={directory} initial={editor} edit={edit} review={review} owner={owner}
      onClose={()=>{setEditor(undefined);go('pages');bump(n=>n+1);}} onRelease={d=>{go('releases',{doc:d.doc.id});setEditor(undefined);bump(n=>n+1);}}/></Panel>;
  }
  return <div className="wx-shell">
    <aside className="wx-side">
      <Brand/>
      <button className="wx-site-switch" onClick={back}><GlobeIcon/><div><small>All websites</small><strong>{site.name}</strong></div><ChevronIcon/></button>
      <nav aria-label="Workspace">
        {navigation.map(([label,id,Icon])=><button key={id} onClick={()=>go(id)} aria-current={main===id?'page':undefined}
          disabled={inactive&&id!=='settings'||id==='leads'&&!edit}><Icon/>{label}</button>)}
      </nav>
      {!inactive&&<button className="wx-assistant-link" onClick={()=>go('agent')}><SparkIcon/>Site assistant<ChevronIcon/></button>}
      <Account session={session}/>
    </aside>
    <div className="wx-desk">
      <header className="wx-crumbs">
        <button onClick={back}>Websites</button><ChevronIcon/>
        {site.state==='deleted'?<span className="wx-inactive-host">{site.domain}</span>:
          <a href={'https://'+site.domain+'/'} rel="noreferrer" target="_blank">{site.domain}<ExternalIcon/></a>}
        <span className={'wx-tag '+(inactive?'warn':'')}>{inactive?(site.state==='deleted'?'Deleted':'Paused'):admin?'Administrator':owner?'Owner':edit?'Editor':'Reviewer'}</span>
      </header>
      <main>
        {tabs.length>0&&<div className="wx wx-pagehead">
          <div className="wx-line"><h1>{main==='pages'?'Website':'Settings'}</h1><small>{site.business}</small></div>
          <nav className="wx-tabs" aria-label="Sections">{tabs.map(([key,name])=><button key={key} aria-current={tab===key?'page':undefined}
            onClick={()=>go(key)}>{name}</button>)}</nav></div>}
        {error&&<div className="wx wx-feedback error" role="alert">{error} <button className="wx-btn" onClick={()=>bump(n=>n+1)}>Try again</button></div>}
        <Panel key={tab}>{content()}</Panel>
      </main>
    </div>
  </div>;
}
export function LiveStudio(){
  const [where,setWhere]=useState(readLocation);
  const [data,setData]=useState<{session:SessionInfo;sites:SiteRow[]}>();
  const [error,setError]=useState('');
  const [seq,bump]=useState(0);
  const leaveGuard=useRef<(()=>boolean)|null>(null);
  function route(to:Destination,replace=false){
    if(leaveGuard.current && !leaveGuard.current())return false;
    navigate(to,replace);setWhere(to);return true;
  }
  useEffect(()=>{
    const onBack=()=>{
      if(leaveGuard.current && !leaveGuard.current()){navigate(where);return;}
      setWhere(readLocation());
    };
    window.addEventListener('popstate',onBack);
    return ()=>window.removeEventListener('popstate',onBack);
  },[where]);
  useEffect(()=>{
    let mounted=true;
    setError('');
    Promise.all([api.session(),call<{sites:SiteRow[]}>('/api/portfolio')]).then(([{session},{sites}])=>{
      if(!mounted)return;
      setData({session,sites});
      if(!seq&&!where.site&&sites.length===1&&!canOwn(session,sites[0].businessId))route({...where,site:sites[0].id},true);
    }).catch(e=>{if(mounted){setData(undefined);setError(errorMessage(e));}});
    return ()=>{mounted=false;};
  },[seq]);
  const site=data?.sites.find(x=>x.id===where.site);
  const refresh=()=>bump(n=>n+1);
  if(data&&site)return <SiteWorkspace key={site.id} site={site} session={data.session} where={where} leaveGuard={leaveGuard} refresh={refresh}
    go={(tab,params)=>route({site:site.id,tab,...params},!!where.doc)}
    back={()=>{if(route({site:'',tab:'pages'})){document.title='WebXNI Studio';refresh();}}}/>;
  return <div className="wx-portfolio">
    <header><Brand/>{data&&<Account session={data.session}/>}</header>
    <main>
      {where.site&&data&&!site&&<div className="wx wx-feedback error">This website does not exist or you lack access.</div>}
      {data&&!where.site&&where.tab==='priorities'?<Panel><Priorities sites={data.sites} back={()=>route({site:'',tab:'pages'})}/></Panel>
        :data&&!where.site&&where.tab==='coverage'?<Panel><CoverageView sites={data.sites} back={()=>route({site:'',tab:'pages'})}
        open={(s,tab)=>route({site:s.id,tab})}/></Panel>:data?<Portfolio {...data} deleted={where.tab==='deleted'} onDeleted={show=>route({site:'',tab:show?'deleted':'pages'})} coverage={()=>route({site:'',tab:'coverage'})} open={s=>route({site:s.id,tab:s.enabled?'pages':'settings'})} refresh={refresh}/>:
        <div className="wx wx-empty" role="status">{error?<><strong>Unable to open your account</strong><p>{error}</p>
        <button className="wx-btn" onClick={()=>location.reload()}>Refresh session</button></>:<strong>Checking access…</strong>}</div>}
    </main>
  </div>;
}
