# Testing and evidence

## Reproduce locally

Node 24, npm, Python 3 with SQLite, FFmpeg and Chromium are required for the full browser suite. Set `CHROMIUM_PATH` to a local executable if it is outside `/usr/bin/chromium`. Docker Compose is required only for the WordPress round trip. Browser artifacts stay in the ignored `artifacts/` directory.

```sh
npm ci
npm run api:check
node --test tests/production-inboxes.mjs
npm run typecheck
npm test
npm run build:preview
npm run build
npm run test:browser
npm run test:wordpress
```

`npm run test:browser` compiles the test UI and Worker and starts a temporary Miniflare instance bound to loopback. It applies every migration to disposable D1, generates fictional images and video, imports a sample home page and loads a locally packaged build in test R2. The Worker uses a local site transport with outside access denied. There is no dependency on a running dev server or Cloudflare credentials. See the generated results file in `artifacts/disposable-*/results.json`. The runner sets its own base URL. Never point the individual fixture tests at a live deployment.

To run only a group of screens or provide a locally built Astro pilot, use the following forms. A supplied build needs its matching `studio-build.json`. The runner packages it locally for the display check. A real release also requires upstream CI provenance and the checked artifact digest.

```sh
npm run test:browser -- connections google-setup hosting google-match
npm run test:browser -- workspace coverage editor gallery keywords release
WEBXNI_PILOT_DIST=/absolute/path/to/authorized/build npm run test:browser -- workspace editor gallery release
```

The `*-preview` suites cover the older fixture workflows at `?legacy=1`. This route requires local test mode. All other application flows use the current workspace. Tests with provider transports or intercepted responses verify request boundaries and user experience. They do not establish a native OAuth grant, a live property, an actual model call, customer maintenance mode or a sent notification.

The Docker test creates a separate project and internal network, installs WordPress, MariaDB and the generated connector, and uses a temporary application password. It checks authenticated import, media, a native draft, release and restoration plus signed availability and consent behavior. It does not use a customer host. Keep the generated QA credentials off disk and out of test logs.

## Remote checks

1. Record environment, current Worker version, migration ledger, effective binding names, candidate commit and CI result. Keep private identifiers and tokens in restricted storage. Test anonymous requests without following redirects. A redirect to Access proves the edge gate only.
2. Sign in as the intended human owner. Verify the displayed role and a successful signed session. With a separately approved limited user, verify its single site and denial of another business, writes and lead access. Retire all temporary grants and service policies after testing.
3. Use preview for fictional onboarding, media, drafts and signed lead events. Retry identical requests and check deduplication. Verify retrieval after reload and video byte ranges. Confirm isolation between preview and production.
4. On approved domains, compare deployed Worker discovery with live server responses and consented page imports. Check both viewport sizes, scripts and form isolation, source hashes, menu and route preservation and restore-as-draft. Exercise the website's own test suite for interactive behavior.
5. Issue an expiring preview agent key with a dedicated Access client. Run the [example](../examples/review-site.mjs) twice with the same idempotency key. Inspect the evidence and exact draft. Verify audit, read and write denial outside the grant, revoke the key and retry. Confirm a real scheduled run in history.
6. A live release needs a verified repository or WordPress target, an exact approval, a checked build or native preview, independent verification and an owner-approved recovery plan. Use the [pilot receipt](daniels-pilot-verification.md) as the evidence template. A new release needs its own approval.
7. Compare at least one active GA4 and Search Console connection with the provider over matching dates and scope. Preserve blanks for withheld or missing data. Verify the sync timestamp, property, follow-up window and revocation. A historical email report cannot establish this check.

Do not copy lead content, Access headers, API keys, private source bindings or unredacted OAuth files into screenshots or public issue trackers.
