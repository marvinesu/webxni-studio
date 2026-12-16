# WebXNI Studio

WebXNI Studio is the independent management channel for WebXNI-built websites. It edits content through adapters, creates revisions and previews, and publishes approved changes through GitHub. Public websites keep serving their last successful Cloudflare deployment even when Studio is unavailable.

## MVP included

- Business selector with isolated account context.
- Website editor that stores structured, audited D1 revisions in draft state without touching the live site.
- Read-only onboarding discovery for registered public domains, including sitemap page inventory, sampled metadata, media references and content signals without claiming Google rankings.
- Reviewed same-domain image import into the tenant's R2 library, with HTTPS/redirect/type/size validation, required alt text and audit history.
- Persistent D1 onboarding with separate draft, owner approval and website registration states. Registration does not change DNS or deploy a Worker.
- Adapter-aware visual block editing for `astro-structured` sites plus structured search preview. Other adapters remain preview-only until an explicit mapping is reviewed.
- Test-only GitHub fixture workflow that turns an existing revision into a repository-targeted diff, requires exact-revision approval, records simulated publication status and can auditably restore the prior good fixture release.
- Tenant-scoped media library with validated uploads to R2, D1 metadata, protected previews and recoverable archive.
- Tenant-scoped blog workspace with persistent D1 ideas, research notes, source URLs, SEO briefs, article content and draft-stage transitions.
- Tenant-scoped lead inbox with contact detail, pipeline status, assignment, internal notes, protected CSV export and audit events.
- Tenant-scoped Settings for team access, owner/editor roles, immediate revocation, audited connection management and a test-only OAuth simulator that never handles real credentials.
- Website, Media, Blog, Leads and Settings areas.
- Test-only deterministic WebXNI Agent workflow with per-business/website tasks, a server allowlist, exact-proposal human review, revocation and a complete audit trail. It cannot execute or publish.
- Daniel's read-only integration contract and mock snapshot for a selected-repository GitHub App, minimum Search Console/GA4 scopes and a proposal-only monitoring agent. It contains no provider credentials and enables no live connection.
- Isolated preview-only GitHub installation-token and Google OAuth callback cores with injected fixture providers, one-time nonce/state, PKCE S256, exact allowlists/scopes and AES-GCM refresh-token storage. They expose no route and contact no provider until real owner authorization and persistent secret/state adapters exist.
- Initial Daniel's Lock & Key and Cali View Builders manifests.
- Cloudflare Worker API and Static Assets UI.
- Initial D1 schema for tenants, websites, revisions, media, blogs, leads, integrations, agent profiles and audit events.
- SEO keyword monitoring per business and website, with verified-source snapshots for rankings and Search Console metrics.
- Per-website Search Console and GA4 reporting model with explicit property mappings, separate metric definitions, freshness states and a test-only fixture UI. No real Google grant or credential is stored.
- Daily background optimizer plus on-demand audits for technical SEO, structured data and AI-agent visibility signals.
- Worker API tests covering health, tenant isolation, missing businesses and agent proposal mode.
- `CLAUDE.md` provides durable product, architecture, security and roadmap context for Claude and other coding agents.

## Local development

```sh
npm install
npm run dev
```

The Vite/Cloudflare development server starts at `http://localhost:3000`.

## Validation

```sh
npm run typecheck
npm test
npm run build
```

Deployed preview UI checks use the system Chromium browser and require an explicit preview URL:

```sh
WEBXNI_PREVIEW_URL=https://preview.example npm run test:e2e:blog
WEBXNI_PREVIEW_URL=https://preview.example npm run test:e2e:leads
WEBXNI_PREVIEW_URL=http://127.0.0.1:3000 npm run test:e2e:media
WEBXNI_PREVIEW_URL=http://127.0.0.1:3000 npm run test:e2e:settings
WEBXNI_PREVIEW_URL=http://127.0.0.1:3000 npm run test:e2e:reporting
WEBXNI_PREVIEW_URL=http://127.0.0.1:3000 npm run test:e2e:publication
WEBXNI_PREVIEW_URL=http://127.0.0.1:3000 npm run test:e2e:agent
WEBXNI_PREVIEW_URL=http://127.0.0.1:3000 npm run test:e2e:onboarding
```

## Cloudflare deployment status

The canonical preview is available at:

```text
https://webxni-studio-preview.emarketwizdigit.workers.dev
```

Cloudflare now has separate preview and production resources:

- D1: `webxni-studio-preview` and `webxni-studio-production`.
- R2: `webxni-studio-media-preview` and `webxni-studio-media-production`.
- Migrations `0001_initial.sql` through `0005_media_library.sql` are applied to both databases.
- `0006_lead_operations.sql` is applied to preview only while the Leads workflow is validated; production has not changed.
- Migrations `0007_reporting_integrations.sql` through `0009_agent_fixture_tasks.sql` are applied to preview only; production has not changed.
- Settings and disconnected provider-reporting reads are live in preview. The mock OAuth simulator, publication fixture mutations and deterministic fixture agent remain unavailable because preview runs with `APP_ENV=development`; no test identity or credential was deployed.
- Preview mode binds only the preview resources; production mode binds only the production resources.
- Production is deployed at `studio.webxni.com` behind Cloudflare Access.
- Cloudflare Access currently allows only the WebXNI administrator account and uses an eight-hour session.
- The Worker also fails closed in production when Access identity headers or a D1 membership are missing.

The canonical preview was promoted through commit `5b5753e` on December 12, 2026 and verified in Chromium against the deployed Worker. Website drafts and Blog drafts persisted in preview D1; Media, Leads and Settings loaded successfully; the synthetic audit records were removed immediately afterward. The former `foundation-webxni-studio-preview` hostname remains an older deployment and should not be used for current validation.

GitHub App credentials, real Search Console/GA4 grants and verified SERP connections still need to be authorized before remote publishing or external performance insights are enabled. The proposed Google scopes are read-only: `webmasters.readonly` and `analytics.readonly`. The currently connected GitHub account exposes the three Cali View repositories but not the `marvinesu` repositories; this connector is not a substitute for the product's own per-installation GitHub App.

The production optimizer runs daily at `12:17 UTC`. Recommendations are evidence-based and retain their audit history. Optional signals such as `llms.txt` and named AI-crawler policies are presented as opportunities, not guaranteed ranking factors.

Do not add placeholder production IDs or secrets to `wrangler.jsonc`.

## Current safety boundary

Website drafts, blog research/content, SEO monitoring, media uploads and preview lead operations use authenticated mutations with business scoping and audit events. Lead export is limited to owners and WebXNI administrators. Settings enforces server-side owner/admin boundaries; role changes, revocation and connections are audited without returning secret references. The impersonation header, OAuth simulator, reporting fixtures, GitHub fixture adapter and deterministic fixture agent are accepted only when `APP_ENV=test`. The publication fixture derives the repository from the scoped website, permits editors to prepare previews, restricts approval/publication/rollback to owners and administrators, rejects stale or unapproved revisions and preserves the current release after a controlled failure. The agent accepts only local read/preview/draft-proposal tools from a server allowlist, treats prompt/source content only as data, requires an exact proposal digest for review and denies execution even after approval. Blog stages deliberately stop at review. Real model calls, provider tools, GitHub writes and production publishing remain disabled.

Live form intake, notification delivery and retry logs remain unresolved Leads follow-ups. Search Console and GA4 now have a tenant-scoped local fixture adapter and UI, but real OAuth, property discovery, refresh jobs and verified Google data have not started.
