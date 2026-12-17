# Daniel's pilot verification

**Verified 17 December 2026 UTC.** The approved scope was the Astro adapter, build receipt and an operational recovery test on [danielslockkey.com](https://danielslockkey.com/). Existing page copy and the customer deployment path were preserved. The optional new lead binding remained off.

## Source, checks and consent

| Record | Evidence |
| --- | --- |
| Repository | [marvinesu/daniellock-key](https://github.com/marvinesu/daniellock-key) |
| Reviewed proposal | [Pull request 2](https://github.com/marvinesu/daniellock-key/pull/2) from base `5d491f31c43ab1e085bdba280080cdfe6de63a38` |
| Approved head | [32783041cd5dcbd33fce8e5c285ba184e62340f1](https://github.com/marvinesu/daniellock-key/commit/32783041cd5dcbd33fce8e5c285ba184e62340f1) |
| Checks | [Actions](https://github.com/marvinesu/daniellock-key/actions/runs/49910282673) and [Cloudflare](https://github.com/marvinesu/daniellock-key/runs/153919476971) |
| CI archive SHA-256 | `e012d55bad6a35aa3523cf794231132e7142491337f082ace47cf744f9b92d61` |
| Merged tree | [449019e2bd4a5aeda8d80439fac6851489053da7](https://github.com/marvinesu/daniellock-key/commit/449019e2bd4a5aeda8d80439fac6851489053da7) matched the approved tree |
| Renderer SHA-256 | `72678829f98d0672682d41671ccbd1395a3209a7b9607d698ef80e006d0c25c9` |
| Public receipt | [studio-build.json](https://danielslockkey.com/studio-build.json) |
| Protected history | [Studio releases](https://studio.webxni.com/?site=daniels-main&tab=releases) |

The owner authorized this head, deployment and rollback exercise explicitly. The operator performed the SHA-guarded merge through the authorized GitHub connection. Cloudflare built the site through its existing integration. Studio records the release as externally operated. Verifying publication from the product's own GitHub App still requires a separate installation and a new approved revision.

## What was checked

- The pilot build, renderer verification, 30 tests and browser suite passed. The checked build covered 65 editable layouts. The CI artifact agreed with the local build for the release marker, 66 HTML files, three stylesheets and one script.
- The shared renderer's fingerprint is pinned in both repositories. Scoped preview editing with fictitious content exercised heading, image replacement, video, an extra section, ordering, save and reload. Local review tests also checked decisions, a new draft on restoration and return to the baseline visuals at 390 and 1440 pixels.
- The protected compiled preview uses display files from the verified build. It excludes executing customer scripts and submitting forms. The client repository's browser tests cover live-template behavior. The authorized pilot deployment did not publish the fictional changes.
- Worker discovery succeeded on the pilot and sites with other layouts. The preview API agent completed a site-bound audit and produced a reviewable proposal. A scheduled audit completed on 16 December at 22:00:42 UTC in one attempt. Separate tests checked denial outside the site and revocation.
- The production site register contains the reviewed homepage import and an impact baseline tied to the release. A baseline needs its follow-up window and connected data to evaluate outcomes.

## Live recovery

During 00:09:43–00:09:52 UTC, the operator observed the approved version, briefly routed traffic to the prior Worker version and reinstated the approved version. All sampled homepage requests returned HTTP 200. The release marker returned 404 on the prior version and 200 again after reinstatement. Checks waited for propagation in both directions.

| State | SHA-256 of the homepage response |
| --- | --- |
| Previous version | `55cdcf1e9fd4660967fe624da041367bdf6158e49ef43576cff8e76599551b56` |
| Approved, then reinstated | `90854cb56ccc132d594eff6b77f6f3d0fee500fd101d90f31a327524de90a5e3` |

Compare equivalent response variants with the same request headers. A CDN can vary HTML on browser requests. For a future incident, identify the last known good version, confirm that its bindings and database schema are compatible, obtain incident authorization, restore through Cloudflare, verify the homepage, contact path and marker, then reconcile the repository through a reviewed commit. For an editorial rollback, restore the earlier revision as a new draft and repeat the approval process.

## Remaining acceptance checks

Validate both the owner's authenticated production session and an approved limited session in the same environment. Verify the product GitHub App on the selected repository. Verify Search Console and GA4 with the intended Google account and actual properties. Provider simulations, historical summaries and preview-only sessions cannot close these checks.
