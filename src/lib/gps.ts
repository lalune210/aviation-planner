// In-flight position math: cross-track / along-track (great circle), active leg, ETA updates.
import { gcDistance, gcInitialCourse, R_NM, D2R, norm180, type LatLon } from './nav.ts';

/** Cross-track distance (NM, + = right of course) and along-track distance from leg start (NM). */
export function crossTrack(a: LatLon, b: LatLon, p: LatLon) {
  const d13 = gcDistance(a, p) / R_NM;
  const t13 = gcInitialCourse(a, p) * D2R, t12 = gcInitialCourse(a, b) * D2R;
  const xt = Math.asin(Math.sin(d13) * Math.sin(t13 - t12));
  const at = Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / Math.cos(xt))));
  const sign = Math.cos(t13 - t12) < 0 ? -1 : 1;
  return { xtk: xt * R_NM, atk: sign * at * R_NM };
}
export interface GpsFix { lat: number; lon: number; t: number; speedKt?: number | null; trackDeg?: number | null; altFt?: number | null; acc?: number }
export interface NavState { leg: number; xtk: number; atk: number; distToNext: number; bearingToNext: number; desiredTrack: number; trackError: number | null; gs: number | null; eteNextH: number | null; distToDest: number; eteDestH: number | null }

/** Pick the active leg: first leg whose end has not been passed (along-track < length), preferring the smallest |xtk|. */
export function navState(wps: LatLon[], fix: GpsFix, prev: GpsFix | null, hintLeg = 1): NavState | null {
  if (wps.length < 2) return null;
  let best = -1, bestScore = Infinity, bestX: any = null;
  for (let i = Math.max(1, hintLeg - 1); i < wps.length; i++) {
    const len = gcDistance(wps[i - 1], wps[i]);
    const x = crossTrack(wps[i - 1], wps[i], fix);
    const beyond = x.atk > len ? x.atk - len : x.atk < 0 ? -x.atk : 0;
    const score = Math.abs(x.xtk) + beyond * 2 + (i < hintLeg ? 5 : 0);
    if (score < bestScore) { bestScore = score; best = i; bestX = x; }
  }
  if (best < 0) return null;
  const nxt = wps[best];
  let gs = fix.speedKt ?? null, trk = fix.trackDeg ?? null;
  if (prev && (gs == null || trk == null)) {
    const dt = (fix.t - prev.t) / 3600000;
    const d = gcDistance(prev, fix);
    if (dt * 3600 >= 2 && d > 0.01) { /* ≥2 s between fixes, else position noise dominates */ gs ??= d / dt; trk ??= gcInitialCourse(prev, fix); }
  }
  const distToNext = gcDistance(fix, nxt);
  let distToDest = distToNext; for (let i = best + 1; i < wps.length; i++) distToDest += gcDistance(wps[i - 1], wps[i]);
  const desired = gcInitialCourse(wps[best - 1], wps[best]);
  return {
    leg: best, xtk: bestX.xtk, atk: bestX.atk, distToNext, bearingToNext: gcInitialCourse(fix, nxt), desiredTrack: desired,
    trackError: trk == null ? null : norm180(trk - desired), gs, eteNextH: gs && gs > 20 ? distToNext / gs : null, distToDest, eteDestH: gs && gs > 20 ? distToDest / gs : null
  };
}
