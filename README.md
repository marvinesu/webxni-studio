# WebXNI Studio

A private, multi-business CMS for independently hosted websites. Use [Studio](https://studio.webxni.com/) to edit content and review drafts. Use the [protected preview](https://webxni-studio-preview.emarketwizdigit.workers.dev/) for validation with fictional records. Each deployment has its own data, Access application and encrypted credentials.

## Start with the website

Open [Site priorities](https://studio.webxni.com/?tab=priorities) to review leads, homepage errors, search visibility, speed and articles across your verified sites. [See how the evidence is selected](docs/agency-operations.md#compare-site-priorities) before preparing a request for the assistant. From **Homepage errors**, use [Review error times](docs/agency-operations.md#review-hosting-logs) to compare Cloudflare counts with hosting logs and export a private weekly CSV.

[Connections by website](https://studio.webxni.com/?tab=coverage) shows the authorized portfolio, pending mappings, active imports, analytics status and release prerequisites. Filter by domain, alias or repository. Owners can export the visible rows. **Add website** saves an onboarding draft. An owner approves and registers it. Domain verification and publication checks are separate steps.

| Workspace | Common tasks |
| --- | --- |
| Website | Discover pages, review imports, edit sections, compare desktop and mobile, check SEO, run an assistant task and review releases |
| Media | Upload project photos and videos, describe files, build ordered galleries, inspect sources, archive unused originals and restore them |
| Blog | [Review sources, read copy, compare related pages and restore versions](docs/agency-operations.md#review-a-private-article) before preparing a page for approval |
| Leads | Review form or call events, assign work, add notes and see delivery status. Owners can export the scoped inbox |
| Settings | Manage annual renewal dates, public availability, connections, team permissions, tracking proposals and forms |

**Editing a site** starts with its adapter. Select an existing page or inspect an import before saving. Work on a new revision, compare the diff and preview, then request review. A reviewer or owner can accept it or request changes. Restoring an earlier version creates another draft. An owner authorizes a specific release separately.

| Adapter | Editing and release boundary |
| --- | --- |
| Astro pilot | Structured pages and articles, reusable sections, media, navigation and metadata. Publishing requires the selected-repository GitHub App, a verified target, a successful build and owner approval of the exact commit and artifact. |
| Public HTML | Only pages passing a lossless layout check. Original slots stay in place. New pages depend on a reusable main layout. Owners can download an accepted change request for a repository review. Live release needs a tested build adapter. |
| WordPress | Connect a dedicated account on a root HTTPS installation. Edit supported blocks and append approved sections. Check the native draft preview and its actual permalink. Publish rights depend on the account. Use the native editor for unsupported builder content. |
| Elementor | Optional [draft connector](docs/elementor-drafts.md) for supported widgets on published pages. Review exact fields in Studio. An owner may authorize a separate private copy. Live edits remain in Elementor. |
| Unverified | Discovery requires a registered, authorized domain. Editing and publishing stay unavailable until verified. |

An owner's **Review → Private change request** ZIP contains structured before and after files, differences, a checksum manifest and the exact input to the review hash. Original media are opt-in. Treat the files as private, untrusted data. The archive confers no publishing authority.

For a compatible HTML layout, the owner can also choose **Prepare files for a test build**. Select the matching original build file. Studio compares the source and output checksums with the accepted revision. The file itself stays in the browser. Read the [test build procedure](docs/testing.md#test-an-accepted-static-layout) before using the private output.

## Operate safely

- Under [Agency accounts](https://studio.webxni.com/?tab=coverage&section=agency), share one verified model across selected websites, review the budget and remove access. In Website → Assistant you can start from an editable request. A scheduled paid request may incur charges every time it runs.
- Use [Clarity project review](https://studio.webxni.com/?tab=coverage&section=clarity) to download the [local helper](integrations/clarity/README.md) and import selected reports. Website → SEO & insights also covers public WordPress post checks. Review the [scope and limitations](docs/agency-operations.md).
- A Studio pause stops changes, assistant access and scheduled work. A subscription can follow a manually entered domain date. Live maintenance has its own explicit approval. Moving a website to Trash retains its history and clears site credentials. Restore starts paused. Hosting, repositories and DNS stay in place.
- The [owner checklist](docs/morning-authorization-checklist.md) covers Google, Clarity, GitHub, Hostinger, WordPress, model providers and alerts. Use Settings for credentials. Keep private data out of this repository.
- The [agent guide](public/agent-guide.md), [OpenAPI 3.1 contract](public/openapi.json) and [Node example](examples/review-site.mjs) describe a site-scoped API. Agents can prepare work for review. Only humans can make release decisions.
- The [operator runbook](docs/live-integrations-readiness.md) covers deployments, recovery, limits and costs. See [the pilot record](docs/daniels-pilot-verification.md) and [inventory methodology](docs/real-domain-readonly-audit.md) for the evidence and outstanding checks.

## Development

Use Node 24, npm and the checked-in lockfile. No production credential is needed for the build or unit tests.

```sh
npm ci
npm run api:check
node --test tests/production-inboxes.mjs
npm run typecheck
npm test
npm run build:preview
npm run build
```

For a **loopback-only** test workspace, run the following commands from the repository. The database identifier selects the project binding. Keep `--local`. A temporary key works for a single test session. For persistent encrypted local fixtures, reuse a separate local test key outside Git.

```sh
npx --no-install cf d1 migrations apply 382feecf-e844-455d-9ce7-cc4aee85bf06 --mode settings-test --local
export WEBXNI_TEST_VAULT_KEY="$(node -p "require('node:crypto').randomBytes(32).toString('base64url')")"
npm run dev:test -- --port 3100 --strictPort
```

Use `http://127.0.0.1:3100/`. Never expose this test server through a public tunnel. The fixture suite uses `?legacy=1` exclusively in the local test build. See [test instructions](docs/testing.md) for Chromium, Docker, real-service gates and disposable data. `npm run connectors` packages the reviewed [Cloudflare module](integrations/cloudflare/README.md) and [WordPress plugin](integrations/wordpress/webxni-studio-link) for download. Packaging does not install either connector.

Before changing the authorization, rendering or publishing contract, read [CLAUDE.md](CLAUDE.md).
