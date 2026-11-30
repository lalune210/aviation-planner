// Takeoff / landing performance from user-entered POH tables (weight × pressure altitude × temperature),
// trilinear interpolation + POH-style correction factors.
export interface PerfTable {
  weights: number[]; pas: number[]; temps: number[];
  /** values[wi][pi][ti] = [groundRoll, over50ft] in ft */
  values: (number | null)[][][][];
}
export interface PerfFactors {
  headwindPct: number; headwindPerKt: number;  // e.g. -10 % per 9 kt headwind
  tailwindPct: number; tailwindPerKt: number;  // e.g. +10 % per 2 kt tailwind
  grassPct: number;      // added to ground roll on dry grass (e.g. +15 % of ground roll; POH applies to roll)
  wetGrassPct: number;   // extra for wet grass (user)
  slopePctPer1: number;  // % change per 1 % slope (+ uphill for takeoff, downhill for landing)
  safetyFactor: number;  // e.g. 1.33 (multiply result)
  applyGrassToTotal: boolean;
}
export interface AircraftPerf { takeoff?: PerfTable | null; landing?: PerfTable | null; toFactors: PerfFactors; ldgFactors: PerfFactors }

export const defaultFactors = (kind: 'to' | 'ldg'): PerfFactors => kind === 'to'
  ? { headwindPct: 10, headwindPerKt: 9, tailwindPct: 10, tailwindPerKt: 2, grassPct: 15, wetGrassPct: 15, slopePctPer1: 10, safetyFactor: 1.33, applyGrassToTotal: true }
  : { headwindPct: 10, headwindPerKt: 9, tailwindPct: 10, tailwindPerKt: 2, grassPct: 45, wetGrassPct: 15, slopePctPer1: 5, safetyFactor: 1.43, applyGrassToTotal: true };

/** Locate x in ascending axis -> [i0, i1, t]. Clamps outside range and reports extrapolation. */
export function bracket(axis: number[], x: number): { i0: number; i1: number; t: number; out: boolean } {
  const n = axis.length;
  if (n === 1) return { i0: 0, i1: 0, t: 0, out: x !== axis[0] };
  if (x <= axis[0]) return { i0: 0, i1: 1, t: 0, out: x < axis[0] };
  if (x >= axis[n - 1]) return { i0: n - 2, i1: n - 1, t: 1, out: x > axis[n - 1] };
  let i = 0; while (axis[i + 1] < x) i++;
  return { i0: i, i1: i + 1, t: (x - axis[i]) / (axis[i + 1] - axis[i]), out: false };
}
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Trilinear interpolation of [groundRoll, over50] at (weight, pa, temp). Values outside the table are clamped (flagged). */
export function interpTable(tb: PerfTable, weight: number, pa: number, temp: number) {
  // axes may be entered in any order -> work on sorted index maps
  const ord = (a: number[]) => a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
  const ow = ord(tb.weights), op = ord(tb.pas), ot = ord(tb.temps);
  const w = bracket(ow.map((x) => x[0]), weight), p = bracket(op.map((x) => x[0]), pa), t = bracket(ot.map((x) => x[0]), temp);
  const get = (wi: number, pi: number, ti: number, k: number) => {
    const v = tb.values[ow[wi][1]]?.[op[pi][1]]?.[ot[ti][1]]?.[k];
    if (v == null || !isFinite(v)) throw new Error(`ตารางไม่ครบ: W=${ow[wi][0]} PA=${op[pi][0]} T=${ot[ti][0]}`);
    return v;
  };
  const res = [0, 1].map((k) => {
    const atW = (wi: number) => {
      const atP = (pi: number) => lerp(get(wi, pi, t.i0, k), get(wi, pi, t.i1, k), t.t);
      return lerp(atP(p.i0), atP(p.i1), p.t);
    };
    return lerp(atW(w.i0), atW(w.i1), w.t);
  });
  // Weight above the heaviest table weight is NOT allowed (cannot be safely extrapolated); lower weight -> use lightest (conservative)
  return { groundRoll: res[0], over50: res[1], extrapolated: (w.out && weight > ow[ow.length - 1][0]) || p.out || t.out, outOfRange: { weight: w.out, pa: p.out, temp: t.out } };
}

export interface PerfInput { weight: number; pa: number; temp: number; headwind: number; slopePct: number; surface: 'paved' | 'grass' | 'wetgrass' }
export interface PerfResult { groundRoll: number; over50: number; baseRoll: number; base50: number; steps: string[]; extrapolated: boolean; outOfRange: Record<string, boolean> }

/** Apply POH-style corrections. headwind<0 = tailwind. slopePct>0 = uphill in direction of travel. */
export function computePerf(tb: PerfTable, f: PerfFactors, inp: PerfInput, kind: 'to' | 'ldg'): PerfResult {
  const base = interpTable(tb, inp.weight, inp.pa, inp.temp);
  let roll = base.groundRoll, total = base.over50; const steps: string[] = [`ตาราง: roll ${roll.toFixed(0)} / 50ft ${total.toFixed(0)}`];
  const mult = (pct: number, label: string, toTotalToo = true) => {
    const m = 1 + pct / 100;
    const dRoll = roll * (m - 1);
    roll *= m; total = toTotalToo ? total * m : total + dRoll;
    steps.push(`${label}: ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`);
  };
  if (inp.headwind > 0 && f.headwindPerKt) mult(-f.headwindPct * (inp.headwind / f.headwindPerKt), `Headwind ${inp.headwind.toFixed(0)} kt`);
  if (inp.headwind < 0 && f.tailwindPerKt) mult(f.tailwindPct * (-inp.headwind / f.tailwindPerKt), `Tailwind ${(-inp.headwind).toFixed(0)} kt`);
  if (inp.surface !== 'paved') mult(f.grassPct + (inp.surface === 'wetgrass' ? f.wetGrassPct : 0), inp.surface === 'wetgrass' ? 'Wet grass' : 'Dry grass', false);
  // slope: takeoff penalised uphill, landing penalised downhill
  const slopeEff = kind === 'to' ? inp.slopePct : -inp.slopePct;
  if (slopeEff && f.slopePctPer1) mult(f.slopePctPer1 * slopeEff, `Slope ${inp.slopePct}%`, false);
  if (f.safetyFactor && f.safetyFactor !== 1) { roll *= f.safetyFactor; total *= f.safetyFactor; steps.push(`Safety factor ×${f.safetyFactor}`); }
  return { groundRoll: roll, over50: total, baseRoll: base.groundRoll, base50: base.over50, steps, extrapolated: base.extrapolated, outOfRange: base.outOfRange };
}

/** Empty table skeleton */
export function newTable(weights = [2550, 2200, 1900], pas = [0, 2000, 4000, 6000, 8000], temps = [0, 10, 20, 30, 40]): PerfTable {
  return { weights, pas, temps, values: weights.map(() => pas.map(() => temps.map(() => [null, null]))) };
}
/** EXAMPLE values resembling a C172S POH short-field table – user MUST replace with their own POH data. */
export function exampleC172Perf(): AircraftPerf {
  const to = newTable([2550, 2400, 2200], [0, 2000, 4000, 6000, 8000], [0, 10, 20, 30, 40]);
  const base = [[860, 1465], [960, 1650], [1080, 1860], [1210, 2105], [1360, 2390]]; // 2550 lb by PA at 0 °C
  to.values = to.weights.map((w, wi) => to.pas.map((_, pi) => to.temps.map((_, ti) => {
    const wf = [1, 0.86, 0.7][wi], tf = 1 + 0.065 * ti, b = base[pi];
    return [Math.round(b[0] * wf * tf / 5) * 5, Math.round(b[1] * wf * tf / 5) * 5];
  })));
  const ld = newTable([2550], [0, 2000, 4000, 6000, 8000], [0, 10, 20, 30, 40]);
  ld.values = [ld.pas.map((_, pi) => ld.temps.map((_, ti) => [Math.round((545 + 20 * pi + 20 * ti * (1 + pi * 0.05)) / 5) * 5, Math.round((1290 + 50 * pi + 30 * ti * (1 + pi * 0.05)) / 5) * 5]))];
  return { takeoff: to, landing: ld, toFactors: defaultFactors('to'), ldgFactors: defaultFactors('ldg') };
}
