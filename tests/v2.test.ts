import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bracket, interpTable, computePerf, defaultFactors, exampleC172Perf, type PerfTable } from '../src/lib/perf.ts';
import { sunTimes, isNight } from '../src/lib/sun.ts';
import { computePlan, newTrip } from '../src/lib/plan.ts';
import { icaoCoord, fplSpeed, fplLevel, hhmm, buildFpl } from '../src/lib/fpl.ts';
import { decodeMetar, flightCategory, splitTaf } from '../src/lib/metar.ts';
import { crossTrack, navState } from '../src/lib/gps.ts';
import { minutesBetween, fmtDur, easaCsv, faaCsv, type LogEntry } from '../src/lib/logbook.ts';
import { interpWind, levelsFor } from '../src/lib/weather.ts';
import { parseCSV, REDUCERS } from '../src/lib/ourairports.ts';
import { gcDistance } from '../src/lib/nav.ts';

const near = (a: number, b: number, tol: number, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b} ± ${tol}, got ${a}`);
const minOfDay = (d: Date | null) => (d ? d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 : NaN);

// ---------- performance interpolation
const T: PerfTable = { weights: [2400, 2000], pas: [0, 2000], temps: [0, 20], values: [
  [[[800, 1400], [900, 1600]], [[1000, 1800], [1100, 2000]]], // 2400 lb
  [[[600, 1100], [700, 1200]], [[750, 1300], [850, 1500]]] // 2000 lb
] };
test('bracket finds interval and flags extrapolation', () => {
  assert.deepEqual(bracket([0, 10, 20], 15), { i0: 1, i1: 2, t: 0.5, out: false });
  assert.equal(bracket([0, 10], 12).out, true);
  assert.equal(bracket([0, 10], -1).t, 0);
});
test('trilinear interpolation at grid points and centre (descending weights)', () => {
  assert.equal(interpTable(T, 2400, 2000, 20).groundRoll, 1100);
  assert.equal(interpTable(T, 2000, 0, 0).over50, 1100);
  const c = interpTable(T, 2200, 1000, 10); // mean of all 8 corners
  near(c.groundRoll, (800 + 900 + 1000 + 1100 + 600 + 700 + 750 + 850) / 8, 1e-9);
  near(c.over50, (1400 + 1600 + 1800 + 2000 + 1100 + 1200 + 1300 + 1500) / 8, 1e-9);
  assert.equal(c.extrapolated, false);
  assert.equal(interpTable(T, 2200, 3000, 10).extrapolated, true);
  assert.equal(interpTable(T, 2500, 0, 0).extrapolated, true, 'heavier than table');
  assert.equal(interpTable(T, 1900, 0, 0).extrapolated, false, 'lighter → lightest weight (conservative)');
});
test('performance factors: headwind, tailwind, grass, safety factor', () => {
  const f = { ...defaultFactors('to'), safetyFactor: 1 };
  const base = { weight: 2400, pa: 0, temp: 0, headwind: 0, slopePct: 0, surface: 'paved' as const };
  assert.equal(computePerf(T, f, base, 'to').groundRoll, 800);
  near(computePerf(T, f, { ...base, headwind: 9 }, 'to').groundRoll, 720, 0.5);   // −10 % per 9 kt
  near(computePerf(T, f, { ...base, headwind: -2 }, 'to').groundRoll, 880, 0.5);  // +10 % per 2 kt tail
  const g = computePerf(T, f, { ...base, surface: 'grass' }, 'to');
  near(g.groundRoll, 920, 0.5); near(g.over50, 1520, 0.5); // +15 % of ground roll, added to total too
  near(computePerf(T, defaultFactors('to'), base, 'to').over50, 1400 * 1.33, 0.5);
  const ex = exampleC172Perf();
  assert.ok(ex.takeoff && interpTable(ex.takeoff, 2400, 1000, 25).groundRoll > 0);
});

// ---------- sun times vs astral (Python) reference values
test('sun times VTBS 2026-12-01 match astral within 2 min', () => {
  const s = sunTimes('2026-12-01', 13.69, 100.75);
  near(minOfDay(s.sunrise), 23 * 60 + 24, 2, 'sunrise (prev day UTC)');
  near(minOfDay(s.sunset), 10 * 60 + 47, 2, 'sunset');
  near(minOfDay(s.civilDawn), 23 * 60 + 1, 2, 'civil dawn');
  near(minOfDay(s.civilDusk), 11 * 60 + 10, 2, 'civil dusk');
});
test('ICAO night flag', () => {
  assert.equal(isNight(new Date('2026-12-01T05:00:00Z'), 13.69, 100.75), false);   // 12:00 local
  assert.equal(isNight(new Date('2026-12-01T13:00:00Z'), 13.69, 100.75), true);    // 20:00 local
  assert.equal(isNight(new Date('2026-12-01T11:00:00Z'), 13.69, 100.75), false);   // between sunset & civil dusk = day
});
test('polar day/night return nulls without crashing', () => {
  const s = sunTimes('2026-06-21', 78.2, 15.6); assert.equal(s.sunset, null);
  assert.equal(isNight(new Date('2026-06-21T00:00:00Z'), 78.2, 15.6), false);
});

// ---------- TOC / TOD
test('TOC/TOD: 0→6000 ft at 650 fpm/75 kt, descent 500 fpm/115 kt to 1000 ft AGL', () => {
  const t = newTrip('t'); t.tas = 110; t.burn = 30; t.etdUtc = '01:00'; t.date = '2026-12-01';
  t.vprofile = { enabled: true, patternAgl: 1000 };
  t.waypoints = [
    { id: 'a', name: 'A', lat: 13, lon: 100, elevFt: 0, kind: 'airport' } as any,
    { id: 'b', name: 'B', lat: 14, lon: 100, elevFt: 0, alt: 6000, kind: 'airport' } as any
  ];
  const vp = { climbTas: 75, climbRoc: 650, climbBurn: 12, descTas: 115, descRod: 500, descBurn: 7 };
  const p = computePlan(t, () => 0, vp);
  const l = p.legs[0];
  assert.ok(l.toc && l.tod);
  near(l.toc!.timeMin, 6000 / 650, 0.01); near(l.toc!.dist, 75 * (6000 / 650) / 60, 0.05);
  near(l.tod!.timeMin, 10, 0.01); near(l.dist - l.tod!.dist, 115 * 10 / 60, 0.05);
  const cruise = l.dist - l.toc!.dist - (l.dist - l.tod!.dist);
  near(l.eteH * 60, 6000 / 650 + 10 + cruise / 110 * 60, 0.2, 'ETE = climb + cruise + descent');
  const noVp = computePlan({ ...t, vprofile: { enabled: false, patternAgl: 1000 } }, () => 0, vp).legs[0];
  assert.ok(!noVp.toc);
});
test('TOC/TOD scaled when the leg is too short', () => {
  const t = newTrip('t'); t.tas = 110; t.burn = 30; t.vprofile = { enabled: true, patternAgl: 1000 };
  t.waypoints = [{ id: 'a', name: 'A', lat: 13, lon: 100, elevFt: 0, kind: 'airport' } as any, { id: 'b', name: 'B', lat: 13.2, lon: 100, elevFt: 0, alt: 8500, kind: 'airport' } as any];
  const l = computePlan(t, () => 0, { climbTas: 75, climbRoc: 650, climbBurn: 12, descTas: 115, descRod: 500, descBurn: 7 }).legs[0];
  assert.equal(l.cannotReachAlt, true);
  assert.ok(l.toc!.dist <= l.tod!.dist + 1e-6);
});

// ---------- ICAO FPL formatting
test('FPL item formats', () => {
  assert.equal(icaoCoord(13.6667, 100.75), '1340N10045E');
  assert.equal(icaoCoord(-33.95, -151.18), '3357S15111W');
  assert.equal(fplSpeed(110), 'N0110'); assert.equal(fplSpeed(110, 'K'), 'K0204');
  assert.equal(fplLevel(6500), 'A065'); assert.equal(fplLevel(8500, 'F'), 'F085'); assert.equal(fplLevel(null), 'VFR'); assert.equal(fplLevel(4921, 'M'), 'M0150');
  assert.equal(hhmm(1.5), '0130'); assert.equal(hhmm(0.99), '0059');
});
test('FPL message structure (Doc 4444 App 2)', () => {
  const t = newTrip('t'); t.tas = 110; t.burn = 30; t.etdUtc = '0230'; t.date = '2026-12-01';
  t.fpl = { acid: 'HS-ABC', flightType: 'G', acType: 'C172', wake: 'L', equipment: 'SDFGY', surveillance: 'S', persons: '2', colour: 'WHITE BLUE', pilot: 'SOMCHAI' };
  t.fuel.alternateIdent = 'VTBD';
  t.waypoints = [
    { id: 'a', name: 'Suvarnabhumi', ident: 'VTBS', lat: 13.69, lon: 100.75, elevFt: 5, kind: 'airport' } as any,
    { id: 'n', name: 'BKK VOR', ident: 'BKK', lat: 13.9, lon: 100.6, alt: 6500, kind: 'navaid' } as any,
    { id: 'u', name: 'user', ident: 'X', lat: 15.0, lon: 100.5, alt: 6500, kind: 'user' } as any,
    { id: 'b', name: 'Chiang Mai', ident: 'VTCC', lat: 18.77, lon: 98.96, elevFt: 1036, alt: 6500, kind: 'airport' } as any
  ];
  const p = computePlan(t, () => 0);
  const { text } = buildFpl(t, p, { endurance: 4.5 });
  const lines = text.split('\n');
  assert.equal(lines[0], '(FPL-HSABC-VG');
  assert.equal(lines[1], '-C172/L-SDFGY/S');
  assert.equal(lines[2], '-VTBS0230');
  assert.match(lines[3], /^-N0110A065 DCT BKK DCT 1500N10030E DCT$/);
  assert.match(lines[4], /^-VTCC\d{4} VTBD$/);
  assert.match(text, /DOF\/261201/);
  assert.match(text, /E\/0430/); assert.match(text, /P\/2/); assert.match(text, /C\/SOMCHAI\)$/);
});

// ---------- METAR decode / categories
test('METAR decode and flight category', () => {
  const d = decodeMetar('METAR VTBS 301700Z 06008KT 9999 FEW020 BKN300 27/22 Q1012 NOSIG');
  assert.equal(d.category, 'VFR'); assert.equal(d.wind!.dir, 60); assert.equal(d.wind!.speed, 8); assert.equal(d.qnhHpa, 1012);
  const k = decodeMetar('KDEN 011553Z 36012G20KT 1 1/2SM -SN BR OVC008 M02/M03 A2992');
  assert.equal(k.category, 'IFR'); assert.equal(k.ceilingFt, 800); near(k.visM!, 1.5 * 1609.344, 5); assert.equal(k.wind!.gust, 20); assert.equal(k.temp, -2); assert.ok(Math.abs(k.qnhHpa! - 1013.2) < 0.2);
  assert.equal(flightCategory(2500, 10), 'MVFR'); assert.equal(flightCategory(400, 10), 'LIFR'); assert.equal(flightCategory(null, 0.5), 'LIFR');
  const taf = splitTaf('TAF VTCC 301100Z 3012/0118 VRB03KT 8000 FEW020 BECMG 0100/0102 3000 BR TEMPO 0103/0106 0800 FG OVC002');
  assert.equal(taf.length, 3); assert.equal(taf[2].cat, 'LIFR');
});

// ---------- GPS cross-track
test('cross-track: 1 NM right of a north-bound track', () => {
  const a = { lat: 13, lon: 100 }, b = { lat: 14, lon: 100 };
  const p = { lat: 13.5, lon: 100 + 1 / 60 / Math.cos(13.5 * Math.PI / 180) };
  const x = crossTrack(a, b, p);
  near(x.xtk, 1, 0.02); near(x.atk, 30, 0.1);
  near(crossTrack(a, b, { lat: 13.5, lon: 99.98 }).xtk, -1.17, 0.05);
  const ns = navState([a, b, { lat: 15, lon: 100 }], { lat: 13.5, lon: 100, t: 1000, speedKt: 100 }, null)!;
  assert.equal(ns.leg, 1); near(ns.distToNext, 30, 0.2); near(ns.eteNextH!, 0.3, 0.01); near(ns.distToDest, 90, 0.5);
});

// ---------- logbook
test('logbook times and CSV', () => {
  assert.equal(minutesBetween('23:40', '01:05'), 85); assert.equal(minutesBetween('0100', '0230'), 90); assert.equal(minutesBetween('x', '1'), null);
  assert.equal(fmtDur(85), '1:25');
  const e: LogEntry = { id: '1', updatedAt: 1, date: '2026-12-01', from: 'VTBS', to: 'VTCC', offBlock: '01:00', takeoff: '01:10', landing: '02:40', onBlock: '02:50', acType: 'C172', registration: 'HS-ABC', engine: 'SE', multiPilot: false, pic: 'SELF', landingsDay: 1, landingsNight: 0, night: 0, ifr: 0, picTime: 110, copilot: 0, dual: 0, instructor: 0, xc: 110, simInstr: 0, actualInstr: 0, fuelUsed: 80, remarks: 'test, "quoted"' };
  const easa = easaCsv([e]).split('\r\n');
  assert.ok(easa[0].startsWith('\uFEFFDate,Departure place'));
  assert.match(easa[1], /^2026-12-01,VTBS,01:00,VTCC,02:50,C172,HS-ABC,1:50,,,1:50,SELF,1,0/);
  assert.match(easa[1], /"test, ""quoted"""$/);
  const faa = faaCsv([e]).split('\r\n')[1].split(',');
  assert.equal(faa[6], '1.8'); assert.equal(faa[7], 'ASEL'); assert.equal(faa[18], '1.5');
});

// ---------- winds aloft interpolation
test('winds aloft level selection and vector interpolation', () => {
  const [a, b, t] = levelsFor(6000); assert.equal(a[0], 850); assert.equal(b[0], 800); assert.ok(t > 0 && t < 1);
  const w = interpWind(350, 20, 10, 20, 0.5); near(w.dir, 360 % 360 || 0, 0.5); near(w.spd, 20 * Math.cos(10 * Math.PI / 180), 0.1);
  const z = interpWind(90, 10, 270, 10, 0.5); near(z.spd, 0, 1e-9);
});

// ---------- OurAirports CSV reducers
test('OurAirports CSV parsing (quotes, commas) and runway reducer', () => {
  const rows = parseCSV('a,b,c\n1,"x, y",3\n2,"he said ""hi""",4\n');
  assert.equal(rows.length, 3); assert.equal(rows[1][1], 'x, y'); assert.equal(rows[2][1], 'he said "hi"');
  const csv = 'id,airport_ref,airport_ident,length_ft,width_ft,surface,lighted,closed,le_ident,le_latitude_deg,le_longitude_deg,le_elevation_ft,le_heading_degT,le_displaced_threshold_ft,he_ident,he_latitude_deg,he_longitude_deg,he_elevation_ft,he_heading_degT,he_displaced_threshold_ft\n1,2,VTBS,13123,197,ASP,1,0,01R,13.6,100.7,5,10,,19L,13.7,100.7,5,190,500\n2,2,VTBS,100,10,GRS,0,1,09,,,,,,27,,,,,';
  const list = REDUCERS.runways.fn(csv); assert.equal(list.length, 1, 'closed runway skipped');
  assert.ok(gcDistance({ lat: 13.6, lon: 100.7 }, { lat: 13.7, lon: 100.7 }) > 5);
});

import { airacCycle } from '../src/lib/airac.ts';
test('AIRAC cycle numbering', () => {
  assert.equal(airacCycle(new Date('2026-01-22T00:00:00Z')).id, '2601');
  assert.equal(airacCycle(new Date('2026-12-01T00:00:00Z')).id, '2612');
  assert.equal(airacCycle(new Date('2026-12-24T00:00:00Z')).id, '2613');
  assert.equal(airacCycle(new Date('2025-01-23T00:00:00Z')).id, '2501');
  assert.equal(airacCycle(new Date('2027-01-21T00:00:00Z')).id, '2701');
  assert.equal(airacCycle(new Date('2020-12-31T00:00:00Z')).id, '2014'); // 2020 had 14 cycles
});

// ---------- v3: TACAN channels, radial/DME, FPL bearing-distance ----------
import { vhfToChannel, channelToVhf, normalizeChannel, navaidChannel } from '../src/lib/tacan.ts';
import { radialDmePoint, radialDmeOf, radialLabel, fplBearingDistance } from '../src/lib/radial.ts';
import { routePoint } from '../src/lib/fpl.ts';

test('TACAN/DME channel pairing (ICAO Annex 10 Vol I Table A)', () => {
  assert.equal(vhfToChannel(108.0), '17X');
  assert.equal(vhfToChannel(108.05), '17Y');
  assert.equal(vhfToChannel(112.3), '70X');
  assert.equal(vhfToChannel(117.95), '126Y');
  assert.equal(vhfToChannel(112.25), '59Y');
  assert.equal(vhfToChannel(116900), '116X'); // kHz input
  assert.equal(vhfToChannel(117.7), '124X'); // BKK VOR-DME
  assert.equal(vhfToChannel(107.9), null);
  assert.equal(channelToVhf('17X'), 108.0);
  assert.equal(channelToVhf('126Y'), 117.95);
  assert.equal(channelToVhf('70X'), 112.3);
  assert.equal(normalizeChannel('064X'), '64X');
  assert.equal(navaidChannel({ type: 'TACAN', khz: 116200, dmeChannel: '109X' }), '109X');
  assert.equal(navaidChannel({ type: 'VORTAC', khz: 113100, dmeChannel: '' }), '78X');
  assert.equal(navaidChannel({ type: 'VOR', khz: 113100 }), null);
  assert.equal(navaidChannel({ type: 'NDB', khz: 255 }), null);
});

test('radial/DME point – Aviation Formulary LAX 066° radial 100 NM = 34°37′N 116°33′W', () => {
  const lax = { lat: 33 + 57 / 60, lon: -(118 + 24 / 60) };
  const p = radialDmePoint(lax, 66, 100, 0, true);
  assert.ok(Math.abs(p.lat - (34 + 37 / 60)) < 1 / 60, 'lat ' + p.lat);
  assert.ok(Math.abs(p.lon - -(116 + 33 / 60)) < 1 / 60, 'lon ' + p.lon);
  // the same point as a magnetic radial with 12°E variation: R054
  const m = radialDmePoint(lax, 54, 100, 12);
  assert.ok(gcDistance(p, m) < 0.01);
  const back = radialDmeOf(lax, p, 12);
  assert.ok(Math.abs(back.radial - 54) < 0.01 && Math.abs(back.radialTrue - 66) < 0.01 && Math.abs(back.dme - 100) < 0.01);
  // along the equator: 090°T 60 NM ≈ 1° of longitude
  const e = radialDmePoint({ lat: 0, lon: 100 }, 90, 60, 0, true);
  assert.ok(Math.abs(e.lat) < 1e-9 && Math.abs(e.lon - 101) < 0.002);
  // DME 0 = the station itself
  assert.ok(gcDistance(radialDmePoint(lax, 123, 0, -5), lax) < 1e-6);
});

test('radial labels and ICAO Doc 4444 bearing/distance points', () => {
  assert.equal(radialLabel('BKK', 45, 25), 'BKK R045/25');
  assert.equal(radialLabel('BKK', 45, 25.5, true), 'BKK 045T/25.5');
  assert.equal(radialLabel('BKK', 360, 5), 'BKK R360/5');
  assert.equal(fplBearingDistance('BKK', 45, 25), 'BKK045025');
  assert.equal(fplBearingDistance('DUB', 180, 40), 'DUB180040'); // Doc 4444 example
  assert.equal(fplBearingDistance('VTBS', 45, 25), null);
  assert.equal(fplBearingDistance('BKK', 45, 1200), null);
  assert.equal(routePoint({ name: 'BKK R045/25', ident: 'BKK R045/25', lat: 14, lon: 100.8, kind: 'user', fpl: 'BKK045025' } as any), 'BKK045025');
  assert.notEqual(routePoint({ name: 'X', ident: 'X', lat: 14, lon: 100.8, kind: 'user', fpl: 'bad one' } as any), 'bad one');
});
