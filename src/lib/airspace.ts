// Airspace from openAIP (free account + user's own API key, stored locally). Cached per 2°×2° cell in IndexedDB for offline use.
import { cacheGet, cacheSet, cacheKeys, getLocal } from './db.ts';

export interface AirspaceItem { id: string; name: string; type: number; icaoClass: number; lower: string; upper: string; lowerFt: number | null; upperFt: number | null; geometry: any; country?: string }
export const AS_TYPE: Record<number, string> = { 0: 'Other', 1: 'Restricted', 2: 'Danger', 3: 'Prohibited', 4: 'CTR', 5: 'TMZ', 6: 'RMZ', 7: 'TMA', 8: 'TRA', 9: 'TSA', 10: 'FIR', 11: 'UIR', 12: 'ADIZ', 13: 'ATZ', 14: 'MATZ', 15: 'Airway', 16: 'MTR', 17: 'Alert', 18: 'Warning', 19: 'Protected', 20: 'HTZ', 21: 'Gliding', 22: 'TRP', 23: 'TIZ', 24: 'TIA', 25: 'MTA', 26: 'CTA', 27: 'ACC sector', 28: 'Aerial sporting', 29: 'Low overflight restr.', 30: 'MRT', 31: 'TFR', 32: 'VFR sector', 33: 'FIS sector', 34: 'LTA', 35: 'UTA' };
export const AS_CLASS: Record<number, string> = { 0: 'A', 1: 'B', 2: 'C', 3: 'D', 4: 'E', 5: 'F', 6: 'G', 8: 'SUA' };
export function asColor(a: AirspaceItem) {
  if ([1, 3].includes(a.type)) return '#ff3030';
  if ([2, 17, 18].includes(a.type)) return '#ff9900';
  if ([4, 13, 20].includes(a.type)) return '#ff00cc';
  if ([7, 26].includes(a.type)) return '#3399ff';
  if ([10, 11, 33].includes(a.type)) return '#999999';
  return '#33cc99';
}
const UNIT: Record<number, string> = { 0: 'm', 1: 'ft', 6: 'FL' };
const DATUM: Record<number, string> = { 0: 'GND', 1: 'MSL', 2: 'STD' };
export function fmtLimit(l: any): { text: string; ft: number | null } {
  if (!l) return { text: '?', ft: null };
  const u = UNIT[l.unit] ?? '', d = DATUM[l.referenceDatum] ?? '';
  if (l.value === 0 && l.referenceDatum === 0) return { text: 'GND/SFC', ft: 0 };
  const ft = l.unit === 6 ? l.value * 100 : l.unit === 0 ? l.value / 0.3048 : l.value;
  return { text: l.unit === 6 ? `FL${l.value}` : `${l.value} ${u} ${d}`, ft: d === 'GND' ? null : Math.round(ft) };
}
const CELL = 2;
export const cellsFor = (b: { south: number; west: number; north: number; east: number }) => {
  const out: string[] = [];
  for (let la = Math.floor(b.south / CELL) * CELL; la < b.north; la += CELL) for (let lo = Math.floor(b.west / CELL) * CELL; lo < b.east; lo += CELL) out.push(`${la},${lo}`);
  return out;
};
export async function openAipKey() { return (await getLocal<string>('openaip.key', '')) || ''; }

/** Load airspaces for a bbox: cached cells first; fetch missing/stale (>7 days, AIRAC is 28 days) cells when online and a key exists. */
export async function loadAirspaces(b: { south: number; west: number; north: number; east: number }, opts: { refresh?: boolean; maxAgeDays?: number; noFetch?: boolean; maxFetch?: number } = {}) {
  const key = await openAipKey();
  const cells = cellsFor(b).slice(0, 30);
  const out = new Map<string, AirspaceItem>(); const errors: string[] = []; let fetched = 0;
  for (const c of cells) {
    let rec = await cacheGet<{ items: AirspaceItem[]; fetchedAt: number }>('airspace', c);
    const stale = !rec || opts.refresh || Date.now() - rec.fetchedAt > (opts.maxAgeDays ?? 7) * 864e5;
    if (stale && key && navigator.onLine && !opts.noFetch && fetched < (opts.maxFetch ?? 12)) {
      try { rec = { items: await fetchCell(c, key), fetchedAt: Date.now() }; await cacheSet('airspace', c, rec); fetched++; }
      catch (e: any) { errors.push(e.message); }
    }
    rec?.items.forEach((a) => out.set(a.id, a));
  }
  return { items: [...out.values()], errors, fetched, hasKey: !!key };
}
async function fetchCell(cell: string, key: string): Promise<AirspaceItem[]> {
  const [la, lo] = cell.split(',').map(Number);
  const items: AirspaceItem[] = [];
  for (let page = 1; page <= 10; page++) {
    const r = await fetch(`https://api.core.openaip.net/api/airspaces?bbox=${lo},${la},${lo + CELL},${la + CELL}&limit=1000&page=${page}`, { headers: { 'x-openaip-api-key': key, Accept: 'application/json' } });
    if (!r.ok) throw new Error(`openAIP ${r.status}`);
    const j = await r.json();
    for (const a of j.items || []) {
      const lo_ = fmtLimit(a.lowerLimit), up = fmtLimit(a.upperLimit);
      items.push({ id: a._id, name: a.name, type: a.type, icaoClass: a.icaoClass, lower: lo_.text, upper: up.text, lowerFt: lo_.ft, upperFt: up.ft, geometry: a.geometry, country: a.country });
    }
    if (!j.totalPages || page >= j.totalPages) break;
  }
  return items;
}
export async function airspaceCacheInfo() { return { cells: (await cacheKeys('airspace')).length }; }
