# WebXNI Studio

WebXNI Studio is the independent management channel for WebXNI-built websites. It edits content through adapters, creates revisions and previews, and publishes approved changes through GitHub. Public websites keep serving their last successful Cloudflare deployment even when Studio is unavailable.

## MVP included

- Business selector with isolated account context.
- Website, Media, Blog, Leads and Settings areas.
- Safe AI proposal endpoint that cannot publish.
- Initial Daniel's Lock & Key and Cali View Builders manifests.
- Cloudflare Worker API and Static Assets UI.
- Initial D1 schema for tenants, websites, revisions, media, blogs, leads, integrations, agent profiles and audit events.
- Worker API tests covering health, tenant isolation, missing businesses and agent proposal mode.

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

## Cloudflare deployment status

The isolated foundation preview is available at:

```text
https://foundation-webxni-studio.emarketwizdigit.workers.dev
```

Cloudflare now has separate preview and production resources:

- D1: `webxni-studio-preview` and `webxni-studio-production`.
- R2: `webxni-studio-media-preview` and `webxni-studio-media-production`.
- Migration `0001_initial.sql` is applied to both databases.
- Preview mode binds only the preview resources; production mode binds only the production resources.

Authentication, encryption and GitHub App secrets still need to be implemented and uploaded. Do not configure `studio.webxni.com` or publish the production Worker until access control is enforced.

Do not add placeholder production IDs or secrets to `wrangler.jsonc`.

## Current safety boundary

The MVP uses read-only seed data for the interface. The agent endpoint returns proposals only. GitHub writes, D1 mutations, media uploads, authentication and production publishing are intentionally not enabled until their permission and audit boundaries are implemented.
