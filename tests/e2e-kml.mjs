// Headless test of KML/KMZ import (serve ./app first, or APP_URL=...). Uses tests/fixtures/sample.kml.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
const APP = process.env.APP_URL || 'http://localhost:4791/';
const kmlPath = new URL('./fixtures/sample.kml', import.meta.url).pathname;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kml-'));
const kmzPath = path.join(tmp, 'sample.kmz');
fs.writeFileSync(kmzPath, zipSync({ 'doc.kml': strToU8(fs.readFileSync(kmlPath, 'utf8')), 'files/x.png': new Uint8Array([1]) }));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage(); await page.setViewport({ width: 1300, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const click = (sel) => page.$eval(sel, (b) => b.click());
page.on('dialog', (d) => d.accept());
await page.goto(APP, { waitUntil: 'networkidle0' });
await page.type('#newName', 'KML test'); await click('#newBtn'); await sleep(800);
await page.type('#apQ', 'VTCL'); await click('#apAdd'); await sleep(600);
// KML upload
await (await page.$('#kmlFile')).uploadFile(kmlPath); await sleep(2500);
let prev = await page.$eval('#kmlPrev', (e) => e.innerText);
console.log(prev.replace(/\s+/g, ' ').slice(0, 500));
const rows = await page.$$eval('#kmlPrev tbody tr', (r) => r.length);
ok(rows === 6, `6 named points in preview (got ${rows})`);
ok(/✈ VTBS/.test(prev) && /✈ VTBD/.test(prev) && /✈ VTCC/.test(prev), 'ICAO name matches (exact lower-case, "VTBD - Don Mueang", "VTCC Chiang Mai")');
ok(/📡 BKK/.test(prev) && /CH 124X/.test(prev), 'navaid ident match BKK with channel');
ok(/⚠.*VTBD/.test(prev), '>2 NM coordinate warning for VTBD');
ok(/1500 ft/.test(prev), 'altitude from KML kept');
await click('#kmlLines'); await sleep(1200);
ok((await page.$$eval('#kmlPrev tbody tr', (r) => r.length)) === 11, 'line/track vertices added when enabled (5 extra)');
await click('#kmlLines'); await sleep(1200);
// deselect the "Multi" point (last), reverse, replace route
await page.$eval('#kmlPrev [data-ki="5"]', (c) => c.click()); await sleep(100);
await click('#kmlRev'); await sleep(300);
await click('#kmlReplace'); await sleep(1200);
const wl = await page.$$eval('#wpList tbody tr', (r) => r.map((tr) => tr.children[1].textContent.trim()));
console.log('route:', wl);
ok(wl.length === 5, 'replace: 5 selected points (VTCL replaced)');
ok(/Chiang Mai/.test(wl[0]) && /Suvarnabhumi/.test(wl[4]), 'reversed order, airports use database names');
ok(/Ayutthaya VRP/.test(wl.join('|')) && /VOR/.test(wl.join('|')), 'coordinate point and navaid imported');
const alt = await page.evaluate(async () => new Promise((res) => { const rq = indexedDB.open('aviation-planner'); rq.onsuccess = () => { const g = rq.result.transaction('trips').objectStore('trips').getAll(); g.onsuccess = () => { const t = g.result.find((x) => x.name === 'KML test'); res(t.waypoints.map((w) => [w.ident, w.kind, w.alt, w.lat])); }; }; }));
console.log('stored:', JSON.stringify(alt));
ok(alt.some((w) => w[0] === 'VTBD' && w[1] === 'airport' && Math.abs(w[3] - 13.9126) < 0.01), 'VTBD uses database coordinates');
ok(alt.some((w) => /Ayutthaya/.test(w[0]) && w[2] === 1500), 'planned altitude hint 1500 ft');
// overlay only
await click('#kmlOverlay'); await sleep(800);
ok((await page.$$('#map path.leaflet-interactive')).length >= 5, 'overlay lines/polygon drawn');
ok(/Training trip/.test(await page.$eval('#kmlOvList', (e) => e.textContent)), 'overlay listed');
// KMZ, append
await (await page.$('#kmlFile')).uploadFile(kmzPath); await sleep(2500);
ok((await page.$$eval('#kmlPrev tbody tr', (r) => r.length)) === 6, 'KMZ parsed');
await page.$$eval('#kmlPrev [data-ki]', (cs) => cs.forEach((c, i) => { if (i !== 0) c.click(); })); await sleep(100);
await click('#kmlAppend'); await sleep(800);
ok((await page.$$eval('#wpList tbody tr', (r) => r.length)) === 6, 'append one point from KMZ');
// export
const cdp = await page.createCDPSession(); await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: tmp });
await click('#kmlExport'); await sleep(1500);
const f = fs.readdirSync(tmp).find((x) => x.endsWith('.kml'));
ok(f && /<Placemark><name>VTCC<\/name>/.test(fs.readFileSync(path.join(tmp, f), 'utf8')), 'route exported as KML ' + f);
// reload: overlay persisted, offline
await page.setOfflineMode(true); await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(2500);
ok(/Training trip/.test(await page.$eval('#kmlOvList', (e) => e.textContent)), 'overlay persisted + works offline');
await (await page.$('#kmlFile')).uploadFile(kmlPath); await sleep(2000);
ok((await page.$$eval('#kmlPrev tbody tr', (r) => r.length)) === 6 && /✈ VTBS/.test(await page.$eval('#kmlPrev', (e) => e.innerText)), 'import works offline');
console.log('errors', errors); ok(!errors.length, 'no JS errors');
await browser.close();
