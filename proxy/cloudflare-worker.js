// Aviation Planner – tiny CORS proxy for free aviation data APIs.
// Deploy it yourself on the Cloudflare Workers FREE plan (100,000 requests/day, no card needed).
// Nothing here is deployed automatically. See proxy/README.md.
//
// Routes:
//   GET /awc/api/data/<endpoint>?...  -> https://aviationweather.gov/api/data/<endpoint>?...   (NOAA, public, no key)
//   GET /faa/notams?...               -> https://external-api.faa.gov/notamapi/v1/notams?...   (needs the caller's own FAA keys,
//                                        sent as x-faa-client-id / x-faa-client-secret; the worker never stores them)
// Only these two upstreams are allowed (no open proxy). Responses are cached at the edge for 5 minutes (AWC) to stay
// well inside the AWC fair-use limit (~100 requests/minute).

const AWC_ENDPOINTS = new Set(['metar', 'taf', 'isigmet', 'airsigmet', 'gairmet', 'pirep', 'stationinfo', 'cwa', 'windtemp']);

function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes('*') || (origin && allowed.includes(origin));
  return {
    'Access-Control-Allow-Origin': ok ? (allowed.includes('*') ? '*' : origin) : 'null',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'x-faa-client-id, x-faa-client-secret',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}
const json = (obj, status, cors) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...cors } });

async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const cors = corsHeaders(request.headers.get('Origin'), env);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'GET') return json({ error: 'GET only' }, 405, cors);
  if (cors['Access-Control-Allow-Origin'] === 'null') return json({ error: 'origin not allowed' }, 403, cors);

  if (url.pathname.startsWith('/awc/api/data/')) {
    const ep = url.pathname.slice('/awc/api/data/'.length);
    if (!AWC_ENDPOINTS.has(ep)) return json({ error: 'endpoint not allowed' }, 400, cors);
    const upstream = `https://aviationweather.gov/api/data/${ep}${url.search}`;
    const cache = caches.default;
    const key = new Request(upstream, { method: 'GET' });
    let res = await cache.match(key);
    if (!res) {
      const r = await fetch(upstream, { headers: { 'User-Agent': 'aviation-planner-proxy (personal use)', Accept: 'application/json' } });
      res = new Response(r.body, r);
      res.headers.set('Cache-Control', 'public, max-age=300');
      if (r.ok) ctx.waitUntil(cache.put(key, res.clone()));
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  }
  if (url.pathname === '/faa/notams') {
    const id = request.headers.get('x-faa-client-id'), secret = request.headers.get('x-faa-client-secret');
    if (!id || !secret) return json({ error: 'FAA client_id/client_secret headers required' }, 400, cors);
    const r = await fetch(`https://external-api.faa.gov/notamapi/v1/notams${url.search}`, { headers: { client_id: id, client_secret: secret, Accept: 'application/json' } });
    const out = new Response(r.body, r);
    out.headers.set('Cache-Control', 'no-store');
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  }
  // also accept the legacy short form /awc/<endpoint>
  if (/^\/awc\/[a-z]+$/.test(url.pathname)) {
    return handle(new Request(url.origin + '/awc/api/data/' + url.pathname.slice(5) + url.search, request), env, ctx);
  }
  return json({ ok: true, routes: ['/awc/api/data/{metar,taf,isigmet,pirep,...}', '/faa/notams'] }, url.pathname === '/' ? 200 : 404, cors);
}

export default { fetch: (request, env, ctx) => handle(request, env, ctx).catch((e) => json({ error: String(e?.message || e) }, 502, corsHeaders(request.headers.get('Origin'), env))) };
