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

## Cloudflare resources still required

Before the first preview deployment:

1. Create the D1 database `webxni-studio` and add its binding as `WEBXNI_DB`.
2. Apply `migrations/0001_initial.sql`.
3. Create an R2 bucket and bind it as `MEDIA`.
4. Add preview and production secrets for authentication, encryption and the GitHub App.
5. Configure `studio.webxni.com` only after preview validation.

Do not add placeholder production IDs or secrets to `wrangler.jsonc`.

## Current safety boundary

The MVP uses read-only seed data for the interface. The agent endpoint returns proposals only. GitHub writes, D1 mutations, media uploads, authentication and production publishing are intentionally not enabled until their permission and audit boundaries are implemented.
