// Two-"device" sync test against a MOCKED GitHub Gist API (no real token / network to GitHub).
import puppeteer from 'puppeteer-core';
const APP = process.env.APP_URL || 'http://localhost:4791/';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
let gist = null; // server-side state of the mock
const calls = [];
async function device() {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = new URL(req.url());
    if (u.hostname !== 'api.github.com') return req.continue();
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS' };
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: cors });
    calls.push(req.method() + ' ' + u.pathname + ' auth=' + (req.headers()['authorization'] || ''));
    const json = (status, body) => req.respond({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
    if (u.pathname === '/gists' && req.method() === 'GET') return json(200, gist ? [{ id: 'g1', files: { 'aviation-planner-sync.json': {} } }] : []);
    if (u.pathname === '/gists' && req.method() === 'POST') { const b = JSON.parse(req.postData()); ok(b.public === false, 'gist created as secret'); gist = b.files['aviation-planner-sync.json'].content; return json(201, { id: 'g1' }); }
    if (u.pathname === '/gists/g1' && req.method() === 'GET') return json(200, { id: 'g1', files: { 'aviation-planner-sync.json': { content: gist, truncated: false } } });
    if (u.pathname === '/gists/g1' && req.method() === 'PATCH') { gist = JSON.parse(req.postData()).files['aviation-planner-sync.json'].content; return json(200, { id: 'g1' }); }
    return json(404, {});
  });
  await page.goto(APP, { waitUntil: 'networkidle0' });
  return page;
}
const configure = async (page) => {
  await page.goto(APP + '#/settings'); await sleep(400);
  await page.type('#tok', 'fake-test-token'); await page.$eval('#saveSync', (b) => b.click()); await sleep(1500);
};
const A = await device();
await A.type('#newName', 'Synced trip from A'); await A.click('#newBtn'); await sleep(800);
await configure(A);
ok(!!gist && gist.includes('Synced trip from A'), 'device A pushed trip to gist');
const B = await device();
await configure(B);
await B.goto(APP + '#/trips'); await sleep(600);
ok((await B.$eval('#tripList', (e) => e.textContent)).includes('Synced trip from A'), 'device B pulled trip from gist');
// B edits name -> push; A pulls
await B.$eval('#tripList [data-open]', (b) => b.click()); await sleep(600);
await B.goto(APP + '#/navlog'); await sleep(500);
await B.$eval('[data-bind="name"]', (e) => { e.value = 'Renamed on B'; e.dispatchEvent(new Event('change', { bubbles: true })); });
await sleep(700);
await B.goto(APP + '#/settings'); await sleep(300); await B.$eval('#syncNow', (b) => b.click()); await sleep(1500);
ok(gist.includes('Renamed on B'), 'B edit pushed');
await A.goto(APP + '#/settings'); await sleep(300); await A.$eval('#syncNow', (b) => b.click()); await sleep(1500);
await A.goto(APP + '#/trips'); await sleep(500);
ok((await A.$eval('#tripList', (e) => e.textContent)).includes('Renamed on B'), 'A received B edit (LWW)');
// offline queue: A goes offline, edits, comes back online -> auto push
await A.setOfflineMode(true);
await A.goto(APP + '#/notes'); await sleep(500);
await A.type('#ck_text', 'offline item'); await A.$eval('#addCk', (b) => b.click()); await sleep(800);
ok(!gist.includes('offline item'), 'offline edit not pushed while offline');
await A.setOfflineMode(false); await A.evaluate(() => window.dispatchEvent(new Event('online'))); await sleep(2500);
ok(gist.includes('offline item'), 'queued edit pushed after reconnect');
ok(calls.every((c) => c.includes('Bearer fake-test-token')), 'token only sent to api.github.com as Bearer');
ok(!JSON.parse(gist).records.trips.some((t) => JSON.stringify(t).includes('fake-test-token')), 'token not in synced data');
await browser.close();
