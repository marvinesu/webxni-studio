# Live integration readiness

Checked on 2026-12-16. This document separates implemented product boundaries from external authorization that is still missing.

## GitHub

The connected ChatGPT GitHub installation can currently discover:

- `caliviewbuilders/website`
- `caliviewbuilders/caliview-landscape`
- `caliviewbuilders/cv-roofing-waterproofing`

It cannot currently discover the required `marvinesu` repositories, including Daniel's, Unlock'd Pros, 724 Locksmith Services, 24/7 Lockout Pasadena, WebXNI Studio and the WebXNI agency site. That installation is useful for source inspection but is not the production publishing credential for Studio.

Studio's real publishing design still requires a dedicated GitHub App with selected-repository installation, separate preview/production credentials, installation-token exchange, contents and pull-request permissions, base-SHA protection, webhook signature validation, required checks, exact-revision approval and rollback. No real GitHub write is enabled.

## Google Search Console and GA4

The codebase contains a tested isolated callback core with one-time state, PKCE S256, exact read-only scope validation and AES-GCM refresh-token encryption. No real Google client ID, client secret, encryption key, redirect URI, refresh token or property selection is configured in Cloudflare.

Required scopes remain:

- `https://www.googleapis.com/auth/webmasters.readonly`
- `https://www.googleapis.com/auth/analytics.readonly`

Public HTML discovery does not provide rankings, indexing, clicks, impressions, sessions or conversions. Those fields must remain unavailable until the authorized account selects the exact Search Console and GA4 properties for each website.

## Cloudflare deployment

The CLI OAuth token was expired during this implementation pass. A new device authorization was generated, but browser control was unavailable in the execution environment, so no remote migration or Worker deployment was performed. Migration `0010_website_onboarding.sql` was applied only to the local D1 simulation.
