// Lightweight METAR/TAF decoder (ICAO Annex 3 / WMO FM 15/51 format) + flight categories.
export type FltCat = 'VFR' | 'MVFR' | 'IFR' | 'LIFR' | 'UNK';
export interface Cloud { cover: string; baseFt: number | null; type?: string }
export interface DecodedMetar {
  station: string; time?: string; wind?: { dir: number | 'VRB' | null; speed: number; gust?: number | null; unit: string; varFrom?: number; varTo?: number };
  visM?: number | null; visText?: string; cavok: boolean; weather: string[]; clouds: Cloud[]; vv?: number | null;
  temp?: number | null; dew?: number | null; qnhHpa?: number | null; ceilingFt: number | null; category: FltCat; rh?: number | null;
}
const WX_CODES: Record<string, string> = {
  RA: 'ฝน', DZ: 'ฝนละออง', SN: 'หิมะ', SG: 'Snow grains', GR: 'ลูกเห็บ', GS: 'ลูกเห็บเล็ก', PL: 'Ice pellets', IC: 'Ice crystals', UP: 'Unknown precip',
  BR: 'หมอกบาง (mist)', FG: 'หมอก', FU: 'ควัน', HZ: 'ฟ้าหลัว (haze)', DU: 'ฝุ่น', SA: 'ทราย', VA: 'เถ้าภูเขาไฟ', PY: 'Spray',
  TS: 'พายุฝนฟ้าคะนอง', SH: 'ฝนซู่', FZ: 'Freezing', MI: 'Shallow', BC: 'Patches', PR: 'Partial', DR: 'Low drifting', BL: 'Blowing', VC: 'บริเวณใกล้เคียง',
  SQ: 'Squall', FC: 'Funnel cloud', SS: 'Sandstorm', DS: 'Duststorm', PO: 'Dust whirls'
};
export function decodeWx(code: string): string {
  let s = code, out = '';
  if (s.startsWith('+')) { out += 'หนัก '; s = s.slice(1); } else if (s.startsWith('-')) { out += 'เบา '; s = s.slice(1); }
  for (let i = 0; i < s.length; i += 2) out += (WX_CODES[s.slice(i, i + 2)] || s.slice(i, i + 2)) + ' ';
  return out.trim();
}
export function flightCategory(ceilingFt: number | null, visSM: number | null): FltCat {
  if (ceilingFt == null && visSM == null) return 'UNK';
  const c = ceilingFt ?? 1e9, v = visSM ?? 1e9;
  if (c < 500 || v < 1) return 'LIFR';
  if (c < 1000 || v < 3) return 'IFR';
  if (c <= 3000 || v <= 5) return 'MVFR';
  return 'VFR';
}
export const CAT_COLOR: Record<FltCat, string> = { VFR: '#2ecc71', MVFR: '#3498db', IFR: '#e74c3c', LIFR: '#d63cd6', UNK: '#888' };

export function decodeMetar(raw: string): DecodedMetar {
  const toks = raw.replace(/=+\s*$/, '').trim().split(/\s+/);
  let i = 0;
  if (/^(METAR|SPECI)$/.test(toks[i])) i++;
  const d: DecodedMetar = { station: toks[i++] || '', cavok: false, weather: [], clouds: [], ceilingFt: null, category: 'UNK' };
  if (/^\d{6}Z$/.test(toks[i] || '')) d.time = toks[i++];
  if (/^(AUTO|COR)$/.test(toks[i] || '')) i++;
  for (; i < toks.length; i++) {
    const t = toks[i];
    if (/^(RMK|TEMPO|BECMG|NOSIG)$/.test(t)) break;
    let m;
    if ((m = t.match(/^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)$/))) { d.wind = { dir: m[1] === 'VRB' ? 'VRB' : +m[1], speed: +m[2], gust: m[3] ? +m[3] : null, unit: m[4] }; continue; }
    if ((m = t.match(/^(\d{3})V(\d{3})$/)) && d.wind) { d.wind.varFrom = +m[1]; d.wind.varTo = +m[2]; continue; }
    if (t === 'CAVOK') { d.cavok = true; d.visM = 10000; continue; }
    if (/^\d{4}(NDV)?$/.test(t) && d.visM == null) { d.visM = +t.slice(0, 4) === 9999 ? 10000 : +t.slice(0, 4); continue; }
    if ((m = t.match(/^([PM])?(\d+)(?:\/(\d+))?SM$/))) { const sm = m[3] ? +m[2] / +m[3] : +m[2]; d.visM = sm * 1609.34; d.visText = t; continue; }
    if (/^\d$/.test(t) && /^\d\/\dSM$/.test(toks[i + 1] || '')) { const [a, b] = toks[i + 1].replace('SM', '').split('/'); d.visM = (+t + +a / +b) * 1609.34; d.visText = t + ' ' + toks[i + 1]; i++; continue; }
    if ((m = t.match(/^(FEW|SCT|BKN|OVC)(\d{3}|\/\/\/)(CB|TCU|\/\/\/)?$/))) { d.clouds.push({ cover: m[1], baseFt: m[2] === '///' ? null : +m[2] * 100, type: m[3] && m[3] !== '///' ? m[3] : undefined }); continue; }
    if ((m = t.match(/^VV(\d{3}|\/\/\/)$/))) { d.vv = m[1] === '///' ? 0 : +m[1] * 100; continue; }
    if (/^(NSC|SKC|CLR|NCD)$/.test(t)) continue;
    if ((m = t.match(/^(M?\d{2})\/(M?\d{2})?$/))) { const c = (s: string) => (s.startsWith('M') ? -+s.slice(1) : +s); d.temp = c(m[1]); d.dew = m[2] ? c(m[2]) : null; continue; }
    if ((m = t.match(/^Q(\d{4})$/))) { d.qnhHpa = +m[1]; continue; }
    if ((m = t.match(/^A(\d{4})$/))) { d.qnhHpa = Math.round((+m[1] / 100) * 33.8639 * 10) / 10; continue; }
    if (/^(\+|-|VC)?(MI|BC|PR|DR|BL|SH|TS|FZ)?((DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS)+)$/.test(t) || /^(\+|-)?TS$/.test(t)) { d.weather.push(t); continue; }
  }
  const ceil = d.clouds.filter((c) => c.cover === 'BKN' || c.cover === 'OVC').map((c) => c.baseFt ?? 0);
  if (d.vv != null) ceil.push(d.vv);
  d.ceilingFt = ceil.length ? Math.min(...ceil) : d.cavok || d.clouds.length || /NSC|SKC|CLR|NCD/.test(raw) ? null : null;
  const visSM = d.visM != null ? d.visM / 1609.34 : null;
  d.category = flightCategory(d.ceilingFt, visSM ?? (d.cavok ? 10 : null));
  if (d.ceilingFt == null && visSM != null) d.category = flightCategory(null, visSM);
  if (d.temp != null && d.dew != null) d.rh = Math.round(100 * Math.exp((17.625 * d.dew) / (243.04 + d.dew)) / Math.exp((17.625 * d.temp) / (243.04 + d.temp)));
  return d;
}

/** Split a TAF into change groups, each with its own decoded category. */
export function splitTaf(raw: string): { head: string; text: string; cat: FltCat }[] {
  const s = raw.replace(/\s+/g, ' ').trim();
  const parts = s.split(/\s(?=(?:FM\d{6}|BECMG|TEMPO|PROB\d{2}(?:\sTEMPO)?)\b)/);
  return parts.map((p, k) => {
    const head = k === 0 ? 'BASE' : (p.match(/^(FM\d{6}|BECMG|TEMPO|PROB\d{2}(?: TEMPO)?)/)?.[0] || '');
    const body = p.replace(/^TAF\s(AMD\s|COR\s)?/, '');
    const dec = decodeMetar('XXXX ' + body.replace(/^(FM\d{6}|BECMG|TEMPO|PROB\d{2}(?: TEMPO)?)\s?/, '').replace(/^[A-Z]{4}\s\d{6}Z\s/, '').replace(/^\d{4}\/\d{4}\s/, ''));
    return { head, text: p, cat: dec.category };
  });
}
export function describeMetar(d: DecodedMetar): string[] {
  const out: string[] = [];
  if (d.wind) out.push(`ลม ${d.wind.dir === 'VRB' ? 'แปรปรวน' : String(d.wind.dir).padStart(3, '0') + '°'} ${d.wind.speed} ${d.wind.unit}${d.wind.gust ? ` กระโชก ${d.wind.gust}` : ''}${d.wind.varFrom != null ? ` (แปรผัน ${d.wind.varFrom}–${d.wind.varTo}°)` : ''}`);
  if (d.cavok) out.push('CAVOK (ทัศนวิสัย ≥10 km ไม่มีเมฆต่ำกว่า 5000 ft/MSA ไม่มี CB/TCU)');
  else if (d.visM != null) out.push(`ทัศนวิสัย ${d.visM >= 10000 ? '≥10 km' : d.visM >= 5000 ? (d.visM / 1000).toFixed(0) + ' km' : Math.round(d.visM) + ' m'}`);
  if (d.weather.length) out.push('สภาพอากาศ: ' + d.weather.map(decodeWx).join(', '));
  if (d.clouds.length) out.push('เมฆ: ' + d.clouds.map((c) => `${c.cover} ${c.baseFt ?? '///'} ft${c.type ? ' ' + c.type : ''}`).join(', '));
  if (d.vv != null) out.push(`Vertical visibility ${d.vv} ft`);
  if (d.ceilingFt != null) out.push(`Ceiling ${d.ceilingFt} ft AGL`);
  if (d.temp != null) out.push(`อุณหภูมิ ${d.temp}°C / dew point ${d.dew ?? '–'}°C${d.rh != null ? ` (RH ${d.rh}%)` : ''}`);
  if (d.qnhHpa != null) out.push(`QNH ${d.qnhHpa} hPa (${(d.qnhHpa * 0.02953).toFixed(2)} inHg)`);
  return out;
}
/** METAR time "DDHHMMZ" -> Date (nearest past matching day) */
export function metarTime(t: string | undefined, now = new Date()): Date | null {
  const m = t?.match(/^(\d{2})(\d{2})(\d{2})Z$/); if (!m) return null;
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), +m[1], +m[2], +m[3]));
  if (d.getTime() - now.getTime() > 2 * 864e5) d.setUTCMonth(d.getUTCMonth() - 1);
  return d;
}
