// Aviation weather (METAR/TAF/SIGMET/PIREP) from the free NOAA aviationweather.gov Data API, plus forecast winds
// aloft from Open-Meteo. aviationweather.gov sends no CORS headers, so the browser uses, in order:
//   1) the app's weather Worker (Cloudflare Workers Free plan, proxy/cloudflare-worker.js): live, any ICAO station,
//      fetched on demand and cached ≤5 min (METAR) / 30 min (TAF) at Cloudflare. A custom proxy URL in Settings overrides it.
//   2) the GitHub Actions snapshot on the "wx-data" branch (every 30 min, stations in wx-config.json)
//   3) the copy built into the site (./wx/latest.json, also cached offline by the service worker)
import { cacheGet, cacheSet, cacheKeys, getLocal } from './db.ts';

export const DEFAULT_PROXY = 'https://aviation-wx-proxy.clipboard-k7m2.workers.dev';
export interface WxItem { station: string; raw: string; time: number; fetchedAt: number; source: string }
export interface SigmetItem { id: string; fir?: string; hazard: string; qualifier?: string; raw: string; from: number; to: number; base?: number | null; top?: number | null; coords: { lat: number; lon: number }[] }
export interface PirepItem { raw: string; lat: number; lon: number; time: number; fl?: number | null; acType?: string }

/** User's own proxy (Settings) – also the only one used for FAA NOTAM, which the app's Worker does not proxy. */
async function userProxy(): Promise<string> { return ((await getLocal<string>('wx.proxy', '')) || '').replace(/\/+$/, ''); }
async function proxyBase(): Promise<string> { return (await userProxy()) || DEFAULT_PROXY; }

/** Fetch an AWC data endpoint through the weather Worker. Returns parsed JSON and which path worked. */
async function awc(path: string): Promise<{ data: any; source: string }> {
  const p = await proxyBase();
  const label = p === DEFAULT_PROXY ? 'NOAA via Worker (สด)' : 'proxy ของคุณ';
  let r: Response;
  try { r = await fetch(`${p}/awc/api/data/${path}`, { cache: 'no-store' }); }
  catch (e: any) { throw new Error(`${label}: ${e.message}`); }
  if (!r.ok) throw new Error(`${label}: HTTP ${r.status}`);
  return { data: await r.json(), source: label };
}

// Weather snapshot built by the free GitHub Actions job (.github/workflows/weather.yml, every ~10 min), "wx-data" branch:
//  1) raw.githubusercontent.com (CDN, CORS *, no rate limit, cached ≤5 min)
//  2) if that fails: the same file via the GitHub REST API (CORS, free; 60 unauthenticated req/h per IP)
//  3) ./wx/latest.json on the same origin (baked in at each Pages deploy; cached by the service worker for offline)
declare const __WX_REPO__: string;
type Src = { url: string; headers?: Record<string, string> };
export function snapshotSources(): { primary: Src[]; fallback: Src[] } {
  let repo = typeof __WX_REPO__ === 'string' ? __WX_REPO__ : '';
  if (!repo) { const m = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i); const r = location.pathname.split('/').filter(Boolean)[0]; if (m && r) repo = `${m[1]}/${r}`; }
  const local = { url: new URL('wx/latest.json', document.baseURI).href };
  if (!repo) return { primary: [local], fallback: [] };
  return { primary: [{ url: `https://raw.githubusercontent.com/${repo}/wx-data/latest.json` }, local],
    fallback: [{ url: `https://api.github.com/repos/${repo}/contents/latest.json?ref=wx-data`, headers: { Accept: 'application/vnd.github.raw+json' } }] };
}
export interface SnapMeta { generated: string; url: string; stations: string[]; noData: string[]; checkedAt: number }
let snapP: Promise<any> | null = null; let snapAt = 0;
/** Newest of the available snapshots (memoised for 60 s; the SW serves wx/latest.json network-first). */
async function snapshot(): Promise<any | null> {
  if (snapP && Date.now() - snapAt < 60000) return snapP;
  snapAt = Date.now();
  snapP = (async () => {
    const bust = 't=' + Math.floor(Date.now() / 60000);
    const get = ({ url, headers }: Src) => fetch(url + (url.includes('?') ? '&' : '?') + bust, { cache: 'no-store', headers }).then((r) => (r.ok ? r.json() : null)).then((j) => (j?.generated ? { ...j, _url: url } : null)).catch(() => null);
    const { primary, fallback } = snapshotSources();
    const got = await Promise.all(primary.map(get));
    if (fallback.length && !got[0]) got.push(...(await Promise.all(fallback.map(get))));
    const best = got.filter(Boolean).sort((a, b) => Date.parse(b.generated) - Date.parse(a.generated))[0] || null;
    if (best) {
      const have = new Set((best.metars || []).map((m: any) => m.icaoId));
      const meta: SnapMeta = { generated: best.generated, url: best._url, stations: best.stations || [], noData: (best.stations || []).filter((x: string) => !have.has(x)), checkedAt: Date.now() };
      await cacheSet('wx', 'snap:meta', meta);
    } else snapAt = 0; // nothing reachable: allow an immediate retry
    return best;
  })();
  return snapP;
}
export const noMetarAt = async (id: string) => (await cacheGet<number>('wx', 'nometar:' + id.toUpperCase())) || 0;
export const snapshotMeta = () => cacheGet<SnapMeta>('wx', 'snap:meta');

export interface WxFetchResult { metars: number; tafs: number; source: string; errors: string[] }
/** Refresh METAR+TAF for stations (ICAO codes). Respects a minimum interval per station unless force. */
export async function refreshStations(stations: string[], force = false, minIntervalMin = 10): Promise<WxFetchResult> {
  const ids = [...new Set(stations.map((s) => s.toUpperCase()).filter((s) => /^[A-Z0-9]{3,4}$/.test(s)))];
  const res: WxFetchResult = { metars: 0, tafs: 0, source: '', errors: [] };
  if (!ids.length || !navigator.onLine) return res;
  const due: string[] = [];
  for (const id of ids) { const c = await cacheGet<WxItem>('wx', 'metar:' + id); if (force || !c || Date.now() - c.fetchedAt > minIntervalMin * 60000) due.push(id); }
  if (!due.length) return res;
  const now = Date.now();
  const store = async (kind: 'metar' | 'taf', items: { station: string; raw: string; time: number }[], source: string) => {
    for (const it of items) {
      const prev = await cacheGet<WxItem>('wx', `${kind}:${it.station}`);
      if (!prev || it.time >= prev.time) await cacheSet('wx', `${kind}:${it.station}`, { ...it, fetchedAt: now, source });
      else await cacheSet('wx', `${kind}:${it.station}`, { ...prev, fetchedAt: now });
    }
    if (kind === 'metar') res.metars += items.length; else res.tafs += items.length;
  };
  try {
    const q = due.slice(0, 60).join(',');
    const [m, t] = await Promise.all([awc(`metar?ids=${q}&format=json`), awc(`taf?ids=${q}&format=json`)]);
    await store('metar', (m.data || []).map((x: any) => ({ station: x.icaoId, raw: x.rawOb, time: (x.obsTime || 0) * 1000 })), m.source);
    const got = new Set((m.data || []).map((x: any) => x.icaoId));
    for (const id of due.slice(0, 60)) await cacheSet('wx', 'nometar:' + id, got.has(id) ? 0 : Date.now());
    await store('taf', (t.data || []).map((x: any) => ({ station: x.icaoId, raw: x.rawTAF, time: Date.parse(x.issueTime) || (x.validTimeFrom || 0) * 1000 })), t.source);
    res.source = m.source;
  } catch (e: any) {
    res.errors.push(e.message);
    const s = await snapshot();
    if (s) {
      const pick = (arr: any[]) => (arr || []).filter((x: any) => due.includes(x.icaoId));
      await store('metar', pick(s.metars).map((x: any) => ({ station: x.icaoId, raw: x.rawOb, time: (x.obsTime || 0) * 1000 })), 'snapshot ' + s.generated);
      await store('taf', pick(s.tafs).map((x: any) => ({ station: x.icaoId, raw: x.rawTAF, time: Date.parse(x.issueTime) || 0 })), 'snapshot ' + s.generated);
      res.source = 'snapshot';
    }
  }
  return res;
}

export async function getWx(station: string) {
  const id = station.toUpperCase();
  return { metar: await cacheGet<WxItem>('wx', 'metar:' + id), taf: await cacheGet<WxItem>('wx', 'taf:' + id) };
}

/** International SIGMETs (global list) + US AIRMET/SIGMET; cached as one record. */
export async function refreshSigmets(force = false): Promise<SigmetItem[]> {
  const c = await cacheGet<{ items: SigmetItem[]; fetchedAt: number }>('wx', 'sigmet:all');
  if (!force && c && Date.now() - c.fetchedAt < 15 * 60000) return c.items;
  if (!navigator.onLine) return c?.items || [];
  let list: any[] = [];
  try { list = (await awc('isigmet?format=json')).data || []; }
  catch { const s = await snapshot(); list = s?.isigmets || []; if (!s) return c?.items || []; }
  const items: SigmetItem[] = list.map((x: any, k: number) => ({
    id: `${x.firId || x.icaoId}-${x.seriesId || k}-${x.validTimeFrom}`, fir: x.firName || x.firId, hazard: x.hazard, qualifier: x.qualifier, raw: x.rawSigmet || '',
    from: (x.validTimeFrom || 0) * 1000, to: (x.validTimeTo || 0) * 1000, base: x.base, top: x.top, coords: (x.coords || []).map((p: any) => ({ lat: +p.lat, lon: +p.lon }))
  }));
  await cacheSet('wx', 'sigmet:all', { items, fetchedAt: Date.now() });
  return items;
}
export async function refreshPireps(bbox: [number, number, number, number], force = false): Promise<PirepItem[]> {
  const key = 'pirep:' + bbox.map((v) => v.toFixed(0)).join(',');
  const c = await cacheGet<{ items: PirepItem[]; fetchedAt: number }>('wx', key);
  if (!force && c && Date.now() - c.fetchedAt < 15 * 60000) return c.items;
  if (!navigator.onLine) return c?.items || [];
  let list: any[] = [];
  try { list = (await awc(`pirep?bbox=${bbox.map((v) => v.toFixed(2)).join(',')}&age=6&format=json`)).data || []; }
  catch { const s = await snapshot(); list = (s?.pireps || []).filter((p: any) => p.lat >= bbox[0] && p.lat <= bbox[2] && p.lon >= bbox[1] && p.lon <= bbox[3]); }
  const items = list.map((p: any) => ({ raw: p.rawOb, lat: p.lat, lon: p.lon, time: (p.obsTime || 0) * 1000, fl: p.fltLvl, acType: p.acType }));
  await cacheSet('wx', key, { items, fetchedAt: Date.now() });
  return items;
}
export async function wxCacheSummary() {
  const keys = await cacheKeys('wx');
  const metarKeys = keys.filter((k) => k.startsWith('metar:'));
  const items = await Promise.all(metarKeys.map((k) => cacheGet<WxItem>('wx', k)));
  const t = items.map((m) => m?.fetchedAt || 0).filter(Boolean);
  return { metars: metarKeys.length, tafs: keys.filter((k) => k.startsWith('taf:')).length, newest: t.length ? Math.max(...t) : 0, oldest: t.length ? Math.min(...t) : 0 };
}

/** Age helpers: METAR older than 90 min or TAF past validity get warnings. */
export const ageMin = (t: number) => Math.round((Date.now() - t) / 60000);
export function ageLabel(t: number) { const m = ageMin(t); return m < 60 ? `${m} นาที` : m < 2880 ? `${(m / 60).toFixed(1)} ชม.` : `${Math.round(m / 1440)} วัน`; }

// ---------- winds aloft (Open-Meteo, free, keyless, CORS) ----------
const LEVELS: [number, number][] = [[1000, 364], [975, 1060], [950, 1773], [925, 2500], [900, 3243], [850, 4781], [800, 6394], [750, 8091], [700, 9882], [650, 11780], [600, 13801], [550, 15962], [500, 18289], [400, 23574], [300, 30065]];
export function levelsFor(altFt: number): [[number, number], [number, number], number] {
  if (altFt <= LEVELS[0][1]) return [LEVELS[0], LEVELS[0], 0];
  for (let i = 0; i < LEVELS.length - 1; i++) if (altFt <= LEVELS[i + 1][1]) return [LEVELS[i], LEVELS[i + 1], (altFt - LEVELS[i][1]) / (LEVELS[i + 1][1] - LEVELS[i][1])];
  const l = LEVELS[LEVELS.length - 1]; return [l, l, 0];
}
/** Interpolate wind between two levels using u/v components. dir = FROM (true). */
export function interpWind(d1: number, s1: number, d2: number, s2: number, t: number) {
  const r = Math.PI / 180;
  const u = (1 - t) * (-s1 * Math.sin(d1 * r)) + t * (-s2 * Math.sin(d2 * r));
  const v = (1 - t) * (-s1 * Math.cos(d1 * r)) + t * (-s2 * Math.cos(d2 * r));
  const spd = Math.hypot(u, v); const dir = ((Math.atan2(-u, -v) / r) + 360) % 360;
  return { dir, spd };
}
export interface WindAloft { dir: number; spd: number; tempC: number | null }
/** points: leg midpoints with altitude and time (UTC). One request for all points. */
export async function windsAloft(points: { lat: number; lon: number; altFt: number; time: Date }[]): Promise<WindAloft[]> {
  if (!points.length) return [];
  // only request the pressure levels actually needed, and only as many days as needed (lower Open-Meteo usage cost)
  const lv = [...new Set(points.flatMap((p) => { const [a, b] = levelsFor(p.altFt); return [a[0], b[0]]; }))];
  const days = Math.min(16, Math.max(1, Math.ceil((Math.max(...points.map((p) => p.time.getTime())) - Date.now()) / 864e5) + 1));
  const vars = lv.flatMap((p) => [`wind_speed_${p}hPa`, `wind_direction_${p}hPa`, `temperature_${p}hPa`]).join(',');
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${points.map((p) => p.lat.toFixed(3)).join(',')}&longitude=${points.map((p) => p.lon.toFixed(3)).join(',')}&hourly=${vars}&wind_speed_unit=kn&timezone=GMT&forecast_days=${days}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('Open-Meteo ' + r.status);
  let j = await r.json(); if (!Array.isArray(j)) j = [j];
  return points.map((p, k) => {
    const h = j[k].hourly; const target = p.time.toISOString().slice(0, 13) + ':00';
    let idx = h.time.indexOf(target); if (idx < 0) idx = 0;
    const [a, b, t] = levelsFor(p.altFt);
    const w = interpWind(h[`wind_direction_${a[0]}hPa`][idx], h[`wind_speed_${a[0]}hPa`][idx], h[`wind_direction_${b[0]}hPa`][idx], h[`wind_speed_${b[0]}hPa`][idx], t);
    const ta = h[`temperature_${a[0]}hPa`][idx], tb = h[`temperature_${b[0]}hPa`][idx];
    return { dir: Math.round(w.dir), spd: Math.round(w.spd), tempC: ta == null ? null : Math.round(ta + (tb - ta) * t) };
  });
}

// ---------- NOTAM (optional FAA NOTAM API with the user's own free key, via the user's proxy) ----------
export interface NotamItem { id: string; number: string; location: string; text: string; start?: string; end?: string }
export async function refreshNotams(icao: string, force = false): Promise<{ items: NotamItem[]; fetchedAt: number } | null> {
  const key = 'notam:' + icao;
  const c = await cacheGet<{ items: NotamItem[]; fetchedAt: number }>('notam', key);
  if (!force && c && Date.now() - c.fetchedAt < 30 * 60000) return c;
  const cfg = await getLocal<{ clientId?: string; clientSecret?: string }>('notam.faa', {});
  const p = await userProxy();
  if (!cfg.clientId || !cfg.clientSecret || !p || !navigator.onLine) return c || null;
  const r = await fetch(`${p}/faa/notams?icaoLocation=${encodeURIComponent(icao)}&pageSize=200`, { headers: { 'x-faa-client-id': cfg.clientId, 'x-faa-client-secret': cfg.clientSecret }, cache: 'no-store' });
  if (!r.ok) throw new Error('FAA NOTAM ' + r.status);
  const j = await r.json();
  const items: NotamItem[] = (j.items || []).map((it: any) => { const n = it.properties?.coreNOTAMData?.notam || {}; return { id: n.id, number: n.number, location: n.icaoLocation || n.location, text: n.text, start: n.effectiveStart, end: n.effectiveEnd }; });
  const rec = { items, fetchedAt: Date.now() };
  await cacheSet('notam', key, rec);
  return rec;
}
export const NOTAM_LINKS = [
  { name: 'CAAT eAIP Thailand (กพท.) – AIP, AIP SUP, AIC', url: 'https://aip.caat.or.th/' },
  { name: 'AEROTHAI (บวท.) – AIS / NOTAM Office', url: 'https://www.aerothai.co.th/' },
  { name: 'FAA NOTAM Search (ค้นหา NOTAM ต่างประเทศด้วยรหัส ICAO ได้ฟรี)', url: 'https://notams.aim.faa.gov/notamSearch/' },
  { name: 'ICAO API Data Service (iSTARS)', url: 'https://www.icao.int/api-data-service' },
  { name: 'EUROCONTROL EAD Basic (ยุโรป, ลงทะเบียนฟรี)', url: 'https://www.ead.eurocontrol.int/' }
];
