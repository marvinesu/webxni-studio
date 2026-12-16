# WebXNI Studio Link for Cloudflare Workers

This optional module runs inside your site's existing Worker. Review the bundle in the site repository and run a deployment preview with a dedicated test database first. Get the site owner's approval before any live infrastructure or code change. This module has no shared global account, no route for arbitrary code and no dependency on Studio to serve a page.

1. Create a dedicated D1 database for this one website and environment. Run `schema.sql` against it once. Bind it as `WEBXNI_STATE`. Keep it separate from Studio's own D1.
2. Set `WEBXNI_HOST` to the exact HTTPS hostname including www if used. Install the pairing code from the site's Studio settings as the **Worker secret** `WEBXNI_PAIRING`. Never put the key in Git, a plaintext variable, a shared log or client code.
3. Include both .mjs modules. Wrap the existing fetch handler, preserve any other handlers, and run the Worker before static assets. For example

```js
import site from './original-site.mjs';
import {handleWebsite} from './runtime.mjs';
import consent from './visitor-source.mjs';

export default {
  ...site,
  fetch(request, env, ctx) {
    return handleWebsite(request, env, () => site.fetch(request, env, ctx), consent);
  }
};
```

4. Route all public pages through this Worker. Enable run_worker_first for assets. Do not put a full-page cache in front. Preserve the response header X-WebXNI-Policy. Check the endpoint accepts signed POSTs on /.well-known/webxni-runtime and rejects anonymous writes. Localize and review the first-party consent notice with the owner before offering analytics. Keep CSP restrictive and allow only the approved services. Third-party identifiers, vendor terms, visitor disclosures, geographical restrictions and cookie retention require owner review.
5. Pair in Studio. Test status and the homepage. After separate approvals, verify shutdown (503 plus Retry-After), recovery and visitor consent in a browser. Studio checks the homepage. Check other routes, asset caches, absence of duplicate tags, cookie settings, third-party requests and data arriving in the right account yourself.

A configured Worker reads one D1 primary-key row per routed request. This adds latency and may incur costs. State is evaluated locally on each request, including scheduled dates at 00:00 UTC. A pause applies to all routes through the wrapper except its two reserved paths. If D1 is unavailable, the site continues normally with no Studio tracking. To recover without Studio, remove the wrapper through the site's normal deployment and rotate its secret. Clear any cached HTML. Removing the key from Studio alone does not change the website. Relinking the same site preserves its existing policy.
