import { getDataset, onDatasetChange } from './datasets.ts';
import { gcDistance, gcInitialCourse } from './nav.ts';
import { navaidChannel } from './tacan.ts';

export interface Airport { ident: string; icao: string; iata: string; name: string; lat: number; lon: number; elev: number | null; country: string; type: string; city: string }
export interface Runway { airport: string; length: number | null; width: number | null; surface: string; lighted: boolean; le: RwyEnd; he: RwyEnd; paved: boolean }
export interface RwyEnd { ident: string; hdgTrue: number | null; displaced: number | null; elev: number | null }
export interface Frequency { airport: string; type: string; desc: string; mhz: number | null }
export interface Navaid { ident: string; name: string; type: string; khz: number | null; lat: number; lon: number; elev: number | null; country: string; magvar: number | null; airport: string; dmeChannel?: string | null }

const TYPE_RANK: Record<string, number> = { L: 0, M: 1, S: 2, W: 3, H: 4 };
export const TYPE_NAME: Record<string, string> = { L: 'Large', M: 'Medium', S: 'Small', W: 'Seaplane', H: 'Heliport' };
/** Paved = hard surface (asphalt/concrete/bitumen…) – OurAirports surfaces are free text. */
export const isPaved = (s: string) => /ASP|CON|PEM|BIT|TAR|PAV|ASF|CONC|HARD|SEALED|MAC|^PSP|BRI/i.test(s) && !/GRAV|TURF|GRASS|DIRT|SAND/i.test(s.replace(/-G$/, ''));

let airportsP: Promise<{ list: Airport[]; byCode: Map<string, Airport> }> | null = null;
let runwaysP: Promise<Map<string, Runway[]>> | null = null;
let freqP: Promise<Map<string, Frequency[]>> | null = null;
let navP: Promise<{ list: Navaid[] }> | null = null;
onDatasetChange(() => { airportsP = runwaysP = freqP = navP = null; });

export function loadAirports() {
  if (!airportsP) airportsP = getDataset('airports').then((j) => {
    const list: Airport[] = j.rows.map((r: any[]) => ({ ident: r[0], icao: r[1] || (/^[A-Z]{4}$/.test(r[0]) ? r[0] : ''), iata: r[2], name: r[3], lat: r[4], lon: r[5], elev: r[6], country: r[7], type: r[8], city: r[9] }));
    const byCode = new Map<string, Airport>();
    for (const a of list) for (const c of [a.iata, a.icao, a.ident]) if (c) {
      const ex = byCode.get(c);
      if (!ex || TYPE_RANK[a.type] < TYPE_RANK[ex.type] || c === a.ident) byCode.set(c, a);
    }
    return { list, byCode };
  });
  return airportsP;
}
export function loadRunways() {
  if (!runwaysP) runwaysP = getDataset('runways').then((j) => {
    const m = new Map<string, Runway[]>();
    for (const r of j.rows) {
      const rw: Runway = { airport: r[0], length: r[1], width: r[2], surface: r[3], lighted: !!r[4], le: { ident: r[5], hdgTrue: r[6], displaced: r[7], elev: r[8] }, he: { ident: r[9], hdgTrue: r[10], displaced: r[11], elev: r[12] }, paved: isPaved(r[3] || '') };
      (m.get(rw.airport) || m.set(rw.airport, []).get(rw.airport)!).push(rw);
    }
    return m;
  });
  return runwaysP;
}
export function loadFrequencies() {
  if (!freqP) freqP = getDataset('frequencies').then((j) => {
    const m = new Map<string, Frequency[]>();
    for (const r of j.rows) (m.get(r[0]) || m.set(r[0], []).get(r[0])!).push({ airport: r[0], type: r[1], desc: r[2], mhz: r[3] });
    return m;
  });
  return freqP;
}
export function loadNavaids() {
  if (!navP) navP = getDataset('navaids').then((j) => ({ list: j.rows.map((r: any[]) => ({ ident: r[0], name: r[1], type: r[2], khz: r[3], lat: r[4], lon: r[5], elev: r[6], country: r[7], magvar: r[8], airport: r[9], dmeChannel: r[10] || null })) }));
  return navP;
}
/** Display frequency + TACAN/DME channel: "116.90 MHz CH 116X", TACAN "CH 109X (116.20)", NDB "255 kHz". */
export function navaidFreq(n: Navaid): string {
  const ch = navaidChannel(n);
  if (/^TACAN$/i.test(n.type)) return ch ? `CH ${ch}${n.khz ? ` (${(n.khz / 1000).toFixed(2)})` : ''}` : n.khz ? `${(n.khz / 1000).toFixed(2)} MHz` : '';
  const f = n.khz == null ? '' : /NDB/.test(n.type) ? `${n.khz} kHz` : `${(n.khz / 1000).toFixed(2)} MHz`;
  return [f, ch ? `CH ${ch}` : ''].filter(Boolean).join(' ');
}

export async function findAirport(code: string) { return (await loadAirports()).byCode.get(code.trim().toUpperCase()) || null; }
export async function runwaysOf(ident: string) { return (await loadRunways()).get(ident) || []; }
export async function frequenciesOf(ident: string) { return (await loadFrequencies()).get(ident) || []; }

export async function searchAirports(q: string, limit = 12): Promise<Airport[]> {
  q = q.trim().toUpperCase();
  if (q.length < 2) return [];
  const { list, byCode } = await loadAirports();
  const exact = byCode.get(q);
  const res: Airport[] = exact ? [exact] : [];
  for (const a of list) {
    if (res.length >= limit * 4) break;
    if (a === exact) continue;
    if (a.ident.startsWith(q) || a.icao.startsWith(q) || a.iata === q || a.name.toUpperCase().includes(q) || a.city.toUpperCase().includes(q)) res.push(a);
  }
  return res.sort((x, y) => (x === exact ? -1 : y === exact ? 1 : TYPE_RANK[x.type] - TYPE_RANK[y.type])).slice(0, limit);
}
export async function searchNavaids(q: string, limit = 8, near?: { lat: number; lon: number }): Promise<Navaid[]> {
  q = q.trim().toUpperCase(); if (q.length < 2) return [];
  const { list } = await loadNavaids();
  const res = list.filter((n) => n.ident === q || n.ident.startsWith(q) || n.name.toUpperCase().includes(q));
  if (near) res.sort((a, b) => (a.ident === q ? 0 : 1) - (b.ident === q ? 0 : 1) || gcDistance(near, a) - gcDistance(near, b));
  return res.slice(0, limit);
}
export async function nearestAirports(lat: number, lon: number, n = 10, types = 'LMS') {
  const { list } = await loadAirports();
  const k = Math.cos(lat * Math.PI / 180);
  return list.filter((a) => types.includes(a.type))
    .map((a) => ({ a, d2: (a.lat - lat) ** 2 + ((a.lon - lon) * k) ** 2 }))
    .sort((x, y) => x.d2 - y.d2).slice(0, n).map((x) => x.a);
}

export interface AltFilter { radiusNm: number; minRunwayFt: number; pavedOnly: boolean; lightedOnly: boolean; types: string; requireIcao: boolean; exclude?: string[] }
export interface AltResult { a: Airport; dist: number; brg: number; longest: Runway | null; runways: Runway[] }
/** Suitable alternates around a point, filtered by runway length/surface/lighting and airport type. */
export async function findAlternates(from: { lat: number; lon: number }, f: AltFilter, limit = 25): Promise<AltResult[]> {
  const { list } = await loadAirports(); const rws = await loadRunways();
  const out: AltResult[] = [];
  const dLat = f.radiusNm / 60;
  for (const a of list) {
    if (!f.types.includes(a.type) || Math.abs(a.lat - from.lat) > dLat) continue;
    if (f.requireIcao && !a.icao) continue;
    if (f.exclude?.includes(a.ident) || f.exclude?.includes(a.icao)) continue;
    const dist = gcDistance(from, a); if (dist > f.radiusNm) continue;
    const runways = (rws.get(a.ident) || []).filter((r) => (!f.pavedOnly || r.paved) && (!f.lightedOnly || r.lighted) && (r.length ?? 0) >= f.minRunwayFt);
    if ((f.minRunwayFt > 0 || f.pavedOnly || f.lightedOnly) && !runways.length) continue;
    const longest = runways.sort((x, y) => (y.length ?? 0) - (x.length ?? 0))[0] || null;
    out.push({ a, dist, brg: gcInitialCourse(from, a), longest, runways });
  }
  return out.sort((x, y) => x.dist - y.dist).slice(0, limit);
}

/** TORA/LDA approximations from OurAirports runway data for a given runway end (not official declared distances). */
export function declaredDistances(r: Runway, end: 'le' | 'he') {
  const len = r.length ?? 0; const e = r[end], o = r[end === 'le' ? 'he' : 'le'];
  // missing true heading: reciprocal of the other end; else null (callers may use identMagHdg)
  const hdgTrue = e.hdgTrue ?? (o.hdgTrue != null ? (o.hdgTrue + 180) % 360 : null);
  return { tora: len, lda: Math.max(0, len - (e.displaced ?? 0)), hdgTrue, ident: e.ident, elev: e.elev, identMag: identMagHdg(e.ident) };
}
/** Approximate magnetic heading from a runway designator ("09L" -> 90, "36" -> 360). */
export function identMagHdg(ident: string): number | null {
  const m = String(ident || '').match(/^(\d{1,2})[LRC]?$/); if (!m) return null;
  const n = +m[1]; return n >= 1 && n <= 36 ? n * 10 : null;
}
