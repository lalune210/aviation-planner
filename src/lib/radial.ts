// Radial / DME (bearing–distance) fixes from a reference point (navaid, airport, waypoint, lat/long).
import { destination, gcDistance, gcInitialCourse, norm360, type LatLon } from './nav.ts';

export interface RadialRef extends LatLon { ident: string; kind: 'navaid' | 'airport' | 'waypoint' | 'latlon'; varE: number; varSource: 'station' | 'wmm' }

/** Point on `radial` (deg FROM the reference; magnetic unless isTrue) at `dmeNm` (great-circle NM). varE = East positive. */
export function radialDmePoint(ref: LatLon, radial: number, dmeNm: number, varE: number, isTrue = false): LatLon {
  const trueBrg = norm360(isTrue ? radial : radial + varE);
  return destination(ref, trueBrg, dmeNm);
}
/** Radial (magnetic, from ref) and DME (NM) of point p. */
export function radialDmeOf(ref: LatLon, p: LatLon, varE: number): { radial: number; radialTrue: number; dme: number } {
  const t = gcInitialCourse(ref, p);
  return { radial: norm360(t - varE), radialTrue: t, dme: gcDistance(ref, p) };
}
/** "BKK R045/25" (magnetic) or "BKK 045T/25". */
export function radialLabel(ident: string, radial: number, dme: number, isTrue = false): string {
  const r = (Math.round(norm360(radial)) % 360) || 360; // aviation: north = 360
  return `${ident} ${isTrue ? String(r).padStart(3, '0') + 'T' : 'R' + String(r).padStart(3, '0')}/${dme % 1 ? dme.toFixed(1) : dme}`;
}
/** ICAO Doc 4444 App 2 Item 15 bearing/distance point: navaid ident (2–3 letters) + 3-digit magnetic bearing + 3-digit NM, e.g. "BKK045025". */
export function fplBearingDistance(navIdent: string, radialMag: number, dmeNm: number): string | null {
  if (!/^[A-Z]{2,3}$/.test(navIdent) || dmeNm > 999) return null;
  const r = (Math.round(norm360(radialMag)) % 360) || 360;
  return navIdent + String(r).padStart(3, '0') + String(Math.round(dmeNm)).padStart(3, '0');
}
