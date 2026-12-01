// Headless test of the v2 systems with ALL external services mocked (no real keys, no real proxy):
// weather via a fake proxy, openAIP, FAA NOTAM, Open-Meteo, OurAirports update guard, GPS, then offline re-check.
// Serve ./app first:  python3 -m http.server 4791 --directory app
import puppeteer from 'puppeteer-core';
const APP = process.env.APP_URL || 'http://localhost:4791/';
const ORIGIN = new URL(APP).origin;
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const ctx = await browser.createBrowserContext();
await ctx.overridePermissions(ORIGIN, ['geolocation']);
const page = await ctx.newPage();
await page.setViewport({ width: 1300, height: 900 });
const errors = [], hits = {};
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 12).join(' | ')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1; };
const txt = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, ' '));
const setVal = (sel, v) => page.$eval(sel, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
const click = (sel) => page.$eval(sel, (b) => b.click());

// ---------- mocks
const now = Math.floor(Date.now() / 1000);
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': 'last-modified' };
const J = (body, status = 200, extra = {}) => ({ status, headers: { ...cors, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
const METARS = { VTBS: 'METAR VTBS DDHHMMZ 18008KT 9999 FEW020 32/24 Q1009 NOSIG', VTCC: 'METAR VTCC DDHHMMZ 00000KT 2000 BR OVC006 22/21 Q1012', VTCL: 'METAR VTCL DDHHMMZ 36005KT 6000 SCT015 BKN025 24/20 Q1011' };
function mock(url, method) {
  const u = new URL(url);
  const count = (k) => (hits[k] = (hits[k] || 0) + 1);
  if (method === 'OPTIONS') return { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, HEAD' }, body: '' };
  if (u.hostname === 'proxy.test') {
    count('proxy');
    const ep = u.pathname.replace('/awc/api/data/', '');
    const ids = (u.searchParams.get('ids') || '').split(',');
    if (ep === 'metar') return J(ids.filter((i) => METARS[i]).map((i) => ({ icaoId: i, rawOb: METARS[i], obsTime: now - 600 })));
    if (ep === 'taf') return J(ids.filter((i) => METARS[i]).map((i) => ({ icaoId: i, rawTAF: `TAF ${i} 010500Z 0106/0212 18010KT 9999 FEW020 TEMPO 0110/0114 3000 TSRA BKN012CB`, issueTime: new Date((now - 3600) * 1000).toISOString() })));
    if (ep === 'isigmet') return J([{ firId: 'VTBB', firName: 'BANGKOK', seriesId: 'A1', hazard: 'TS', qualifier: 'EMBD', base: null, top: 45000, validTimeFrom: now - 600, validTimeTo: now + 7200, rawSigmet: 'VTBB SIGMET A1 VALID ... EMBD TS OBS ...', coords: [{ lat: 15, lon: 99 }, { lat: 15, lon: 101 }, { lat: 16.5, lon: 101 }, { lat: 16.5, lon: 99 }] }]);
    if (ep === 'pirep') return J([{ rawOb: 'UA /OV VTBS090020 /TM 0100 /FL085 /TP C172 /TB LGT', lat: 14, lon: 100.5, obsTime: now - 900, fltLvl: 85, acType: 'C172' }]);
    if (u.pathname === '/faa/notams') { count('faa'); return J({ items: [{ properties: { coreNOTAMData: { notam: { id: 'N1', number: 'A1234/26', icaoLocation: u.searchParams.get('icaoLocation'), text: 'RWY 01L/19R CLSD DUE MAINT', effectiveStart: '2026-12-01T00:00:00Z', effectiveEnd: '2026-12-05T00:00:00Z' } } } }] }); }
    return J({ error: 'unknown' }, 404);
  }
  if (u.hostname === 'api.core.openaip.net') {
    count('openaip');
    return J({ totalPages: 1, items: [{ _id: 'as-' + u.searchParams.get('bbox'), name: 'TEST CTR ' + u.searchParams.get('bbox'), type: 4, icaoClass: 3, lowerLimit: { value: 0, unit: 1, referenceDatum: 0 }, upperLimit: { value: 45, unit: 6, referenceDatum: 2 }, geometry: { type: 'Polygon', coordinates: [[[100.6, 13.5], [100.9, 13.5], [100.9, 13.9], [100.6, 13.9], [100.6, 13.5]]] } }] });
  }
  if (u.hostname === 'api.open-meteo.com' && u.pathname === '/v1/forecast') {
    count('winds');
    const lats = u.searchParams.get('latitude').split(','), vars = u.searchParams.get('hourly').split(',');
    const days = +u.searchParams.get('forecast_days') || 1; const t0 = new Date(); t0.setUTCHours(0, 0, 0, 0);
    const time = Array.from({ length: 24 * days }, (_, i) => new Date(t0.getTime() + i * 3600000).toISOString().slice(0, 13) + ':00');
    const one = { hourly: Object.fromEntries([['time', time], ...vars.map((v) => [v, time.map(() => (v.startsWith('wind_direction') ? 250 : v.startsWith('wind_speed') ? 20 : 12))])]) };
    return J(lats.length > 1 ? lats.map(() => one) : one);
  }
  if (u.hostname === 'api.open-meteo.com' && u.pathname === '/v1/elevation') {
    count('elev'); return J({ elevation: u.searchParams.get('latitude').split(',').map(() => 300) });
  }
  if (u.hostname === 'davidmegginson.github.io') {
    count('oa-' + method);
    const lm = { 'last-modified': new Date(Date.now() + 86400000).toUTCString() };
    if (method === 'HEAD') return { status: 200, headers: { ...cors, ...lm }, body: '' };
    return { status: 200, headers: { ...cors, ...lm, 'content-type': 'text/csv' }, body: '"id","ident","type","name"\n1,"XXXX","small_airport","Tiny"\n' };
  }
  if (/tile|arcgisonline/.test(u.hostname)) return 'abort';
  if (u.origin === ORIGIN || !/^https?:$/.test(u.protocol)) return null;
  count('unmocked:' + u.hostname); return 'abort';
}
await page.setRequestInterception(true);
page.on('request', (r) => {
  const m = mock(r.url(), r.method());
  if (m === null) return r.continue();
  if (m === 'abort') return r.abort();
  r.respond(m);
});
await page.setBypassServiceWorker(true); // interception sees every request while online

// ---------- settings: optional keys (fake values, stored locally only)
await page.goto(APP + '#/settings', { waitUntil: 'networkidle0' });
await page.type('#pxy', 'https://proxy.test'); await page.type('#oak', 'fake-openaip-key'); await page.type('#fid', 'fake-id'); await page.type('#fsec', 'fake-secret');
await click('#saveKeys'); await sleep(300);
await click('#testPxy'); await sleep(500);
ok((await txt('#keyMsg')).includes('✓'), 'proxy test button works against proxy');
await sleep(1500);
ok((await page.$$eval('#dsTable tbody tr', (r) => r.length)) === 7, 'data status table lists 4 datasets + wx + terrain + airspace');
ok(/airports.*49,?\d{3}/.test(await txt('#dsTable')), 'airports count shown');
ok(/\d{4} \(/.test(await txt('#airac')), 'AIRAC cycle shown');
const exportKeys = await page.evaluate(async () => { const { snapshot } = await import(document.querySelector('script[type=module]').src).catch(() => ({})); return snapshot ? Object.keys(await snapshot()) : null; });
// ---------- trip with airports + navaid
await page.goto(APP + '#/trips'); await sleep(500);
await page.type('#newName', 'V2 test VTBS-VTCC'); await click('#newBtn'); await sleep(800);
await page.type('#apQ', 'VTBS'); await click('#apAdd'); await sleep(500);
await page.type('#apQ', 'PSL'); await sleep(700);
ok(/📡 PSL/.test(await txt('#apSug')), 'navaid suggestion (PSL VOR) offered');
await page.$$eval('#apSug .sug', (s) => s.find((x) => x.textContent.includes('📡 PSL')).click()); await sleep(400);
await page.type('#apQ', 'VTCC'); await click('#apAdd'); await sleep(500);
ok((await page.$$eval('#wpList tbody tr', (r) => r.length)) === 3, '3 waypoints incl. navaid');
ok((await page.$$('.wp-icon.navaid')).length === 1, 'navaid marker style');
// airspace overlay
await click('#showAs'); await sleep(2500);
ok((hits.openaip || 0) >= 1, `openAIP fetched with key (${hits.openaip} cells)`);
ok((await page.$$('#map path.leaflet-interactive')).length >= 3, 'airspace polygons drawn');
await click('#showSig'); await sleep(1000);

// ---------- nav log: TOC/TOD + winds + night
await page.goto(APP + '#/navlog'); await sleep(800);
if (!(await page.$('.tbl.navlog:not(.simple)'))) { await click('#detailToggle'); await sleep(400); }
await setVal('[data-bind="etdUtc"]', '09:30'); await setVal('[data-bind="date"]', new Date().toISOString().slice(0, 10));
await setVal('[data-bind="fuel.onBoard"]', '150');
await page.type('#allAlt', '6500'); await click('#applyAll'); await sleep(300);
await page.$eval('[data-bind="vprofile.enabled"]', (e) => { e.checked = true; e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(500);
const sub = await page.$$eval('.tbl.navlog tr.sub', (r) => r.map((x) => x.textContent));
ok(sub.some((s) => /TOC/.test(s)) && sub.some((s) => /TOD/.test(s)), 'TOC/TOD rows in nav log');
await click('#windBtn'); await sleep(1500);
ok((hits.winds || 0) === 1, 'one Open-Meteo request for all legs');
const nav = await page.$$eval('.tbl.navlog tbody tr:not(.sub)', (r) => r.map((tr) => tr.textContent));
ok(nav.every((r) => r.includes('250/20')), 'forecast winds applied to legs');
ok(/🌙/.test(await txt('.tbl.navlog')), 'night flag on ETA (dep 09:30Z, arrive after civil dusk ~11:10Z)');
ok(/Sunrise|sunrise|ดวงอาทิตย์/.test(await txt('#out')), 'sun times card');
await sleep(2500); // auto-update: terrain fill & weather

// ---------- weather page
await page.goto(APP + '#/wx'); await sleep(2500);
const wx = await txt('#wxList');
ok(/VTBS/.test(wx) && /VTCC/.test(wx), 'METAR cards for trip airports');
ok(await page.$$eval('#wxList .cat', (c) => c.map((x) => x.textContent).includes('IFR') && c.map((x) => x.textContent).includes('VFR')), 'flight category badges (VTBS VFR, VTCC IFR)');
ok(/proxy/.test(await txt('#wxSrc')), 'source shows proxy');
ok(/ตัดเส้นทาง/.test(await txt('#sigList')), 'SIGMET intersecting route flagged');
ok(/C172/.test(await txt('#pirepList')), 'PIREP listed');
ok(/A1234\/26/.test(await txt('#notamBox')) && hits.faa >= 1, 'FAA NOTAM via proxy with user key');

// ---------- airport page + alternate finder
await page.goto(APP + '#/airport?id=VTCC'); await sleep(1500);
ok(/Chiang Mai/.test(await txt('#adetail')), 'airport details');
ok(/18\/36|36/.test(await txt('#adetail')) && /TWR|APP|GND/.test(await txt('#adetail')), 'runways + frequencies shown');
ok(/CMA/.test(await txt('#adetail')), 'nearby navaid CMA');
await setVal('#f_r', '150'); await setVal('#f_len', '5000'); await click('#f_go'); await sleep(1500);
const alts = await page.$$eval('#f_res tbody tr', (r) => r.map((x) => x.textContent));
ok(alts.length >= 2, `alternate finder results (${alts.length})`);
await page.$eval('#f_res [data-setalt]', (b) => b.click()); await sleep(500);
const altIdent = await page.evaluate(() => document.querySelector('#f_res tbody tr b').textContent);

// ---------- performance
await page.goto(APP + '#/perf'); await sleep(800);
await setVal('#p_apt', 'VTCC'); await click('#p_load'); await sleep(1200);
await click('#p_wx'); await sleep(400);
const pr = await txt('#p_res');
ok(/TORA|ระยะ/.test(pr) && /\d{3,4}\s*ft/.test(pr), 'takeoff performance computed with TORA comparison');

// ---------- FPL + briefing
await page.goto(APP + '#/fpl'); await sleep(800);
const fpl = await txt('#fplOut');
console.log('FPL:', fpl);
ok(/^\(FPL-[A-Z0-9]+-VG/.test(fpl) && /-VTBS0930/.test(fpl) && /PSL/.test(fpl) && new RegExp(`-VTCC\\d{4} ${altIdent}`).test(fpl), 'FPL message with navaid route and alternate');
await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
await click('#brief'); await sleep(1200);
const bp = await txt('#briefPack');
ok(/BRIEFING PACK/.test(bp) && /METAR VTBS/.test(bp) && /A1234\/26/.test(bp) && /Nav log/.test(bp), 'briefing pack contains FPL, nav log, weather, NOTAM');
ok(await page.evaluate(() => window.__printed === true), 'print triggered');

// ---------- logbook
await page.goto(APP + '#/log'); await sleep(600);
for (const [k, v] of [['offBlock', '09:30'], ['takeoff', '09:40'], ['landing', '11:35'], ['onBlock', '11:45'], ['fuelUsed', '95']]) await setVal(`[data-bind="actual.${k}"]`, v);
await sleep(300);
ok(/Block 2:15/.test(await txt('#actSum')) && /Air 1:55/.test(await txt('#actSum')), 'block/air time');
await click('#toLog'); await sleep(800);
ok((await page.$$eval('#list tbody tr', (r) => r.length)) === 1, 'logbook entry created');
ok(/Night 0:[1-9]\d/.test(await txt('#tot')), 'night time computed from civil twilight');
const csvs = [];
await page.exposeFunction('__dl', (n, t) => csvs.push([n, t]));
await page.evaluate(() => { const o = URL.createObjectURL; URL.createObjectURL = (b) => { b.text().then((t) => window.__dl(document.querySelector('a[download]')?.download || 'x', t)); return o(b); }; });
await click('#easa'); await click('#faa'); await sleep(600);
ok(csvs.length === 2 && csvs.some((c) => /Single-pilot SE/.test(c[1])) && csvs.some((c) => /ASEL/.test(c[1])), 'EASA + FAA CSV export');

// ---------- GPS (mock geolocation)
await page.goto(APP + '#/route'); await sleep(1200);
await page.setGeolocation({ latitude: 13.9, longitude: 100.75, accuracy: 10 });
await click('#gpsBtn'); await sleep(1200);
await sleep(1500); await page.setGeolocation({ latitude: 13.92, longitude: 100.74, accuracy: 10 }); await sleep(1500);
const gps = await txt('#gpsInfo');
console.log('GPS:', gps);
ok(/XTK/.test(gps) && /PSL/.test(gps) && /ETA/.test(gps), 'GPS panel: XTK, next waypoint, ETA');
await click('#gpsBtn');

// ---------- dataset auto-update guard (mocked OurAirports returns a tiny file -> must NOT replace)
await page.goto(APP + '#/settings'); await sleep(800);
await click('#updNow'); await sleep(6000);
const ds = await txt('#dsTable');
ok(hits['oa-HEAD'] >= 4, 'dataset HEAD checks (Last-Modified)');
ok(/ไม่แทนที่/.test(ds) && /มากับแอป/.test(ds), 'suspicious small update refused, bundled data kept');
ok(/49,?\d{3}/.test(ds), 'airport count unchanged');

// ---------- secrets never in backup/sync payload
const snap = await page.evaluate(async () => {
  const req = indexedDB.open('aviation-planner');
  const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
  const stores = ['trips', 'aircraft', 'formulas', 'logbook'];
  const out = {};
  for (const s of stores) out[s] = await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
  return JSON.stringify(out);
});
ok(!/fake-openaip-key|fake-secret|fake-id|proxy\.test/.test(snap), 'keys/proxy are not in synced stores');

// ---------- offline re-check with the service worker
await page.setBypassServiceWorker(false);
await page.goto(APP + '#/trips', { waitUntil: 'networkidle0' }); await sleep(1500);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1000);
ok(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active), 'service worker active');
await page.setOfflineMode(true);
await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(1500);
await page.goto(APP + '#/wx'); await sleep(1500);
ok(/ออฟไลน์/.test(await txt('#wxSrc')) && /METAR VTBS/.test(await txt('#wxList')), 'weather cache shown offline with age');
await page.goto(APP + '#/airport?id=VTCC'); await sleep(1500);
ok(/Chiang Mai/.test(await txt('#adetail')), 'airport details offline');
await page.goto(APP + '#/fpl'); await sleep(800);
ok(/FPL-/.test(await txt('#fplOut')), 'FPL offline');
await page.goto(APP + '#/log'); await sleep(800);
ok((await page.$$eval('#list tbody tr', (r) => r.length)) === 1, 'logbook offline');
await page.goto(APP + '#/route'); await sleep(1500);
ok((await page.$$('#map path.leaflet-interactive')).length >= 3, 'airspace overlay from cache offline');
await page.setGeolocation({ latitude: 14.5, longitude: 100.5, accuracy: 10 });
await click('#gpsBtn'); await sleep(1500);
ok(/XTK/.test(await txt('#gpsInfo')), 'GPS works offline');
await page.setOfflineMode(false);
// mobile screenshots
await page.setViewport({ width: 390, height: 844, isMobile: true });
for (const p of ['wx', 'airport?id=VTCC', 'fpl', 'log', 'perf']) { await page.goto(APP + '#/' + p); await sleep(900); await page.screenshot({ path: `/tmp/v2-m-${p.split('?')[0]}.png` }); }
await page.setViewport({ width: 1300, height: 900 });
for (const p of ['wx', 'airport?id=VTCC', 'fpl', 'log', 'perf', 'settings', 'navlog']) { await page.goto(APP + '#/' + p); await sleep(1200); await page.screenshot({ path: `/tmp/v2-${p.split('?')[0]}.png`, fullPage: true }); }

console.log('mock hits:', hits);
const bad = errors.filter((e) => !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED|net::/.test(e));
console.log('console errors:', bad);
ok(bad.length === 0, 'no JS errors');
ok(!Object.keys(hits).some((k) => k.startsWith('unmocked')), 'no unmocked external requests');
await browser.close();
