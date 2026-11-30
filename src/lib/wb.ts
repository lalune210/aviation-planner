import type { ClimbDescent } from './plan.ts';
import { exampleC172Perf, type AircraftPerf } from './perf.ts';
// Weight & Balance math. Units are whatever the profile uses (e.g. lb & inch, or kg & mm).
export interface Station { id: string; name: string; arm: number; maxWeight?: number | null; kind?: 'payload' | 'fuel'; }
export interface AircraftProfile {
  id: string; updatedAt: number; deleted?: boolean;
  name: string; registration?: string; type?: string; notes?: string;
  weightUnit: 'lb' | 'kg'; armUnit: 'in' | 'mm' | 'cm' | 'm';
  emptyWeight: number; emptyArm: number;
  stations: Station[];
  fuelArm: number; fuelUnit: 'USG' | 'L' | 'lb' | 'kg'; fuelDensity: number; // weight units per fuel unit
  fuelCapacity?: number | null; // usable, fuel units
  mtow: number; mlw?: number | null; mrw?: number | null; mzfw?: number | null;
  envelope: { weight: number; arm: number }[]; // CG envelope polygon (arm vs weight)
  tas?: number | null; burn?: number | null; // default cruise TAS (kt) and burn (fuel units/hr)
  example?: boolean;
  climb?: ClimbDescent | null;      // TOC/TOD data
  perf?: AircraftPerf | null;       // takeoff/landing tables
  icaoType?: string; wake?: string; equipment?: string; surveillance?: string; colour?: string; // FPL defaults
}
export interface WBItem { name: string; weight: number; arm: number; moment: number }
export interface WBResult {
  items: WBItem[]; totalWeight: number; totalMoment: number; cg: number;
  zfw: number; zfwCg: number;
  landingWeight: number; landingCg: number;
  inEnvelope: boolean; landingInEnvelope: boolean; zfwInEnvelope: boolean;
  overMtow: boolean; overMlw: boolean; warnings: string[];
}

export function pointInPolygon(x: number, y: number, poly: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    // on-edge counts as inside
    const cross = (x - xi) * (yj - yi) - (y - yi) * (xj - xi);
    if (Math.abs(cross) < 1e-9 && x >= Math.min(xi, xj) - 1e-9 && x <= Math.max(xi, xj) + 1e-9 && y >= Math.min(yi, yj) - 1e-9 && y <= Math.max(yi, yj) + 1e-9) return true;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const inEnvelope = (p: AircraftProfile, arm: number, weight: number) =>
  p.envelope.length >= 3 && pointInPolygon(arm, weight, p.envelope.map((e) => ({ x: e.arm, y: e.weight })));

/**
 * @param loads station id -> weight (profile weight unit)
 * @param fuelQty takeoff fuel in fuel units, tripFuel = fuel burned (fuel units)
 */
export function computeWB(p: AircraftProfile, loads: Record<string, number>, fuelQty: number, tripFuel = 0): WBResult {
  const items: WBItem[] = [{ name: 'Empty weight', weight: p.emptyWeight, arm: p.emptyArm, moment: p.emptyWeight * p.emptyArm }];
  const warnings: string[] = [];
  for (const s of p.stations) {
    const w = +loads[s.id] || 0;
    if (s.maxWeight && w > s.maxWeight) warnings.push(`${s.name}: ${w} > max ${s.maxWeight} ${p.weightUnit}`);
    items.push({ name: s.name, weight: w, arm: s.arm, moment: w * s.arm });
  }
  const zfw = items.reduce((a, i) => a + i.weight, 0);
  const zfm = items.reduce((a, i) => a + i.moment, 0);
  const fuelW = (fuelQty || 0) * p.fuelDensity;
  if (p.fuelCapacity && fuelQty > p.fuelCapacity) warnings.push(`Fuel ${fuelQty} > capacity ${p.fuelCapacity} ${p.fuelUnit}`);
  items.push({ name: `Fuel (${fuelQty || 0} ${p.fuelUnit})`, weight: fuelW, arm: p.fuelArm, moment: fuelW * p.fuelArm });
  const totalWeight = zfw + fuelW, totalMoment = zfm + fuelW * p.fuelArm;
  const cg = totalWeight ? totalMoment / totalWeight : 0;
  const burnW = Math.min(fuelQty || 0, tripFuel || 0) * p.fuelDensity;
  const landingWeight = totalWeight - burnW;
  const landingCg = landingWeight ? (totalMoment - burnW * p.fuelArm) / landingWeight : 0;
  const overMtow = totalWeight > p.mtow;
  const overMlw = !!p.mlw && landingWeight > p.mlw;
  if (overMtow) warnings.push(`Takeoff weight ${totalWeight.toFixed(1)} > MTOW ${p.mtow}`);
  if (overMlw) warnings.push(`Landing weight ${landingWeight.toFixed(1)} > MLW ${p.mlw}`);
  if (p.mzfw && zfw > p.mzfw) warnings.push(`ZFW ${zfw.toFixed(1)} > MZFW ${p.mzfw}`);
  const r: WBResult = {
    items, totalWeight, totalMoment, cg, zfw, zfwCg: zfw ? zfm / zfw : 0, landingWeight, landingCg,
    inEnvelope: inEnvelope(p, cg, totalWeight), landingInEnvelope: inEnvelope(p, landingCg, landingWeight),
    zfwInEnvelope: inEnvelope(p, zfw ? zfm / zfw : 0, zfw), overMtow, overMlw, warnings
  };
  if (!r.inEnvelope) warnings.push('Takeoff CG outside envelope');
  if (!r.landingInEnvelope) warnings.push('Landing CG outside envelope');
  return r;
}

/** EXAMPLE ONLY – resembles a Cessna 172S (normal category). Verify everything with the actual aircraft POH / W&B report. */
export function exampleC172(id: string): AircraftProfile {
  return {
    id, updatedAt: Date.now(), example: true,
    name: 'ตัวอย่าง C172S (EXAMPLE – verify with POH)', registration: 'HS-XXX', type: 'C172S',
    notes: 'ข้อมูลตัวอย่างเพื่อสาธิตเท่านั้น ต้องตรวจสอบกับ POH และ Weight & Balance Report ของเครื่องจริงก่อนใช้งาน',
    weightUnit: 'lb', armUnit: 'in', emptyWeight: 1663, emptyArm: 41.0,
    stations: [
      { id: 'front', name: 'Pilot + Front pax', arm: 37, maxWeight: null, kind: 'payload' },
      { id: 'rear', name: 'Rear pax', arm: 73, maxWeight: null, kind: 'payload' },
      { id: 'bagA', name: 'Baggage A', arm: 95, maxWeight: 120, kind: 'payload' },
      { id: 'bagB', name: 'Baggage B', arm: 123, maxWeight: 50, kind: 'payload' }
    ],
    fuelArm: 48, fuelUnit: 'USG', fuelDensity: 6.0, fuelCapacity: 53,
    mtow: 2550, mlw: 2550, mrw: 2558,
    envelope: [
      { weight: 1500, arm: 35.0 }, { weight: 1950, arm: 35.0 }, { weight: 2550, arm: 41.0 },
      { weight: 2550, arm: 47.3 }, { weight: 1500, arm: 47.3 }
    ],
    tas: 120, burn: 9,
    climb: { climbTas: 75, climbRoc: 650, climbBurn: 12, descTas: 115, descRod: 500, descBurn: 7 },
    perf: exampleC172Perf(),
    icaoType: 'C172', wake: 'L', equipment: 'SDFGY', surveillance: 'S', colour: 'WHITE BLUE'
  };
}
