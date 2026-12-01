// KML / KMZ import + KML export, parsed locally (works offline). KMZ = zip (fflate, bundled).
// Supports Google Earth and Google My Maps exports: Document/Folder nesting, Placemark Point, LineString,
// LinearRing/Polygon, MultiGeometry, gx:Track and gx:MultiTrack. Placemarks are returned in document order.
import { unzipSync, strFromU8 } from 'fflate';
import { gcDistance, type LatLon } from './nav.ts';

const M2FT = 1 / 0.3048;
export interface KmlPoint extends LatLon { altFt: number | null }
export interface KmlPlacemark {
  name: string; folder: string; description: string; order: number;
  points: KmlPoint[];           // Point geometries
  lines: KmlPoint[][];          // LineString / gx:Track
  polygons: KmlPoint[][];       // outer rings
}
export interface KmlDoc { name: string; placemarks: KmlPlacemark[] }

type El = { localName?: string | null; nodeName: string; nodeType: number; childNodes: ArrayLike<any>; textContent: string | null; getAttribute?(n: string): string | null };
const lname = (e: El) => (e.localName || e.nodeName.replace(/^.*:/, '')) as string;
const kids = (e: El): El[] => Array.from(e.childNodes as ArrayLike<El>).filter((c) => c.nodeType === 1);
const child = (e: El, n: string) => kids(e).find((c) => lname(c) === n);
const text = (e: El | undefined) => (e?.textContent || '').trim();

function parseCoords(s: string, clamp: boolean): KmlPoint[] {
  const out: KmlPoint[] = [];
  for (const tok of s.trim().split(/\s+/)) {
    if (!tok) continue;
    const [lo, la, al] = tok.split(',').map(Number);
    if (!isFinite(la) || !isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) continue;
    out.push({ lat: la, lon: lo, altFt: !clamp && isFinite(al) && al !== 0 ? Math.round(al * M2FT) : null });
  }
  return out;
}
const isClamped = (g: El) => { const m = text(child(g, 'altitudeMode')); return !m || /clampToGround|clampToSeaFloor/.test(m); };

function collectGeometry(g: El, pm: KmlPlacemark) {
  switch (lname(g)) {
    case 'Point': pm.points.push(...parseCoords(text(child(g, 'coordinates')), isClamped(g)).slice(0, 1)); break;
    case 'LineString': { const c = parseCoords(text(child(g, 'coordinates')), isClamped(g)); if (c.length) pm.lines.push(c); break; }
    case 'LinearRing': { const c = parseCoords(text(child(g, 'coordinates')), isClamped(g)); if (c.length) pm.polygons.push(c); break; }
    case 'Polygon': {
      const ob = child(g, 'outerBoundaryIs'); const ring = ob && child(ob, 'LinearRing');
      if (ring) { const c = parseCoords(text(child(ring, 'coordinates')), isClamped(g)); if (c.length) pm.polygons.push(c); }
      break;
    }
    case 'Track': { // gx:Track: <gx:coord>lon lat alt</gx:coord>
      const clamp = isClamped(g);
      const c = kids(g).filter((k) => lname(k) === 'coord').map((k) => text(k).split(/\s+/).join(',')).join(' ');
      const pts = parseCoords(c, clamp); if (pts.length) pm.lines.push(pts); break;
    }
    case 'MultiGeometry': case 'MultiTrack': for (const k of kids(g)) collectGeometry(k, pm); break;
  }
}

/** Parse KML text. `Parser` defaults to the browser DOMParser (tests pass @xmldom/xmldom's). */
export function parseKml(xml: string, Parser: any = (globalThis as any).DOMParser): KmlDoc {
  const doc = new Parser().parseFromString(xml.replace(/^\uFEFF/, ''), 'text/xml');
  const root: El = doc.documentElement;
  if (!root || lname(root) === 'parsererror' || doc.getElementsByTagName?.('parsererror')?.length) throw new Error('ไฟล์ KML ไม่ถูกต้อง (XML parse error)');
  const placemarks: KmlPlacemark[] = [];
  let docName = '';
  const walk = (e: El, folder: string[]) => {
    for (const k of kids(e)) {
      const n = lname(k);
      if (n === 'Placemark') {
        const pm: KmlPlacemark = { name: text(child(k, 'name')), folder: folder.join(' / '), description: text(child(k, 'description')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), order: placemarks.length, points: [], lines: [], polygons: [] };
        for (const g of kids(k)) collectGeometry(g, pm);
        if (pm.points.length || pm.lines.length || pm.polygons.length) placemarks.push(pm);
      } else if (n === 'Folder' || n === 'Document') {
        const nm = text(child(k, 'name'));
        if (n === 'Document' && !docName) docName = nm;
        walk(k, n === 'Folder' && nm ? [...folder, nm] : folder);
      } else if (n === 'kml') walk(k, folder);
    }
  };
  if (lname(root) === 'kml') walk(root, []); else walk({ nodeName: '#', nodeType: 1, childNodes: [root], textContent: '' }, []);
  return { name: docName, placemarks };
}

/** Bytes of a .kml or .kmz (zip) file -> KML text. KMZ: doc.kml, else the first .kml in the archive. */
export function kmlTextFromBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const files = unzipSync(bytes, { filter: (f) => /\.kml$/i.test(f.name) });
    const names = Object.keys(files);
    if (!names.length) throw new Error('ไม่พบไฟล์ .kml ใน KMZ');
    const main = names.find((n) => /(^|\/)doc\.kml$/i.test(n)) || names.sort((a, b) => a.split('/').length - b.split('/').length)[0];
    return strFromU8(files[main]);
  }
  return strFromU8(bytes);
}

// ---------- import rows + airport/navaid matching ----------
export interface ImportRow {
  include: boolean; name: string; folder: string; lat: number; lon: number; altFt: number | null;
  source: 'point' | 'vertex';
  match: { kind: 'airport'; code: string; ref: any; lat: number; lon: number; distNm: number } | { kind: 'navaid'; code: string; ref: any; lat: number; lon: number; distNm: number } | null;
  warn?: string;
}
export interface MatchLookup {
  airport(code: string): any | null | Promise<any | null>; // must return { lat, lon, icao|ident }
  navaids?(ident: string): any[] | Promise<any[]>;      // all navaids with that ident
}

/** ICAO code candidate from a placemark name: "VTBS", "vtbs ", "VTBS - Suvarnabhumi", "VTBS Suvarnabhumi", "VTBS/BKK". */
export function icaoFromName(name: string): string | null {
  const m = name.trim().toUpperCase().match(/^([A-Z]{4})(?=$|[\s\-–—_:,/()|.])/);
  return m ? m[1] : null;
}
/** Navaid ident candidate: "BKK", "BKK VOR", "BKK - Bangkok VOR/DME". */
export function navaidFromName(name: string): string | null {
  const m = name.trim().toUpperCase().match(/^([A-Z]{2,3})(?=$|[\s\-–—_:,/()|.])/);
  return m ? m[1] : null;
}

/** Placemarks -> ordered import rows. lineVertices=false keeps only named points (Point placemarks). */
export function importRows(doc: KmlDoc, opts: { lineVertices: boolean }): ImportRow[] {
  const rows: ImportRow[] = [];
  const near = (p: LatLon) => rows.some((r) => gcDistance(r, p) < 0.05);
  for (const pm of doc.placemarks) {
    for (const p of pm.points) rows.push({ include: true, name: pm.name || `PT${rows.length + 1}`, folder: pm.folder, lat: p.lat, lon: p.lon, altFt: p.altFt, source: 'point', match: null });
    if (opts.lineVertices) for (const line of pm.lines) {
      // drop duplicate consecutive vertices and vertices sitting on an already imported point
      line.forEach((p, i) => { if (!near(p)) rows.push({ include: true, name: `${pm.name || 'LINE'} ${i + 1}`, folder: pm.folder, lat: p.lat, lon: p.lon, altFt: p.altFt, source: 'vertex', match: null }); });
    }
  }
  return rows;
}

/** Match row names to airports (ICAO, also name prefixes) and optionally navaids (ident, nearest within 30 NM). */
export async function matchRows(rows: ImportRow[], lookup: MatchLookup, opts: { navaids: boolean }): Promise<ImportRow[]> {
  for (const r of rows) {
    r.match = null; r.warn = undefined;
    const code = icaoFromName(r.name);
    const a = code ? await lookup.airport(code) : null;
    if (a && (a.icao === code || a.ident === code)) {
      const d = gcDistance(r, a);
      r.match = { kind: 'airport', code: code!, ref: a, lat: a.lat, lon: a.lon, distNm: d };
      if (d > 2) r.warn = `พิกัดใน KML ห่างจากสนามบิน ${code} ${d.toFixed(1)} NM – ใช้พิกัดสนามบินจากฐานข้อมูล`;
      continue;
    }
    if (opts.navaids && lookup.navaids && r.source === 'point') {
      const id = navaidFromName(r.name);
      if (id) {
        const list = (await lookup.navaids(id)).map((n: any) => ({ n, d: gcDistance(r, n) })).sort((x: any, y: any) => x.d - y.d);
        if (list[0] && list[0].d <= 30) {
          r.match = { kind: 'navaid', code: id, ref: list[0].n, lat: list[0].n.lat, lon: list[0].n.lon, distNm: list[0].d };
          if (list[0].d > 2) r.warn = `พิกัดใน KML ห่างจาก ${id} ${list[0].d.toFixed(1)} NM – ใช้พิกัด navaid`;
        }
      }
    }
  }
  return rows;
}

// ---------- export ----------
const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]!));
export function routeToKml(name: string, wps: { name: string; ident?: string; lat: number; lon: number; alt?: number | null; kind?: string; elevFt?: number | null }[]): string {
  const c = (w: (typeof wps)[number]) => `${w.lon.toFixed(6)},${w.lat.toFixed(6)},${w.alt ? Math.round(w.alt * 0.3048) : 0}`;
  const pts = wps.map((w, i) => `    <Placemark><name>${esc(w.ident || w.name)}</name><description>${esc(`${i + 1}. ${w.name}${w.kind ? ' · ' + w.kind : ''}${w.alt ? ' · ' + w.alt + ' ft' : ''}`)}</description><styleUrl>#wp</styleUrl><Point><coordinates>${c(w)}</coordinates></Point></Placemark>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${esc(name)}</name>
    <Style id="wp"><IconStyle><scale>0.9</scale></IconStyle></Style>
    <Style id="route"><LineStyle><color>ff00a5ff</color><width>3</width></LineStyle></Style>
    <Folder><name>Waypoints</name>
${pts}
    </Folder>
    <Placemark><name>${esc(name)} route</name><styleUrl>#route</styleUrl><LineString><tessellate>1</tessellate><coordinates>${wps.map(c).join(' ')}</coordinates></LineString></Placemark>
  </Document>
</kml>
`;
}
