// TACAN / DME channel <-> VHF (VOR/ILS) frequency pairing (ICAO Annex 10 Vol I, Table A / FAA AIM 1-1-7).
// VHF 108.00–112.25 MHz  -> channels 17–59 (X on .x0, Y on .x5)
// VHF 112.30–117.95 MHz  -> channels 70–126 (X/Y)
// Channels 1–16 and 60–69 have no VHF pairing (DME/TACAN only; listed as "unpaired").

/** "108.00" MHz (or kHz like 108000) -> "17X". Returns null if not a pairable VHF frequency. */
export function vhfToChannel(freq: number | null | undefined): string | null {
  if (freq == null || !isFinite(freq)) return null;
  const mhz = freq > 1000 ? freq / 1000 : freq;
  const k = Math.round(mhz * 100); // 10 kHz units
  if (k % 5 !== 0) return null;
  const xy = k % 10 === 0 ? 'X' : 'Y';
  if (k >= 10800 && k <= 11225) return 17 + Math.floor((k - 10800) / 10) + xy;
  if (k >= 11230 && k <= 11795) return 70 + Math.floor((k - 11230) / 10) + xy;
  return null;
}
/** "17X" -> 108.00 MHz (paired VHF), or null for unpaired channels. */
export function channelToVhf(ch: string): number | null {
  const m = normalizeChannel(ch)?.match(/^(\d+)([XY])$/); if (!m) return null;
  const n = +m[1], y = m[2] === 'Y' ? 5 : 0;
  if (n >= 17 && n <= 59) return (10800 + (n - 17) * 10 + y) / 100;
  if (n >= 70 && n <= 126) return (11230 + (n - 70) * 10 + y) / 100;
  return null;
}
/** OurAirports dme_channel like "064X" / "64X" -> "64X". */
export function normalizeChannel(v: string | null | undefined): string | null {
  const m = String(v ?? '').trim().toUpperCase().match(/^0*(\d{1,3})\s*([XY])$/);
  return m && +m[1] >= 1 && +m[1] <= 126 ? `${+m[1]}${m[2]}` : null;
}
/** Does this navaid type carry a DME/TACAN channel? */
export const hasDme = (type: string) => /DME|TACAN|VORTAC/i.test(type || '');
/** Channel for a navaid: explicit dme_channel first, else derived from its paired VHF frequency (kHz). */
export function navaidChannel(n: { type: string; khz: number | null; dmeChannel?: string | null }): string | null {
  if (!hasDme(n.type)) return null;
  return normalizeChannel(n.dmeChannel) || (n.khz != null && n.khz >= 108000 && n.khz <= 117950 ? vhfToChannel(n.khz) : null);
}
