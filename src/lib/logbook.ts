// Pilot logbook entries (synced) + CSV export in EASA (Part-FCL.050 / AMC1) and FAA (14 CFR 61.51) style columns.
export interface LogEntry {
  id: string; updatedAt: number; deleted?: boolean; tripId?: string | null;
  date: string; from: string; to: string; offBlock: string; takeoff: string; landing: string; onBlock: string;
  acType: string; registration: string; engine: 'SE' | 'ME'; multiPilot: boolean;
  pic: string; landingsDay: number; landingsNight: number;
  night: number; ifr: number; picTime: number; copilot: number; dual: number; instructor: number; xc: number; simInstr: number; actualInstr: number;
  fuelUsed?: number | null; fuelUnit?: string; route?: string; remarks?: string;
}
/** Minutes between two HH:MM (UTC), handles midnight crossing. */
export function minutesBetween(a: string, b: string): number | null {
  const p = (s: string) => { const m = String(s || '').match(/^(\d{1,2}):?(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null; };
  const x = p(a), y = p(b); if (x == null || y == null) return null;
  return (y - x + 1440) % 1440;
}
export const fmtDur = (min: number | null | undefined) => (min == null || !isFinite(min) ? '' : `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}`);
export const blockMin = (e: LogEntry) => minutesBetween(e.offBlock, e.onBlock);
export const airMin = (e: LogEntry) => minutesBetween(e.takeoff, e.landing);

const csvCell = (v: any) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export const toCsv = (rows: any[][]) => '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
const dec = (m: number | null) => (m == null ? '' : (m / 60).toFixed(1));

export function easaCsv(list: LogEntry[]): string {
  const head = ['Date', 'Departure place', 'Departure time (UTC)', 'Arrival place', 'Arrival time (UTC)', 'Aircraft type', 'Registration', 'Single-pilot SE', 'Single-pilot ME', 'Multi-pilot', 'Total time of flight', 'Name PIC', 'Landings day', 'Landings night', 'Night', 'IFR', 'PIC', 'Co-pilot', 'Dual', 'Instructor', 'Remarks and endorsements'];
  return toCsv([head, ...list.map((e) => { const b = blockMin(e); return [e.date, e.from, e.offBlock, e.to, e.onBlock, e.acType, e.registration, !e.multiPilot && e.engine === 'SE' ? fmtDur(b) : '', !e.multiPilot && e.engine === 'ME' ? fmtDur(b) : '', e.multiPilot ? fmtDur(b) : '', fmtDur(b), e.pic, e.landingsDay, e.landingsNight, fmtDur(e.night), fmtDur(e.ifr), fmtDur(e.picTime), fmtDur(e.copilot), fmtDur(e.dual), fmtDur(e.instructor), e.remarks || '']; })]);
}
export function faaCsv(list: LogEntry[]): string {
  const head = ['Date', 'Aircraft Make/Model', 'Aircraft Ident', 'From', 'To', 'Route', 'Total Duration', 'ASEL/AMEL', 'Cross Country', 'Night', 'Actual Instrument', 'Simulated Instrument', 'Day Landings', 'Night Landings', 'PIC', 'SIC', 'Dual Received', 'CFI', 'Air time', 'Fuel used', 'Remarks'];
  return toCsv([head, ...list.map((e) => { const b = blockMin(e); return [e.date, e.acType, e.registration, e.from, e.to, e.route || '', dec(b), e.engine === 'SE' ? 'ASEL' : 'AMEL', dec(e.xc), dec(e.night), dec(e.actualInstr), dec(e.simInstr), e.landingsDay, e.landingsNight, dec(e.picTime), dec(e.copilot), dec(e.dual), dec(e.instructor), dec(airMin(e)), e.fuelUsed ?? '', e.remarks || '']; })]);
}
