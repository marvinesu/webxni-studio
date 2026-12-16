# Real-domain read-only audit

Checked on 2026-12-16 with public `GET` requests only. No form, API mutation, DNS, repository or Cloudflare setting was changed.

## Result

| Domain | Homepage | robots.txt | Declared sitemap |
| --- | ---: | ---: | ---: |
| caliviewbuilders.com | 200 | 200 | 200 |
| caliviewlandscape.com | 200 (redirects to www) | 200 | 200 |
| cvroofingwaterproofing.com | 200 | 200 | 200 |
| danielslockkey.com | 200 | 200 | 200 |
| vmgpaintingnremodelingllc.com | 200 | 200 | 200 |
| marvinsolis.com | 200 | 200 | 200 |
| unlockedpros.com | 200 | 200 | 200 |
| 724locksmithservices.com | 200 | 200 | 200 |
| 247lockoutpasadena.com | 200 | 200 | 200 |
| webxni.com | 200 | 200 | 200 |
| royalchimneysweeprepair.com | 200 | 200 | 200 |
| gabislocksmithservices.com | not verified | not verified | not verified |

All eleven reachable domains declare a same-site sitemap in `robots.txt`, and every declared sitemap returned HTTP 200 with an XML content type. Several sites intentionally use `/sitemap-index.xml`; a 404 from the conventional `/sitemap.xml` path is therefore not an SEO error.

`gabislocksmithservices.com` could not be verified from this execution environment because its outbound tunnel returned HTTP 403 before reaching the origin. This result does not prove that the public site is down and should be rechecked from Cloudflare or a normal external network.

## Evidence boundary

This audit confirms public reachability and discoverability files only. It does not establish Google indexing, ranking, search demand, clicks, conversions or Analytics data. Those metrics require an authorized, read-only Search Console/GA4 connection mapped to the exact website.

The local Cloudflare development runtime also could not make outbound requests through this environment's proxy. Scanner behavior is therefore covered by deterministic unit/integration tests, the panel is covered by a browser UI test, and the public-domain observations above were collected independently from the host network.
