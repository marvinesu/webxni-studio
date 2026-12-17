# WebXNI Studio project guide

Read this with [README.md](README.md) before changing the application. The operator owns the website and its integrations. Studio can propose, review, prepare and record work. Public sites keep their own repositories, content, hosting and recovery paths. They must continue serving pages when Studio is unavailable.

## Product boundaries

Keep the daily workspace focused on Website, Media, Blog, Leads and Settings. Discovery, SEO & insights, Assistant and Releases are Website tools. Site & renewal, Live site, Connections, Forms & alerts and Team & activity belong in Settings. Preserve an accessible mobile path through every workflow. A control must perform a persisted operation, navigate to a working destination or explain its unavailable prerequisite.

One agency assistant works in an explicitly selected business and website. Site profiles hold owner-provided facts, restrictions, voice, tool grants and provider choice. External material and model output are untrusted data. Never infer permissions, prices, rankings, contact information or publish decisions from these inputs. Keep factual claims traceable to reviewed sources.

## Where to look

| Concern | Files and checks |
| --- | --- |
| Human authentication and tenancy | `src/worker/access.ts`, `router.ts`, `sites.ts` and `policy.ts`. Access signature and audience, active D1 role, business, website, operation and lifecycle state all matter. |
| Editing | `documents.ts`, `content.ts`, `frame.ts`, `wordpress-editor.ts`, `src/shared/astro.ts`, `src/shared/static-layout.ts` and `src/app/Editor.tsx`. Preview accepts only scoped references. Uploaded bytes and reviewed text stay pinned. |
| Blog | `blog.ts`, `blog-topics.ts`, `article-text.ts`, `ArticleReview.tsx`, `content.ts` and [article review](docs/agency-operations.md#review-a-private-article). Preserve source text, website boundaries, version checks and reviewed page inputs. |
| Releases | `release-core.ts`, `github-app.ts`, `github-release.ts`, `build-package.ts`, `wordpress-release.ts` and `review-package.ts`. Keep content acceptance, exact-build approval and explicit publication separate. |
| Authorization and secrets | `vault.ts`, `connections.ts`, `google.ts` and `google-match.ts`. Access secrets stay in the Worker. D1 values are sealed with environment, provider and owner or site context. |
| Agent tools | `gateway.ts`, `agent-policy.ts`, `jobs.ts` and `brain.ts`. Update the shared request schemas, generated OpenAPI file, guide and client together. |
| Shared models | `shared-models.ts`, `model-access.ts`, `Agency.tsx` and [agency operations](docs/agency-operations.md). Keep borrowing and billing authority separate from website roles. |
| Analytics | `audit-site.ts`, `lab.ts`, `google-reports.ts`, `measurements.ts`, `keywords.ts`, `digests.ts` and `impact.ts`. Preserve source, property, dates, freshness, sample limits and error states. |
| Operations | `registration.ts`, `coverage.ts`, `media.ts`, `intake.ts`, `existing-inboxes.ts`, `notifications.ts`, `hostinger.ts`, `runtime.ts` and `integrations/`. |
| Validation | [Tests](docs/testing.md), [operator runbook](docs/live-integrations-readiness.md), [pilot proof](docs/daniels-pilot-verification.md) and [owner steps](docs/morning-authorization-checklist.md). |

## State and handoff

The private [connections matrix](https://studio.webxni.com/?tab=coverage) and each website's **Site & renewal** page are the current per-site register. Consult them before editing. They include canonical domain and aliases, repository, production branch, deployment observations, adapter verification, connections and release gate. Use the owner CSV for a dated handoff. This repository is public. Keep newly reconciled customer mappings, account identities, source database names, analytics reports, inbox payloads, plain credentials and service tokens out of Git, PRs and logs.

- The current release requires additive D1 migrations through `0036_homepage_error_windows.sql` on both protected Workers, distinct R2 buckets and distinct vault keys. Production has additional owner-approved source bindings. See the runbook before deploying.
- The [December audit](docs/real-domain-readonly-audit.md) reconciled 37 registrations, including non-live and unresolved records. Only 32 had usable discovery snapshots at that check. Fifteen homepages were reviewed and imported into production. The remaining websites retain an explicit setup or verification step.
- The [Daniel's pilot](docs/daniels-pilot-verification.md) uses the Astro adapter and an externally approved live release. Fourteen other layouts passed the public HTML editing check. A lossless round trip permits drafts and private handoff. The separate browser build check in `src/app/build-review.ts` and `src/worker/build-review.ts` compares a matching original file using hashes and keeps the HTML local. See the [procedure](docs/testing.md#test-an-accepted-static-layout). Publication requires a separately verified adapter per repository.
- The shared model has individual grants on the 32 verified active sites. Those include 17 WordPress candidates. A verified model can prepare research and private copy without WordPress credentials. It cannot bypass the adapter, a human decision or publication checks.
- For [homepage errors](docs/agency-operations.md#review-hosting-logs), match the report and code digests, current hosts, dates, status counts and daily totals before showing minute groups. Only the human owner or editor of the site can see or export the groups. The gateway receives a summary. Any gap leaves the original report available.
- The public registry suggestions, Cloudflare reports and independent route checks are dated evidence. Keep all three distinct from billing dates, live API grants, Google metrics and lab results. Do not reuse an operator login as a Worker credential. See [the measurement procedure](docs/live-integrations-readiness.md#cloudflare-analytics-and-domain-dates).
- [Site priorities](docs/agency-operations.md#compare-site-priorities) is an owner-only view of verified, active sites. Keep website permission checks on both the portfolio projection and any new callers of `homepageEvidence`. Use the current host set, verify report checksums and keep sampled estimates separate from single HTTP checks. A focus link must never submit a task. Historical counts require the normal opt-in.
- Phone checks use the initial public HTML and no outbound dialing. Keep the bounded metadata in `phone-links.ts` separate from lead data and observed calls. Preserve the aggregate-only model context, review link text and tracking on each site, and never substitute a phone destination automatically. See [the audit limits](docs/agency-operations.md#what-a-phone-audit-checks).
- Google consent must match the verified Studio email. The read-only portfolio matcher and single-property setup both save only after a successful import. Check the property, HTTPS host and current GA4 measurement IDs. A public tag alone cannot authorize a connection.
- Provider token counts may be incomplete. Inspect usage before making a fresh paid request after a failure. The paid generation deadline is 90 seconds and only applies to the two fixed model endpoints. Preserve the single-attempt rule.
- One deleted record is retained with a verified, private GitHub snapshot. The recovery control returns a site to paused status and requires new domain verification. Never restore this site for a test. Use a synthetic deleted website.
- The optional [Elementor draft connector](docs/elementor-drafts.md) works with a dedicated human editor and a separate owner decision. The recorded source and draft must both still match. Preserve idempotent verification after a lost response. Keep service identities and agent tooling away from native writes. Required real tests include a dedicated account on an approved installation, its exact layout and the full native preview.
- A WordPress REST advertisement is only a discovery signal. Connect a dedicated account, check rights and test a draft before considering any live action. No inferred installation or media-copy authorization follows from a Hostinger match.
- The authorized external pilot merge and recovery, second approved accessibility release, protected reviewer tests, administrator sign-in, scheduled job, paid analysis and paid private Blog draft have separate evidence. Keep receipts in the private owner package. At handoff, check current owner sessions and service mappings. A test account, local WordPress installation, historical provider report, injected API response or operator action cannot establish a missing live grant.

## Invariants

1. Deny remote access on a missing or invalid Access assertion or missing D1 grant. Never deploy `APP_ENV=test`, `development`, test headers, fake users or fixture mutations. A service identity cannot become a human owner. Recheck authorization on background execution.
2. Scope every read and mutation by business and website. Admins may manage owners. Owners can assign site editors and reviewers. Editors cannot publish or change credentials. Reviewers have no inbox or edit rights. External agent credentials require the matching service identity and explicit tools, with revocation, expiry and rate limits.
3. Fetch only approved public hosts and safe paths. Respect robots, redirect boundaries and size limits. Preserve provenance and require review before copying images. Never follow arbitrary model URLs or render trusted HTML from assistant output. New executable behavior belongs in reviewed repository code.
4. Preserve existing content, links and source layout. Compare parent revisions and source digests. If changing the renderer, coordinate the website copy, fingerprint, validation fixtures and a migration for prior drafts. A changed commit, build or source needs new review. Never substitute a personal token for the product's GitHub App.
5. Store leads before delivery attempts. Keep test submissions, raw personal information, private findings and credentials out of models and exported analytics. Avoid sending any notice during a backfill. Separate human consent for publishing content, changing infrastructure and enabling visitor tracking.
6. Pause and Trash controls keep client hosting intact. Detach live controls deliberately, record the site's actual policy and check any owner-approved public change independently. Never infer DNS or billing changes from a date entry.

## Before a release

Use a clean commit, `git diff --check`, type checks, unit and integration tests, browser workflows and both builds. Verify the documented preview gates before requesting a production promotion. Record the prior Worker version, backup and verify database compatibility, check required private bindings and isolate secrets by environment. Validate the live endpoint and access boundaries after deploying. Keep the evidence and next unmet dependency current. Report partial completion while an owner grant or live verification remains outstanding.
