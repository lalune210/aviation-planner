// ICAO AIRAC 28-day cycle (Annex 15 / Doc 8126). Reference: cycle 2601 effective 2026-01-22.
export function airacCycle(d = new Date()) {
  const ref = Date.UTC(2026, 0, 22), P = 28 * 86400000;
  const n = Math.floor((d.getTime() - ref) / P);
  const start = new Date(ref + n * P);
  const y = start.getUTCFullYear();
  const firstStart = ref + Math.ceil((Date.UTC(y, 0, 1) - ref) / P) * P; // first cycle starting in that year
  const idx = Math.round((start.getTime() - firstStart) / P) + 1;
  return { id: String(y % 100).padStart(2, '0') + String(idx).padStart(2, '0'), start, end: new Date(start.getTime() + P - 86400000) };
}
