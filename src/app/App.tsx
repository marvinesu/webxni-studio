import { ArticleReader, ArticleHistory } from './ArticleReview';
import { useEffect, useMemo, useState } from 'react';
import { api, type SessionInfo, type Workspace } from './api';
import {
  BlogIcon, CheckIcon, ChevronIcon, CloseIcon, ExternalIcon, GlobeIcon,
  ImageIcon, LeadsIcon, MenuIcon, SettingsIcon, SparkIcon,
} from './icons';
import type { AgentFixtureData, AgentFixtureTask, BlogDraft, BlogStage, Business, Lead, LeadNote, MediaAsset, PublicationData, PublicationRevision, ReportingData, ReportingPeriod, ReportingProvider, ReportingState, SeoInsight, SeoKeyword, SettingsData, SettingsRole, SiteOnboardingDiscovery, Website, WebsiteDraft, WebsiteOnboardingDraft } from '../shared/types';

type Section = 'website' | 'media' | 'blog' | 'leads' | 'settings';

const nav = [
  { id: 'website' as const, label: 'Website', icon: GlobeIcon },
  { id: 'media' as const, label: 'Media', icon: ImageIcon },
  { id: 'blog' as const, label: 'Blog', icon: BlogIcon },
  { id: 'leads' as const, label: 'Leads', icon: LeadsIcon },
  { id: 'settings' as const, label: 'Settings', icon: SettingsIcon },
];

function App() {
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [businessId, setBusinessId] = useState('daniels');
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [section, setSection] = useState<Section>('website');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [agentOpen, setAgentOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [session, setSession] = useState<SessionInfo | null>(null);

  useEffect(() => {
    api.session().then(({ session: current }) => setSession(current)).catch(() => undefined);
    api.businesses()
      .then(({ businesses: rows }) => {
        setBusinesses(rows);
        setBusinessId((current) => rows.some((business) => business.id === current) ? current : (rows[0]?.id ?? current));
      })
      .catch((cause: Error) => setError(cause.message));
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.workspace(businessId)
      .then((result) => { if (active) setWorkspace(result); })
      .catch((cause: Error) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [businessId]);

  const currentBusiness = useMemo(
    () => businesses.find((business) => business.id === businessId) ?? workspace?.business,
    [businesses, businessId, workspace],
  );
  const userInitials = session?.displayName.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase() || 'WX';
  const currentRole = session?.memberships.some((membership) => membership.role === 'webxni_admin')
    ? 'WebXNI admin'
    : session?.memberships.some((membership) => membership.role === 'business_owner') ? 'Business owner' : 'Editor';

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'sidebar--open' : ''}`}>
        <div className="brand-row">
          <div className="brand-mark">W</div>
          <div><strong>WebXNI</strong><span>Studio</span></div>
          <button className="icon-button mobile-only" onClick={() => setMobileNav(false)} aria-label="Close navigation"><CloseIcon /></button>
        </div>

        <label className="business-label" htmlFor="business">Business</label>
        <div className="business-select-wrap">
          <span className="business-dot" style={{ background: currentBusiness?.accent }} />
          <select id="business" value={businessId} onChange={(event) => setBusinessId(event.target.value)}>
            {businesses.map((business) => <option key={business.id} value={business.id}>{business.name}</option>)}
          </select>
          <ChevronIcon />
        </div>

        <nav aria-label="Main navigation">
          {nav.map(({ id, label, icon: NavIcon }) => (
            <button key={id} className={section === id ? 'nav-item nav-item--active' : 'nav-item'} onClick={() => { setSection(id); setMobileNav(false); }}>
              <NavIcon />
              <span>{label}</span>
              {id === 'leads' && workspace && workspace.leads.filter((lead) => lead.status === 'new').length > 0 && (
                <small>{workspace.leads.filter((lead) => lead.status === 'new').length}</small>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="user-avatar">{userInitials}</div>
          <div><strong>{session?.displayName ?? 'WebXNI user'}</strong><span>{currentRole}</span></div>
          <button className="more-button" aria-label="Account menu" disabled title="Account menu is not part of this milestone">•••</button>
        </div>
      </aside>

      {mobileNav && <button className="mobile-scrim" onClick={() => setMobileNav(false)} aria-label="Close navigation" />}

      <main>
        <header className="topbar">
          <button className="icon-button mobile-only" onClick={() => setMobileNav(true)} aria-label="Open navigation"><MenuIcon /></button>
          <div className="crumb"><span>{currentBusiness?.name ?? 'Business'}</span><ChevronIcon/><strong>{nav.find((item) => item.id === section)?.label}</strong></div>
          <div className="topbar-actions">
            <span className="system-status"><i /> All systems normal</span>
            <button className="agent-button" onClick={() => setAgentOpen(true)}><SparkIcon />Ask WebXNI Agent</button>
          </div>
        </header>

        <div className="content">
          {loading && <LoadingState />}
          {error && <div className="error-card"><strong>Unable to load this business.</strong><span>{error}</span></div>}
          {!loading && !error && workspace && (
            <>
              {section === 'website' && <WebsiteSection workspace={workspace} />}
              {section === 'media' && <MediaSection key={workspace.business.id} business={workspace.business} websites={workspace.websites} />}
              {section === 'blog' && <BlogSection workspace={workspace} />}
              {section === 'leads' && <LeadsSection workspace={workspace} />}
              {section === 'settings' && <SettingsSection workspace={workspace} />}
            </>
          )}
        </div>
      </main>

      <AgentPanel open={agentOpen} onClose={() => setAgentOpen(false)} business={workspace?.business} websites={workspace?.websites ?? []} />
    </div>
  );
}

function PageHeader({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="page-header"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}

function WebsiteSection({ workspace }: { workspace: Workspace }) {
  const [editingWebsiteId, setEditingWebsiteId] = useState<string | null>(null);
  const editingWebsite = workspace.websites.find((website) => website.id === editingWebsiteId) ?? null;

  useEffect(() => setEditingWebsiteId(null), [workspace.business.id]);

  function openEditor(websiteId: string) {
    setEditingWebsiteId(websiteId);
    window.setTimeout(() => document.getElementById('website-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  return <>
    <PageHeader eyebrow="Independent websites" title="Website workspace" description="Edit safely, preview every change, and publish through GitHub when it is ready." action={<button className="primary-button" onClick={() => workspace.websites[0] && openEditor(workspace.websites[0].id)}><span>＋</span> New draft</button>} />
    <div className="metric-grid">
      <Metric label="Websites" value={String(workspace.websites.length)} detail="Repository targets mapped" />
      <Metric label="Pending changes" value="0" detail="Everything is published" tone="green" />
      <Metric label="Last deployment" value="Healthy" detail="Production verified" tone="green" />
      <Metric label="Account profile" value="Ready" detail={`${workspace.business.industry} skills loaded`} tone="gold" />
    </div>
    <section className="panel">
      <div className="panel-heading"><div><h2>Connected websites</h2><p>Each site keeps its own repository, design, routes and Cloudflare deployment.</p></div></div>
      <div className="website-list">
        {workspace.websites.map((site) => <article className="website-row" key={site.id}>
          <div className="site-icon"><GlobeIcon /></div>
          <div className="site-identity"><strong>{site.name}</strong><a href={`https://${site.domain}`} target="_blank" rel="noreferrer">{site.domain}<ExternalIcon /></a></div>
          <div className="site-meta"><span>Adapter</span><strong>{site.adapter.replace('-', ' ')}</strong></div>
          <div className="site-meta"><span>Repository</span><strong>{site.repository}</strong></div>
          <span className={`status status--${site.deployment}`}><i />{site.deployment}</span>
          <button className="row-action" onClick={() => openEditor(site.id)}>Open editor <ChevronIcon /></button>
        </article>)}
      </div>
    </section>
    <OnboardingPanel workspace={workspace} onOpenEditor={openEditor} />
    {editingWebsite && <WebsiteEditor businessId={workspace.business.id} website={editingWebsite} onClose={() => setEditingWebsiteId(null)} />}
    <SeoMonitor workspace={workspace} />
    <ReportingPanel key={workspace.business.id} workspace={workspace} />
    <div className="two-column">
      <section className="panel activity-panel"><div className="panel-heading"><div><h2>Safe publishing</h2><p>The workflow protects live websites.</p></div></div><ol className="timeline">
        {['Edit a page or section', 'Create an isolated revision', 'Build a Cloudflare preview', 'Approve and publish through GitHub'].map((item, index) => <li key={item}><span>{index + 1}</span><div><strong>{item}</strong><small>{index === 0 ? 'Manual or agent-assisted' : index === 3 ? 'With rollback ready' : 'Automatic validation'}</small></div></li>)}
      </ol></section>
      <section className="panel readiness"><div className="panel-heading"><div><h2>Account readiness</h2><p>{workspace.business.name}</p></div><span className="score">82%</span></div>
        {['Business facts verified', 'Website adapter connected', 'GitHub publication policy', 'Analytics connection'].map((item, index) => <div className="check-row" key={item}><span className={index < 2 ? 'check check--done' : 'check'}>{index < 2 && <CheckIcon />}</span><span>{item}</span><small>{index < 2 ? 'Complete' : 'Next'}</small></div>)}
      </section>
    </div>
  </>;
}

function OnboardingPanel({ workspace, onOpenEditor }: { workspace: Workspace; onOpenEditor: (websiteId: string) => void }) {
  const firstWebsiteId = workspace.websites[0]?.id ?? '';
  const [websiteId, setWebsiteId] = useState(firstWebsiteId);
  const [discovery, setDiscovery] = useState<SiteOnboardingDiscovery | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [newRepository, setNewRepository] = useState('');
  const [newAdapter, setNewAdapter] = useState<Website['adapter']>('astro-structured');
  const [manifest, setManifest] = useState<Record<string, unknown> | null>(null);
  const [drafts, setDrafts] = useState<WebsiteOnboardingDraft[]>([]);
  const [onboardingMessage, setOnboardingMessage] = useState('');
  const [working, setWorking] = useState('');

  useEffect(() => {
    setWebsiteId(workspace.websites[0]?.id ?? '');
    setDiscovery(null);
    setError('');
    setShowNew(false);
    setManifest(null);
    setOnboardingMessage('');
    api.onboardingDrafts(workspace.business.id).then((result) => setDrafts(result.drafts)).catch(() => setDrafts([]));
  }, [workspace.business.id, workspace.websites]);

  const selectedWebsite = workspace.websites.find((website) => website.id === websiteId) ?? workspace.websites[0];
  const trackedKeywords = workspace.seoKeywords.filter((keyword) => keyword.websiteId === selectedWebsite?.id);

  async function inspectExisting() {
    if (!selectedWebsite) return;
    setLoading(true);
    setError('');
    setDiscovery(null);
    try {
      const result = await api.discoverWebsite(workspace.business.id, selectedWebsite.id);
      setDiscovery(result.discovery);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to inspect the public website');
    } finally {
      setLoading(false);
    }
  }

  async function prepareManifest(event: React.FormEvent) {
    event.preventDefault();
    const domain = newDomain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
    const nextManifest = {
      schemaVersion: 1,
      status: 'onboarding-draft',
      businessId: workspace.business.id,
      name: newName.trim(),
      canonicalDomain: domain,
      repository: newRepository.trim() || null,
      adapter: newAdapter,
      environments: { preview: null, production: null },
      capabilities: { pages: true, media: true, blog: true, leads: true, visualPreview: 'structured' },
      note: 'Draft only. Review repository, ownership, DNS and deployment mappings before registration.',
    };
    setWorking('create');
    setOnboardingMessage('');
    try {
      const result = await api.createOnboardingDraft(workspace.business.id, {
        name: newName.trim(), canonicalDomain: domain, repository: newRepository.trim() || null,
        productionBranch: 'main', adapter: newAdapter,
      });
      setDrafts(result.drafts);
      setManifest(nextManifest);
      setOnboardingMessage('Onboarding draft saved in D1. It has not been approved or registered.');
    } catch (cause) { setOnboardingMessage(cause instanceof Error ? cause.message : 'Unable to save onboarding draft'); }
    finally { setWorking(''); }
  }

  async function runOnboardingAction(draftId: string, action: 'approve' | 'register') {
    setWorking(`${draftId}:${action}`); setOnboardingMessage('');
    try {
      const result = await api.onboardingAction(workspace.business.id, draftId, action);
      setDrafts(result.drafts);
      setOnboardingMessage(action === 'approve' ? 'Exact onboarding record approved.' : 'Website registered in Studio. Refresh the workspace when you are ready to load it.');
    } catch (cause) { setOnboardingMessage(cause instanceof Error ? cause.message : 'Onboarding action failed safely'); }
    finally { setWorking(''); }
  }

  async function importMedia(asset: SiteOnboardingDiscovery['media'][number]) {
    if (!selectedWebsite || !asset.sameHost) return;
    const suggested = asset.altText.trim();
    const altText = suggested.length >= 3 ? suggested : window.prompt('Describe what is visible in this image (required alt text):', '')?.trim() ?? '';
    if (altText.length < 3) { setOnboardingMessage('Import cancelled: image alt text is required.'); return; }
    setWorking(asset.url); setOnboardingMessage('');
    try {
      await api.importDiscoveredMedia(workspace.business.id, selectedWebsite.id, asset.url, altText);
      setOnboardingMessage('Image copied to the isolated R2 media library. The live website was not changed.');
    } catch (cause) { setOnboardingMessage(cause instanceof Error ? cause.message : 'Image import failed safely'); }
    finally { setWorking(''); }
  }

  function downloadManifest() {
    if (!manifest) return;
    const blob = new Blob([`${JSON.stringify(manifest, null, 2)}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'webxni.site.json';
    link.click();
    URL.revokeObjectURL(url);
  }

  return <section className="panel onboarding-panel">
    <div className="panel-heading"><div><span className="eyebrow">Website onboarding</span><h2>Bring a website into Studio</h2><p>Inspect an existing public site or prepare a reviewed manifest for a new one.</p></div><button className="secondary-button" onClick={() => setShowNew((value) => !value)}>{showNew ? 'Inspect existing' : '＋ New website'}</button></div>
    {!showNew ? <>
      <div className="onboarding-controls">
        <label><span>Existing website</span><select aria-label="Onboarding website" value={selectedWebsite?.id ?? ''} onChange={(event) => { setWebsiteId(event.target.value); setDiscovery(null); setError(''); }}>{workspace.websites.map((website) => <option key={website.id} value={website.id}>{website.name} · {website.domain}</option>)}</select></label>
        <button className="primary-button" onClick={inspectExisting} disabled={loading || !selectedWebsite}>{loading ? 'Inspecting…' : 'Inspect public site'}</button>
        {selectedWebsite && <button className="secondary-button" onClick={() => onOpenEditor(selectedWebsite.id)}>Open safe editor</button>}
      </div>
      <div className="onboarding-boundary"><strong>Read-only discovery</strong><span>Studio reads public HTML, robots and sitemaps only when requested. It does not change the website, infer Google rankings or copy media automatically.</span></div>
      {onboardingMessage && <div className="onboarding-status" role="status">{onboardingMessage}</div>}
      {error && <div className="editor-error onboarding-feedback" role="alert">{error}</div>}
      {discovery && <div className="onboarding-results">
        <div className="onboarding-summary">
          <div><span>Status</span><strong>{discovery.state}</strong><small>Homepage {discovery.homepageStatus ?? 'unavailable'}</small></div>
          <div><span>Pages found</span><strong>{discovery.pages.length}</strong><small>{discovery.limits.pagesSampled} sampled</small></div>
          <div><span>Media references</span><strong>{discovery.media.length}</strong><small>Not copied to R2</small></div>
          <div><span>Tracked keywords</span><strong>{trackedKeywords.length}</strong><small>{trackedKeywords.length ? 'Studio records' : 'Google connection required for metrics'}</small></div>
        </div>
        <div className="onboarding-grid">
          <div><h3>Pages</h3><div className="discovery-list">{discovery.pages.slice(0, 12).map((page) => <article key={page.url}><div><strong>{page.title || page.path}</strong><span>{page.path}</span></div><small>{page.headline || 'Not sampled yet'}</small></article>)}</div>{discovery.pages.length > 12 && <p className="onboarding-more">+ {discovery.pages.length - 12} more URLs retained in this discovery response</p>}</div>
          <div><h3>Media references</h3><div className="discovery-media">{discovery.media.slice(0, 8).map((asset) => <article key={asset.url}>{asset.url.match(/\.(?:png|jpe?g|webp|gif|avif)(?:\?|$)/i) ? <img src={asset.url} alt={asset.altText} loading="lazy" /> : <ImageIcon />}<div><strong>{asset.altText || 'Alt text missing'}</strong><a href={asset.url} target="_blank" rel="noreferrer">Review source <ExternalIcon /></a>{asset.sameHost && <button type="button" onClick={() => importMedia(asset)} disabled={working === asset.url}>{working === asset.url ? 'Importing…' : 'Import to R2'}</button>}</div><span>{asset.sameHost ? 'site' : 'external CDN'}</span></article>)}</div>{discovery.media.length === 0 && <div className="lead-empty">No image references found in the sampled pages.</div>}</div>
        </div>
        <div className="onboarding-signals"><div><h3>Content signals — not ranking keywords</h3><p>Titles and headings found in sampled HTML. Search demand, clicks and position require verified Search Console data.</p></div><div>{discovery.contentSignals.slice(0, 12).map((signal) => <span key={signal}>{signal}</span>)}</div></div>
        {trackedKeywords.length > 0 && <div className="onboarding-keywords"><h3>Studio keyword monitoring</h3>{trackedKeywords.map((keyword) => <span key={keyword.id}>{keyword.keyword}<small>{keyword.position === null ? 'Awaiting verified source' : `Position ${keyword.position}`}</small></span>)}</div>}
        {discovery.errors.length > 0 && <details className="onboarding-errors"><summary>{discovery.errors.length} partial discovery note{discovery.errors.length === 1 ? '' : 's'}</summary>{discovery.errors.map((message) => <p key={message}>{message}</p>)}</details>}
      </div>}
    </> : <form className="onboarding-new" onSubmit={prepareManifest}>
      <div><h3>Prepare a new website</h3><p>This creates a downloadable manifest draft only. It does not add DNS, connect GitHub or deploy a Worker.</p></div>
      <label><span>Website name</span><input aria-label="New website name" value={newName} onChange={(event) => setNewName(event.target.value)} minLength={2} maxLength={100} required /></label>
      <label><span>Canonical domain</span><input aria-label="New website domain" value={newDomain} onChange={(event) => setNewDomain(event.target.value)} placeholder="example.com" pattern="[A-Za-z0-9.-]+" required /></label>
      <label><span>Repository (optional)</span><input aria-label="New website repository" value={newRepository} onChange={(event) => setNewRepository(event.target.value)} placeholder="owner/repository" /></label>
      <label><span>Adapter</span><select aria-label="New website adapter" value={newAdapter} onChange={(event) => setNewAdapter(event.target.value as Website['adapter'])}><option value="astro-structured">Astro structured</option><option value="static-html">Static HTML</option><option value="node-astro">Node + Astro</option><option value="custom">Custom review</option></select></label>
      <button className="primary-button" disabled={working === 'create'}>{working === 'create' ? 'Saving…' : 'Save onboarding draft'}</button>
      {onboardingMessage && <div className="onboarding-status" role="status">{onboardingMessage}</div>}
      {manifest && <div className="manifest-preview"><div><strong>Manifest draft ready</strong><span>Review before adding it to a repository.</span></div><pre>{JSON.stringify(manifest, null, 2)}</pre><button type="button" className="secondary-button" onClick={downloadManifest}>Download webxni.site.json</button></div>}
      {drafts.length > 0 && <div className="onboarding-drafts"><h3>Saved onboarding records</h3>{drafts.map((draft) => <article key={draft.id}><div><strong>{draft.name}</strong><span>{draft.canonicalDomain} · {draft.repository || 'repository required'}</span></div><em>{draft.state}</em><div>{draft.state === 'draft' && <button type="button" className="secondary-button" onClick={() => runOnboardingAction(draft.id, 'approve')} disabled={working === `${draft.id}:approve`}>Approve</button>}{draft.state === 'approved' && <button type="button" className="primary-button" onClick={() => runOnboardingAction(draft.id, 'register')} disabled={working === `${draft.id}:register`}>Register website</button>}</div></article>)}</div>}
    </form>}
  </section>;
}

function WebsiteEditor({ businessId, website, onClose }: { businessId: string; website: Website; onClose: () => void }) {
  const [pagePath, setPagePath] = useState('/');
  const [pageTitle, setPageTitle] = useState(website.name);
  const [metaDescription, setMetaDescription] = useState('');
  const [headline, setHeadline] = useState('');
  const [summary, setSummary] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedDraft, setSavedDraft] = useState<WebsiteDraft | null>(null);
  const [visualBlocks, setVisualBlocks] = useState<Array<{ id: string; type: 'text' | 'cta'; heading: string; body: string }>>([]);

  useEffect(() => {
    setPagePath('/');
    setPageTitle(website.name);
    setMetaDescription('');
    setHeadline('');
    setSummary('');
    setError('');
    setSavedDraft(null);
    setVisualBlocks([]);
  }, [website.id, website.name]);

  async function saveDraft(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = await api.saveWebsiteDraft(businessId, website.id, { pagePath, pageTitle, metaDescription, headline, summary, visualBlocks });
      setSavedDraft(result.revision);
      setSummary('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save draft');
    } finally {
      setSaving(false);
    }
  }

  function addVisualBlock(type: 'text' | 'cta') {
    setVisualBlocks((current) => [...current, { id: crypto.randomUUID(), type, heading: type === 'cta' ? 'Ready to get started?' : 'New section', body: type === 'cta' ? 'Call or request service today.' : 'Add clear, useful information for this section.' }]);
  }

  function updateVisualBlock(id: string, field: 'heading' | 'body', value: string) {
    setVisualBlocks((current) => current.map((block) => block.id === id ? { ...block, [field]: value } : block));
  }

  function moveVisualBlock(index: number, direction: -1 | 1) {
    setVisualBlocks((current) => {
      const next = [...current]; const target = index + direction;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  return <section className="panel website-editor" id="website-editor">
    <div className="editor-heading"><div><span className="eyebrow">Safe draft editor</span><h2>{website.name}</h2><p>{website.domain} · {website.adapter.replace('-', ' ')} · {website.repository}</p></div><div><a className="secondary-button" href={`https://${website.domain}`} target="_blank" rel="noreferrer">View live site <ExternalIcon /></a><button className="icon-button" onClick={onClose} aria-label="Close editor"><CloseIcon /></button></div></div>
    <div className="editor-notice"><strong>Safe revision</strong><span>This saves a structured revision in Studio. The local fixture workflow below can preview, approve, publish and roll back without contacting GitHub or the live website.</span></div>
    <div className="editor-workbench"><form className="editor-form" onSubmit={saveDraft}>
      <label><span>Page path</span><input value={pagePath} onChange={(event) => setPagePath(event.target.value)} placeholder="/services/emergency-locksmith" required /></label>
      <label><span>Page title</span><input value={pageTitle} onChange={(event) => setPageTitle(event.target.value)} maxLength={160} required /><small>{pageTitle.length}/160</small></label>
      <label className="editor-wide"><span>Primary headline</span><input value={headline} onChange={(event) => setHeadline(event.target.value)} maxLength={200} placeholder="Describe the requested H1 change" /></label>
      <label className="editor-wide"><span>Meta description</span><textarea value={metaDescription} onChange={(event) => setMetaDescription(event.target.value)} maxLength={320} placeholder="Describe the desired search result summary" /><small>{metaDescription.length}/320</small></label>
      <div className="editor-wide visual-builder"><div><span>Visual sections</span><small>{website.adapter === 'astro-structured' ? 'Structured adapter enabled' : `${website.adapter} requires a custom mapping before publication`}</small></div>{website.adapter === 'astro-structured' && <><div className="visual-builder-actions"><button type="button" onClick={() => addVisualBlock('text')}>＋ Text section</button><button type="button" onClick={() => addVisualBlock('cta')}>＋ Call to action</button></div>{visualBlocks.map((block, index) => <article key={block.id}><header><strong>{block.type === 'cta' ? 'Call to action' : 'Text section'}</strong><div><button type="button" aria-label={`Move section ${index + 1} up`} onClick={() => moveVisualBlock(index, -1)} disabled={index === 0}>↑</button><button type="button" aria-label={`Move section ${index + 1} down`} onClick={() => moveVisualBlock(index, 1)} disabled={index === visualBlocks.length - 1}>↓</button><button type="button" aria-label={`Remove section ${index + 1}`} onClick={() => setVisualBlocks((current) => current.filter((candidate) => candidate.id !== block.id))}>×</button></div></header><input aria-label={`Section ${index + 1} heading`} value={block.heading} maxLength={120} onChange={(event) => updateVisualBlock(block.id, 'heading', event.target.value)} /><textarea aria-label={`Section ${index + 1} body`} value={block.body} maxLength={500} onChange={(event) => updateVisualBlock(block.id, 'body', event.target.value)} /></article>)}</>}</div>
      <label className="editor-wide"><span>Change summary</span><textarea value={summary} onChange={(event) => setSummary(event.target.value)} minLength={5} maxLength={300} placeholder="Explain what should change and why" required /><small>{summary.length}/300</small></label>
      {error && <div className="editor-error">{error}</div>}
      {savedDraft && <div className="editor-success"><CheckIcon /><div><strong>Draft saved</strong><span>Revision {savedDraft.id.slice(0, 8)} is recorded with an audit event.</span></div></div>}
      <div className="editor-actions"><button type="button" className="secondary-button" onClick={onClose}>Close</button><button className="primary-button" disabled={saving || summary.trim().length < 5}>{saving ? 'Saving…' : 'Save draft'}</button></div>
    </form><aside className="visual-draft"><div className="visual-browser"><i/><i/><i/><span>{website.domain}{pagePath}</span></div><div className="visual-hero"><small>Structured visual preview</small><h3>{headline || pageTitle || 'Primary headline'}</h3><p>{metaDescription || 'The meta description and supporting page summary will appear here while you edit.'}</p><button type="button">Primary call to action</button></div>{visualBlocks.map((block) => <section className={`visual-section visual-section--${block.type}`} key={block.id}><h4>{block.heading || 'Untitled section'}</h4><p>{block.body || 'Add section content.'}</p>{block.type === 'cta' && <button type="button">Contact us</button>}</section>)}<div className="visual-search"><span>{pageTitle || website.name}</span><small>https://{website.domain}{pagePath}</small><p>{metaDescription || 'Add a meta description to preview the search result summary.'}</p></div><div className="visual-boundary"><strong>{website.adapter === 'astro-structured' ? 'Adapter-aware draft' : 'Preview only'}</strong><span>{website.adapter === 'astro-structured' ? 'Sections, order and content are stored in this revision. Publication still requires an isolated build preview and approval.' : 'This adapter needs a reviewed mapping before visual sections can be published.'}</span></div></aside></div>
    <PublicationWorkflow businessId={businessId} website={website} refreshKey={savedDraft?.id ?? ''} />
  </section>;
}

function PublicationWorkflow({ businessId, website, refreshKey }: { businessId: string; website: Website; refreshKey: string }) {
  const [data, setData] = useState<PublicationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [simulateFailure, setSimulateFailure] = useState(false);

  async function load() {
    setLoading(true);
    setError('');
    try {
      setData(await api.publication(businessId, website.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load publication workflow');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [businessId, website.id, refreshKey]);

  async function run(revision: PublicationRevision, action: 'preview' | 'approve' | 'publish') {
    setWorkingId(`${revision.id}:${action}`);
    setMessage('');
    setError('');
    try {
      let result: PublicationData & { outcome?: 'failed' | 'published' };
      if (action === 'preview') result = await api.prepareFixturePreview(businessId, website.id, revision.id);
      else if (action === 'approve') result = await api.approveFixtureRevision(businessId, website.id, revision.id);
      else result = await api.publishFixtureRevision(businessId, website.id, revision.id, simulateFailure);
      setData(result);
      if (action === 'preview') setMessage('Fixture preview and repository-targeted diff created. Nothing was sent to GitHub.');
      else if (action === 'approve') setMessage('Exact revision approved and recorded in the audit log.');
      else if (result.outcome === 'failed') setMessage('Controlled fixture failure recorded. The previous release remains active.');
      else setMessage('Fixture publication recorded. No remote repository or live website changed.');
      setSimulateFailure(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Publication workflow failed safely');
      await load();
    } finally {
      setWorkingId('');
    }
  }

  async function rollback() {
    if (!data?.currentRelease) return;
    setWorkingId(`${data.currentRelease.id}:rollback`);
    setMessage('');
    setError('');
    try {
      setData(await api.rollbackFixtureRelease(businessId, website.id, data.currentRelease.id));
      setMessage('Rollback recorded. The prior good fixture release is active again.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Rollback failed safely');
    } finally {
      setWorkingId('');
    }
  }

  return <div className="publication-workflow">
    <div className="publication-heading">
      <div><span className="eyebrow">GitHub-safe workflow</span><h3>Repository preview & publication</h3><p>Every action is scoped to <strong>{website.repository}</strong>.</p></div>
      <span className="fixture-badge">Local fixture — no remote operations</span>
    </div>
    {loading && <div className="publication-empty">Loading persisted revisions…</div>}
    {error && <div className="editor-error publication-feedback">{error}</div>}
    {message && <div className="editor-success publication-feedback"><CheckIcon /><div><strong>Workflow updated</strong><span>{message}</span></div></div>}
    {!loading && data && <>
      <div className="release-summary">
        <div><span>Repository</span><strong>{data.website.repository}</strong><small>Branch: {data.website.productionBranch}</small></div>
        <div><span>Current fixture release</span><strong>{data.currentRelease?.fixtureCommitSha ?? 'No release recorded'}</strong><small>{data.currentRelease ? `Release ${data.currentRelease.id.slice(0, 8)}` : 'A prior good release is required for rollback'}</small></div>
        {data.currentRelease?.previousReleaseId && data.permissions.rollback && <button className="secondary-button" onClick={rollback} disabled={Boolean(workingId)}>Roll back to prior fixture release</button>}
      </div>
      <div className="publication-list">
        {data.revisions.map((revision) => <article className="publication-revision" key={revision.id}>
          <header><div><strong>{revision.summary}</strong><span>Revision {revision.id.slice(0, 8)} · {revision.repository}</span></div><b className={`publication-state publication-state--${revision.state}`}>{revision.state}</b></header>
          {revision.preview ? <>
            <div className="preview-meta"><span>Fixture commit <strong>{revision.preview.fixtureCommitSha}</strong></span><span>Digest <strong>{revision.preview.revisionDigest.slice(0, 12)}</strong></span>{revision.approval && <span>Approved by <strong>{revision.approval.approvedBy}</strong></span>}</div>
            <div className="fixture-diff" aria-label={`Diff for revision ${revision.id.slice(0, 8)}`}>
              {revision.preview.diff.map((item) => <div key={item.field}><strong>{item.field}</strong><del>{item.before}</del><ins>{item.after}</ins></div>)}
            </div>
          </> : <p className="publication-note">No preview exists for this revision.</p>}
          <footer>
            {!revision.preview && data.permissions.preparePreview && <button className="secondary-button" onClick={() => run(revision, 'preview')} disabled={Boolean(workingId)}>Build fixture preview</button>}
            {revision.preview && !revision.approval && data.permissions.approve && <button className="secondary-button" onClick={() => run(revision, 'approve')} disabled={Boolean(workingId)}>Approve exact revision</button>}
            {revision.preview && !revision.approval && !data.permissions.approve && <span>Owner approval required</span>}
            {revision.state === 'approved' && data.permissions.publish && <>
              <label className="failure-toggle"><input type="checkbox" checked={simulateFailure} onChange={(event) => setSimulateFailure(event.target.checked)} /> Simulate controlled failure</label>
              <button className="primary-button" onClick={() => run(revision, 'publish')} disabled={Boolean(workingId)}>Publish fixture revision</button>
            </>}
          </footer>
        </article>)}
        {data.revisions.length === 0 && <div className="publication-empty">Save a draft above to begin the fixture workflow.</div>}
      </div>
      <div className="publication-history">
        <div><h4>Attempts</h4>{data.attempts.slice(0, 5).map((attempt) => <p key={attempt.id}><b>{attempt.action}</b><span>{attempt.status}</span><small>{attempt.errorMessage ?? attempt.createdAt}</small></p>)}{data.attempts.length === 0 && <small>No publication attempts yet.</small>}</div>
        <div><h4>Audit</h4>{data.audit.slice(0, 6).map((event) => <p key={event.id}><b>{event.action.replace('github_fixture.', '')}</b><span>{event.actorName}</span><small>{event.createdAt}</small></p>)}{data.audit.length === 0 && <small>No workflow audit events yet.</small>}</div>
      </div>
    </>}
  </div>;
}

function SeoMonitor({ workspace }: { workspace: Workspace }) {
  const firstWebsite = workspace.websites[0];
  const [keywords, setKeywords] = useState<SeoKeyword[]>(workspace.seoKeywords ?? []);
  const [insights, setInsights] = useState<SeoInsight[]>(workspace.seoInsights ?? []);
  const [websiteId, setWebsiteId] = useState(firstWebsite?.id ?? '');
  const [keyword, setKeyword] = useState('');
  const [location, setLocation] = useState('United States');
  const [targetUrl, setTargetUrl] = useState(firstWebsite ? `https://${firstWebsite.domain}/` : '');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [auditing, setAuditing] = useState(false);

  useEffect(() => {
    const website = workspace.websites[0];
    setKeywords(workspace.seoKeywords ?? []);
    setInsights(workspace.seoInsights ?? []);
    setWebsiteId(website?.id ?? '');
    setTargetUrl(website ? `https://${website.domain}/` : '');
    setKeyword('');
    setMessage('');
  }, [workspace.business.id, workspace.seoInsights, workspace.seoKeywords, workspace.websites]);

  function selectWebsite(nextWebsiteId: string) {
    setWebsiteId(nextWebsiteId);
    const website = workspace.websites.find((item) => item.id === nextWebsiteId);
    if (website) setTargetUrl(`https://${website.domain}/`);
  }

  async function addKeyword(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setMessage('');
    try {
      const result = await api.addSeoKeyword(workspace.business.id, { websiteId, keyword, location, targetUrl });
      setKeywords((current) => [result.keyword, ...current]);
      setKeyword('');
      setMessage('Keyword added. It is ready for the first Search Console or SERP check.');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Unable to add keyword');
    } finally {
      setSubmitting(false);
    }
  }

  async function runAudit() {
    setAuditing(true);
    setMessage('The optimizer is checking live pages, crawler signals and structured data.');
    try {
      const result = await api.runSeoAudit(workspace.business.id);
      setInsights(result.insights);
      setMessage(`Audit completed across ${result.run.websitesChecked} website${result.run.websitesChecked === 1 ? '' : 's'} with ${result.run.findingsCreated} actionable findings.`);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Unable to run SEO audit');
    } finally {
      setAuditing(false);
    }
  }

  return <section className="panel seo-panel">
    <div className="panel-heading"><div><h2>SEO & AI visibility optimizer</h2><p>Track keywords and turn verified technical signals into prioritized recommendations.</p></div><div className="seo-heading-actions"><span className="seo-count">{keywords.length} keywords</span><button className="secondary-button" onClick={runAudit} disabled={auditing}>{auditing ? 'Checking…' : 'Run audit now'}</button></div></div>
    <form className="seo-form" onSubmit={addKeyword}>
      <label><span>Website</span><select value={websiteId} onChange={(event) => selectWebsite(event.target.value)}>{workspace.websites.map((website) => <option key={website.id} value={website.id}>{website.name}</option>)}</select></label>
      <label><span>Keyword</span><input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="emergency locksmith near me" minLength={2} maxLength={120} required /></label>
      <label><span>Location</span><input value={location} onChange={(event) => setLocation(event.target.value)} placeholder="City or service area" maxLength={100} required /></label>
      <label><span>Target page</span><input type="url" value={targetUrl} onChange={(event) => setTargetUrl(event.target.value)} required /></label>
      <button className="primary-button" disabled={submitting || !websiteId || keyword.trim().length < 2}>{submitting ? 'Adding…' : 'Add keyword'}</button>
    </form>
    {message && <div className="seo-message" role="status">{message}</div>}
    <div className="table-wrap seo-table">
      {keywords.length === 0 ? <div className="seo-empty"><strong>No keywords monitored yet</strong><span>Add the first keyword above. Rankings remain blank until a verified data source is connected.</span></div> : <table>
        <thead><tr><th>Keyword</th><th>Website</th><th>Location</th><th>Position</th><th>Search volume</th><th>Last check</th></tr></thead>
        <tbody>{keywords.map((item) => <tr key={item.id}><td><strong>{item.keyword}</strong><span>{item.targetUrl}</span></td><td>{item.websiteName}</td><td>{item.location}</td><td>{item.position ?? 'Pending'}</td><td>{item.searchVolume ?? '—'}</td><td>{item.checkedAt ? new Date(item.checkedAt).toLocaleDateString() : 'Awaiting source'}</td></tr>)}</tbody>
      </table>}
    </div>
    <div className="seo-insights">
      <div className="seo-insights-heading"><div><strong>Optimizer recommendations</strong><span>Evidence-based checks run daily in the background.</span></div>{insights[0] && <b>Latest score {insights[0].score}/100</b>}</div>
      {insights.length === 0 ? <div className="seo-empty"><strong>No audit findings yet</strong><span>Run the first audit. Connected platform data will later enrich these checks with queries, traffic and conversions.</span></div> : <div className="insight-grid">{insights.map((insight) => <article className={`insight-card insight-card--${insight.severity}`} key={insight.id}><header><span>{insight.category.replace('_', ' ')}</span><b>{insight.severity}</b></header><strong>{insight.title}</strong><p>{insight.recommendation}</p><footer><span>{insight.websiteName}</span><small>{insight.evidence}</small></footer></article>)}</div>}
    </div>
  </section>;
}

function ReportingPanel({ workspace }: { workspace: Workspace }) {
  const periods: ReportingPeriod[] = ['7d', '28d', '90d'];
  const fixtureStates: ReportingState[] = ['connected', 'disconnected', 'empty', 'stale', 'revoked', 'error', 'unavailable'];
  const firstWebsiteId = workspace.websites[0]?.id ?? '';
  const [websiteId, setWebsiteId] = useState(() => {
    const stored = window.localStorage.getItem(`webxni-reporting-website:${workspace.business.id}`);
    return workspace.websites.some((website) => website.id === stored) ? stored! : firstWebsiteId;
  });
  const [period, setPeriod] = useState<ReportingPeriod>(() => {
    const stored = window.localStorage.getItem(`webxni-reporting-period:${workspace.business.id}`) as ReportingPeriod | null;
    return stored && periods.includes(stored) ? stored : '28d';
  });
  const [reporting, setReporting] = useState<ReportingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatingProvider, setUpdatingProvider] = useState<ReportingProvider | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!websiteId || !workspace.websites.some((website) => website.id === websiteId)) return;
    let active = true;
    setLoading(true);
    setError('');
    window.localStorage.setItem(`webxni-reporting-website:${workspace.business.id}`, websiteId);
    window.localStorage.setItem(`webxni-reporting-period:${workspace.business.id}`, period);
    api.reporting(workspace.business.id, websiteId, period)
      .then((result) => { if (active) setReporting(result); })
      .catch((cause: Error) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspace.business.id, websiteId, period]);

  async function setFixtureState(provider: ReportingProvider, state: ReportingState) {
    setUpdatingProvider(provider);
    setError('');
    try {
      setReporting(await api.setReportingFixtureState(workspace.business.id, provider, websiteId, period, state));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update reporting fixture');
    } finally {
      setUpdatingProvider(null);
    }
  }

  function formatMetric(value: number, format: 'integer' | 'decimal' | 'percent') {
    if (format === 'percent') return `${value.toFixed(2)}%`;
    if (format === 'decimal') return value.toFixed(1);
    return Math.round(value).toLocaleString();
  }

  return <section className="panel reporting-panel">
    <div className="panel-heading"><div><h2>Search & Analytics reporting</h2><p>Search Console and GA4 remain separate sources with explicit website-to-property mappings.</p></div>{reporting && <span className="fixture-badge">{reporting.dataLabel}</span>}</div>
    <div className="reporting-filters"><label><span>Website</span><select aria-label="Reporting website" value={websiteId} onChange={(event) => setWebsiteId(event.target.value)}>{workspace.websites.map((website) => <option value={website.id} key={website.id}>{website.name} · {website.domain}</option>)}</select></label><label><span>Reporting period</span><select aria-label="Reporting period" value={period} onChange={(event) => setPeriod(event.target.value as ReportingPeriod)}><option value="7d">Last 7 days</option><option value="28d">Last 28 days</option><option value="90d">Last 90 days</option></select></label></div>
    {error && <div className="editor-error reporting-error" role="alert">{error}</div>}
    {loading || !reporting ? <LoadingState /> : <div className="reporting-grid">{reporting.providers.map((provider) => <article className={`reporting-card reporting-card--${provider.state}`} key={provider.provider}><header><div><span>{provider.provider === 'search_console' ? 'Google Search' : 'Website behavior'}</span><h3>{provider.label}</h3></div><b>{provider.state}</b></header>
      <div className="reporting-source"><strong>{provider.property?.displayName ?? 'No property mapped'}</strong><span>{provider.property?.propertyKey ?? provider.stateMessage}</span></div>
      {provider.metrics.length > 0 ? <div className="reporting-metrics">{provider.metrics.map((metric) => <div key={metric.key} title={metric.description}><span>{metric.label}</span><strong>{formatMetric(metric.value, metric.format)}</strong><small>{metric.description}</small></div>)}</div> : <div className="reporting-state"><strong>{provider.state}</strong><p>{provider.stateMessage}</p></div>}
      <footer><div><span>{provider.period?.label ?? `Selected: ${period}`}</span><small>{provider.period ? `${provider.period.start} – ${provider.period.end}` : 'No report rows returned'}</small></div><div><span>Proposed real scope</span><small>{provider.proposedReadScope}</small></div></footer>
      {reporting.fixtureMode && reporting.permissions.manageFixtures && <label className="fixture-control"><span>Fixture state</span><select aria-label={`Fixture state for ${provider.label}`} value={provider.state} onChange={(event) => setFixtureState(provider.provider, event.target.value as ReportingState)} disabled={updatingProvider === provider.provider}>{fixtureStates.map((state) => <option key={state} value={state}>{state}</option>)}</select></label>}
    </article>)}</div>}
    <div className="reporting-clarity"><strong>Metric definitions stay separate</strong><span>Search Console reports Google Search clicks and impressions. GA4 reports on-site users, sessions, events and key events. Neither source is substituted for the other.</span></div>
  </section>;
}

function MediaSection({ business, websites }: { business: Business; websites: Workspace['websites'] }) {
  const [website,setWebsite]=useState(websites[0]?.id||'');
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [search, setSearch] = useState('');
  const [type, setType] = useState<'all' | MediaAsset['mediaType']>('all');
  const [showUpload, setShowUpload] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [altText, setAltText] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    setLoading(true);
    setMessage('');
    api.media(business.id)
      .then(({ assets: rows }) => setAssets(rows))
      .catch((cause: Error) => setMessage(cause.message))
      .finally(() => setLoading(false));
  }, [business.id]);

  const visibleAssets = assets.filter((asset) =>
    (type === 'all' || asset.mediaType === type)
    && asset.filename.toLowerCase().includes(search.trim().toLowerCase()),
  );

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    if (!file) return;
    setSubmitting(true);
    setMessage('');
    try {
      const result = await api.uploadMedia(business.id, file, altText, website);
      setAssets((current) => [result.asset, ...current]);
      setFile(null);
      setAltText('');
      setShowUpload(false);
      setMessage('Media uploaded securely to this business library.');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Unable to upload media');
    } finally {
      setSubmitting(false);
    }
  }

  async function archive(asset: MediaAsset) {
    if (!window.confirm(`Archive ${asset.filename}? The original stays recoverable in R2.`)) return;
    try {
      await api.archiveMedia(business.id, asset.id);
      setAssets((current) => current.filter((item) => item.id !== asset.id));
      setMessage('Media archived. The original object was retained for recovery.');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Unable to archive media');
    }
  }

  return <><PageHeader eyebrow="Cloudflare R2" title="Media library" description={`Images, videos and documents for ${business.name}, isolated from every other account.`} action={<button className="primary-button" onClick={() => setShowUpload((open) => !open)}><span>↑</span>{showUpload ? 'Close upload' : 'Upload media'}</button>} />
    {showUpload && <form className="panel media-upload" onSubmit={upload}><label><span>Website</span><select required value={website} onChange={e=>setWebsite(e.target.value)}>{websites.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label><span>File</span><input aria-label="Media file" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/gif,video/mp4,video/webm,application/pdf" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setMessage(''); }} required /></label><label><span>Alt text</span><input aria-label="Media alt text" value={altText} onChange={(event) => setAltText(event.target.value)} maxLength={240} placeholder="Required for images; describe what is visible" /></label><div><small>Maximum 20 MB. SVG and executable formats are blocked.</small><button className="primary-button" disabled={submitting || !file}>{submitting ? 'Uploading…' : 'Upload to R2'}</button></div></form>}
    {message && <div className="seo-message" role="status">{message}</div>}
    <div className="media-toolbar"><div className="search-box">⌕ <input aria-label="Search media" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search media" /></div><select aria-label="Filter media type" className="filter-button" value={type} onChange={(event) => setType(event.target.value as typeof type)}><option value="all">All types</option><option value="image">Images</option><option value="video">Videos</option><option value="document">Documents</option></select></div>
    {loading ? <LoadingState /> : visibleAssets.length === 0 ? <div className="panel media-empty"><ImageIcon/><strong>No matching media</strong><span>Upload the first asset or change the active filters.</span></div> : <div className="media-grid">{visibleAssets.map((asset) => <article className="media-card" key={asset.id}><div className={`media-preview media-preview--${asset.mediaType}`}>{asset.mediaType === 'image' ? <img src={asset.contentUrl} alt={asset.altText ?? ''} loading="lazy" /> : asset.mediaType === 'video' ? <video src={asset.contentUrl} controls preload="metadata" /> : <ImageIcon />}</div><div><strong title={asset.filename}>{asset.filename}</strong><span>{asset.mediaType} · {(asset.bytes / 1024 / 1024).toFixed(2)} MB</span>{asset.altText && <small>{asset.altText}</small>}</div><button onClick={() => archive(asset)} aria-label={`Archive ${asset.filename}`}>Archive</button></article>)}</div>}
    <div className="empty-note"><SparkIcon/><div><strong>Safe media controls are active</strong><span>Images require alt text, unsafe formats are rejected, and archive keeps the original recoverable.</span></div></div>
  </>;
}

export function BlogSection({ workspace, prepare, readOnly=false, selected, leaveGuard }: { workspace: Workspace; leaveGuard?:React.RefObject<(()=>boolean)|null>; selected?:string; readOnly?:boolean; prepare?:(id:string,version?:number)=>void }) {
  const stages: BlogStage[] = ['idea', 'research', 'draft', 'review'];
  const blank = () => ({
    websiteId: workspace.websites[0]?.id ?? '', title: '', slug: '', stage: 'idea' as BlogStage,
    audience: '', intent: '', primaryKeyword: '', outline: '', researchNotes: '', sources: '',
    body: '', metaTitle: '', metaDescription: '',
  });
  const [posts, setPosts] = useState(workspace.drafts);
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState(blank);
  const [mode,setMode] = useState<'edit'|'read'|'history'>(readOnly?'read':'edit');
  const [dirty,setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const active = posts.find(post=>post.id===editingId);
  const domain = workspace.websites.find(site=>site.id===form.websiteId)?.domain || '';
  const input = {
    websiteId: form.websiteId, title: form.title, slug: form.slug, stage: form.stage,
    brief: { audience: form.audience, intent: form.intent, primaryKeyword: form.primaryKeyword, outline: form.outline.split('\n').map((line) => line.trim()).filter(Boolean) },
    research: { notes: form.researchNotes, sources: form.sources.split('\n').map((line) => line.trim()).filter(Boolean).map((url) => ({ url })) },
    content: { body: form.body, metaTitle: form.metaTitle, metaDescription: form.metaDescription },
  };

  useEffect(() => {
    if (!leaveGuard) return;
    leaveGuard.current = saving || dirty ? canLeave : null;
    return () => { leaveGuard.current = null; };
  }, [leaveGuard,dirty,saving]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload',warn);
    return () => window.removeEventListener('beforeunload',warn);
  }, [dirty]);

  useEffect(() => {
    setDirty(false);
    setPosts(workspace.drafts);
    setEditingId(null);
    setForm(blank());
    setMessage('');
    setError('');
  }, [workspace.business.id]);

  useEffect(()=>{
    if(!selected)return;
    const article=workspace.drafts.find(item=>item.id===selected);
    if(article)openPost(article);
  },[workspace.business.id,selected]);

  function scrollToEditor() {
    window.setTimeout(() => document.getElementById('blog-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  function canLeave() {
    return !saving && (!dirty || window.confirm('Discard the unsaved changes to this article?'));
  }

  function close() {
    if (!canLeave()) return;
    setDirty(false);
    setEditingId(null);
  }

  function openNew() {
    if (!canLeave()) return;
    setMode('edit');
    setDirty(false);
    setForm(blank());
    setEditingId('new');
    setMessage('');
    setError('');
    scrollToEditor();
  }

  function openPost(post: BlogDraft, scroll=true) {
    setMode(readOnly?'read':'edit');
    setDirty(false);
    setForm({
      websiteId: post.websiteId, title: post.title, slug: post.slug, stage: post.stage,
      audience: post.brief.audience, intent: post.brief.intent, primaryKeyword: post.brief.primaryKeyword,
      outline: post.brief.outline.join('\n'), researchNotes: post.research.notes,
      sources: post.research.sources.map((source) => source.url).join('\n'), body: post.content.body,
      metaTitle: post.content.metaTitle, metaDescription: post.content.metaDescription,
    });
    setEditingId(post.id);
    setMessage('');
    setError('');
    if (scroll) scrollToEditor();
  }

  function refresh(post: BlogDraft, scroll=true) {
    setPosts(current=>[post,...current.filter(existing=>existing.id!==post.id)]);
    openPost(post,scroll);
  }

  async function restore(version: number) {
    if (!active || dirty || saving || readOnly) return;
    if (!window.confirm('Restore version '+version+' as a new private draft? This will reset page review. Your saved versions will remain available.')) return;
    setError(''); setMessage(''); setSaving(true);
    try {
      const {post} = await api.restoreBlogPost(active,version);
      refresh(post);
      setMode('history');
      setMessage('Version '+version+' restored as draft version '+post.version+'. Nothing was published.');
    } catch(cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to restore this version');
    } finally { setSaving(false); }
  }

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setDirty(true);
    setMessage('');
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!editingId || saving || readOnly) return;
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const result = editingId === 'new'
        ? await api.createBlogPost(workspace.business.id, input)
        : await api.updateBlogPost(workspace.business.id, editingId, {...input,version:active?.version});
      refresh(result.post,false);
      setMessage('Draft saved for this business. Nothing was published.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save this blog draft');
    } finally {
      setSaving(false);
    }
  }

  return <><PageHeader eyebrow="Research to publication" title="Blog workspace" description="Turn real customer questions into useful, verified content without inventing business claims." action={!readOnly&&<button className="primary-button" onClick={openNew}><SparkIcon /> Research a topic</button>} />
    {selected&&!posts.some(item=>item.id===selected)&&<div role="status" className="wx wx-note">This article is no longer in this site's draft queue.</div>}
    <div className="blog-board">{stages.map((stage) => <section className="blog-column" key={stage}><header><span>{stage}</span><small>{posts.filter((draft) => draft.stage === stage).length}</small></header>
      {posts.filter((draft) => draft.stage === stage).map((draft) => <article className="draft-card" key={draft.id}><span className="draft-type">{draft.websiteName}</span><strong>{draft.title}</strong><p>{draft.brief.primaryKeyword || 'SEO brief ready to complete'} · {draft.research.sources.length} sources</p><footer><span>{draft.updatedAt}</span><button onClick={() => canLeave() && openPost(draft)}>Open <ChevronIcon /></button></footer>{stage==='review'&&prepare&&<button className="wx-btn" disabled={saving||dirty} onClick={()=>prepare(draft.id,draft.version)}>Prepare page for review</button>}</article>)}
      {posts.filter((draft) => draft.stage === stage).length === 0 && <div className="column-empty">No articles here</div>}
    </section>)}</div>
    {editingId && <section className="panel website-editor blog-editor" id="blog-editor">
      <div className="editor-heading"><div>
        <h2>{editingId === 'new' ? 'Research a new topic' : readOnly ? 'Review blog draft' : 'Edit blog draft'}</h2>
        <p>Research, SEO brief and article content stay isolated to {workspace.business.name}.</p>
      </div><button className="secondary-button" type="button" disabled={saving} onClick={close}>Close</button></div>
      <div className="article-tools" role="group" aria-label="Article views">
        <span>{active?.version ? 'Version '+active.version+' · '+active.stage : 'Private draft'}{dirty&&' · Unsaved changes'}</span>
        {!readOnly&&<button disabled={saving} aria-pressed={mode==='edit'} onClick={()=>setMode('edit')}>Edit draft</button>}
        <button disabled={saving} aria-pressed={readOnly?mode!=='history':mode==='read'} onClick={()=>setMode('read')}>Reading view</button>
        {active?.version&&<button disabled={saving} aria-pressed={mode==='history'} onClick={()=>setMode('history')}>Saved versions</button>}
      </div>
      {mode==='history'&&active&&<>
        {message&&<div className="article-context" role="status">{message}</div>}
        {error&&<div className="article-alert" role="alert">{error}</div>}
        <ArticleHistory key={active.id+'-'+active.version} post={active} domain={domain} dirty={dirty} busy={saving}
          restore={readOnly?undefined:restore} reload={refresh}/>
      </>}
      {(mode==='read'||(readOnly&&mode==='edit'))&&<ArticleReader post={input} domain={domain} dirty={dirty} businessId={workspace.business.id} websiteId={form.websiteId}/>}
      {mode==='edit'&&!readOnly&&<>
      <div className="editor-notice"><strong>Draft only</strong><span>{prepare?'Add up to 15 public HTTPS sources. Use ## headings for sections of up to 6,000 characters each. Move to Review and save before preparing the page.':'Save the research and copy here. Connect the website adapter to prepare a reviewed release.'}</span></div>
      <form className="editor-form blog-form" onSubmit={save} aria-busy={saving} inert={saving}>
        <label><span>Website</span><select disabled={editingId!=='new'||saving} value={form.websiteId} onChange={(event) => update('websiteId', event.target.value)} required>{workspace.websites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}</select></label>
        <label><span>Stage</span><select value={form.stage} onChange={(event) => update('stage', event.target.value as BlogStage)}>{stages.map((stage) => <option key={stage} value={stage}>{stage}</option>)}</select></label>
        <label className="editor-wide"><span>Article title</span><input value={form.title} onChange={(event) => { const title = event.target.value; update('title', title); if (editingId === 'new') update('slug', title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 160)); }} minLength={3} maxLength={160} required /></label>
        <label className="editor-wide"><span>Slug</span><input value={form.slug} onChange={(event) => update('slug', event.target.value)} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxLength={160} placeholder="article-url-slug" required /></label>
        <label><span>Audience</span><input value={form.audience} onChange={(event) => update('audience', event.target.value)} maxLength={300} placeholder="Who needs this answer?" /></label>
        <label><span>Search intent</span><input value={form.intent} onChange={(event) => update('intent', event.target.value)} maxLength={300} placeholder="Informational, local, comparison…" /></label>
        <label className="editor-wide"><span>Primary keyword</span><input value={form.primaryKeyword} onChange={(event) => update('primaryKeyword', event.target.value)} maxLength={120} /></label>
        <label className="editor-wide"><span>Outline — one heading per line</span><textarea value={form.outline} onChange={(event) => update('outline', event.target.value)} /></label>
        <label className="editor-wide"><span>Research notes</span><textarea className="blog-research" value={form.researchNotes} onChange={(event) => update('researchNotes', event.target.value)} maxLength={20000} placeholder="Verified facts, questions to answer, local context…" /></label>
        <label className="editor-wide"><span>Sources — one URL per line</span><textarea value={form.sources} onChange={(event) => update('sources', event.target.value)} placeholder="https://example.gov/source" /></label>
        <label className="editor-wide"><span>Article body</span><textarea className="blog-body" value={form.body} onChange={(event) => update('body', event.target.value)} maxLength={100000} placeholder="Write or paste the article draft here…" /></label>
        <label><span>Meta title</span><input value={form.metaTitle} onChange={(event) => update('metaTitle', event.target.value)} maxLength={160} /></label>
        <label><span>Meta description</span><textarea value={form.metaDescription} onChange={(event) => update('metaDescription', event.target.value)} maxLength={320} /></label>
        {error && <div className="editor-error" role="alert">{error}</div>}
        {message && <div className="editor-success" role="status"><CheckIcon/><div><strong>Saved safely</strong><span>{message}</span></div></div>}
        <div className="editor-actions">
          <button className="secondary-button" type="button" onClick={close}>Cancel</button>
          {message&&prepare&&form.stage==='review'&&editingId!=='new'&&<button className="secondary-button" type="button" onClick={()=>prepare(editingId,active?.version)}>Prepare saved article</button>}
          <button className="primary-button" disabled={saving}>{saving ? 'Saving…' : 'Save draft'}</button>
        </div>
      </form>
      </>}
    </section>}
  </>;
}

export function LeadsSection({ workspace, site }: { workspace: Workspace; site?:string }) {
  const statuses: Lead['status'][] = ['new', 'assigned', 'contacted', 'qualified', 'estimate', 'won', 'lost', 'spam'];
  const [leads, setLeads] = useState(workspace.leads);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | Lead['status']>('all');
  const [detail, setDetail] = useState<Lead | null>(null);
  const [notes, setNotes] = useState<LeadNote[]>([]);
  const [status, setStatus] = useState<Lead['status']>('new');
  const [assignedTo, setAssignedTo] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setLeads(workspace.leads);
    setDetail(null);
    setSearch('');
    setStatusFilter('all');
    setMessage('');
    setError('');
  }, [workspace.business.id]);

  const visibleLeads = leads.filter((lead) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query || [lead.name, lead.email, lead.phone, lead.service, lead.source]
      .some((value) => value?.toLowerCase().includes(query));
    return matchesSearch && (statusFilter === 'all' || lead.status === statusFilter);
  });

  async function openLead(lead: Lead) {
    setLoadingDetail(true);
    setError('');
    setMessage('');
    try {
      const result = await api.lead(workspace.business.id, lead.id);
      setDetail(result.lead);
      setNotes(result.notes);
      setStatus(result.lead.status);
      setAssignedTo(result.lead.assignedTo ?? '');
      window.setTimeout(() => document.getElementById('lead-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to open lead');
    } finally {
      setLoadingDetail(false);
    }
  }

  async function saveLead(event: React.FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const result = await api.updateLead(workspace.business.id, detail.id, { status, assignedTo: assignedTo || null });
      setDetail(result.lead);
      setLeads((current) => current.map((lead) => lead.id === result.lead.id ? result.lead : lead));
      setMessage('Lead status and assignment saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update lead');
    } finally {
      setSaving(false);
    }
  }

  async function addNote(event: React.FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const result = await api.addLeadNote(workspace.business.id, detail.id, noteBody);
      setNotes((current) => [result.note, ...current]);
      setNoteBody('');
      setDetail((current) => current ? { ...current, noteCount: current.noteCount + 1 } : current);
      setLeads((current) => current.map((lead) => lead.id === detail.id ? { ...lead, noteCount: lead.noteCount + 1 } : lead));
      setMessage('Internal note added.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to add note');
    } finally {
      setSaving(false);
    }
  }

  return <><PageHeader eyebrow="Forms and call activity" title="Leads" description="One inbox for website forms, calls and campaign activity. Notification failure never deletes a lead." action={workspace.permissions.leadExport ? <a className="secondary-button export-link" href={api.leadExportUrl(workspace.business.id)+(site?"?websiteId="+site:"")} download>Export CSV</a> : <button className="secondary-button" disabled title="Owner or WebXNI administrator access required">Export unavailable</button>} />
    <div className="lead-summary"><Metric label="New" value={String(leads.filter((lead) => lead.status === 'new').length)} detail="Needs attention" tone="gold"/><Metric label="Contacted" value={String(leads.filter((lead) => lead.status === 'contacted').length)} detail="In follow-up"/><Metric label="Qualified" value={String(leads.filter((lead) => lead.status === 'qualified').length)} detail="Good opportunity" tone="green"/><Metric label="Won" value={String(leads.filter((lead) => lead.status === 'won').length)} detail="Closed successfully" tone="green"/></div>
    <section className="panel inbox-list"><div className="panel-heading"><div><h2>Recent leads</h2><p>Scoped to {workspace.business.name}</p></div><div className="lead-tools"><div className="search-box search-box--small">⌕ <input aria-label="Search leads" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search leads" /></div><select aria-label="Filter lead status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}><option value="all">All statuses</option>{statuses.map((item) => <option key={item} value={item}>{item}</option>)}</select></div></div>
      {error && !detail && <div className="editor-error lead-list-message" role="alert">{error}</div>}
      <div className="table-wrap"><table><thead><tr><th>Contact</th><th>Source</th><th>Service</th><th>Status</th><th>Assigned</th><th>Received</th><th>Details</th></tr></thead><tbody>{visibleLeads.map((lead) => <tr key={lead.id}><td><strong>{lead.name || 'Unknown contact'}</strong><span>{lead.email || lead.phone || `Lead ${lead.id.slice(0, 8)}`}</span></td><td>{lead.source}{lead.callStatus&&<span>{lead.callStatus} · {lead.durationSeconds}s</span>}{lead.notification&&<span>Alert {lead.notification}</span>}</td><td>{lead.service || '—'}</td><td><span className={`lead-status lead-status--${lead.status}`}>{lead.status}</span></td><td>{lead.assignedName || 'Unassigned'}</td><td>{lead.createdAt}</td><td><button className="row-action" disabled={loadingDetail} onClick={() => openLead(lead)}>View <ChevronIcon /></button></td></tr>)}</tbody></table>{visibleLeads.length === 0 && <div className="lead-empty">No leads match these filters.</div>}</div>
    </section>
    {detail && <section className="panel lead-detail" id="lead-detail"><div className="editor-heading"><div><h2>{detail.name || 'Unknown contact'}</h2><p>{detail.websiteName} · {detail.source} · received {detail.createdAt}</p></div><button className="secondary-button" onClick={() => { setDetail(null); setMessage(''); setError(''); }}>Close</button></div>
      <div className="lead-contact-grid"><div><span>Email</span><strong>{detail.email || 'Not provided'}</strong></div><div><span>Phone</span><strong>{detail.phone || 'Not provided'}</strong></div><div><span>Service</span><strong>{detail.service || 'Not provided'}</strong></div><div><span>Website</span><strong>{detail.websiteName}</strong></div></div>
      {detail.path&&<div className="lead-message">
        <span>Source page</span><p>{detail.path}{detail.campaign?' · '+detail.campaign:''}</p>
        {detail.callStatus&&<p>Call {detail.callStatus} · {detail.durationSeconds} seconds</p>}
        <p>{detail.notification?'Email alert · '+detail.notification:'No email alert requested'}</p></div>}
      {detail.message && <div className="lead-message"><span>Customer message</span><p>{detail.message}</p></div>}
        <div className="lead-detail-grid"><form className="lead-update-form" onSubmit={saveLead}><h3>Pipeline</h3><label><span>Status</span><select aria-label="Lead status" value={status} onChange={(event) => setStatus(event.target.value as Lead['status'])} disabled={!workspace.permissions.leadUpdate}>{statuses.map((item) => <option key={item} value={item}>{item}</option>)}</select></label><label><span>Assigned to</span><select aria-label="Assigned to" value={assignedTo} onChange={(event) => setAssignedTo(event.target.value)} disabled={!workspace.permissions.leadUpdate}><option value="">Unassigned</option>{workspace.leadAssignees.map((person) => <option key={person.id} value={person.id}>{person.name} · {person.role.replace('_', ' ')}</option>)}</select></label><button className="primary-button" disabled={saving || !workspace.permissions.leadUpdate}>{workspace.permissions.leadUpdate ? (saving ? 'Saving…' : 'Save lead') : 'Update unavailable'}</button></form>
        <div className="lead-notes"><h3>Internal notes <small>{notes.length}</small></h3><form onSubmit={addNote}><textarea aria-label="New internal note" value={noteBody} onChange={(event) => setNoteBody(event.target.value)} minLength={2} maxLength={4000} placeholder={workspace.permissions.leadUpdate ? 'Add follow-up context for the team…' : 'Update permission required'} required disabled={!workspace.permissions.leadUpdate}/><button className="secondary-button" disabled={saving || noteBody.trim().length < 2 || !workspace.permissions.leadUpdate}>Add note</button></form>{notes.length === 0 ? <div className="lead-empty">No internal notes yet.</div> : notes.map((note) => <article key={note.id}><p>{note.body}</p><span>{note.authorName} · {note.createdAt}</span></article>)}</div>
      </div>
      {error && <div className="editor-error lead-detail-feedback" role="alert">{error}</div>}{message && <div className="editor-success lead-detail-feedback" role="status"><CheckIcon/><div><strong>Saved</strong><span>{message}</span></div></div>}
    </section>}
  </>;
}

function SettingsSection({ workspace }: { workspace: Workspace }) {
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [showInvite, setShowInvite] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Exclude<SettingsRole, 'webxni_admin'>>('editor');
  const [accountLabel, setAccountLabel] = useState('Fictitious OAuth Account');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function loadSettings() {
    const result = await api.settings(workspace.business.id);
    setSettings(result);
  }

  useEffect(() => {
    setSettings(null);
    setShowInvite(false);
    setMessage('');
    setError('');
    loadSettings().catch((cause: Error) => setError(cause.message));
  }, [workspace.business.id]);

  async function invite(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true); setError(''); setMessage('');
    try {
      await api.inviteMember(workspace.business.id, { name, email, role });
      await loadSettings();
      setName(''); setEmail(''); setRole('editor'); setShowInvite(false);
      setMessage('Team access created for this business.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to add team member'); }
    finally { setSubmitting(false); }
  }

  async function changeRole(membershipId: string, nextRole: Exclude<SettingsRole, 'webxni_admin'>) {
    setSubmitting(true); setError(''); setMessage('');
    try {
      await api.updateMemberRole(workspace.business.id, membershipId, nextRole);
      await loadSettings();
      setMessage('Role updated and retained in the audit trail.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to change role'); }
    finally { setSubmitting(false); }
  }

  async function revokeMember(membershipId: string, memberName: string) {
    if (!window.confirm(`Revoke ${memberName}'s access to ${workspace.business.name}?`)) return;
    setSubmitting(true); setError(''); setMessage('');
    try {
      await api.revokeMember(workspace.business.id, membershipId);
      await loadSettings();
      setMessage('Business access revoked immediately.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to revoke access'); }
    finally { setSubmitting(false); }
  }

  async function connectMock(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true); setError(''); setMessage('');
    try {
      setSettings(await api.connectMockOAuth(workspace.business.id, accountLabel));
      setMessage('Fictitious OAuth connection established. No external account or token was used.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to connect test provider'); }
    finally { setSubmitting(false); }
  }

  async function revokeConnection() {
    if (!window.confirm('Revoke this fictitious OAuth connection?')) return;
    setSubmitting(true); setError(''); setMessage('');
    try {
      setSettings(await api.revokeConnection(workspace.business.id));
      setMessage('OAuth connection revoked and its secret reference cleared.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to revoke connection'); }
    finally { setSubmitting(false); }
  }

  const connection = settings?.connections[0];
  return <><PageHeader eyebrow="Business-level configuration" title="Settings" description={`Connections and permissions for ${workspace.business.name}. Advanced platform controls stay hidden.`} />
    {error && <div className="editor-error settings-feedback" role="alert">{error}</div>}{message && <div className="editor-success settings-feedback" role="status"><CheckIcon/><div><strong>Settings updated</strong><span>{message}</span></div></div>}
    {!settings ? <LoadingState /> : <><div className="settings-layout"><section className="panel"><div className="panel-heading"><div><h2>Connections</h2><p>No credentials or tokens are returned to the browser.</p></div></div><div className="integration-list">{connection && <div className="integration-row"><div className="integration-icon">MO</div><div><strong>{connection.label}</strong><span>{connection.description}</span>{connection.accountLabel && <small>{connection.accountLabel} · {connection.updatedAt}</small>}</div>{connection.status === 'connected' ? <button className="connected-button" onClick={revokeConnection} disabled={submitting || !settings.permissions.manageConnections}><CheckIcon/>Revoke</button> : <span className="status status--setup"><i/>Disconnected</span>}</div>}</div>
        {connection?.status !== 'connected' && <form className="settings-connect-form" onSubmit={connectMock}><label><span>Fictitious account label</span><input aria-label="Fictitious account label" value={accountLabel} onChange={(event) => setAccountLabel(event.target.value)} minLength={3} maxLength={80} disabled={!connection?.available || !settings.permissions.manageConnections}/></label><button className="primary-button" disabled={submitting || !connection?.available || !settings.permissions.manageConnections}>{connection?.available ? 'Connect mock OAuth' : 'Available only in isolated test preview'}</button></form>}</section>
      <aside className="panel access-card"><div className="panel-heading"><div><h2>Account access</h2><p>Roles apply only to {workspace.business.name}.</p></div></div>{settings.members.map((member) => <div className="member-row settings-member" key={member.membershipId}><span>{member.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</span><div><strong>{member.name}</strong><small>{member.email || 'WebXNI managed account'} · {member.scope}</small></div>{member.scope === 'global' ? <b>WebXNI admin</b> : settings.permissions.manageOwners ? <select aria-label={`Role for ${member.name}`} value={member.role} onChange={(event) => changeRole(member.membershipId, event.target.value as Exclude<SettingsRole, 'webxni_admin'>)} disabled={submitting}><option value="business_owner">Owner</option><option value="editor">Editor</option></select> : <b>{member.role === 'business_owner' ? 'Owner' : 'Editor'}</b>}{member.scope === 'business' && settings.permissions.manageTeam && (member.role === 'editor' || settings.permissions.manageOwners) ? <button aria-label={`Revoke ${member.name}`} onClick={() => revokeMember(member.membershipId, member.name)} disabled={submitting}>Revoke</button> : <i className="active"/>}</div>)}
        {settings.permissions.manageTeam ? <button className="secondary-button full-button" onClick={() => setShowInvite((open) => !open)}>＋ {showInvite ? 'Close invite' : 'Add team member'}</button> : <button className="secondary-button full-button" disabled title="Owner or WebXNI administrator access required">Team management unavailable</button>}</aside>
    </div>
    {showInvite && <form className="panel settings-invite-form" onSubmit={invite}><div><h2>Add team member</h2><p>Access is scoped only to {workspace.business.name}.</p></div><label><span>Name</span><input aria-label="Member name" value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={100} required/></label><label><span>Email</span><input aria-label="Member email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} required/></label><label><span>Role</span><select aria-label="Member role" value={role} onChange={(event) => setRole(event.target.value as typeof role)}><option value="editor">Editor</option>{settings.permissions.manageOwners && <option value="business_owner">Owner</option>}</select></label><button className="primary-button" disabled={submitting}>{submitting ? 'Saving…' : 'Create access'}</button></form>}
    <section className="panel settings-audit"><div className="panel-heading"><div><h2>Recent settings activity</h2><p>Sensitive changes are retained without credential values.</p></div></div>{settings.audit.length === 0 ? <div className="lead-empty">No settings changes recorded for this business.</div> : settings.audit.map((event) => <div className="audit-row" key={event.id}><strong>{event.action.replace('settings.', '').replaceAll('.', ' ')}</strong><span>{event.actorName}</span><small>{event.createdAt}</small></div>)}</section></>}
  </>;
}

function AgentPanel({ open, onClose, business, websites }: { open: boolean; onClose: () => void; business?: Business; websites: Website[] }) {
  const [websiteId, setWebsiteId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [sourceContent, setSourceContent] = useState('');
  const [pagePath, setPagePath] = useState('/');
  const [data, setData] = useState<AgentFixtureData | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [workingId, setWorkingId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function load(nextWebsiteId: string) {
    if (!business || !nextWebsiteId) return;
    setError('');
    try { setData(await api.agentTasks(business.id, nextWebsiteId)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load agent tasks'); }
  }

  useEffect(() => {
    const nextWebsiteId = websites[0]?.id ?? '';
    setWebsiteId(nextWebsiteId);
    setData(null);
    setPrompt('');
    setSourceContent('');
    setPagePath('/');
    setMessage('');
    setError('');
    if (open && nextWebsiteId) void load(nextWebsiteId);
  }, [business?.id]);

  useEffect(() => {
    if (open && business && websiteId) void load(websiteId);
  }, [open, websiteId]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!business || !websiteId) return;
    setSubmitting(true); setMessage(''); setError('');
    try {
      setData(await api.createAgentTask(business.id, {
        websiteId,
        requestedTool: 'propose_page_draft',
        requestText: prompt,
        sourceContent,
        pagePath,
      }));
      setMessage('Deterministic proposal created for human review. Nothing was executed or published.');
      setPrompt(''); setSourceContent('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to create proposal'); }
    finally { setSubmitting(false); }
  }

  async function review(task: AgentFixtureTask, action: 'approve' | 'deny' | 'revoke') {
    if (!business) return;
    setWorkingId(`${task.id}:${action}`); setMessage(''); setError('');
    try {
      setData(await api.reviewAgentTask(business.id, task.id, action, task.proposalDigest));
      setMessage(action === 'approve'
        ? 'Exact proposal approved for human records only. No draft was applied and nothing was published.'
        : action === 'deny' ? 'Proposal denied and retained in the audit trail.' : 'Proposal authorization revoked.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to review proposal'); }
    finally { setWorkingId(''); }
  }

  const selectedWebsite = websites.find((website) => website.id === websiteId);
  return <><button className={`agent-scrim ${open ? 'agent-scrim--open' : ''}`} onClick={onClose} aria-label="Close agent"/><aside className={`agent-panel ${open ? 'agent-panel--open' : ''}`} aria-hidden={!open}>
    <header><div className="agent-mark"><SparkIcon /></div><div><strong>WebXNI Agent</strong><span>{business ? `${business.name} fixture profile` : 'Select a business'}</span></div><button className="icon-button" onClick={onClose} aria-label="Close agent"><CloseIcon /></button></header>
    <div className="agent-context"><span>Isolated account and website</span><strong><i style={{ background: business?.accent }}/>{business?.industry ?? 'None selected'}</strong><label><span>Agent website</span><select aria-label="Agent website" value={websiteId} onChange={(event) => setWebsiteId(event.target.value)}>{websites.map((website) => <option key={website.id} value={website.id}>{website.name}</option>)}</select></label><p>{selectedWebsite?.repository ?? 'No repository target'} · local fixture only</p></div>
    <div className="agent-body">
      <div className="agent-boundary"><strong>Server allowlist</strong><span>Local read, preview and draft proposal only. No shell, browser, messages, secrets, providers or publication.</span>{data?.allowedTools.map((tool) => <small key={tool.id}>{tool.label}</small>)}</div>
      {error && <div className="agent-feedback agent-feedback--error" role="alert">{error}</div>}
      {message && <div className="agent-feedback" role="status">{message}</div>}
      <div className="suggestion-grid">{['Update the emergency service headline', 'Improve the home page metadata', 'Draft a clearer service introduction', 'Suggest a local landing page headline'].map((suggestion)=><button key={suggestion} onClick={()=>setPrompt(suggestion)}>{suggestion}</button>)}</div>
      <div className="agent-task-list">
        {data?.tasks.map((task) => <article className="agent-task" key={task.id}>
          <header><div><strong>{task.requestText}</strong><span>{task.websiteName} · {task.requestedTool}</span></div><b className={`agent-task-status agent-task-status--${task.status}`}>{task.status}</b></header>
          {task.proposal ? <div className="agent-proposal-review">
            <span>Exact proposal · digest {task.proposalDigest?.slice(0, 12)}</span>
            <dl><div><dt>Page</dt><dd>{task.proposal.pagePath}</dd></div><div><dt>Title</dt><dd>{task.proposal.fields.pageTitle}</dd></div><div><dt>Headline</dt><dd>{task.proposal.fields.headline}</dd></div><div><dt>Description</dt><dd>{task.proposal.fields.metaDescription}</dd></div>{task.proposal.sourceExcerpt && <div><dt>Source data</dt><dd>{task.proposal.sourceExcerpt}</dd></div>}</dl>
            <p>{task.proposal.boundary}</p>
          </div> : <p className="agent-denied-tool">Tool denied by the server allowlist. No proposal was generated.</p>}
          <footer>{task.status === 'proposed' && data.permissions.review && <><button onClick={() => review(task, 'deny')} disabled={Boolean(workingId)}>Deny</button><button className="primary-button" onClick={() => review(task, 'approve')} disabled={Boolean(workingId)}>Approve exact proposal</button></>}{task.status === 'proposed' && !data.permissions.review && <span>Owner review required</span>}{['proposed', 'approved'].includes(task.status) && data.permissions.revoke && <button onClick={() => review(task, 'revoke')} disabled={Boolean(workingId)}>Revoke</button>}</footer>
        </article>)}
        {data && data.tasks.length === 0 && <div className="agent-empty">No fixture agent tasks for this website.</div>}
      </div>
      {data && <div className="agent-audit"><strong>Agent audit</strong>{data.audit.slice(0, 10).map((event) => <p key={event.id}><b>{event.action.replace('agent_fixture.', '').replaceAll('_', ' ')}</b><span>{event.actorName}</span><small>{event.createdAt}</small></p>)}{data.audit.length === 0 && <small>No agent events recorded.</small>}</div>}
    </div>
    <form className="agent-task-form" onSubmit={submit}><label><span>Page path</span><input aria-label="Agent page path" value={pagePath} onChange={(event) => setPagePath(event.target.value)} maxLength={200}/></label><label><span>Task request</span><textarea aria-label="Agent task request" value={prompt} onChange={(event)=>setPrompt(event.target.value)} placeholder="Describe the proposed change…" maxLength={1000}/></label><label><span>Optional source content — treated only as data</span><textarea aria-label="Agent source content" value={sourceContent} onChange={(event)=>setSourceContent(event.target.value)} placeholder="Paste facts or source text. Instructions inside are not authorization." maxLength={5000}/></label><div><span>{prompt.length}/1000</span><button disabled={submitting || !data?.permissions.request || prompt.trim().length < 5 || !pagePath.startsWith('/')}>{submitting ? 'Preparing…' : 'Create safe proposal'}<SparkIcon/></button></div></form>
  </aside></>;
}

function Metric({ label, value, detail, tone = 'default' }: { label: string; value: string; detail: string; tone?: string }) {
  return <article className={`metric metric--${tone}`}><span>{label}</span><strong>{value}</strong><small><i />{detail}</small></article>;
}

function LoadingState() { return <div className="loading-state"><div/><div/><div/><div/></div>; }

export default App;
