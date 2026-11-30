# Weather / NOTAM proxy (optional, free, self-hosted)

**Why it's needed:** `aviationweather.gov` (NOAA) and the FAA NOTAM API don't send CORS headers, so a web app in a browser can't call them directly. Public "CORS proxy" services were tested in 2026-12 and none worked reliably without a key or payment. This worker is a ~70-line proxy that **you** deploy on your own Cloudflare account.

**Cost:** Cloudflare Workers Free plan: 100,000 requests/day, no credit card. The worker caches AWC answers for 5 minutes, so normal use is a few hundred requests a day.

## Deploy (you run these yourself; nothing is deployed for you)
```bash
cd proxy
npx wrangler login          # opens the browser to sign in to your free Cloudflare account
npx wrangler deploy         # prints https://aviation-wx-proxy.<your-subdomain>.workers.dev
```
Then in the app go to **Settings → Optional data sources → Proxy URL** and paste that URL, then press **Test proxy**.

Recommended: in `wrangler.toml`, set `ALLOWED_ORIGINS` to your app URL (e.g. `https://lalune210.github.io`) so other sites can't use your quota. Redeploy after changing it.

## Routes
| Route | Upstream | Key |
|---|---|---|
| `/awc/api/data/{metar,taf,isigmet,airsigmet,gairmet,pirep,stationinfo,cwa,windtemp}` | aviationweather.gov Data API | none |
| `/faa/notams?icaoLocation=VTBS` | external-api.faa.gov/notamapi/v1/notams | your own free FAA `client_id`/`client_secret`, sent per request in `x-faa-client-id` / `x-faa-client-secret` headers (stored only on your device; the worker never stores them) |

Anything else returns 400/404, so this is not an open proxy.

## Test locally without deploying
`node proxy/test-worker.mjs` runs the worker against mocked upstreams.

## Data terms
- NOAA/NWS aviationweather.gov: public US-government data; fair use ~100 requests/minute; please keep the 5-minute cache.
- FAA NOTAM API: free registration at https://api.faa.gov; follow its terms of use.
