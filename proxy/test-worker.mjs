// Node harness for the Cloudflare Worker (mocked fetch + caches). No network, nothing deployed.
import assert from 'node:assert/strict';
const calls = [];
const store = new Map();
globalThis.caches = { default: { match: async (r) => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res); } } };
globalThis.fetch = async (u, init = {}) => {
  calls.push({ u: String(u), h: init.headers || {} });
  if (String(u).startsWith('https://aviationweather.gov/api/data/metar')) return new Response(JSON.stringify([{ icaoId: 'VTBS', rawOb: 'METAR VTBS 010000Z 06005KT 9999 FEW020 27/22 Q1012 NOSIG' }]), { status: 200, headers: { 'content-type': 'application/json' } });
  if (String(u).startsWith('https://external-api.faa.gov/')) return new Response(JSON.stringify({ items: [] }), { status: 200 });
  return new Response('nope', { status: 500 });
};
const { default: worker } = await import('./cloudflare-worker.js');
const ctx = { waitUntil: (p) => p };
const env = { ALLOWED_ORIGINS: 'https://lalune210.github.io' };
const req = (path, h = {}) => new Request('https://proxy.example' + path, { headers: { Origin: 'https://lalune210.github.io', ...h } });

let r = await worker.fetch(req('/awc/api/data/metar?ids=VTBS&format=json'), env, ctx);
assert.equal(r.status, 200); assert.equal(r.headers.get('access-control-allow-origin'), 'https://lalune210.github.io');
assert.equal((await r.json())[0].icaoId, 'VTBS');
r = await worker.fetch(req('/awc/api/data/metar?ids=VTBS&format=json'), env, ctx);
assert.equal(r.status, 200); assert.equal(calls.length, 1, 'second call served from edge cache');
r = await worker.fetch(req('/awc/metar?ids=VTBS&format=json'), env, ctx); assert.equal(r.status, 200, 'short form');
r = await worker.fetch(req('/awc/api/data/../../evil'), env, ctx); assert.notEqual(r.status, 200);
r = await worker.fetch(req('/awc/api/data/secret'), env, ctx); assert.equal(r.status, 400, 'endpoint allowlist');
r = await worker.fetch(req('/https://example.com/'), env, ctx); assert.equal(r.status, 404, 'not an open proxy');
r = await worker.fetch(new Request('https://proxy.example/awc/api/data/metar?ids=VTBS', { headers: { Origin: 'https://evil.example' } }), env, ctx); assert.equal(r.status, 403, 'origin allowlist');
r = await worker.fetch(new Request('https://proxy.example/awc/api/data/metar', { method: 'OPTIONS', headers: { Origin: 'https://lalune210.github.io' } }), env, ctx);
assert.equal(r.status, 204); assert.match(r.headers.get('access-control-allow-headers'), /x-faa-client-id/);
r = await worker.fetch(req('/faa/notams?icaoLocation=VTBS'), env, ctx); assert.equal(r.status, 400, 'FAA keys required');
r = await worker.fetch(req('/faa/notams?icaoLocation=VTBS', { 'x-faa-client-id': 'fake-id', 'x-faa-client-secret': 'fake-secret' }), env, ctx);
assert.equal(r.status, 200); const last = calls.at(-1); assert.equal(last.h.client_id, 'fake-id'); assert.match(last.u, /icaoLocation=VTBS/);
r = await worker.fetch(req('/awc/api/data/metar?ids=X'), { ALLOWED_ORIGINS: '*' }, ctx); assert.equal(r.headers.get('access-control-allow-origin'), '*');
console.log('proxy worker: all PASS');
