// Pure navigation math. Units: NM, kt, ft, degrees (true unless noted).
export const R_NM = 3440.065; // mean Earth radius in nautical miles
export const D2R = Math.PI / 180;
export const R2D = 180 / Math.PI;

export const norm360 = (d: number) => ((d % 360) + 360) % 360;
/** Normalise to (-180, 180] */
export const norm180 = (d: number) => { const x = norm360(d); return x > 180 ? x - 360 : x; };

export interface LatLon { lat: number; lon: number }

/** Great-circle distance (haversine) in NM */
export function gcDistance(a: LatLon, b: LatLon): number {
  const p1 = a.lat * D2R, p2 = b.lat * D2R;
  const dp = p2 - p1, dl = (b.lon - a.lon) * D2R;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial great-circle true course from a to b, degrees 0..360 */
export function gcInitialCourse(a: LatLon, b: LatLon): number {
  const p1 = a.lat * D2R, p2 = b.lat * D2R, dl = (b.lon - a.lon) * D2R;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return norm360(Math.atan2(y, x) * R2D);
}

/** Intermediate point at fraction f (0..1) along the great circle */
export function gcInterpolate(a: LatLon, b: LatLon, f: number): LatLon {
  const p1 = a.lat * D2R, l1 = a.lon * D2R, p2 = b.lat * D2R, l2 = b.lon * D2R;
  const d = gcDistance(a, b) / R_NM;
  if (d < 1e-12) return { lat: a.lat, lon: a.lon };
  const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
  const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
  const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
  const z = A * Math.sin(p1) + B * Math.sin(p2);
  return { lat: Math.atan2(z, Math.hypot(x, y)) * R2D, lon: norm180(Math.atan2(y, x) * R2D) };
}

/** Destination point given start, true course (deg) and distance (NM) */
export function destination(a: LatLon, courseDeg: number, distNm: number): LatLon {
  const d = distNm / R_NM, th = courseDeg * D2R, p1 = a.lat * D2R, l1 = a.lon * D2R;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(th));
  const l2 = l1 + Math.atan2(Math.sin(th) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 * R2D, lon: norm180(l2 * R2D) };
}

export interface WindResult { wca: number; th: number; gs: number; headwind: number; crosswind: number; ok: boolean }
/**
 * Wind triangle. windDir = direction wind blows FROM (true), tc = true course.
 * Returns WCA (+ = right / -), TH, GS.
 */
export function windTriangle(tc: number, tas: number, windDir: number, windSpd: number): WindResult {
  if (!tas || tas <= 0) return { wca: 0, th: tc, gs: 0, headwind: 0, crosswind: 0, ok: false };
  const ang = (windDir - tc) * D2R;
  const sinWca = (windSpd * Math.sin(ang)) / tas;
  if (Math.abs(sinWca) > 1) return { wca: NaN, th: NaN, gs: NaN, headwind: NaN, crosswind: NaN, ok: false };
  const wca = Math.asin(sinWca) * R2D;
  const gs = tas * Math.cos(wca * D2R) - windSpd * Math.cos(ang);
  return {
    wca, th: norm360(tc + wca), gs,
    headwind: windSpd * Math.cos(ang), crosswind: windSpd * Math.sin(ang), ok: gs > 0
  };
}

/** Magnetic = True - Variation(East +). */
export const trueToMag = (t: number, varEast: number) => norm360(t - varEast);

export function windComponents(runwayHdg: number, windDir: number, windSpd: number) {
  const a = (windDir - runwayHdg) * D2R;
  return { headwind: windSpd * Math.cos(a), crosswind: windSpd * Math.sin(a) };
}

// ---------- coordinate parsing / formatting ----------
/**
 * Parse a single coordinate. Accepts: "13.6811", "-100.75", "N13 40.87", "13°40'52\"N",
 * "13 40 52 N", "134052N", "1004049E", "E100 44.8".
 */
export function parseCoord(input: string, kind: 'lat' | 'lon'): number | null {
  let s = String(input).trim().toUpperCase().replace(/,/g, '.');
  if (!s) return null;
  let sign = 1;
  const hm = s.match(/[NSEW]/);
  if (hm) {
    if (hm[0] === 'S' || hm[0] === 'W') sign = -1;
    if ((kind === 'lat' && /[EW]/.test(hm[0])) || (kind === 'lon' && /[NS]/.test(hm[0]))) return null;
    s = s.replace(/[NSEW]/g, ' ');
  }
  if (s.trim().startsWith('-')) { sign *= -1; s = s.replace('-', ' '); }
  s = s.replace(/[°º'’′"”″:]/g, ' ').trim();
  const parts = s.split(/\s+/).filter(Boolean);
  let val: number;
  if (parts.length === 1 && /^\d+(\.\d+)?$/.test(parts[0]) && hm && parts[0].replace(/\..*/, '').length >= (kind === 'lat' ? 6 : 7)) {
    // compact DDMMSS / DDDMMSS form
    const [ip, fp = ''] = parts[0].split('.');
    const dl = kind === 'lat' ? 2 : 3;
    const d = +ip.slice(0, dl), m = +ip.slice(dl, dl + 2), sec = +(ip.slice(dl + 2) + (fp ? '.' + fp : ''));
    val = d + m / 60 + sec / 3600;
  } else {
    const n = parts.map(Number);
    if (n.some((x) => !isFinite(x))) return null;
    val = (n[0] || 0) + (n[1] || 0) / 60 + (n[2] || 0) / 3600;
    if (n.length > 3) return null;
  }
  val *= sign;
  const lim = kind === 'lat' ? 90 : 180;
  if (!isFinite(val) || Math.abs(val) > lim) return null;
  return val;
}

/** Parse "lat, lon" pair in one string (decimal or DMS) */
export function parseLatLonPair(input: string): LatLon | null {
  const s = input.trim().toUpperCase();
  // Split on hemisphere letters first
  const m = s.match(/^(.*?[NS])\s*[,;/]?\s*(.*[EW].*)$/) || s.match(/^([NS].*?)\s*[,;/]?\s*([EW].*)$/);
  let a: string, b: string;
  if (m) { a = m[1]; b = m[2]; }
  else {
    const p = s.split(/[,;/]|\s+/).filter(Boolean);
    if (p.length !== 2) return null;
    [a, b] = p;
  }
  const lat = parseCoord(a, 'lat'), lon = parseCoord(b, 'lon');
  return lat == null || lon == null ? null : { lat, lon };
}

export function formatDMS(v: number, kind: 'lat' | 'lon', secDecimals = 0): string {
  const h = kind === 'lat' ? (v >= 0 ? 'N' : 'S') : v >= 0 ? 'E' : 'W';
  let a = Math.abs(v);
  let d = Math.floor(a); let mf = (a - d) * 60; let m = Math.floor(mf);
  let s = +((mf - m) * 60).toFixed(secDecimals);
  if (s >= 60) { s = 0; m += 1; }
  if (m >= 60) { m = 0; d += 1; }
  const dp = kind === 'lat' ? 2 : 3;
  return `${String(d).padStart(dp, '0')}°${String(m).padStart(2, '0')}'${s.toFixed(secDecimals).padStart(2 + (secDecimals ? secDecimals + 1 : 0), '0')}"${h}`;
}

export const fmtLatLon = (p: LatLon) => `${formatDMS(p.lat, 'lat')} ${formatDMS(p.lon, 'lon')}`;

// ---------- time ----------
export function fmtHM(hours: number): string {
  if (!isFinite(hours)) return '--:--';
  const totalMin = Math.round(hours * 60);
  const h = Math.floor(totalMin / 60), m = totalMin % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}
/** Parse "HH:MM" -> minutes after midnight */
export function parseHHMM(s: string): number | null {
  const m = String(s || '').trim().match(/^(\d{1,2}):?(\d{2})$/);
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}
export function fmtClock(minutesAfterMidnight: number): string {
  if (!isFinite(minutesAfterMidnight)) return '--:--';
  const t = ((Math.round(minutesAfterMidnight) % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

// ---------- atmosphere ----------
export const isaTempC = (pressureAltFt: number) => 15 - 1.98 * (pressureAltFt / 1000);
export const pressureAltitude = (elevFt: number, qnhHpa: number) => elevFt + (1013.25 - qnhHpa) * 27.0;
/** Density altitude (rule of thumb 120 ft per °C deviation from ISA) */
export const densityAltitudeApprox = (pa: number, oatC: number) => pa + 120 * (oatC - isaTempC(pa));
/** TAS from CAS using ISA pressure ratio and OAT (incompressible approx, fine for light aircraft) */
export function tasFromCas(cas: number, pa: number, oatC: number): number {
  const delta = Math.pow(1 - 6.8755856e-6 * pa, 5.2558797);
  const sigma = delta * 288.15 / (oatC + 273.15);
  return cas / Math.sqrt(sigma);
}
