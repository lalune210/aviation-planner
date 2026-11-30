// Terrain sampling along a leg corridor using the free Open-Meteo Elevation API (Copernicus DEM ~90 m, no key).
import { gcDistance, gcInitialCourse, gcInterpolate, destination, type LatLon } from './nav.ts';
import { getElev, setElev } from './db.ts';

const M2FT = 1 / 0.3048;
export const legKey = (a: LatLon, b: LatLon, corridor: number) =>
  [a.lat, a.lon, b.lat, b.lon].map((x) => x.toFixed(4)).join(',') + '|' + corridor;

/** Points along the leg centreline plus parallel offsets at ±corridor NM. */
export function samplePoints(a: LatLon, b: LatLon, corridorNm: number) {
  const dist = gcDistance(a, b);
  // ~1 sample / 2 NM, max 60 along-track; centreline + both corridor edges (keeps Open-Meteo usage low)
  const n = Math.max(2, Math.min(60, Math.ceil(dist / 2) + 1));
  const offsets = corridorNm > 0 ? [0, -corridorNm, corridorNm] : [0];
  const pts: { p: LatLon; f: number; off: number }[] = [];
  for (let k = 0; k < n; k++) {
    const f = k / (n - 1);
    const c = gcInterpolate(a, b, f);
    const tc = gcInitialCourse(c, f < 1 ? b : gcInterpolate(a, b, 1.0001));
    for (const off of offsets) pts.push({ p: off ? destination(c, tc + (off > 0 ? 90 : -90), Math.abs(off)) : c, f, off });
  }
  return { pts, n };
}

async function fetchElevations(pts: LatLon[]): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += 100) {
    const chunk = pts.slice(i, i + 100);
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${chunk.map((p) => p.lat.toFixed(5)).join(',')}&longitude=${chunk.map((p) => p.lon.toFixed(5)).join(',')}`;
    let r: Response | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      r = await fetch(url);
      if (r.status !== 429) break;
      await new Promise((res) => setTimeout(res, 4000 * (attempt + 1))); // rate limited: back off
    }
    if (!r || !r.ok) throw new Error(`Elevation API ${r?.status}${r?.status === 429 ? ' (เกินโควต้าชั่วคราว ลองใหม่ภายหลัง)' : ''}`);
    const j = await r.json();
    out.push(...j.elevation);
  }
  return out;
}

export interface LegTerrain { maxFt: number; profileFt: number[]; at: number; key: string }
export async function legTerrain(a: LatLon, b: LatLon, corridorNm: number, force = false): Promise<LegTerrain> {
  const key = legKey(a, b, corridorNm);
  if (!force) { const c = await getElev(key); if (c) return c; }
  if (!navigator.onLine) throw new Error('ออฟไลน์ และยังไม่มีข้อมูลความสูงภูมิประเทศใน cache');
  const { pts, n } = samplePoints(a, b, corridorNm);
  const elev = await fetchElevations(pts.map((x) => x.p));
  const profileM = new Array(n).fill(-1e9);
  let maxM = -1e9;
  pts.forEach((x, idx) => {
    const e = elev[idx];
    if (e == null || !isFinite(e)) return;
    maxM = Math.max(maxM, e);
    const k = Math.round(x.f * (n - 1));
    if (x.off === 0) profileM[k] = Math.max(profileM[k], e);
  });
  const res: LegTerrain = { maxFt: Math.round(Math.max(0, maxM) * M2FT), profileFt: profileM.map((m) => Math.round(Math.max(0, m) * M2FT)), at: Date.now(), key };
  await setElev(key, res);
  return res;
}
