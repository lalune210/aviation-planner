// OurAirports CSV -> compact JSON reducers. Shared by the Node build script and the in-browser auto-updater.
export const OA_BASE = 'https://davidmegginson.github.io/ourairports-data/';
export const DATASETS = {
  airports: 'airports.csv',
  runways: 'runways.csv',
  frequencies: 'airport-frequencies.csv',
  navaids: 'navaids.csv'
} as const;
export type DatasetName = keyof typeof DATASETS;

export function parseCSV(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const n5 = (v: string) => Math.round(+v * 1e5) / 1e5;
const numOrNull = (v: string) => (v === '' || v == null || !isFinite(+v) ? null : +v);

function table(text: string) {
  const rows = parseCSV(text);
  const h = rows.shift()!;
  const ix: Record<string, number> = Object.fromEntries(h.map((k, i) => [k, i]));
  return { rows: rows.filter((r) => r.length > 1), ix };
}

const ATYPE: Record<string, string> = { large_airport: 'L', medium_airport: 'M', small_airport: 'S', seaplane_base: 'W', heliport: 'H' };
export const AIRPORT_FIELDS = ['ident', 'icao', 'iata', 'name', 'lat', 'lon', 'elev_ft', 'country', 'type', 'city'];
export function reduceAirports(text: string): any[][] {
  const { rows, ix } = table(text); const out: any[][] = [];
  for (const r of rows) {
    const t = ATYPE[r[ix.type]]; if (!t) continue;
    const lat = +r[ix.latitude_deg], lon = +r[ix.longitude_deg];
    if (!isFinite(lat) || !isFinite(lon)) continue;
    const icao = r[ix.icao_code] || '';
    if (t === 'H' && !icao) continue;
    out.push([r[ix.ident], icao !== r[ix.ident] ? icao : '', r[ix.iata_code] || '', r[ix.name], n5(r[ix.latitude_deg]), n5(r[ix.longitude_deg]),
      numOrNull(r[ix.elevation_ft]), r[ix.iso_country], t, r[ix.municipality] || '']);
  }
  return out;
}
export const RUNWAY_FIELDS = ['airport', 'length_ft', 'width_ft', 'surface', 'lighted', 'le_ident', 'le_hdg_true', 'le_displaced_ft', 'le_elev_ft', 'he_ident', 'he_hdg_true', 'he_displaced_ft', 'he_elev_ft'];
export function reduceRunways(text: string): any[][] {
  const { rows, ix } = table(text); const out: any[][] = [];
  for (const r of rows) {
    if (r[ix.closed] === '1') continue;
    out.push([r[ix.airport_ident], numOrNull(r[ix.length_ft]), numOrNull(r[ix.width_ft]), (r[ix.surface] || '').slice(0, 16), r[ix.lighted] === '1' ? 1 : 0,
      r[ix.le_ident], numOrNull(r[ix.le_heading_degT]), numOrNull(r[ix.le_displaced_threshold_ft]), numOrNull(r[ix.le_elevation_ft]),
      r[ix.he_ident], numOrNull(r[ix.he_heading_degT]), numOrNull(r[ix.he_displaced_threshold_ft]), numOrNull(r[ix.he_elevation_ft])]);
  }
  return out;
}
export const FREQ_FIELDS = ['airport', 'type', 'description', 'mhz'];
export function reduceFrequencies(text: string): any[][] {
  const { rows, ix } = table(text);
  return rows.map((r) => [r[ix.airport_ident], r[ix.type], (r[ix.description] || '').slice(0, 40), numOrNull(r[ix.frequency_mhz])]);
}
export const NAVAID_FIELDS = ['ident', 'name', 'type', 'freq_khz', 'lat', 'lon', 'elev_ft', 'country', 'magvar', 'airport', 'dme_channel'];
export function reduceNavaids(text: string): any[][] {
  const { rows, ix } = table(text); const out: any[][] = [];
  for (const r of rows) {
    const lat = +r[ix.latitude_deg], lon = +r[ix.longitude_deg];
    if (!isFinite(lat) || !isFinite(lon) || !r[ix.ident]) continue;
    out.push([r[ix.ident], r[ix.name], r[ix.type], numOrNull(r[ix.frequency_khz]), n5(r[ix.latitude_deg]), n5(r[ix.longitude_deg]),
      numOrNull(r[ix.elevation_ft]), r[ix.iso_country], numOrNull(r[ix.magnetic_variation_deg]), r[ix.associated_airport] || '', (r[ix.dme_channel] || '').trim()]);
  }
  return out;
}
export const REDUCERS: Record<DatasetName, { fn: (t: string) => any[][]; fields: string[] }> = {
  airports: { fn: reduceAirports, fields: AIRPORT_FIELDS },
  runways: { fn: reduceRunways, fields: RUNWAY_FIELDS },
  frequencies: { fn: reduceFrequencies, fields: FREQ_FIELDS },
  navaids: { fn: reduceNavaids, fields: NAVAID_FIELDS }
};
export interface DatasetFile { source: string; generated: string; sourceLastModified?: string | null; fields: string[]; rows: any[][] }
