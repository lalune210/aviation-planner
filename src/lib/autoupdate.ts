// Background "keep data fresh when online" scheduler. Free services only, rate-limit friendly.
import { getLocal, setLocal } from './db.ts';
import { updateDatasets } from './datasets.ts';
import { refreshStations, refreshSigmets } from './weather.ts';
import { legTerrain, legKey } from './elevation.ts';
import { loadAirspaces, openAipKey } from './airspace.ts';
import type { Trip } from './plan.ts';

export interface AutoStatus { datasets?: number; weather?: number; terrain?: number; airspace?: number; app?: number; message?: string; errors: string[] }
let status: AutoStatus = { errors: [] };
const subs = new Set<(s: AutoStatus) => void>();
export const onAutoStatus = (f: (s: AutoStatus) => void) => { subs.add(f); f(status); return () => subs.delete(f); };
const set = (p: Partial<AutoStatus>) => { status = { ...status, ...p }; subs.forEach((f) => f(status)); setLocal('auto.status', status); };

export function tripStations(t: Trip | null): string[] {
  if (!t) return [];
  const ids = t.waypoints.filter((w) => w.kind === 'airport').map((w) => (w.ident || '').toUpperCase());
  if (t.fuel.alternateIdent) ids.push(t.fuel.alternateIdent.toUpperCase());
  return [...new Set(ids.filter((x) => /^[A-Z]{4}$/.test(x)))];
}

let busy = false;
export async function runAutoUpdate(getTrip: () => Trip | null, onTripChanged: () => void, opts: { force?: boolean } = {}) {
  if (busy || !navigator.onLine) return;
  busy = true;
  const s = await getLocal<any>('settings', {});
  const errors: string[] = [];
  const now = Date.now();
  try {
    // 1) weather for the active trip (every 15 min)
    const trip = getTrip();
    const st = tripStations(trip);
    if (st.length && (opts.force || now - (status.weather || 0) > 15 * 60000)) {
      const r = await refreshStations(st, !!opts.force, 15);
      if (r.errors.length && !r.metars) errors.push('weather: ' + r.errors.join(', '));
      await refreshSigmets().catch(() => {});
      set({ weather: Date.now() });
    }
    // 2) terrain for legs that have none yet (max 6 legs per run, sequential)
    if (trip && s.autoTerrain !== false) {
      let n = 0;
      for (let i = 1; i < trip.waypoints.length && n < 6; i++) {
        const a = trip.waypoints[i - 1], b = trip.waypoints[i];
        if (b.terrainFt != null && b.terrainKey === legKey(a, b, trip.terrain.corridorNm ?? 5)) continue;
        try { const t = await legTerrain(a, b, trip.terrain.corridorNm ?? 5); b.terrainFt = t.maxFt; b.terrainProfile = t.profileFt; b.terrainKey = t.key; n++; }
        catch (e: any) { errors.push('terrain: ' + e.message); break; }
      }
      if (n) { onTripChanged(); set({ terrain: Date.now() }); }
    }
    // 3) airspace (only with the user's openAIP key)
    if (trip && trip.waypoints.length && (await openAipKey()) && (opts.force || now - (status.airspace || 0) > 6 * 3600000)) {
      const lats = trip.waypoints.map((w) => w.lat), lons = trip.waypoints.map((w) => w.lon);
      const r = await loadAirspaces({ south: Math.min(...lats) - 0.5, north: Math.max(...lats) + 0.5, west: Math.min(...lons) - 0.5, east: Math.max(...lons) + 0.5 });
      if (r.errors.length) errors.push('airspace: ' + r.errors[0]);
      set({ airspace: Date.now() });
    }
    // 4) OurAirports datasets: cheap HEAD check once per day, download when changed and older than N days
    if (opts.force || now - (status.datasets || 0) > 24 * 3600000) {
      const n = await updateDatasets({ minAgeDays: s.datasetMaxAgeDays ?? 7, ignoreAge: !!opts.force });
      set({ datasets: Date.now(), message: n ? `อัปเดตข้อมูลสนามบิน ${n} ชุด` : status.message });
    }
    // 5) app update check (service worker)
    if (now - (status.app || 0) > 3600000) {
      const reg = await navigator.serviceWorker?.getRegistration?.();
      await reg?.update().catch(() => {});
      set({ app: Date.now() });
    }
  } finally {
    busy = false;
    set({ errors });
  }
}

export async function initAutoUpdate(getTrip: () => Trip | null, onTripChanged: () => void) {
  status = { ...(await getLocal<AutoStatus>('auto.status', { errors: [] })) }; status.errors ||= [];
  const go = (force = false) => runAutoUpdate(getTrip, onTripChanged, { force }).catch((e) => console.warn(e));
  setTimeout(() => go(), 2500);
  window.addEventListener('online', () => go());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') go(); });
  setInterval(() => { if (document.visibilityState === 'visible') go(); }, 5 * 60000);
  return go;
}
