# Deployment and operations

This runbook describes the protected deployments as of 17 December 2026. The [live connections matrix](https://studio.webxni.com/?tab=coverage) is authoritative for individual sites. [Owner setup](morning-authorization-checklist.md) lists the actions that require third-party consent.

## Environments

| Resource | Preview | Production |
| --- | --- | --- |
| Origin | [Protected preview](https://webxni-studio-preview.emarketwizdigit.workers.dev/) | [Studio](https://studio.webxni.com/) |
| Worker | `webxni-studio-preview` | `webxni-studio` |
| APP_ENV | `preview` | `production` |
| D1 | `webxni-studio-preview` | `webxni-studio-production` |
| R2 | `webxni-studio-media-preview` | `webxni-studio-media-production` |
| Access | Separate audience, limited QA identities only when approved | Existing owner policy on the custom domain |
| External inbox bindings | None | Explicit verified set required |
| Public publication | Disabled | Subject to adapter, target, approval and owner gates |

Use the additive sequence `0001` through `0036`. For homepage incident review, follow the [hosting checks](agency-operations.md#review-hosting-logs). Check the last applied name on each database separately. See [agency operations](agency-operations.md) for new permissions, Clarity, public WordPress checks, history and restoration. Production was exported before promotion, restored to a separate SQLite database and checked for integrity and migration compatibility. Retain secure backups and Cloudflare recovery timestamps outside the repository. A Worker rollback does not roll back D1, R2 or third-party actions.

### Identity and encryption

Protect the entire origin with Cloudflare Access. Validate the signed assertion against the configured issuer, signing keys and the environment-specific `ACCESS_AUD`. Keep the existing owner rule. Never create a public bypass for the API. A browser also needs a matching active D1 membership. A new owner needs organization admin assignment. The service gateway separately requires an approved Access Service Auth identity and a website-bound key.

Store `ACCESS_AUD` and a distinct `VAULT_KEY` as Worker secrets for each environment. The vault key is 32 random bytes encoded as base64url. AES-GCM seals data with a random IV and associated environment, owner or site, and provider identifiers. Retain the right key for each backup. Blind key replacement breaks every grant in that environment. Plan an authenticated decrypt/re-encrypt migration and recovery test for a key rotation. Never copy production grants into preview.

### Release Studio

1. Review the changes, run [the test suite](testing.md), compare the exact commit with its CI result and record the current deployment ID. Verify the target mode and account. Back up D1 and verify restoration before any schema change. Assess compatibility with the preceding Worker.
2. Apply pending migrations to preview in numeric order. Use the pinned CLI and disable auto-provisioning. Validate the gate, app environment, data persistence and denial checks.
3. For production, obtain the corresponding owner authorization. Load `WEBXNI_INBOXES` from restricted deployment configuration in the same process environment as the production commands. It is an array of verified source objects with `id` and `name` fields. Never log it. The CLI preflight validates the complete set. A CI-only `npm run build` works without the private list. Never publish that offline output directly.
4. Apply the same approved migrations to production, then deploy. Existing secrets and the Access policy remain in place. Preserve the exact release SHA and Worker version.

```sh
npx --no-install cf d1 migrations apply 382feecf-e844-455d-9ce7-cc4aee85bf06 --mode preview
npm run deploy:preview
```

After successful preview checks, with the private environment loaded and production approval recorded, use the production commands.

```sh
npm run predeploy:production
npx --no-install cf d1 migrations apply 6cb8bc71-7578-4ed0-97bd-fb14c0202db8 --mode production
npm run deploy:production
```

5. Check anonymous redirect, authorized owner session, limited identity denials, current versions, cron triggers, distinct D1 and R2 resources, vault availability and all source bindings. Confirm the latest successful import timestamp per source and check counts without opening lead payloads. Check a known page preview after reload.
6. If the new Worker fails, halt further promotions. Restore the last compatible Worker version with its original bindings and secrets. Verify Access, read-only views and intake before retrying jobs. Restore data separately only after evaluating intervening writes and obtaining explicit approval. Never erase client data to undo code.

### Historical reports

Keep original provider summaries in the private history. A report cannot create a connection, change a stream, authorize a model, set an impact baseline or imply recent traffic. Search Console uses exact HTTPS prefixes, Clarity requires a matching connected project and GA4 file imports require the connected property. Each report has its own digest. A different digest for the same period and property requires review before replacing the original.

For the initial verified GA4 backfill an operator matched the numeric property in Google's report with an independent Google account notice pairing the same ID with the exact registered domain. These rows carry the `google-notice` label. A brand, page title, report schedule or similar hostname is insufficient. Keep uncertain reports outside the website until a verified stream resolves the match. Store the aggregates and page labels only. Exclude message bodies, sender headers, embedded tracking links and account details.

### Cloudflare Analytics and domain dates

Cloudflare GraphQL supplies site traffic. The optional browser measurements come from Web Analytics already in place. Studio never adds a beacon as a side effect of a measurement connection. Use a dedicated read-only token, scoped to the intended zone and account. Keep preview and production credentials separate. Read the [Cloudflare token instructions](https://developers.cloudflare.com/analytics/graphql-api/getting-started/authentication/api-token-auth/) and the [hostname-filtered query example](https://developers.cloudflare.com/analytics/graphql-api/tutorials/end-customer-analytics/).

- Verify the active zone through the REST API. The reporting scope contains the canonical hostname and an already confirmed www counterpart, if present. For a subdomain in a shared zone the query is still restricted to its own hostname. A change of zone, account, domain or alias set requires a new check. Studio keeps the token and internal identifiers encrypted per website.
- One refresh uses one or two zone lookups and three fixed GraphQL queries. The edge query includes requests directed to the site, status codes, bytes and Cloudflare visits. The browser query returns page loads and performance categories. The separate route query accepts at most 100 discovered public paths. It excludes account pages, query strings and undiscovered addresses. A denied browser dataset has its own status. No raw visitor events are stored.
- The 7 and 28 day reports end yesterday in UTC. An edge query for 90 days was outside the current account retention limit. Adaptive sampling means that separate totals and breakdowns can differ, particularly for low-volume pages. Do not equate edge visits with people or infer that a URL is currently broken from a historical 404. Run **Check URL** for an independent, dated public response. Requests obey robots and remain on the selected public path.
- A one-time operator capture has its own origin, date and digest. It grants no continuous access. Owners can authorize recurring refreshes in **Website → Assistant → Analytics refresh**. Enable a daily refresh of the desired length before starting a comparison. Impact tracking matches saved reports to the original hostname set and exact before or after dates, including the selected page when present. No matching sample means a blank. Deactivating a connection stops its sync schedules.
- Verify registration under **Settings → Site & renewal**. Studio reads the matching expiration event from the authoritative .com or .org [RDAP registry](https://data.iana.org/rdap/dns.json). The lookup is restricted to an authorized root or a subdomain whose parent belongs to the same business. Store only the domain, date, source and retrieval time. A public expiration date can diverge from an invoice, renewal deadline or grace period. Confirm it with the registrar before copying it. Only **Save dates** changes the subscription settings. If the registry is unavailable, enter the date manually.

### Existing inboxes

A dedicated binding maps to `INBOX_` followed by the SHA-256 of a source database ID. Cloudflare D1 bindings can technically write. Studio uses fixed SELECT statements and stores the cursor, receipts and new records in its own database. Never add a SQL parameter or an arbitrary source selected by a caller. To change the binding list, confirm the deployment, database, approved schema and owner, update the private list, review the new fingerprint in `scripts/production-inboxes.mjs` and recheck every binding. The fingerprint hashes sorted `id + space + name` rows joined by a newline with no trailing newline.

The existing import cursor reads ascending row IDs. Each batch reads at most 16 records. The scheduler normally checks a source again after 15 minutes and backs off one hour on failure. It processes one eligible source per tick. An unchanged row is deduplicated. This imports submissions, without bidirectional status sync or outgoing messages. A shared live/preview database uses an encrypted owner review queue. Verify unclear submissions before converting them into leads. Never grant marketing permission from a form import.

### Forms, calls and alerts

Use Settings → Forms & alerts to issue distinct revocable signing keys per site and event type. Use a server-side Worker binding or an approved service policy at the edge. POST JSON to `/api/intake/{websiteId}`. A browser origin is rejected. Send Unix seconds in `X-Studio-Timestamp` and lowercase hex HMAC-SHA256 in `X-Studio-Signature` over the exact UTF-8 string `timestamp + "." + websiteId + "." + rawBody`. Use a fresh signature within five minutes, a stable event ID and identical body when retrying. Different payloads sharing one event ID conflict.

The payload in `src/worker/intake.ts` requires affirmative consent. Forms require email or phone. Calls require a supported status and duration. Only use a legitimate source of call events. A telephone link is not a completed call. Store a local fallback at the customer site. Studio persists the lead before alerting. Resend requires an approved recipient and verified sender domain. Check accepted, delayed, delivered, bounced, failed or unconfirmed state. Check provider history before retrying an uncertain delivery. A provider acceptance alone cannot establish delivery.

## Capacity, cost and recovery

| Area | Operating limits and consequences |
| --- | --- |
| Compute | Both Workers check the queue every five minutes. The production optimizer runs at 12:17 UTC on eligible active sites. Eight due schedules can be enqueued and three jobs processed per tick. Queries, storage and Worker CPU count against the Cloudflare plan. |
| Jobs | Leases last four minutes. Retryable reads get up to three attempts with five- and thirty-minute backoff. Paid assistant, suggestion and draft tasks need deliberate retry. Check run evidence first. Pausing a site disables its schedules and keys, invalidates pending approvals and removes lead delivery settings. Review them individually after resuming. |
| Models | An approved tool, active site profile, verified model and provider key are required. The per-site setting allows 1–25 runs per provider per UTC day. A call count is not a monetary cap. Configure a provider spending limit. Model schedules have a 24-hour minimum and metrics schedules a six-hour minimum. |
| Storage | Library uploads allow 25 files per batch and 20 MiB per file. An accepted review ZIP can include 14 MiB of media. Page revisions reference at most 40 unique files. GitHub artifact download limit is 22 MiB with a 28 MiB selected-file limit. Archive retains data. Large video needs a smaller copy or a separately approved storage integration. |
| Analytics | Search Console and GA4 use read-only grants, reporting periods of 7, 28 and 90 days and capped breakdowns. Clarity exports cover 24–72 hours with a ten-request daily guard per token. Browser reports are controlled lab measurements. Keep provider definitions distinct. |
| Public changes | WordPress media may become public on upload. A branch on a public repository exposes files before merge. A live Worker connector adds a local D1 read to routed requests. Hostinger maintenance affects visitors. Seek separate informed approval before each action. |
| Privacy | Keep lead data, service credentials, model prompts, artifacts, provider exports and backups private. Review retention and offboarding per client. Trash is recoverable and does not erase historical data or terminate a hosting contract. |

For sites using a page builder, verify the [optional Elementor draft connector](elementor-drafts.md) with a dedicated editor on each approved WordPress installation. The local Docker configuration tests separate drafts. Each customer connection and real page still needs verification.

Review the [Worker integration](../integrations/cloudflare/README.md) before pairing. Public settings are stored on each site. Disconnecting Studio does not remove a previously applied policy. Return the site to its intended state, verify public responses and consent behavior, then detach and rotate the key. Each customer repository or WordPress host remains the recovery authority for its own deployment.
