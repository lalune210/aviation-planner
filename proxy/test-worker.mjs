// Node harness for the Cloudflare Worker (mocked fetch + caches). No network.
import assert from 'node:assert/strict';
const calls = [];
const store = new Map();
globalThis.caches = { default: { match: async (r) => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res); } } };
globalThis.fetch = async (u) => {
  calls.push(String(u));
  if (String(u).startsWith('https://aviationweather.gov/api/data/metar')) return new Response(JSON.stringify([{ icaoId: 'VTBS', rawOb: 'METAR VTBS 010000Z 06005KT 9999 FEW020 27/22 Q1012 NOSIG' }]), { status: 200 });
  if (String(u).startsWith('https://aviationweather.gov/api/data/taf')) return new Response(null, { status: 204 });
  return new Response('nope', { status: 500 });
};
const { default: worker } = await import('./cloudflare-worker.js');
const ctx = { waitUntil: (p) => p };
const env = {};
const O = 'https://lalune210.github.io';
const req = (path, origin = O, method = 'GET') => new Request('https://proxy.example' + path, { method, headers: origin ? { Origin: origin } : {} });

let r = await worker.fetch(req('/awc/api/data/metar?ids=vtbs&format=json'), env, ctx);
assert.equal(r.status, 200); assert.equal(r.headers.get('access-control-allow-origin'), O); assert.equal(r.headers.get('x-cache'), 'MISS');
assert.equal((await r.json())[0].icaoId, 'VTBS');
assert.equal(calls[0], 'https://aviationweather.gov/api/data/metar?ids=VTBS&format=json', 'canonical upstream URL');
r = await worker.fetch(req('/awc/api/data/metar?format=json&ids=VTBS'), env, ctx);
assert.equal(r.headers.get('x-cache'), 'HIT'); assert.equal(calls.length, 1, 'second call served from Cache API');
r = await worker.fetch(req('/awc/metar?ids=VTBS'), env, ctx); assert.equal(r.status, 200, 'short form');
r = await worker.fetch(req('/awc/api/data/taf?ids=KJFK,VTBS&format=json'), env, ctx); assert.equal(r.status, 200); assert.deepEqual(await r.json(), [], '204 -> []');
for (const bad of ['/awc/api/data/metar?ids=VTBS;DROP', '/awc/api/data/metar?ids=', '/awc/api/data/metar?ids=VTBS&format=xml', '/awc/api/data/metar?ids=VTBS&url=http://x',
  '/awc/api/data/metar?ids=VTBS&hours=99', '/awc/api/data/pirep?bbox=1,2,3', '/awc/api/data/pirep?bbox=0,0,80,170&format=json', '/awc/api/data/stationinfo?ids=VTBS'])
  assert.equal((await worker.fetch(req(bad), env, ctx)).status, 400, 'reject ' + bad);
r = await worker.fetch(req('/awc/api/data/pirep?bbox=5,97,21,106&age=6&format=json'), env, ctx); assert.equal(r.status, 502, 'upstream error surfaced');
r = await worker.fetch(req('/faa/notams?icaoLocation=VTBS'), env, ctx); assert.equal(r.status, 404, 'no other upstreams');
r = await worker.fetch(req('/https://example.com/'), env, ctx); assert.equal(r.status, 404, 'not an open proxy');
r = await worker.fetch(req('/awc/api/data/metar?ids=VTBS', 'https://evil.example'), env, ctx); assert.equal(r.status, 403, 'origin allowlist'); assert.equal(r.headers.get('access-control-allow-origin'), null);
r = await worker.fetch(req('/awc/api/data/metar?ids=VTBS', null), env, ctx); assert.equal(r.status, 403, 'no Origin -> 403');
r = await worker.fetch(req('/awc/api/data/metar?ids=VTBS', 'http://localhost:4791'), env, ctx); assert.equal(r.status, 200, 'localhost allowed for tests');
r = await worker.fetch(req('/awc/api/data/metar', O, 'OPTIONS'), env, ctx); assert.equal(r.status, 204);
r = await worker.fetch(req('/awc/api/data/metar', O, 'POST'), env, ctx); assert.equal(r.status, 405);
console.log('proxy worker: all PASS');
