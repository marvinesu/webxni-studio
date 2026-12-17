# Testing and evidence

## Reproduce locally

Node 24, npm, Python 3 with SQLite, FFmpeg and Chromium are required for the full browser suite. Set `CHROMIUM_PATH` to a local executable if it is outside `/usr/bin/chromium`. Docker Compose is required only for the WordPress round trip. Browser artifacts stay in the ignored `artifacts/` directory.

```sh
npm ci
npm run api:check
node --test tests/production-inboxes.mjs integrations/clarity/review.test.mjs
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
npm run test:browser -- article-history article-review public-posts blog-preview priorities
npm run test:browser -- connections google-setup hosting google-match
npm run test:browser -- workspace coverage editor gallery keywords release
WEBXNI_PILOT_DIST=/absolute/path/to/authorized/build npm run test:browser -- workspace editor gallery release
```

The `*-preview` suites cover the older fixture workflows at `?legacy=1`. This route requires local test mode. All other application flows use the current workspace. Tests with provider transports or intercepted responses verify request boundaries and user experience. They do not establish a native OAuth grant, a live property, an actual model call, customer maintenance mode or a sent notification.

The priorities suite uses synthetic, dated Cloudflare aggregates, a separate homepage response and a model fixture in the isolated Worker. It checks keyboard and mobile layouts, filters, evidence, links, historical consent and the absence of mutations. Unit tests cover ownership, current hostnames, checksums, invalid sums, model access and opt-in provider prompts.

The article history suite checks keyboard-accessible reading and version comparison, desktop and narrow layouts, automated accessibility checks, suppression of embedded markup, stale saves from a second tab, restoration and reload. The migration and request tests in `tests/article-history.test.ts` cover scoped reads, simultaneous saves, permission and lifecycle checks, immutable snapshots, stale acceptance and publication locks. They use fictional articles in disposable databases.

The Docker test creates a separate project and internal network, installs WordPress, MariaDB and the generated connector, and uses a temporary application password. It checks authenticated import, media, a native draft, release and restoration plus signed availability and consent behavior. It does not use a customer host. Keep the generated QA credentials off disk and out of test logs.

## Test Elementor drafts

Run `npm run test:browser -- elementor` to check the private selection link, keyboard controls, gallery, missing previews, unsaved edits, comparison, explicit owner acknowledgment and verification in a local browser. This suite injects the synthetic transport only on a fictional site inside the disposable harness. The normal test server cannot send native drafts.

For a real isolated WordPress round trip, obtain the official unmodified [Elementor ZIP](https://wordpress.org/plugins/elementor/advanced/) for one of the versions in [the checksum list](../tests/wordpress/elementor-checksums.json). Validate updates against the WordPress.org file checksums before extending this list. These archives are test inputs. Keep customer installations on maintained releases and keep downloaded plugin code outside this repository.

```sh
WEBXNI_ELEMENTOR_ZIP=/absolute/path/to/elementor.4.4.3.zip npm run test:elementor
```

Docker Compose uses pinned images, a private network and no published ports. The runner checks the archive hash, builds the draft connector, creates a temporary Editor and posts only fictional content to the isolated installation. It verifies the raw editor lock, media picker, heading, paragraph, image, telephone and button changes, intact formatted content, owner review, original hash and rendered draft. It also checks anonymous access, mismatched requests, duplicate submission, independent native edits, disconnection and stale approvals. Confirm the `WORDPRESS_BUILDER_PASS` line and a successful exit. The project and its test volumes are removed at the end.

## Test an accepted static layout

Use an isolated checkout and a trusted build of the same site. Never select HTML supplied by a visitor or use a production output directory for testing. A review ZIP is a data record. The separate test build ZIP contains executable site HTML and requires the same handling as source code.

1. Confirm the exact domain, path and accepted hash under Website → Pages → Review. Open **Private change request** and **Prepare files for a test build**. Select the original, unedited `index.html` of that route. For a new page, select the homepage. Use the pre-edge file from the matching build. Retain the original tree separately.
2. When the revision uses Studio media, verify usage rights and explicitly opt into the selected originals. Maximum size is 14 MiB in total. Select **Verify and prepare files**. The browser sends a SHA-256 and review identifiers. The Worker checks owner access, current acceptance, source, media bytes and expected result. The browser checks the returned review and renders the proposed HTML locally. Neither side executes the build.
3. If a check fails, verify the branch, build environment, source date and route. Do not bypass the check. For the observed Cloudflare configuration, a single exact analytics tag added by the edge is excluded from the input comparison before checking the original build hash. A second copy or unrecognized format stops the process. There is no change to tracking on the site.
4. Check `receipt.json` against Studio, compare the proposed HTML with the source and inspect the media. The `files/` subtree only contains a proposed directory-index page and any referenced Studio media. Keep the archive private. Never open its HTML directly. Review scripts, styling, routing and forms in a disposable copy with outbound network access disabled. Verify structured data, canonical and robots behavior on new routes because the homepage shell can contain page-specific assumptions. A new page must have an unused route and links from relevant pages.
5. Implement the reviewed source change on a branch. Verify the output again in desktop and mobile, then request approval of the exact commit, checks and recovery procedure. No live deployment adapter, publishing grant or tracking consent is established by an exported file. An old download may be superseded, so recheck acceptance before committing.

## Homepage reliability

Run `npx vitest run tests/home-errors.test.ts tests/domain-evidence.test.ts tests/priorities.test.ts tests/gateway.test.ts` and `npm run test:browser -- priorities traffic`. Verify a valid success with a null GraphQL error field, censored or truncated results, exact aggregate matches, immutable operator evidence, scoped roles, keyboard filters and a full-week CSV even when filters are active. A missing series must preserve the base report. For a real report, match the per-day query to the independent path and response-code measurements. Keep screenshots and provider data outside Git.

## Remote checks

1. Record environment, current Worker version, migration ledger, effective binding names, candidate commit and CI result. Keep private identifiers and tokens in restricted storage. Test anonymous requests without following redirects. A redirect to Access proves the edge gate only.
2. Sign in as the intended human owner. Verify the displayed role and a successful signed session. With a separately approved limited user, verify its single site and denial of another business, writes and lead access. Retire all temporary grants and service policies after testing.
3. Use preview for fictional onboarding, media, drafts and signed lead events. Retry identical requests and check deduplication. Verify retrieval after reload and video byte ranges. Confirm isolation between preview and production.
4. On approved domains, compare deployed Worker discovery with live server responses and consented page imports. Check both viewport sizes, scripts and form isolation, source hashes, menu and route preservation and restore-as-draft. Exercise the website's own test suite for interactive behavior.
5. Issue an expiring preview agent key with a dedicated Access client. Run the [example](../examples/review-site.mjs) twice with the same idempotency key. Inspect the evidence and exact draft. Verify audit, read and write denial outside the grant, revoke the key and retry. Confirm a real scheduled run in history.
6. A live release needs a verified repository or WordPress target, an exact approval, a checked build or native preview, independent verification and an owner-approved recovery plan. Use the [pilot receipt](daniels-pilot-verification.md) as the evidence template. A new release needs its own approval.
7. Compare at least one active GA4 and Search Console connection with the provider over matching dates and scope. Preserve blanks for withheld or missing data. Verify the sync timestamp, property, follow-up window and revocation. A historical email report cannot establish this check.

Do not copy lead content, Access headers, API keys, private source bindings or unredacted OAuth files into screenshots or public issue trackers.
