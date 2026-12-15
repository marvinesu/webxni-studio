# Morning authorization checklist — Daniel's preview

Prepared for Marvin's review. Nothing in this checklist has been installed, authorized, connected or deployed.

## Stop conditions

Do not enter an App ID, private key, OAuth client secret, refresh token or model API key until the corresponding callback/token exchange and encrypted secret storage are implemented. Do not install anything on production, select another repository, test a write request, publish, deploy, roll back, change DNS or send a message.

## 1. GitHub App — Daniel's repository read only

### Exact requested scope

| Setting | Preview value |
|---|---|
| Installation owner | Personal account owner `marvinesu` |
| Repository access | **Only select repositories** → `daniellock-key` |
| Repository metadata | Read-only; GitHub includes this mandatory permission |
| Repository contents | Read-only |
| Pull requests, actions, checks, deployments, administration, secrets, webhooks | No access |
| Account/organization permissions | None |
| Webhook | Inactive |
| Subscribed events | None; the first proof uses explicit GET requests, so no event is required |

The owner of the personal account `marvinesu` must create/install the App. If the repository moves to an organization, an organization owner or administrator allowed to manage GitHub App installations must approve it. `marvinesu/daniellock-key` is the repository recorded in the current platform plan; it has not been confirmed as a dedicated preview/test repository. If Marvin wants a separate test repository, that repository must be created and substituted in the contract before any installation.

### Exact owner UI steps — do not execute yet

1. GitHub → avatar → **Settings** → **Developer settings** → **GitHub Apps** → **New GitHub App**.
2. Create a private preview App with a unique name such as `WebXNI Studio Preview Read Only`.
3. Leave **Request user authorization during installation** off; the first proof needs an installation token, not user identity.
4. Leave **Webhook → Active** off and select no events.
5. Under **Repository permissions**, choose only **Contents: Read-only**. Confirm **Metadata: Read-only** and leave every other permission at **No access**.
6. Under installation availability, limit installation to the owning account.
7. Install the App using **Only select repositories** and select only `marvinesu/daniellock-key`.
8. Stop. Do not generate or paste credentials into Studio until preview secret storage and the installation-token exchange are implemented.

### Later verification after implementation and approval

- Exchange the App JWT server-side for an installation token without logging either value.
- `GET /repos/marvinesu/daniellock-key` must return HTTP 200 and the exact `full_name` plus default branch.
- `GET /repos/marvinesu/daniellock-key/contents/` must return HTTP 200. Read only the manifest or the minimum path required for inventory.
- Inspect the installation-token permission map server-side: it must equal `metadata: read` and `contents: read` and contain no write permission.
- Confirm the installed-repository list contains exactly `marvinesu/daniellock-key`.
- Do **not** verify denial by sending PUT, POST, PATCH or DELETE to the live repository. The permission map is the live proof; isolated tests already deny those methods.

Official references checked:

- [Choosing GitHub App permissions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app)
- [REST permissions for GitHub Apps](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps)
- [Repository contents endpoint](https://docs.github.com/en/rest/repos/contents#get-repository-content)

### Preview versus production

Preview uses its own App/installation and secret references `GITHUB_APP_ID_PREVIEW` and `GITHUB_APP_PRIVATE_KEY_PREVIEW`. Production remains disabled and should later use a separate App/installation plus different secrets. Never reuse the preview private key in production.

Current boundary: a preview-only installation-token exchange is implemented and tested only against injected fixture signer/provider responses. It enforces the installation owner, installation ID, repository ID/name, selected-repository mode, exact read permissions, one-time exchange nonce and a maximum one-hour token lifetime. No real signer, provider transport, secret binding or persistent replay store is wired. Owner action still stops at reviewing the requested scope.

## 2. Google Search Console and GA4 — reporting read only

### Minimum scopes

```text
https://www.googleapis.com/auth/webmasters.readonly
https://www.googleapis.com/auth/analytics.readonly
```

The Analytics Data API and Search Analytics queries use POST for read-only report bodies; method alone does not imply a provider write. Studio still denies account/property mutations and credential reads.

### Exact owner UI steps — do not execute yet

1. Choose or create a Google Cloud project dedicated to **WebXNI Studio Preview**.
2. Enable Search Console API, Google Analytics Data API and Google Analytics Admin API.
3. Configure the OAuth consent screen with Marvin as a test user while the integration remains in preview, and review the two scopes above and no others.
4. Stop. Do not create the Web application OAuth client yet because the preview callback and encrypted refresh-token storage are not implemented.

After implementation, create a preview-only Web application OAuth client using this intended callback:

```text
https://webxni-studio-preview.emarketwizdigit.workers.dev/api/integrations/google/callback
```

Production must use a separate OAuth client and secret with this distinct callback:

```text
https://studio.webxni.com/api/integrations/google/callback
```

### Property selection after real authorization

- Search Console: call `sites.list`, display only properties accessible to the signed-in account, then Marvin explicitly selects the property for `danielslockkey.com`. Prefer the verified domain property when available, but do not assume its key or permission level.
- GA4: list accessible properties and let Marvin select the numeric GA4 property for Daniel's. Do not infer it from a tag found in public HTML.
- Persist only the property key, display label, permission state, last sync and encrypted token reference. Never return tokens to the browser.

### Later verification

- Search Console property listing returns the selected property and permission level.
- A 28-day Search Analytics read returns a successful response or an honest empty state. Query/page rows are processed only when needed and are not stored by the mock contract.
- GA4 property lookup and a minimal 28-day `runReport` return a successful response or honest empty state. Store aggregates only; no user-level export.
- Revocation makes both providers show `revoked` and prevents refresh.
- Search Console clicks/impressions remain distinct from GA4 users/sessions/key events.

Official references checked:

- [Search Console API authorization](https://developers.google.com/webmaster-tools/v1/how-tos/authorizing)
- [GA4 runReport authorization scope](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport)
- [OAuth 2.0 security best practices](https://developers.google.com/identity/protocols/oauth2/resources/best-practices)

Current boundary: the callback core is implemented and tested only with `example.test` endpoints, fixture client values and an injected mock token response. It uses five-minute one-time state, PKCE S256, exact scope validation and AES-GCM encryption with context-bound authenticated data. Only encrypted records reach the injected store. No public callback route, real Google transport, Cloudflare secret binding, persistent atomic state/token store, property discovery/mapping or revocation job is wired. The real Search Console and GA4 property IDs remain unresolved owner selections.

## 3. Monitoring agent — read and propose only

Initial allowed tools:

- `read_public_site_health`
- `read_reporting_summary`
- `propose_recommendation`

Explicitly denied:

- content or settings writes
- publish, deploy or rollback
- GitHub writes
- credential or secret access
- shell and browser control
- email, chat, webhook or other messages
- autonomous external actions

The mock provider returns only fixture aggregates and a local recommendation. It stores no query-level Search Console rows, GA4 user-level rows, contact details, tokens or model prompts containing secrets. A future provider must use a preview-only secret, fixed model, monthly budget and account-scoped context. Every recommendation remains evidence-linked and requires a human to create any separate draft.

Current owner decisions: provider, model, monthly budget and whether provider retention can be disabled. No API key should be entered until those decisions and server-side secret storage are complete.

## 4. Local evidence prepared

- Contract: `src/worker/integration-readiness.ts`
- Preview-only exchange/callback core: `src/worker/integration-security.ts`
- Safe configuration template: `examples/integrations/daniels.readonly.preview.json`
- Tests: `tests/integration-readiness.test.ts` and `tests/integration-security.test.ts`

The tests allow only Daniel's GitHub metadata/content reads, the two Google reporting scopes and three proposal-only agent tools. They deny GitHub writes, deployments, other repositories, all-repository installations, elevated permissions, excessive token lifetimes, Google credential access, other websites, extra scopes, real/production endpoints, expired or replayed state and every external/action tool. They also verify ciphertext tamper detection and that serialized results contain neither installation nor OAuth tokens. The mock snapshot contains no credentials or personal data.

## Morning decisions required from Marvin

1. Confirm that `marvinesu/daniellock-key` is the only preview repository for the first GitHub proof.
2. Confirm separate GitHub Apps and secrets for preview versus production.
3. Identify the Google account that owns or can read Daniel's Search Console and GA4 properties, without sharing its credentials.
4. After property discovery is implemented, select the exact Search Console property and GA4 property ID.
5. Choose the monitoring model/provider, retention preference and monthly budget, or keep the mock provider.

Until those decisions and callback/secret components exist, the safe state is disconnected.
