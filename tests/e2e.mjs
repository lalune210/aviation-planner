// Headless smoke test: node tests/e2e.mjs (serve ./app on :4173 first)
import puppeteer from 'puppeteer-core';
const APP = process.env.APP_URL || 'http://localhost:4791/';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1300, height: 900 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('console', (m) => { if (m.type() === 'warn' && !/apple-mobile/.test(m.text())) console.log('warn:', m.text()); });
page.on('response', (r) => { if (r.url().includes('open-meteo')) console.log('elev resp', r.status(), new Date().toISOString().slice(14, 19)); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1; };

await page.goto(APP, { waitUntil: 'networkidle0' });
ok(await page.$eval('.page-trips h2', (e) => e.textContent.includes('ทริป')), 'trips page renders');
await page.type('#newName', 'VTBS-VTCC test');
await page.click('#newBtn'); await sleep(800);
ok((await page.url()).includes('#/route'), 'navigated to route page');
for (const code of ['VTBS', 'VTPM', 'VTCC']) { await page.type('#apQ', code); await page.click('#apAdd'); await sleep(600); }
await page.type('#llQ', `16°00'00"N 100°00'00"E`); await page.type('#llName', 'DMS1'); await page.click('#llAdd'); await sleep(300);
let rows = await page.$$eval('#wpList tbody tr', (r) => r.length);
ok(rows === 4, `4 waypoints listed (got ${rows})`);
// remove DMS point (index 3)
await page.click('[data-rm="3"]'); await sleep(200);
await page.type('#altQ', 'VTCL'); await page.click('#altSet'); await sleep(500);
ok((await page.$eval('#altInfo', (e) => e.textContent)).includes('VTCL'), 'alternate set');
ok(await page.$$eval('.leaflet-marker-icon', (m) => m.length) >= 3, 'map markers drawn');
if (!process.env.SKIP_V3) {
// v3: radial/DME waypoint from a navaid (BKK VOR-DME, station var used) and from an airport
await page.type('#rdRef', 'BKK'); await page.type('#rdRad', '045'); await page.type('#rdDme', '25'); await sleep(1500);
const rdInfo = await page.$eval('#rdInfo', (e) => e.textContent);
console.log('rdInfo:', rdInfo);
ok(/BKK R045\/25/.test(rdInfo) && !(await page.$eval('#rdAdd', (b) => b.disabled)), 'radial/DME preview from BKK');
await page.click('#rdAdd'); await sleep(400);
let wl = await page.$eval('#wpList', (e) => e.textContent);
ok(/BKK R045\/25/.test(wl), 'radial/DME waypoint added to route');
await page.type('#rdShow', 'BKK'); await page.$eval('#rdShow', (e) => e.dispatchEvent(new Event('change', { bubbles: true }))); await sleep(800);
wl = await page.$eval('#wpList', (e) => e.textContent);
console.log('wpList with R/DME:', wl.replace(/\s+/g, ' ').slice(0, 400));
ok(/R045 \/ 25\.0/.test(wl), 'R/DME column shows R045 / 25.0 for that point');
await page.$eval('[data-rm="3"]', (b) => b.click()); await sleep(300);
ok((await page.$$eval('#wpList tbody tr', (r) => r.length)) === 3, 'radial point removed again');
await page.$eval('#rdShow', (e) => { e.value = ''; e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(300);
// v3: measure tool
await page.click('#measBtn'); await sleep(200);
const mb = await page.$eval('#map', (e) => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
const before = await page.$$eval('#wpList tbody tr', (r) => r.length);
for (const [fx, fy] of [[0.3, 0.4], [0.7, 0.4], [0.7, 0.7]]) { await page.mouse.click(mb.x + mb.w * fx, mb.y + mb.h * fy); await sleep(700); }
const mt = await page.$eval('#measInfo', (e) => e.textContent);
console.log('measure:', mt.replace(/\s+/g, ' ').slice(0, 200));
ok((await page.$$eval('#measInfo tbody tr', (r) => r.length)) === 2 && /รวม/.test(mt) && /°M/.test(mt), 'measure: 2 segments with true/mag bearing and total');
ok((await page.$$eval('#wpList tbody tr', (r) => r.length)) === before, 'measuring does not add waypoints');
await page.click('#measClr'); await page.click('#measBtn'); await sleep(200);
}
await page.goto(APP + '#/navlog'); await sleep(800);
await page.$eval('[data-bind="etdUtc"]', (e) => { e.value = '01:30'; e.dispatchEvent(new Event('change', { bubbles: true })); });
await page.$eval('[data-bind="fuel.onBoard"]', (e) => { e.value = '50'; e.dispatchEvent(new Event('change', { bubbles: true })); });
await page.type('#allAlt', '6500'); await page.type('#allWd', '270'); await page.type('#allWs', '15'); await page.click('#applyAll'); await sleep(400);
// v3: simple flight log by default
const simp = await page.$$eval('.tbl.navlog.simple tbody tr', (r) => r.map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()));
console.log('simple log:', JSON.stringify(simp));
ok(simp.length === 2 && (await page.$eval('.tbl.navlog.simple thead', (e) => e.textContent)).match(/MH.*MC.*Dist.*ETE.*Σ.*ใช้.*เหลือ/), 'simple flight log: MH, MC, dist, ETE, Σ, fuel used, remaining');
ok(/เหลือที่ปลายทาง/.test(await page.$eval('.fuelsum', (e) => e.textContent)), 'fuel remaining at destination badge');
await page.click('#detailToggle'); await sleep(500);
const nav = await page.$$eval('.tbl.navlog tbody tr', (r) => r.map((tr) => [...tr.children].map((td) => td.textContent.trim())));
console.log('navlog rows:', JSON.stringify(nav));
ok(nav.length === 2, 'two legs in nav log');
ok(await page.$$eval('.dh', (d) => d.length) === 2, 'two doghouse boxes');
const fuelTxt = await page.$eval('.tbl.fuel', (e) => e.textContent);
ok(/Final reserve/.test(fuelTxt) && /Margin/.test(fuelTxt), 'fuel summary present');
// terrain (online, Open-Meteo)
await page.$eval('#terrBtn', (b) => b.click());
for (let i = 0; i < 70; i++) { await sleep(1000); const m = await page.$$eval('.tbl.navlog tbody tr', (r) => r.map((tr) => tr.children[2].textContent.trim())); if (m.every((x) => /^\d+$/.test(x))) break; }
const msa = await page.$$eval('.tbl.navlog tbody tr', (r) => r.map((tr) => tr.children[2].textContent.trim()));
console.log('MSA column:', msa);
ok(msa.every((x) => /^\d+$/.test(x)), 'terrain MSA fetched for all legs');
ok(!!(await page.$('svg.profile')), 'vertical profile rendered');
// W&B
await page.goto(APP + '#/wb'); await sleep(600);
const inputs = await page.$$('.load');
await inputs[0].type('340'); await inputs[1].type('150'); await inputs[2].type('50'); await sleep(300);
const wbTxt = await page.$eval('#res', (e) => e.textContent);
console.log('W&B takeoff row:', await page.$eval('#res tfoot tr.total', (e) => e.textContent.replace(/\s+/g, ' ')));
ok(/อยู่ในขีดจำกัด|outside|>/.test(wbTxt), 'W&B result shown'); ok(!!(await page.$('svg.envchart circle')), 'envelope chart rendered');
// Calculator
await page.goto(APP + '#/calc'); await sleep(500);
await page.type('#expr', '120*1.852'); await page.keyboard.press('Enter'); await sleep(200);
ok((await page.$eval('#calcRes', (e) => e.textContent)).includes('222.24'), 'basic calculator 120*1.852 = 222.24');
await page.click('[data-f="builtin-wind"]'); await sleep(300);
for (const [k, v] of [['tc', 120], ['tas', 110], ['wd', 210], ['ws', 25]]) await page.type(`[data-in="${k}"]`, String(v));
await sleep(300);
const fout = await page.$eval('#fout', (e) => e.textContent.replace(/\s+/g, ' '));
console.log('wind formula output:', fout);
ok(/13\.1365/.test(fout) && /107\.12/.test(fout), 'wind formula WCA 13.14 / GS 107.1');
// user formula
await page.$eval('#newF', (b) => b.click()); await sleep(300);
await page.type('#f_name', 'ทดสอบ'); await page.$eval('#f_save', (b) => b.click()); await sleep(500);
ok((await page.$$eval('.fitem', (f) => f.map((x) => x.textContent))).includes('ทดสอบ'), 'custom formula saved');
// Notes
await page.goto(APP + '#/notes'); await sleep(400);
await page.type('#ct_name', 'Chiang Mai FBO'); await page.type('#ct_phone', '+66 53 000 000'); await page.click('#addContact'); await sleep(300);
await page.click('#loadDef'); await sleep(300);
ok((await page.$$eval('[data-chk]', (c) => c.length)) >= 10, 'checklist loaded');
ok(!!(await page.$('a[href^="tel:+6653"]')), 'contact tel link');
// offline tiles (Esri, small area)
await page.goto(APP + '#/route'); await sleep(800);
await page.select('#olLayer', 'esri');
await page.$eval('#olZmin', (e) => { e.value = '6'; e.dispatchEvent(new Event('change')); });
await page.$eval('#olZmax', (e) => { e.value = '8'; e.dispatchEvent(new Event('change')); });
console.log('tile estimate:', await page.$eval('#olEst', (e) => e.textContent));
await page.$eval('#olGo', (b) => b.click()); await sleep(12000);
ok((await page.$eval('#olAreas', (e) => e.textContent)).includes('tiles'), 'offline area saved');
const tileCount = await page.evaluate(async () => (await (await caches.open('ap-tiles-v1')).keys()).length);
ok(tileCount > 5, `tiles cached (${tileCount})`);
// SW + offline
await page.goto(APP + '#/trips', { waitUntil: 'networkidle0' }); await sleep(1500);
const swOk = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!(r && r.active); });
ok(swOk, 'service worker active');
await page.reload({ waitUntil: 'networkidle0' }); await sleep(800);
await page.setOfflineMode(true);
await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(1500);
ok(await page.$eval('#netBadge', (e) => e.textContent.includes('ออฟไลน์')), 'offline badge');
ok((await page.$$eval('.page-trips .item', (i) => i.length)) >= 1, 'app + data load offline');
await page.goto(APP + '#/route'); await sleep(800);
await page.type('#apQ', 'VTSP'); await sleep(800);
ok((await page.$eval('#apSug', (e) => e.textContent)).includes('Phuket'), 'airport search works offline');
await page.goto(APP + '#/navlog'); await sleep(800);
ok((await page.$$eval('.tbl.navlog tbody tr', (r) => r.length)) === 2, 'nav log works offline (terrain cached)');
const offTile = await page.evaluate(async () => { const k = (await (await caches.open('ap-tiles-v1')).keys())[0].url; const r = await fetch(k); return r.status + ' ' + (await r.blob()).size; });
ok(/^200 \d{3,}/.test(offTile), 'cached tile served by SW while offline (' + offTile + ')');
await page.setOfflineMode(false);
console.log('console errors:', errors.filter((e) => !/tile|Failed to load resource/.test(e)));
// aviationweather.gov has no CORS: the browser logs the blocked direct call (expected; the app falls back to proxy/snapshot)
ok(errors.filter((e) => !/tile|Failed to load resource|ERR_INTERNET_DISCONNECTED|aviationweather\.gov.*CORS policy/.test(e)).length === 0, 'no JS errors');
await page.setViewport({ width: 390, height: 844, isMobile: true });
await page.goto(APP + '#/navlog'); await sleep(800);
await page.screenshot({ path: '/tmp/ap-mobile.png' });
await page.setViewport({ width: 1300, height: 900 });
await page.goto(APP + '#/route'); await sleep(2500);
await page.screenshot({ path: '/tmp/ap-route.png' });
await page.goto(APP + '#/navlog'); await sleep(800);
await page.screenshot({ path: '/tmp/ap-navlog.png', fullPage: true });
await page.goto(APP + '#/wb'); await sleep(800);
await page.screenshot({ path: '/tmp/ap-wb.png', fullPage: true });
await page.goto(APP + '#/navlog'); await sleep(500);
await page.pdf({ path: '/tmp/ap-navlog.pdf', format: 'A4', landscape: true, printBackground: true });
await browser.close();
