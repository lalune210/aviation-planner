// Sunrise / sunset / civil twilight (NOAA solar position algorithm, accuracy ~1 min for |lat| < 72°).
// All results are UTC Date objects for the *local solar day* that contains noon of `date` at the given longitude.
const D2R = Math.PI / 180, R2D = 180 / Math.PI;

function solar(jd: number) {
  const T = (jd - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * D2R) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * D2R) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * D2R) * 0.000289;
  const trueLong = L0 + C;
  const omega = 125.04 - 1934.136 * T;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * D2R);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * D2R);
  const decl = Math.asin(Math.sin(eps * D2R) * Math.sin(lambda * D2R)) * R2D;
  const y = Math.tan((eps / 2) * D2R) ** 2;
  const eqTime = 4 * R2D * (y * Math.sin(2 * L0 * D2R) - 2 * e * Math.sin(M * D2R) + 4 * e * y * Math.sin(M * D2R) * Math.cos(2 * L0 * D2R)
    - 0.5 * y * y * Math.sin(4 * L0 * D2R) - 1.25 * e * e * Math.sin(2 * M * D2R)); // minutes
  return { decl, eqTime };
}

/** Minutes after 00:00 UTC of the event, iterated for accuracy. zenith: 90.833 (rise/set), 96 (civil). */
function eventUtcMin(dayJd0: number, lat: number, lon: number, zenith: number, rising: boolean): number | null {
  let t = 720 - 4 * lon; // first guess: solar noon
  for (let i = 0; i < 3; i++) {
    const { decl, eqTime } = solar(dayJd0 + t / 1440);
    const cosH = (Math.cos(zenith * D2R) - Math.sin(lat * D2R) * Math.sin(decl * D2R)) / (Math.cos(lat * D2R) * Math.cos(decl * D2R));
    if (cosH > 1 || cosH < -1) return null; // polar day/night
    const H = Math.acos(cosH) * R2D;
    t = 720 - 4 * (lon + (rising ? H : -H)) - eqTime;
  }
  return t;
}

export interface SunTimes { civilDawn: Date | null; sunrise: Date | null; solarNoon: Date; sunset: Date | null; civilDusk: Date | null }
/** `date` = calendar date (YYYY-MM-DD or Date) local to the place. */
export function sunTimes(date: string | Date, lat: number, lon: number): SunTimes {
  const d = typeof date === 'string' ? new Date(date + 'T00:00:00Z') : new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const jd0 = d.getTime() / 864e5 + 2440587.5; // JD at 00:00 UTC of that calendar date
  const mk = (m: number | null) => (m == null ? null : new Date(d.getTime() + m * 60000));
  const { eqTime } = solar(jd0 + (720 - 4 * lon) / 1440);
  return {
    civilDawn: mk(eventUtcMin(jd0, lat, lon, 96, true)), sunrise: mk(eventUtcMin(jd0, lat, lon, 90.833, true)),
    solarNoon: new Date(d.getTime() + (720 - 4 * lon - eqTime) * 60000),
    sunset: mk(eventUtcMin(jd0, lat, lon, 90.833, false)), civilDusk: mk(eventUtcMin(jd0, lat, lon, 96, false))
  };
}
/** ICAO night: between end of evening civil twilight and beginning of morning civil twilight. */
export function isNight(t: Date, lat: number, lon: number): boolean {
  // local solar date of t
  const localDay = new Date(t.getTime() + lon * 4 * 60000).toISOString().slice(0, 10);
  const s = sunTimes(localDay, lat, lon);
  if (!s.civilDawn || !s.civilDusk) { // polar: decide by sun at noon
    const { decl } = solar(t.getTime() / 864e5 + 2440587.5);
    return 90 - Math.abs(lat - decl) < -6;
  }
  return t < s.civilDawn || t > s.civilDusk;
}
export const fmtUtc = (d: Date | null) => (d ? d.toISOString().slice(11, 16) + 'Z' : '—');
export const fmtLocal = (d: Date | null, tz?: string) => (d ? d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: tz }) : '—');
