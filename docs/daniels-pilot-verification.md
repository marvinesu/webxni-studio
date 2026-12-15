# Daniel's pilot verification

Checked: December 12, 2026 (Nicaragua time)

This verification used Daniel's Lock & Key as the real account context and fictitious local records for every mutation. It did not deploy code, publish content, create a production lead, change DNS, modify credentials or permissions, contact a provider, or send a third-party message.

## Live preview, read only

Canonical Studio preview:

```text
https://webxni-studio-preview.emarketwizdigit.workers.dev
```

Observed against the deployed Worker:

| Check | Result | Evidence boundary |
|---|---|---|
| Business list | Daniel's, Cali View and Gabis visible | Live preview API and rendered UI |
| Daniel's website workspace | `danielslockkey.com` → `marvinesu/daniellock-key` → `astro-structured` | Live preview UI/API |
| Website editor | Opens; saved revision storage had been validated previously | This pass was read only |
| Media, Blog, Leads, Settings | Routes and panels load | Live preview UI/API |
| Search Console / GA4 | Both honestly report `disconnected`; no metrics or property mapping | Live preview API |
| GitHub publication | `403`; fixture adapter is test-only | Live preview API, expected fail-closed state |
| Account agent | `403`; deterministic fixture agent is test-only | Live preview API, expected fail-closed state |

The former `foundation-webxni-studio-preview.emarketwizdigit.workers.dev` hostname is stale and is not a validation target.

## Repeatable isolated checks

The local `APP_ENV=test` flow now bootstraps only fictitious D1 rows. Test identities use `example.test`, the media object is synthetic, and no external provider call is available.

Passed checks:

- Settings: role persistence, owner/editor limits, immediate revocation, cross-business denial, credential-free mock connection and cleanup.
- Reporting: 7/28/90-day filters, connected/empty/stale/revoked/error fixture states, editor read-only limits, business isolation and no returned secrets.
- GitHub-style publication: repository-targeted diff, exact approval, stale approval denial, controlled failure, persisted fixture publication, rollback and audit; `remoteOperations=false`.
- Agent: server allowlist, prompt-injection text treated as data, exact review digest, stale/unapproved/approved execution denial, owner/editor boundaries, revocation, audit and `externalCalls=false`.
- Blog: research-to-draft persistence and Daniel's/Cali View isolation.
- Leads: fictitious lead update, assignment, note, protected CSV and Daniel's/Cali View isolation.
- Media: SVG rejection, required image alt text, protected image response, Daniel's/Cali View isolation and archive removal from delivery.

The test fixtures are idempotent and unique per run where user-created rows are involved. The settings test revokes its temporary memberships; the media test archives its synthetic asset. Other fixture histories remain only in the local isolated test database so persistence, audit and rollback can be asserted.

## Daniel's public-site sample

Public observations, separate from private Google reports:

- Home, `/car-lockout/`, `/locations/hollywood/` and `/locations/pasadena/` returned HTTP 200 with distinct title, H1 and self-declared canonical values.
- `robots.txt` returned HTTP 200, allows crawling and references `sitemap-index.xml`.
- `sitemap-index.xml` returned HTTP 200 and its child sitemap contained 58 URLs.
- The home HTML contained JSON-LD.
- The sampled home response exposed `referrer-policy` and `x-content-type-options`; CSP, HSTS, frame and permissions-policy headers were not observed in the sampled response.
- The sitemap includes many location pages. Their usefulness and distinct local evidence require a separate content review; this check does not label them doorway pages or infer indexing/ranking.

No Search Console clicks, impressions, Google-selected canonicals, GA4 sessions, leads, rankings or penalties can be inferred from these public checks. Official references checked successfully:

- [Google Search Essentials](https://developers.google.com/search/docs/essentials)
- [Technical requirements](https://developers.google.com/search/docs/essentials/technical)
- [AI features and website guidance](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)
- [LocalBusiness structured data](https://developers.google.com/search/docs/appearance/structured-data/local-business)

## GitHub → Cloudflare inventory boundary

The existing platform plan records these mappings. Daniel's and the two Cali View manifests are represented in Studio; the rest remain onboarding inventory until their source, branch, bindings and installation permissions are verified.

| Website | Repository recorded in plan | Cloudflare application recorded in plan | Current Studio status |
|---|---|---|---|
| Daniel's Lock & Key | `marvinesu/daniellock-key` | `daniels-lock-key-preview` | Pilot mapped |
| Cali View Builders | `caliviewbuilders/website` | `caliview-builders` | Mapped |
| Cali View Landscape | `caliviewbuilders/caliview-landscape` | `caliview-landscape-production` | Mapped |
| CV Roofing | `caliviewbuilders/cv-roofing-waterproofing` | `cv-roofing-waterproofing-production` | Mapped |
| Gabis Locksmith | `marvinesu/gabis-locksmith-services` | `gabis-locksmith-services` | Mapped; attention |
| Unlock'd Pros | `marvinesu/unlockedpros` | `unlocked-pros-preview` | GitHub authorization pending |
| 724 Locksmith | `marvinesu/724locksmith` | `724-locksmith-services` | GitHub authorization pending |
| 24/7 Lockout Pasadena | `marvinesu/247lockoutpasadena` | `247-lockout-pasadena-preview` | GitHub authorization pending |
| WebXNI | `marvinesu/webxni` | `webxni-lead-studio-preview` | GitHub authorization pending |
| VMG Painting | `marvinesu/VMG-Painting-Remodeling` | Hostinger/Node adapter | Adapter pending |
| Marvin Solis legacy | `marvinesu/marvinsolis` | Dedicated Worker/D1 path | Adapter pending |
| Royal Chimney | Source repository not yet verified | `royal-chimney-github` | Source verification pending; duplicate no-Git project unresolved |

This table is an inventory record, not a fresh authorization claim. No GitHub App or Cloudflare configuration was changed during this pass.

## Authorizations still required

### GitHub App

Before real publishing can be enabled, WebXNI must implement the GitHub App callback/webhook, encrypted private-key storage and installation-token exchange. Marvin must then authorize the App for the selected repositories and confirm each production branch. Minimum intended permissions are repository metadata read, contents read/write, pull requests read/write and checks/status read; webhook signatures, base-SHA checks and human approval remain mandatory.

### Google Search Console and GA4

Before real insights can be shown, WebXNI must implement the Google OAuth callback, encrypted refresh-token storage, property discovery/mapping and refresh jobs. Marvin must sign in with the Google account that can access the intended Search Console and GA4 properties, approve only `webmasters.readonly` and `analytics.readonly`, and explicitly map each property to one Studio website. Search Console and GA4 metrics stay separate.

### Agent provider/model

Before model-backed recommendations can run, Marvin must choose the provider, model, monthly budget and account-level API credential. The credential must be stored as a Cloudflare secret or encrypted server-side reference, never returned to the browser. The first provider milestone remains read/alert/proposal-only: no shell, browser control, messages, secrets, GitHub writes or publication tools.

## Pass condition for the next milestone

Connect one provider at a time in preview, verify Daniel's property/repository mapping, demonstrate read-only sync or a draft-only pull request with a fictitious change, test revocation and rollback, and only then consider production promotion.
