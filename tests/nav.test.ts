import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gcDistance, gcInitialCourse, windTriangle, parseCoord, parseLatLonPair, formatDMS, destination, gcInterpolate, tasFromCas, densityAltitudeApprox } from '../src/lib/nav.ts';
import { computeWB, exampleC172, pointInPolygon } from '../src/lib/wb.ts';
import { calc, compileFormula, runFormula } from '../src/lib/expr.ts';
import { BUILTIN_FORMULAS } from '../src/lib/formulas.ts';
import { computePlan, newTrip, legMinAltitude } from '../src/lib/plan.ts';
import { mergeLWW } from '../src/lib/merge.ts';
import { tileList } from '../src/lib/tiles.ts';

const near = (a: number, b: number, tol: number, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b} ± ${tol}, got ${a}`);

// Ed Williams Aviation Formulary worked example: LAX (33°57'N 118°24'W) -> JFK (40°38'N 73°47'W)
const LAX = { lat: 33 + 57 / 60, lon: -(118 + 24 / 60) }, JFK = { lat: 40 + 38 / 60, lon: -(73 + 47 / 60) };
test('great-circle distance LAX-JFK ≈ 2144 NM', () => near(gcDistance(LAX, JFK), 2144, 2));
test('initial true course LAX-JFK ≈ 066°', () => near(gcInitialCourse(LAX, JFK), 66, 0.5));
test('VTBS-VTCC ≈ 322 NM, TC ≈ 342° (cross-checked in Python)', () => {
  const vtbs = { lat: 13.6811, lon: 100.747 }, vtcc = { lat: 18.7669, lon: 98.9626 };
  near(gcDistance(vtbs, vtcc), 322.2, 0.2); near(gcInitialCourse(vtbs, vtcc), 341.6, 0.1);
});
test('destination / interpolate round-trip', () => {
  const p = destination(LAX, 66.0, 100);
  near(gcDistance(LAX, p), 100, 0.01);
  const m = gcInterpolate(LAX, JFK, 0.5);
  near(gcDistance(LAX, m), gcDistance(LAX, JFK) / 2, 0.1);
});
test('wind triangle: TC 090, TAS 100, wind 360/20 -> WCA -11.5°, GS 98', () => {
  const w = windTriangle(90, 100, 360, 20);
  near(w.wca, -11.54, 0.05); near(w.gs, 97.98, 0.05); near(w.th, 78.46, 0.05);
});
test('wind triangle: pure headwind/tailwind', () => {
  near(windTriangle(0, 120, 0, 20).gs, 100, 1e-9);
  near(windTriangle(0, 120, 180, 20).gs, 140, 1e-9);
  assert.equal(windTriangle(0, 10, 90, 20).ok, false);
});
test('E6B check: TC 120, TAS 110, wind 210/25 -> WCA +13.1°, GS ≈ 107', () => {
  const w = windTriangle(120, 110, 210, 25);
  near(w.wca, 13.14, 0.05); near(w.gs, 107.12, 0.1);
});
test('coordinate parsing (decimal, DMS, compact, hemispheres)', () => {
  near(parseCoord('13.6811', 'lat')!, 13.6811, 1e-9);
  near(parseCoord(`13°40'52"N`, 'lat')!, 13 + 40 / 60 + 52 / 3600, 1e-9);
  near(parseCoord('100 44 49 E', 'lon')!, 100 + 44 / 60 + 49 / 3600, 1e-9);
  near(parseCoord('W073 47.0', 'lon')!, -(73 + 47 / 60), 1e-9);
  near(parseCoord('134052N', 'lat')!, 13 + 40 / 60 + 52 / 3600, 1e-9);
  near(parseCoord('1004449E', 'lon')!, 100 + 44 / 60 + 49 / 3600, 1e-9);
  assert.equal(parseCoord('95', 'lat'), null);
  const p = parseLatLonPair(`13°40'52"N 100°44'49"E`)!; near(p.lat, 13.6811, 1e-3); near(p.lon, 100.747, 1e-3);
  const q = parseLatLonPair('-33.9, 151.2')!; near(q.lat, -33.9, 1e-9); near(q.lon, 151.2, 1e-9);
  assert.equal(formatDMS(13.681111, 'lat'), `13°40'52"N`);
});
test('atmosphere approximations', () => {
  near(tasFromCas(100, 0, 15), 100, 0.01);
  near(tasFromCas(100, 8000, -1), 113, 1.5);
  near(densityAltitudeApprox(0, 35), 2400, 10);
});
test('W&B example C172: hand-checked CG', () => {
  const p = exampleC172('x');
  // empty 1663@41 =68183; front 340@37 =12580; rear 150@73=10950; bagA 50@95=4750; fuel 40 USG=240 lb @48=11520
  const r = computeWB(p, { front: 340, rear: 150, bagA: 50, bagB: 0 }, 40, 10);
  near(r.totalWeight, 2443, 1e-9); near(r.totalMoment, 107983, 1e-6); near(r.cg, 107983 / 2443, 1e-9);
  assert.equal(r.inEnvelope, true); assert.equal(r.overMtow, false);
  near(r.landingWeight, 2383, 1e-9); near(r.landingCg, (107983 - 60 * 48) / 2383, 1e-9);
  const heavy = computeWB(p, { front: 400, rear: 300, bagA: 120, bagB: 50 }, 53);
  assert.equal(heavy.overMtow, true); assert.equal(heavy.inEnvelope, false);
  // aft-loaded: 2363 lb, moment 116803 -> CG 49.43 in (> 47.3 aft limit)
  const aft = computeWB(p, { front: 170, rear: 300, bagA: 120, bagB: 50 }, 10);
  near(aft.cg, 116803 / 2363, 1e-9); assert.equal(aft.inEnvelope, false);
});
test('point in polygon edges', () => {
  const sq = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  assert.ok(pointInPolygon(0.5, 0.5, sq)); assert.ok(pointInPolygon(1, 0.5, sq)); assert.ok(!pointInPolygon(1.1, 0.5, sq));
});
test('expression parser: precedence, functions, safety', () => {
  assert.equal(calc('2+3*4'), 14); assert.equal(calc('(2+3)*4'), 20); assert.equal(calc('2^3^2'), 512); assert.equal(calc('-2^2'), -4);
  near(calc('sind(30)'), 0.5, 1e-12); near(calc('round(2.345, 2)'), 2.35, 1e-12); assert.equal(calc('10 % 4'), 2);
  assert.equal(calc('x*2', { x: 21 }), 42);
  assert.throws(() => calc('alert(1)')); assert.throws(() => calc('constructor')); assert.throws(() => calc('a.b'));
  assert.throws(() => calc('__proto__'));
});
test('multi-line formula: time & fuel', () => {
  const f = compileFormula('# dist: ระยะทาง\ntime_h = dist / speed\nfuel = time_h * burn');
  assert.deepEqual(f.inputs, ['dist', 'speed', 'burn']); assert.deepEqual(f.outputs, ['time_h', 'fuel']);
  const r = runFormula(f, { dist: 240, speed: 120, burn: 9 });
  assert.equal(r.time_h, 2); assert.equal(r.fuel, 18);
});
test('all built-in formulas compile', () => { for (const f of BUILTIN_FORMULAS) assert.doesNotThrow(() => compileFormula(f.body), f.name); });
test('built-in wind formula agrees with nav lib', () => {
  const f = compileFormula(BUILTIN_FORMULAS.find((x) => x.id === 'builtin-wind')!.body);
  const r = runFormula(f, { tc: 120, tas: 110, wd: 210, ws: 25 });
  const w = windTriangle(120, 110, 210, 25);
  near(r.wca, w.wca, 1e-9); near(r.gs, w.gs, 1e-9); near(r.th, w.th, 1e-9);
});
test('flight plan: 2 legs, fuel plan, ETA', () => {
  const t = newTrip('t1');
  t.tas = 100; t.burn = 10; t.etdUtc = '0200';
  // 60 NM due north then 60 NM due east (approx) near equator
  t.waypoints = [
    { id: 'a', name: 'A', lat: 0, lon: 0, kind: 'user' },
    { id: 'b', name: 'B', lat: 1, lon: 0, kind: 'user', ws: 0, alt: 3000 },
    { id: 'c', name: 'C', lat: 1, lon: 1, kind: 'user', wd: 90, ws: 20, alt: 3000, terrainFt: 2400 }
  ];
  t.fuel = { ...t.fuel, taxi: 1, contingencyPct: 5, contingencyMinMinutes: 0, finalReserveMin: 45, onBoard: 40 };
  const p = computePlan(t, () => -1); // var 1°W
  near(p.legs[0].dist, 60.04, 0.05); near(p.legs[0].tc, 0, 1e-6); near(p.legs[0].mh, 1, 1e-6);
  near(p.legs[0].eteH, 0.6004, 0.001); near(p.legs[1].gs, 80, 0.1);
  near(p.legs[1].etaMin!, 120 + p.totalH * 60, 1e-9);
  near(p.fuel.trip, p.totalH * 10, 1e-9); near(p.fuel.finalReserve, 7.5, 1e-9);
  near(p.fuel.required, 1 + p.fuel.trip * 1.05 + 7.5, 1e-9);
  assert.equal(p.legs[1].minAlt, 3400); assert.equal(p.legs[1].altWarning, true);
  assert.equal(legMinAltitude(1234, 2000), 3300);
});
test('LWW merge', () => {
  const local = [{ id: '1', updatedAt: 10, v: 'L' }, { id: '2', updatedAt: 5, v: 'L' }, { id: '4', updatedAt: 1 }];
  const remote = [{ id: '1', updatedAt: 8, v: 'R' }, { id: '2', updatedAt: 9, v: 'R', deleted: true }, { id: '3', updatedAt: 1, v: 'R' }];
  const r = mergeLWW(local, remote);
  const m = Object.fromEntries(r.merged.map((x) => [x.id, x]));
  assert.equal(m['1'].v, 'L'); assert.equal(m['2'].deleted, true); assert.equal(m['3'].v, 'R'); assert.ok(m['4']);
  assert.deepEqual(r.toLocal.map((x) => x.id).sort(), ['2', '3']); assert.equal(r.remoteNeedsUpdate, true);
});
test('tile list count', () => {
  assert.equal(tileList({ south: -1, west: -1, north: 1, east: 1 }, 0, 0).length, 1);
  assert.ok(tileList({ south: 13, west: 100, north: 14, east: 101 }, 8, 10).length > 10);
});
test('WMM2025 variation sanity (Bangkok ≈ 0.x°W, Denver ≈ 7.5°E in 2026)', async () => {
  const { default: geomagnetism } = await import('geomagnetism');
  const m = geomagnetism.model(new Date('2026-12-01'));
  const bkk = m.point([13.68, 100.75]).decl, den = m.point([39.86, -104.67]).decl;
  near(bkk, -0.5, 1.0); near(den, 7.3, 1.0);
});
