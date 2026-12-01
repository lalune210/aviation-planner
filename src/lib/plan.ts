import { gcDistance, gcInitialCourse, gcInterpolate, windTriangle, trueToMag, norm360, parseHHMM, type LatLon } from './nav.ts';
import { isNight } from './sun.ts';

export interface LegParams { alt?: number | null; wd?: number | null; ws?: number | null; tas?: number | null; varOverride?: number | null }
export interface Waypoint extends LegParams {
  id: string; name: string; ident?: string; lat: number; lon: number; elevFt?: number | null;
  kind: 'airport' | 'user' | 'navaid';
  /** ICAO Item 15 designator override, e.g. bearing/distance point "BKK045025" */
  fpl?: string | null;
  /** radial/DME definition when created from a reference */
  rd?: { ref: string; radial: number; dme: number; isTrue: boolean } | null;
  ata?: string | null; // actual time of arrival HH:MM UTC (flight log)
  freq?: string | null;
  // terrain for the leg ENDING at this waypoint
  terrainFt?: number | null; terrainKey?: string | null; terrainProfile?: number[] | null;
}
export interface FuelPlanInput {
  taxi: number; climbExtra: number; contingencyPct: number; contingencyMinMinutes: number;
  alternateIdent?: string; alternateLat?: number | null; alternateLon?: number | null; alternateNm?: number | null; alternateMinutes?: number | null;
  finalReserveMin: number; additional: number; extra: number; onBoard: number;
}
export interface Trip {
  id: string; updatedAt: number; deleted?: boolean;
  name: string; date: string; etdUtc: string; aircraftId?: string | null; flightRules: 'VFR' | 'IFR';
  tas: number; burn: number; fuelUnit: string;
  waypoints: Waypoint[];
  fuel: FuelPlanInput;
  terrain: { corridorNm: number; margin: number };
  wbLoads: Record<string, number>;
  notes: TripNotes;
  vprofile?: { enabled: boolean; patternAgl: number };
  actual?: TripActual;
  fpl?: FplFields;
}
export interface TripActual { offBlock?: string; takeoff?: string; landing?: string; onBlock?: string; fuelUsed?: number | null; landingsDay?: number; landingsNight?: number; remarks?: string }
export interface FplFields {
  acid?: string; flightType?: string; number?: number; acType?: string; wake?: string; equipment?: string; surveillance?: string;
  eobt?: string; speedUnit?: 'N' | 'K' | 'M'; levelType?: 'A' | 'F' | 'VFR' | 'S' | 'M'; route?: string; item18?: string;
  persons?: string; radio?: string; survival?: string; jackets?: string; colour?: string; pilot?: string; remarks?: string; altn2?: string;
}
/** Aircraft climb/descent data for TOC/TOD (TAS kt, rate ft/min, burn fuel units/hr) */
export interface ClimbDescent { climbTas: number; climbRoc: number; climbBurn: number; descTas: number; descRod: number; descBurn: number }
export interface TripNotes {
  text: string;
  places: { id: string; name: string; address?: string; phone?: string; lat?: number | null; lon?: number | null; note?: string }[];
  contacts: { id: string; name: string; role?: string; phone?: string; email?: string; freq?: string; note?: string }[];
  coordination: { id: string; type: string; item: string; ref?: string; due?: string; status: 'todo' | 'pending' | 'done'; note?: string }[];
  checklist: { id: string; text: string; done: boolean }[];
}

export interface Leg {
  i: number; from: Waypoint; to: Waypoint;
  dist: number; tc: number; varE: number; wca: number; th: number; mh: number; mc: number;
  tas: number; wd: number; ws: number; gs: number; alt: number | null;
  eteH: number; cumDist: number; cumH: number; etaMin: number | null;
  fuel: number; fuelRem: number; terrainFt: number | null; minAlt: number | null; altWarning: boolean; windOk: boolean;
  night?: boolean; etaDate?: Date | null;
  toc?: { dist: number; timeMin: number; fuel: number; pos: LatLon; alt: number } | null;
  tod?: { dist: number; timeMin: number; fuel: number; pos: LatLon; alt: number } | null;
  cannotReachAlt?: boolean; startAlt?: number; endAlt?: number;
}
export interface PlanResult {
  legs: Leg[]; totalDist: number; totalH: number;
  fuel: { taxi: number; trip: number; climbExtra: number; contingency: number; alternate: number; alternateMin: number; finalReserve: number; additional: number; extra: number; required: number; onBoard: number; margin: number; enduranceH: number };
}

export const legMinAltitude = (terrainFt: number | null | undefined, margin: number) =>
  terrainFt == null || !isFinite(terrainFt) ? null : Math.ceil((terrainFt + margin) / 100) * 100;

/** Compute nav log. magVar(lat, lon) returns variation in degrees East-positive. */
export function computePlan(trip: Trip, magVar: (p: LatLon) => number, vp?: ClimbDescent | null): PlanResult {
  const wps = trip.waypoints;
  const legs: Leg[] = [];
  const f = trip.fuel;
  let cumDist = 0, cumH = 0;
  const etd = parseHHMM(trip.etdUtc);
  let fuelRem = (f.onBoard || 0) - (f.taxi || 0) - (f.climbExtra || 0);
  const useVp = !!(vp && trip.vprofile?.enabled && vp.climbRoc > 0 && vp.descRod > 0 && vp.climbTas > 0 && vp.descTas > 0);
  const depElev = wps[0]?.elevFt ?? 0;
  const destTarget = (wps[wps.length - 1]?.elevFt ?? 0) + (trip.vprofile?.patternAgl ?? 1000);
  // cruise altitude per leg (null -> carry previous, first defaults to departure elevation + pattern)
  const cruise: number[] = [];
  for (let i = 1; i < wps.length; i++) cruise[i] = wps[i].alt ?? (i > 1 ? cruise[i - 1] : depElev + 1000);
  const dateBase = trip.date ? Date.parse(trip.date + 'T00:00:00Z') : NaN;
  for (let i = 1; i < wps.length; i++) {
    const a = wps[i - 1], b = wps[i];
    const dist = gcDistance(a, b);
    const tc = gcInitialCourse(a, b);
    const mid = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
    const varE = b.varOverride != null && isFinite(b.varOverride) ? b.varOverride : magVar(mid);
    const tas = b.tas || trip.tas || 0;
    const wd = b.wd ?? 0, ws = b.ws ?? 0;
    const w = windTriangle(tc, tas, wd, ws);
    const gs = w.ok ? w.gs : NaN;
    let eteH = dist / gs;
    let fuel = eteH * (trip.burn || 0);
    let toc: Leg['toc'] = null, tod: Leg['tod'] = null, cannotReachAlt = false;
    const C = cruise[i];
    const A0 = i === 1 ? depElev : cruise[i - 1] > C ? C : cruise[i - 1]; // higher previous leg already descended at its end
    const E = i === wps.length - 1 ? destTarget : Math.min(C, cruise[i + 1]);
    if (useVp && w.ok) {
      const v = vp!;
      const gC = windTriangle(tc, v.climbTas, wd, ws).gs, gD = windTriangle(tc, v.descTas, wd, ws).gs;
      let tCl = C > A0 ? (C - A0) / v.climbRoc : 0, tDe = C > E ? (C - E) / v.descRod : 0; // minutes
      let dCl = (gC * tCl) / 60, dDe = (gD * tDe) / 60;
      if (dCl + dDe > dist) { const k = dist / (dCl + dDe); dCl *= k; dDe *= k; tCl *= k; tDe *= k; cannotReachAlt = true; }
      const dCr = Math.max(0, dist - dCl - dDe);
      const fCl = (v.climbBurn * tCl) / 60, fDe = (v.descBurn * tDe) / 60;
      eteH = tCl / 60 + tDe / 60 + dCr / gs;
      fuel = fCl + fDe + (dCr / gs) * (trip.burn || 0);
      if (dCl > 0) toc = { dist: dCl, timeMin: tCl, fuel: fCl, pos: gcInterpolate(a, b, dCl / dist), alt: cannotReachAlt ? A0 + v.climbRoc * tCl : C };
      if (dDe > 0) tod = { dist: dist - dDe, timeMin: tDe, fuel: fDe, pos: gcInterpolate(a, b, (dist - dDe) / dist), alt: cannotReachAlt ? E + v.descRod * tDe : C };
    }
    cumDist += dist; cumH += eteH;
    fuelRem -= fuel;
    const terrainFt = b.terrainFt ?? null;
    const minAlt = legMinAltitude(terrainFt, trip.terrain?.margin ?? 1000);
    const alt = b.alt ?? null;
    const etaMin = etd == null ? null : etd + cumH * 60;
    const etaDate = etaMin != null && isFinite(dateBase) && isFinite(etaMin) ? new Date(dateBase + etaMin * 60000) : null;
    legs.push({
      i, from: a, to: b, dist, tc, varE, wca: w.wca, th: w.th, mh: trueToMag(w.th, varE), mc: trueToMag(tc, varE),
      tas, wd, ws, gs, alt, eteH, cumDist, cumH, etaMin,
      fuel, fuelRem, terrainFt, minAlt, altWarning: alt != null && minAlt != null && alt < minAlt, windOk: w.ok,
      etaDate, night: etaDate ? isNight(etaDate, b.lat, b.lon) : undefined, toc, tod, cannotReachAlt, startAlt: A0, endAlt: E
    });
  }
  const burn = trip.burn || 0;
  const trip_ = legs.reduce((s, l) => s + (isFinite(l.fuel) ? l.fuel : 0), 0);
  const contingency = Math.max(trip_ * (f.contingencyPct || 0) / 100, (f.contingencyMinMinutes || 0) / 60 * burn);
  let alternateMin = f.alternateMinutes || 0;
  if (!alternateMin && f.alternateNm && trip.tas) alternateMin = f.alternateNm / trip.tas * 60;
  const alternate = alternateMin / 60 * burn;
  const finalReserve = (f.finalReserveMin || 0) / 60 * burn;
  const required = (f.taxi || 0) + trip_ + (f.climbExtra || 0) + contingency + alternate + finalReserve + (f.additional || 0) + (f.extra || 0);
  const onBoard = f.onBoard || 0;
  return {
    legs, totalDist: cumDist, totalH: cumH,
    fuel: {
      taxi: f.taxi || 0, trip: trip_, climbExtra: f.climbExtra || 0, contingency, alternate, alternateMin, finalReserve,
      additional: f.additional || 0, extra: f.extra || 0, required, onBoard, margin: onBoard - required,
      enduranceH: burn ? (onBoard - (f.taxi || 0)) / burn : 0
    }
  };
}

export function newTrip(id: string, name = 'ทริปใหม่'): Trip {
  return {
    id, updatedAt: Date.now(), name, date: new Date().toISOString().slice(0, 10), etdUtc: '', aircraftId: null, flightRules: 'VFR',
    tas: 110, burn: 9, fuelUnit: 'USG', waypoints: [],
    fuel: { taxi: 1.1, climbExtra: 0, contingencyPct: 5, contingencyMinMinutes: 5, alternateIdent: '', alternateNm: null, alternateMinutes: null, finalReserveMin: 45, additional: 0, extra: 0, onBoard: 0 },
    terrain: { corridorNm: 5, margin: 1000 },
    wbLoads: {},
    notes: { text: '', places: [], contacts: [], coordination: [], checklist: [] },
    vprofile: { enabled: false, patternAgl: 1000 }, actual: {}, fpl: {}
  };
}

export const headingStr = (d: number) => (isFinite(d) ? String(Math.round(norm360(d)) || 360).padStart(3, '0') : '---');

/** Fill fields added in later versions (older saved/synced trips). */
export function normalizeTrip<T extends Trip | null | undefined>(t: T): T {
  if (!t) return t;
  t.vprofile ||= { enabled: false, patternAgl: 1000 };
  t.actual ||= {}; t.fpl ||= {};
  t.notes ||= { text: '', places: [], contacts: [], coordination: [], checklist: [] };
  t.terrain ||= { corridorNm: 5, margin: 1000 };
  t.wbLoads ||= {};
  return t;
}
