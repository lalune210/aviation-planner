# Weather proxy – Cloudflare Worker (Free plan)

**Deployed:** https://aviation-wx-proxy.clipboard-k7m2.workers.dev (workers.dev subdomain, Workers Free plan, no billing,
no KV/R2). The app uses it by default (`DEFAULT_PROXY` in `src/lib/weather.ts`).

**Why:** `aviationweather.gov` (NOAA) sends no CORS headers, so a browser app cannot call it directly. The Worker fetches it
on demand when someone uses the app, for any ICAO station worldwide.

## Routes (GET, JSON only)
| Route | Notes | Edge cache |
|---|---|---|
| `/awc/api/data/metar?ids=VTBS,KJFK&format=json[&hours=1..48]` | 1–60 ICAO ids (3–4 letters/digits) | 5 min |
| `/awc/api/data/taf?ids=VTBS&format=json` | same ids rule | 30 min |
| `/awc/api/data/isigmet?format=json`, `/awc/api/data/airsigmet?format=json` | | 10 min |
| `/awc/api/data/pirep?bbox=S,W,N,E&age=1..24&format=json` | box up to 50°×50° | 10 min |

Anything else: 400 (bad input / endpoint) or 404. Requests must come from `https://lalune210.github.io` or
`http://localhost:*` / `http://127.0.0.1:*` (Origin header checked, CORS returned only for those); others get 403.
Caching uses the free Cache API per Cloudflare location, which keeps both NOAA load and the daily request count far below
the free 100,000 requests/day.

## Test
* `node proxy/test-worker.mjs` – runs the Worker against mocked upstreams (no network).
* Live: `curl -H 'Origin: https://lalune210.github.io' 'https://aviation-wx-proxy.clipboard-k7m2.workers.dev/awc/api/data/metar?ids=VTBS&format=json'`

## Redeploy
Either `npx wrangler login && npx wrangler deploy` in this folder, or upload `cloudflare-worker.js` as an ES module
script named `aviation-wx-proxy` through the Cloudflare API (`PUT /accounts/{id}/workers/scripts/aviation-wx-proxy`) and
keep its workers.dev route enabled. Stay on the Free plan; nothing here needs a paid feature.

FAA NOTAM is not proxied by this Worker. To use the optional FAA NOTAM API, run your own proxy and enter it in Settings.
