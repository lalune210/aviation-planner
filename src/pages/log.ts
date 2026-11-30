import { state, saveTrip, currentAircraft } from '../app.ts';
import { all, put, uuid, onChange } from '../lib/db.ts';
import { computePlan } from '../lib/plan.ts';
import { magVar } from '../lib/magvar.ts';
import { isNight } from '../lib/sun.ts';
import { type LogEntry, minutesBetween, fmtDur, blockMin, airMin, easaCsv, faaCsv } from '../lib/logbook.ts';
import { esc, bind, toast, download, $ } from '../ui.ts';

const blank = (): LogEntry => ({ id: uuid(), updatedAt: Date.now(), tripId: null, date: new Date().toISOString().slice(0, 10), from: '', to: '', offBlock: '', takeoff: '', landing: '', onBlock: '', acType: '', registration: '', engine: 'SE', multiPilot: false, pic: 'SELF', landingsDay: 1, landingsNight: 0, night: 0, ifr: 0, picTime: 0, copilot: 0, dual: 0, instructor: 0, xc: 0, simInstr: 0, actualInstr: 0, fuelUsed: null, fuelUnit: 'L', route: '', remarks: '' });

/** Night minutes between two UTC HH:MM on date, sampled each minute at a position (ICAO civil twilight). */
function nightMinutes(date: string, a: string, b: string, lat: number, lon: number): number {
  const m = minutesBetween(a, b); const s = a.match(/^(\d{1,2}):?(\d{2})$/);
  if (m == null || !s || !date) return 0;
  const t0 = Date.parse(date + 'T00:00:00Z') + (+s[1] * 60 + +s[2]) * 60000;
  let n = 0; for (let i = 0; i < m; i += 2) if (isNight(new Date(t0 + i * 60000), lat, lon)) n += 2;
  return Math.min(n, m);
}

export function render(view: HTMLElement) {
  const trip = state.trip;
  view.innerHTML = `
  ${trip ? `<div class="card"><h2>เวลาจริงของทริปนี้ (UTC)</h2>
    <div class="grid4">
      <label>Off-block<input data-bind="actual.offBlock" placeholder="HH:MM" /></label>
      <label>Takeoff<input data-bind="actual.takeoff" placeholder="HH:MM" /></label>
      <label>Landing<input data-bind="actual.landing" placeholder="HH:MM" /></label>
      <label>On-block<input data-bind="actual.onBlock" placeholder="HH:MM" /></label>
      <label>น้ำมันที่ใช้จริง (${esc(trip.fuelUnit)})<input data-bind="actual.fuelUsed" data-type="number" /></label>
      <label>Landings day<input data-bind="actual.landingsDay" data-type="number" /></label>
      <label>Landings night<input data-bind="actual.landingsNight" data-type="number" /></label>
      <label>หมายเหตุ<input data-bind="actual.remarks" /></label>
    </div>
    <div id="actSum" class="row"></div>
    <div class="row"><button class="btn" id="nowBtn">⏱ ใส่เวลาปัจจุบันในช่องถัดไป</button><button class="btn primary" id="toLog">+ บันทึกลง Logbook</button></div>
    <p class="muted small">ATA รายจุดกรอกในหน้า Nav Log · Block time = off→on block; Air time = takeoff→landing · เวลากลางคืนคำนวณตามนิยาม ICAO Annex 1 (end of evening civil twilight → beginning of morning civil twilight)</p></div>` : ''}
  <div class="card"><div class="row between"><h2>📖 Logbook</h2>
    <div class="row"><button class="btn" id="add">+ รายการใหม่</button><button class="btn" id="easa">⬇ CSV (EASA)</button><button class="btn" id="faa">⬇ CSV (FAA)</button></div></div>
    <div id="tot" class="row"></div><div id="list" class="scroll"></div><div id="ed"></div>
    <p class="muted small">คอลัมน์ตาม EASA Part-FCL.050 / AMC1 FCL.050 และ FAA 14 CFR 61.51 · ซิงค์ข้ามอุปกรณ์ผ่าน Gist (ถ้าเปิดใช้) · เก็บสำเนา logbook ทางการของคุณเองด้วย</p></div>`;

  if (trip) {
    trip.actual ||= {};
    const sum = () => {
      const a = trip.actual!; const b = minutesBetween(a.offBlock || '', a.onBlock || ''), f = minutesBetween(a.takeoff || '', a.landing || '');
      const ac = currentAircraft(); const plan = computePlan(trip, (p) => magVar(p), ac?.climb || null);
      const diff = a.fuelUsed != null && plan.fuel.trip ? a.fuelUsed - plan.fuel.trip - plan.fuel.taxi : null;
      $('#actSum', view).innerHTML = `<span class="badge">Block ${fmtDur(b) || '—'}</span><span class="badge">Air ${fmtDur(f) || '—'}</span><span class="badge">แผน ${fmtDur(Math.round(plan.totalH * 60))}</span>${diff != null ? `<span class="badge ${diff > 0 ? 'warn' : 'ok'}">น้ำมันจริง − แผน (taxi+trip) = ${diff.toFixed(1)}</span>` : ''}`;
    };
    bind(view, trip, () => { saveTrip(); sum(); });
    sum();
    $('#nowBtn', view).addEventListener('click', () => {
      const a = trip.actual!; const now = new Date().toISOString().slice(11, 16);
      const k = (['offBlock', 'takeoff', 'landing', 'onBlock'] as const).find((x) => !a[x]);
      if (!k) return toast('กรอกครบแล้ว', 'ok');
      a[k] = now; saveTrip(); render(view);
    });
    $('#toLog', view).addEventListener('click', async () => {
      const a = trip.actual!; const ac = currentAircraft(); const w = trip.waypoints;
      const e = blank();
      Object.assign(e, { tripId: trip.id, date: trip.date || e.date, from: w[0]?.ident || w[0]?.name || '', to: w[w.length - 1]?.ident || w[w.length - 1]?.name || '', offBlock: a.offBlock || '', takeoff: a.takeoff || '', landing: a.landing || '', onBlock: a.onBlock || '', acType: ac?.icaoType || ac?.type || '', registration: ac?.registration || '', landingsDay: a.landingsDay ?? 1, landingsNight: a.landingsNight ?? 0, fuelUsed: a.fuelUsed ?? null, fuelUnit: trip.fuelUnit, route: w.map((p) => p.ident || p.name).join(' '), remarks: a.remarks || '' });
      const b = blockMin(e) || 0; e.picTime = b;
      if (trip.flightRules === 'IFR') e.ifr = b;
      if (w.length) { const mid = w[Math.floor(w.length / 2)]; e.night = nightMinutes(e.date, e.offBlock, e.onBlock, mid.lat, mid.lon); }
      const plan = computePlan(trip, (p) => magVar(p), ac?.climb || null);
      if (plan.totalDist > 50) e.xc = b;
      await put('logbook', e); toast('บันทึกลง Logbook แล้ว', 'ok'); edit(e);
    });
  }
  let list: LogEntry[] = [];
  async function draw() {
    list = (await all<LogEntry>('logbook')).sort((a, b) => (b.date + b.offBlock).localeCompare(a.date + a.offBlock));
    const T = (f: (e: LogEntry) => number | null) => list.reduce((s, e) => s + (f(e) || 0), 0);
    $('#tot', view).innerHTML = `<span class="badge">${list.length} เที่ยวบิน</span><span class="badge">Total ${fmtDur(T(blockMin))}</span><span class="badge">PIC ${fmtDur(T((e) => e.picTime))}</span><span class="badge">Night ${fmtDur(T((e) => e.night))}</span><span class="badge">Landings ${T((e) => e.landingsDay + e.landingsNight)}</span>`;
    $('#list', view).innerHTML = list.length ? `<table class="tbl compact"><thead><tr><th>วันที่</th><th>From→To</th><th>Off/On</th><th>Block</th><th>Air</th><th>Type/Reg</th><th>Ldg D/N</th><th>Night</th><th></th></tr></thead><tbody>${list.map((e) => `<tr><td>${esc(e.date)}</td><td>${esc(e.from)}→${esc(e.to)}</td><td>${esc(e.offBlock)}–${esc(e.onBlock)}</td><td>${fmtDur(blockMin(e))}</td><td>${fmtDur(airMin(e))}</td><td>${esc(e.acType)} ${esc(e.registration)}</td><td>${e.landingsDay}/${e.landingsNight}</td><td>${fmtDur(e.night)}</td><td class="nowrap"><button class="btn xs" data-ed="${e.id}">แก้</button><button class="btn xs danger" data-del="${e.id}">ลบ</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">ยังไม่มีรายการ</p>';
  }
  function edit(e: LogEntry) {
    const host = $('#ed', view);
    const tf = (k: keyof LogEntry, l: string) => `<label>${l} (h:mm)<input data-dur="${k}" value="${fmtDur(e[k] as number)}" /></label>`;
    host.innerHTML = `<div class="card inner"><h3>แก้ไขรายการ</h3><div class="grid4">
      <label>วันที่<input type="date" data-bind="date" /></label><label>From<input data-bind="from" data-upper /></label><label>To<input data-bind="to" data-upper /></label><label>Route<input data-bind="route" /></label>
      <label>Off-block<input data-bind="offBlock" /></label><label>Takeoff<input data-bind="takeoff" /></label><label>Landing<input data-bind="landing" /></label><label>On-block<input data-bind="onBlock" /></label>
      <label>Type<input data-bind="acType" data-upper /></label><label>Registration<input data-bind="registration" data-upper /></label>
      <label>Engine<select data-bind="engine"><option value="SE">SE</option><option value="ME">ME</option></select></label><label class="chk"><input type="checkbox" data-bind="multiPilot" /> Multi-pilot</label>
      <label>PIC name<input data-bind="pic" /></label><label>Landings day<input data-bind="landingsDay" data-type="number" /></label><label>Landings night<input data-bind="landingsNight" data-type="number" /></label><label>Fuel used<input data-bind="fuelUsed" data-type="number" /></label>
      ${tf('picTime', 'PIC')}${tf('copilot', 'Co-pilot')}${tf('dual', 'Dual')}${tf('instructor', 'Instructor')}${tf('night', 'Night')}${tf('ifr', 'IFR')}${tf('actualInstr', 'Actual instr.')}${tf('simInstr', 'Sim instr.')}${tf('xc', 'Cross-country')}
      <label>Remarks<input data-bind="remarks" /></label></div>
      <div class="row"><button class="btn primary" id="edSave">บันทึก</button><button class="btn" id="edClose">ปิด</button></div></div>`;
    bind(host, e, () => {}, true);
    host.querySelectorAll<HTMLInputElement>('[data-dur]').forEach((i) => i.addEventListener('change', () => {
      const m = i.value.match(/^(\d+)(?::(\d{1,2}))?$/) || i.value.match(/^(\d*\.\d+)$/);
      (e as any)[i.dataset.dur!] = !i.value ? 0 : i.value.includes('.') ? Math.round(+i.value * 60) : m ? +m[1] * 60 + (+(m[2] || 0)) : 0;
    }));
    $('#edSave', host).addEventListener('click', async () => { await put('logbook', e); host.innerHTML = ''; toast('บันทึกแล้ว', 'ok'); });
    $('#edClose', host).addEventListener('click', () => (host.innerHTML = ''));
    host.scrollIntoView({ behavior: 'smooth' });
  }
  $('#add', view).addEventListener('click', () => edit(blank()));
  $('#list', view).addEventListener('click', async (ev) => {
    const b = (ev.target as HTMLElement).closest('button') as HTMLElement; if (!b) return;
    const e = list.find((x) => x.id === (b.dataset.ed || b.dataset.del)); if (!e) return;
    if (b.dataset.ed) edit(structuredClone(e));
    else if (confirm('ลบรายการนี้?')) { await put('logbook', { ...e, deleted: true }); }
  });
  $('#easa', view).addEventListener('click', () => download(`logbook-easa-${new Date().toISOString().slice(0, 10)}.csv`, easaCsv(list), 'text/csv'));
  $('#faa', view).addEventListener('click', () => download(`logbook-faa-${new Date().toISOString().slice(0, 10)}.csv`, faaCsv(list), 'text/csv'));
  const off = onChange((s) => { if (s === 'logbook') draw(); });
  draw();
  return () => off();
}
