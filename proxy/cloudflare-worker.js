// Aviation Planner – weather proxy on the Cloudflare Workers FREE plan (100,000 requests/day, workers.dev, no billing).
// Fetches NOAA aviationweather.gov on demand (the public Data API has no CORS) for any ICAO station worldwide.
//
// Routes (GET only, JSON):
//   /awc/api/data/metar?ids=VTBS,KJFK&format=json[&hours=1..48]
//   /awc/api/data/taf?ids=VTBS&format=json
//   /awc/api/data/isigmet?format=json      /awc/api/data/airsigmet?format=json
//   /awc/api/data/pirep?bbox=S,W,N,E&age=1..24&format=json
// Nothing else is proxied (no open proxy). Only the app's origins may call it (CORS + Origin check).
// Responses are cached per Cloudflare location with the free Cache API (METAR 5 min, TAF 30 min, SIGMET/PIREP 10 min),
// which keeps upstream load and the daily request count low. No KV, R2 or other paid features.

const ORIGINS = ['https://lalune210.github.io'];
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const TTL = { metar: 300, taf: 1800, isigmet: 600, airsigmet: 600, pirep: 600 };
const ID = /^[A-Z0-9]{3,4}$/;

const allowedOrigin = (o, env) => !!o && (ORIGINS.includes(o) || LOCAL.test(o) || (env.EXTRA_ORIGINS || '').split(',').map((s) => s.trim()).includes(o));
function cors(origin, env) {
  const h = { 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin', 'X-Content-Type-Options': 'nosniff' };
  if (allowedOrigin(origin, env)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}
const json = (obj, status, h) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });

/** Validate the query and rebuild a canonical upstream query (unknown parameters are rejected). */
function upstreamQuery(ep, q) {
  const allowed = { metar: ['ids', 'format', 'hours'], taf: ['ids', 'format'], isigmet: ['format'], airsigmet: ['format'], pirep: ['bbox', 'age', 'format'] }[ep];
  for (const k of q.keys()) if (!allowed.includes(k)) throw new Error(`parameter not allowed: ${k}`);
  if ((q.get('format') || 'json') !== 'json') throw new Error('format must be json');
  const out = new URLSearchParams();
  if (ep === 'metar' || ep === 'taf') {
    const ids = [...new Set((q.get('ids') || '').toUpperCase().split(/[\s,]+/).filter(Boolean))].sort();
    if (!ids.length || ids.length > 60 || !ids.every((x) => ID.test(x))) throw new Error('ids: 1–60 ICAO station codes (3–4 letters/digits), comma separated');
    out.set('ids', ids.join(','));
  }
  if (ep === 'metar' && q.has('hours')) { const h = +q.get('hours'); if (!Number.isInteger(h) || h < 1 || h > 48) throw new Error('hours: 1–48'); out.set('hours', String(h)); }
  if (ep === 'pirep') {
    const b = (q.get('bbox') || '').split(',').map(Number);
    if (b.length !== 4 || b.some((x) => !isFinite(x)) || b[0] < -90 || b[2] > 90 || b[0] >= b[2] || b[1] < -180 || b[3] > 180 || b[1] >= b[3] || (b[2] - b[0]) * (b[3] - b[1]) > 2500)
      throw new Error('bbox: S,W,N,E (max 50°×50°)');
    out.set('bbox', b.join(','));
    const a = +(q.get('age') || 6); if (!Number.isInteger(a) || a < 1 || a > 24) throw new Error('age: 1–24'); out.set('age', String(a));
  }
  out.set('format', 'json');
  return out.toString();
}

async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const h = cors(origin, env);
  if (request.method === 'OPTIONS') return new Response(null, { status: allowedOrigin(origin, env) ? 204 : 403, headers: h });
  if (request.method !== 'GET') return json({ error: 'GET only' }, 405, h);
  if (url.pathname === '/' || url.pathname === '/health') return json({ ok: true, service: 'aviation-planner weather proxy', routes: Object.keys(TTL).map((e) => '/awc/api/data/' + e) }, 200, h);
  const m = url.pathname.match(/^\/awc(?:\/api\/data)?\/([a-z]+)$/);
  if (!m) return json({ error: 'not found' }, 404, h);
  if (!allowedOrigin(origin, env)) return json({ error: 'origin not allowed' }, 403, h);
  const ep = m[1];
  if (!(ep in TTL)) return json({ error: 'endpoint not allowed' }, 400, h);
  let qs;
  try { qs = upstreamQuery(ep, url.searchParams); } catch (e) { return json({ error: e.message }, 400, h); }
  const upstream = `https://aviationweather.gov/api/data/${ep}?${qs}`;
  const cache = caches.default;
  const key = new Request(upstream);
  let res = await cache.match(key);
  let hit = 'HIT';
  if (!res) {
    hit = 'MISS';
    const r = await fetch(upstream, { headers: { 'User-Agent': 'aviation-planner-proxy (personal flight planning)', Accept: 'application/json' } });
    if (r.status === 204) res = new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    else if (!r.ok) return json({ error: `upstream HTTP ${r.status}` }, r.status === 429 ? 429 : 502, h);
    else res = new Response(await r.text(), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
    res.headers.set('Cache-Control', `public, max-age=${TTL[ep]}`);
    res.headers.set('X-Fetched-At', new Date().toISOString());
    ctx.waitUntil(cache.put(key, res.clone()));
  }
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(h)) out.headers.set(k, v);
  out.headers.set('Cache-Control', `public, max-age=${Math.min(TTL[ep], 120)}`);
  out.headers.set('X-Cache', hit);
  return out;
}

export default { fetch: (request, env, ctx) => handle(request, env, ctx).catch((e) => json({ error: String(e?.message || e) }, 502, cors(request.headers.get('Origin'), env))) };
