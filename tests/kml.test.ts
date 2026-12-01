import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { zipSync, strToU8 } from 'fflate';
import { parseKml, kmlTextFromBytes, importRows, matchRows, icaoFromName, navaidFromName, routeToKml } from '../src/lib/kml.ts';

const xml = fs.readFileSync(new URL('./fixtures/sample.kml', import.meta.url), 'utf8');
const AIRPORTS: Record<string, any> = {
  VTBS: { ident: 'VTBS', icao: 'VTBS', name: 'Suvarnabhumi Airport', lat: 13.6811, lon: 100.747, elev: 5 },
  VTBD: { ident: 'VTBD', icao: 'VTBD', name: 'Don Mueang Intl', lat: 13.9126, lon: 100.6068, elev: 9 },
  VTCC: { ident: 'VTCC', icao: 'VTCC', name: 'Chiang Mai Intl', lat: 18.7668, lon: 98.9626, elev: 1036 },
  BKKX: null
};
const NAVAIDS: Record<string, any[]> = { BKK: [{ ident: 'BKK', type: 'VOR-DME', lat: 13.8936, lon: 100.5962 }, { ident: 'BKK', type: 'NDB', lat: 50, lon: 10 }] };
const lookup = { airport: (c: string) => AIRPORTS[c] || null, navaids: (i: string) => NAVAIDS[i] || [] };

test('KML: placemarks in document order with folders, Point/LineString/MultiGeometry/gx:Track/Polygon', () => {
  const d = parseKml(xml, DOMParser);
  assert.equal(d.name, 'Training trip');
  assert.deepEqual(d.placemarks.map((p) => p.name), [' vtbs '.trim(), 'VTBD - Don Mueang', 'Ayutthaya VRP', 'BKK VOR', 'VTCC Chiang Mai', 'Leg A', 'Multi', 'Track', 'Training area 1']);
  assert.equal(d.placemarks[0].folder, 'Waypoints');
  assert.equal(d.placemarks[2].description, 'VRP 1500 ft');
  assert.equal(d.placemarks[2].points[0].altFt, 1500, 'absolute altitude 457.2 m -> 1500 ft');
  assert.equal(d.placemarks[0].points[0].altFt, null, 'clampToGround -> no altitude');
  assert.equal(d.placemarks[5].lines[0].length, 3, 'LineString vertices (multi-line coordinates)');
  assert.equal(d.placemarks[6].points.length, 1); assert.equal(d.placemarks[6].lines.length, 1, 'MultiGeometry');
  assert.deepEqual(d.placemarks[7].lines[0].map((p) => [p.lat, p.lon, p.altFt]), [[16, 103, 5000], [16.5, 103.5, 5000]], 'gx:Track');
  assert.equal(d.placemarks[8].polygons[0].length, 5);
});

test('KML import rows: named points only vs with line vertices (dedupe vertices on existing points)', () => {
  const d = parseKml(xml, DOMParser);
  const pts = importRows(d, { lineVertices: false });
  assert.deepEqual(pts.map((r) => r.name), ['vtbs', 'VTBD - Don Mueang', 'Ayutthaya VRP', 'BKK VOR', 'VTCC Chiang Mai', 'Multi']);
  const all = importRows(d, { lineVertices: true });
  // Leg A first vertex == VTBS point -> skipped; Multi line first vertex == Multi point -> skipped
  assert.deepEqual(all.slice(5).map((r) => r.name), ['Leg A 2', 'Leg A 3', 'Multi', 'Multi 2', 'Track 1', 'Track 2'], 'document order');
  assert.equal(all.at(-1)!.altFt, 5000);
});

test('KML: ICAO name match (exact, case-insensitive, prefix) and navaid ident match, >2 NM warning', async () => {
  assert.equal(icaoFromName(' vtbs '), 'VTBS');
  assert.equal(icaoFromName('VTBS - Suvarnabhumi'), 'VTBS');
  assert.equal(icaoFromName('VTCC Chiang Mai'), 'VTCC');
  assert.equal(icaoFromName('VTBSX'), null);
  assert.equal(icaoFromName('Ayutthaya VRP'), null);
  assert.equal(navaidFromName('BKK VOR'), 'BKK');
  const rows = await matchRows(importRows(parseKml(xml, DOMParser), { lineVertices: false }), lookup, { navaids: true });
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.equal(by['vtbs'].match?.kind, 'airport'); assert.equal(by['vtbs'].match?.code, 'VTBS'); assert.ok(!by['vtbs'].warn);
  assert.equal(by['VTBD - Don Mueang'].match?.code, 'VTBD'); assert.match(by['VTBD - Don Mueang'].warn!, /NM/, 'KML coords ~8 NM off -> warning');
  assert.equal(by['VTBD - Don Mueang'].match?.lat, 13.9126, 'uses database coordinates');
  assert.equal(by['VTCC Chiang Mai'].match?.code, 'VTCC');
  assert.equal(by['BKK VOR'].match?.kind, 'navaid'); assert.equal(by['BKK VOR'].match?.ref.type, 'VOR-DME', 'nearest navaid with that ident');
  assert.equal(by['Ayutthaya VRP'].match, null);
  const noNav = await matchRows(importRows(parseKml(xml, DOMParser), { lineVertices: false }), lookup, { navaids: false });
  assert.equal(noNav.find((r) => r.name === 'BKK VOR')!.match, null);
});

test('KMZ (zip) with doc.kml and with another .kml name; plain KML bytes; bad XML', () => {
  const kmz = zipSync({ 'doc.kml': strToU8(xml), 'files/icon.png': new Uint8Array([1, 2, 3]) });
  assert.equal(parseKml(kmlTextFromBytes(kmz), DOMParser).placemarks.length, 9);
  const kmz2 = zipSync({ 'export/My Map.kml': strToU8(xml) });
  assert.equal(parseKml(kmlTextFromBytes(kmz2), DOMParser).name, 'Training trip');
  assert.equal(parseKml(kmlTextFromBytes(strToU8(xml)), DOMParser).placemarks.length, 9);
  assert.throws(() => kmlTextFromBytes(zipSync({ 'a.txt': strToU8('x') })), /KMZ/);
});

test('route -> KML export round-trips', () => {
  const k = routeToKml('VTBS-VTCC <test>', [{ name: 'Suvarnabhumi', ident: 'VTBS', lat: 13.6811, lon: 100.747, kind: 'airport' }, { name: 'X & Y', lat: 15, lon: 100.5, alt: 4500 }, { name: 'Chiang Mai', ident: 'VTCC', lat: 18.7668, lon: 98.9626 }]);
  const d = parseKml(k, DOMParser);
  assert.equal(d.name, 'VTBS-VTCC <test>');
  assert.deepEqual(d.placemarks.slice(0, 3).map((p) => p.name), ['VTBS', 'X & Y', 'VTCC']);
  assert.equal(d.placemarks[3].lines[0].length, 3);
});
