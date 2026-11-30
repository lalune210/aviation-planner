// Magnetic variation from the bundled NOAA World Magnetic Model (WMM2025 via `geomagnetism`).
import geomagnetism from 'geomagnetism';
let model: any = null, modelDay = '';
export function magVar(p: { lat: number; lon: number }, date = new Date()): number {
  const day = date.toISOString().slice(0, 10);
  if (!model || day !== modelDay) { model = geomagnetism.model(date, { allowOutOfBoundsModel: true }); modelDay = day; }
  return model.point([p.lat, p.lon]).decl; // East positive
}
export const fmtVar = (v: number) => (isFinite(v) ? `${Math.abs(v).toFixed(1)}°${v >= 0 ? 'E' : 'W'}` : '--');
