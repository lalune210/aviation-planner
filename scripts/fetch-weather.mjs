// Build-time weather snapshot (runs in GitHub Actions on a free schedule, or locally): fetches METAR/TAF for the
// stations in wx-config.json plus international SIGMETs and PIREPs from the free NOAA aviationweather.gov Data API,
// and writes <out>/wx/latest.json, which the app reads same-origin when it has no proxy. 4 requests per run.
// Usage: node scripts/fetch-weather.mjs [outDir=app]
import fs from 'node:fs'; import path from 'node:path';
const root = new URL('..', import.meta.url).pathname;
const out = path.resolve(root, process.argv[2] || 'app');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'wx-config.json'), 'utf8'));
const AWC = process.env.AWC_BASE || 'https://aviationweather.gov/api/data/';
const ids = [...new Set(cfg.stations.map((s) => s.toUpperCase()))].slice(0, 400).join(',');
async function get(p) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(AWC + p, { headers: { 'User-Agent': 'aviation-planner snapshot (github actions, personal use)' } });
      if (r.status === 204) return [];
      if (r.ok) return await r.json();
      if (r.status !== 429 && r.status < 500) throw new Error(p + ' HTTP ' + r.status);
    } catch (e) { if (i === 2) throw e; }
    await new Promise((s) => setTimeout(s, 2000 * (i + 1)));
  }
  return [];
}
const b = cfg.pirepBbox;
const result = { generated: new Date().toISOString(), source: 'aviationweather.gov (NOAA) – snapshot', stations: ids.split(',') };
const errors = [];
for (const [k, p] of [['metars', `metar?ids=${ids}&format=json`], ['tafs', `taf?ids=${ids}&format=json`], ['isigmets', 'isigmet?format=json'], ['pireps', b ? `pirep?bbox=${b.join(',')}&age=6&format=json` : null]]) {
  if (!p) continue;
  try { result[k] = await get(p); } catch (e) { errors.push(String(e.message || e)); result[k] = []; }
}
// keep only fields the app uses (smaller file)
result.metars = result.metars.map(({ icaoId, rawOb, obsTime }) => ({ icaoId, rawOb, obsTime }));
result.tafs = result.tafs.map(({ icaoId, rawTAF, issueTime, validTimeFrom }) => ({ icaoId, rawTAF, issueTime, validTimeFrom }));
result.pireps = (result.pireps || []).map(({ rawOb, lat, lon, obsTime, fltLvl, acType }) => ({ rawOb, lat, lon, obsTime, fltLvl, acType }));
if (errors.length) result.errors = errors;
fs.mkdirSync(path.join(out, 'wx'), { recursive: true });
fs.writeFileSync(path.join(out, 'wx', 'latest.json'), JSON.stringify(result));
console.log(`wx snapshot: ${result.metars.length} METAR, ${result.tafs.length} TAF, ${result.isigmets.length} SIGMET, ${result.pireps.length} PIREP${errors.length ? ' – errors: ' + errors.join('; ') : ''} -> ${path.relative(root, out)}/wx/latest.json`);
if (!result.metars.length && errors.length) process.exitCode = 1;
