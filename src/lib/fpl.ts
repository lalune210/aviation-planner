// ICAO flight plan message (FPL) per Doc 4444 PANS-ATM Appendix 2 (format as amended for 2012+ FPL).
import type { Trip, PlanResult, Waypoint } from './plan.ts';

/** Significant point as ICAO coordinates: 7 chars "1340N" + "10045E" -> degrees+minutes (11 chars) */
export function icaoCoord(lat: number, lon: number): string {
  const f = (v: number, dp: number, pos: string, neg: string) => {
    const a = Math.abs(v); let d = Math.floor(a); let m = Math.round((a - d) * 60);
    if (m === 60) { d += 1; m = 0; }
    return String(d).padStart(dp, '0') + String(m).padStart(2, '0') + (v >= 0 ? pos : neg);
  };
  return f(lat, 2, 'N', 'S') + f(lon, 3, 'E', 'W');
}
/** Item 15 speed: N0110 (kt) | K0200 (km/h) | M082 */
export function fplSpeed(tasKt: number, unit: 'N' | 'K' | 'M' = 'N'): string {
  if (unit === 'K') return 'K' + String(Math.round(tasKt * 1.852)).padStart(4, '0');
  if (unit === 'M') return 'M' + String(Math.round(tasKt)).padStart(3, '0'); // here tas = Mach*100
  return 'N' + String(Math.round(tasKt)).padStart(4, '0');
}
/** Item 15 level: A045 (altitude hundreds ft) | F085 | VFR | S0150 (tens of m) | M0610 */
export function fplLevel(altFt: number | null | undefined, type: 'A' | 'F' | 'VFR' | 'S' | 'M' = 'A'): string {
  if (type === 'VFR' || altFt == null) return 'VFR';
  if (type === 'F') return 'F' + String(Math.round(altFt / 100)).padStart(3, '0');
  if (type === 'S') return 'S' + String(Math.round(altFt * 0.3048 / 10)).padStart(4, '0');
  if (type === 'M') return 'M' + String(Math.round(altFt * 0.3048 / 10)).padStart(4, '0');
  return 'A' + String(Math.round(altFt / 100)).padStart(3, '0');
}
export const hhmm = (h: number) => { if (!isFinite(h)) return '0000'; const m = Math.round(h * 60); return String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0'); };
const clean = (s: string) => (s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Designator for a route point: navaids by ident (2–3 letters), named 5-letter points kept, everything else as coordinates. */
export function routePoint(w: Waypoint): string {
  const id = clean(w.ident || '');
  if (w.fpl && /^([A-Z]{2,3}\d{6}|[A-Z]{5}|\d{4}[NS]\d{5}[EW])$/.test(w.fpl)) return w.fpl;
  if (w.kind === 'navaid' && /^[A-Z]{2,3}$/.test(id)) return id;
  if (w.kind === 'user' && /^[A-Z]{5}$/.test(id)) return id;
  return icaoCoord(w.lat, w.lon);
}
const adep = (w?: Waypoint) => (w && w.kind === 'airport' && /^[A-Z]{4}$/.test(clean(w.ident || '')) ? clean(w.ident!) : 'ZZZZ');

export interface FplOptions { registration?: string; endurance?: number; dof?: string }
export function buildFpl(trip: Trip, plan: PlanResult, o: FplOptions = {}): { text: string; warnings: string[] } {
  const f = trip.fpl || {};
  const w = trip.waypoints; const warnings: string[] = [];
  const acid = clean(f.acid || o.registration || '').slice(0, 7) || 'ZZZZZ';
  if (!f.acid && !o.registration) warnings.push('Item 7: ยังไม่มี Aircraft identification');
  const rules = trip.flightRules === 'IFR' ? 'I' : 'V';
  const item8 = rules + (f.flightType || 'G');
  const type = clean(f.acType || '') || 'ZZZZ';
  const item9 = (f.number && f.number > 1 ? f.number : '') + type + '/' + (f.wake || 'L');
  const item10 = (f.equipment || 'S') + '/' + (f.surveillance || 'N');
  const dep = adep(w[0]), dest = adep(w[w.length - 1]);
  const eobt = (f.eobt || trip.etdUtc || '').replace(':', '').padStart(4, '0').slice(0, 4);
  const alt0 = w[1]?.alt ?? null;
  const lvlType = f.levelType || (trip.flightRules === 'VFR' ? 'A' : 'F');
  let item15 = fplSpeed(trip.tas, f.speedUnit || 'N') + fplLevel(alt0, lvlType);
  if (f.route?.trim()) item15 += ' ' + f.route.trim().toUpperCase();
  else {
    const pts: string[] = [];
    let curAlt = alt0;
    for (let i = 1; i < w.length - 1; i++) {
      let p = routePoint(w[i]);
      const nextAlt = w[i + 1]?.alt ?? curAlt;
      if (nextAlt !== curAlt && lvlType !== 'VFR') { p += '/' + fplSpeed(w[i + 1].tas || trip.tas, f.speedUnit || 'N') + fplLevel(nextAlt, lvlType); curAlt = nextAlt; }
      pts.push(p);
    }
    item15 += ' DCT' + pts.map((p) => ' ' + p + ' DCT').join('');
    if (!pts.length) item15 += '';
  }
  const eet = hhmm(plan.totalH);
  const altn = [clean(trip.fuel.alternateIdent || ''), clean(f.altn2 || '')].filter((x) => /^[A-Z]{4}$/.test(x));
  const item16 = dest + eet + (altn.length ? ' ' + altn.join(' ') : '');
  const i18: string[] = [];
  if (dep === 'ZZZZ') i18.push('DEP/' + (w[0] ? icaoCoord(w[0].lat, w[0].lon) : ''));
  if (dest === 'ZZZZ' && w.length) i18.push('DEST/' + icaoCoord(w[w.length - 1].lat, w[w.length - 1].lon));
  const dof = (o.dof || trip.date || '').replace(/-/g, '').slice(2, 8);
  if (dof.length === 6) i18.push('DOF/' + dof);
  if (o.registration) i18.push('REG/' + clean(o.registration));
  if (type === 'ZZZZ' && f.acType) i18.push('TYP/' + f.acType.toUpperCase());
  if (f.item18?.trim()) i18.push(f.item18.trim().toUpperCase());
  if (f.remarks?.trim()) i18.push('RMK/' + f.remarks.trim().toUpperCase());
  const item18 = i18.length ? i18.join(' ') : '0';
  const end = o.endurance != null && isFinite(o.endurance) ? hhmm(o.endurance) : '';
  const i19 = [end ? 'E/' + end : '', f.persons ? 'P/' + f.persons : '', f.radio ? 'R/' + f.radio : '', f.survival ? 'S/' + f.survival : '', f.jackets ? 'J/' + f.jackets : '', f.colour ? 'A/' + f.colour.toUpperCase() : '', f.pilot ? 'C/' + f.pilot.toUpperCase() : ''].filter(Boolean);
  if (eobt === '0000' && !(f.eobt || trip.etdUtc)) warnings.push('Item 13: ยังไม่มี EOBT');
  if (dep === 'ZZZZ' || dest === 'ZZZZ') warnings.push('ต้นทาง/ปลายทางไม่มีรหัส ICAO – ใช้ ZZZZ + DEP/DEST');
  const text = `(FPL-${acid}-${item8}\n-${item9}-${item10}\n-${dep}${eobt}\n-${item15}\n-${item16}\n-${item18}${i19.length ? '\n-' + i19.join(' ') : ''})`;
  return { text, warnings };
}
