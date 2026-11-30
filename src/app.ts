// Shared app state: current trip + aircraft list + settings.
import { all, get, put, getLocal, setLocal, uuid, onChange } from './lib/db.ts';
import { newTrip, normalizeTrip, type Trip } from './lib/plan.ts';
import { exampleC172, type AircraftProfile } from './lib/wb.ts';
import { scheduleSync } from './lib/sync.ts';

export interface Settings { theme: 'dark' | 'light'; defaultReserveMin: number; corridorNm: number; terrainMargin: number; datasetMaxAgeDays: number; autoTerrain: boolean; wxIntervalMin: number }
export const state = {
  trip: null as Trip | null,
  aircraft: [] as AircraftProfile[],
  settings: { theme: 'dark', defaultReserveMin: 45, corridorNm: 5, terrainMargin: 1000, datasetMaxAgeDays: 7, autoTerrain: true, wxIntervalMin: 15 } as Settings
};

export async function init() {
  state.settings = { ...state.settings, ...(await getLocal('settings', {})) };
  state.aircraft = await all<AircraftProfile>('aircraft');
  if (!(await getLocal('seeded', false))) {
    if (!state.aircraft.length) { const ex = exampleC172('example-c172s'); await put('aircraft', ex, { silent: true }); state.aircraft = [ex]; }
    await setLocal('seeded', true);
  }
  // v2 migration: give the bundled example profile climb/descent + performance example data
  for (const a of state.aircraft) if (a.example && !a.perf) { const ex = exampleC172(a.id); a.climb = ex.climb; a.perf = ex.perf; a.icaoType = ex.icaoType; a.wake = ex.wake; a.equipment = ex.equipment; a.surveillance = ex.surveillance; a.colour = ex.colour; await put('aircraft', a, { silent: true }); }
  const lastId = await getLocal<string>('currentTrip', '');
  state.trip = normalizeTrip((lastId && (await get<Trip>('trips', lastId))) || null);
  if (!state.trip) {
    const trips = await all<Trip>('trips');
    state.trip = normalizeTrip(trips.sort((a, b) => b.updatedAt - a.updatedAt)[0] || null);
  }
  onChange(async (s) => {
    if (s === 'aircraft') state.aircraft = await all<AircraftProfile>('aircraft');
    if (s === 'trips' && state.trip) {
      const fresh = await get<Trip>('trips', state.trip.id);
      if (!fresh) state.trip = null;
      else if (fresh.updatedAt > state.trip.updatedAt) { state.trip = normalizeTrip(fresh); window.dispatchEvent(new Event('trip-reloaded')); }
    }
  });
}

export async function saveSettings() { await setLocal('settings', state.settings); }

export async function createTrip(name?: string) {
  const t = newTrip(uuid(), name);
  t.fuel.finalReserveMin = state.settings.defaultReserveMin;
  t.terrain = { corridorNm: state.settings.corridorNm, margin: state.settings.terrainMargin };
  const ac = state.aircraft[0];
  if (ac) { t.aircraftId = ac.id; if (ac.tas) t.tas = ac.tas; if (ac.burn) t.burn = ac.burn; t.fuelUnit = ac.fuelUnit; }
  await put('trips', t);
  await selectTrip(t.id);
  scheduleSync();
  return t;
}
export async function selectTrip(id: string) {
  state.trip = normalizeTrip((await get<Trip>('trips', id)) || null);
  await setLocal('currentTrip', id);
}

let saveTimer: any = null;
/** Debounced save of current trip */
export function saveTrip(immediate = false) {
  const t = state.trip; if (!t) return;
  clearTimeout(saveTimer);
  const doSave = async () => { await put('trips', t, { silent: true }); scheduleSync(); };
  if (immediate) return doSave();
  saveTimer = setTimeout(doSave, 400);
}
export const currentAircraft = () => state.aircraft.find((a) => a.id === state.trip?.aircraftId) || null;
