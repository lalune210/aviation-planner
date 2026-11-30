import { state, saveTrip } from '../app.ts';
import { put, remove, uuid } from '../lib/db.ts';
import { computeWB, exampleC172, type AircraftProfile, type WBResult } from '../lib/wb.ts';
import { computePlan } from '../lib/plan.ts';
import { magVar } from '../lib/magvar.ts';
import { esc, num, toast, $ } from '../ui.ts';

const scratch = { loads: {} as Record<string, number>, fuel: 0, tripFuel: 0 };

export function render(view: HTMLElement) {
  const trip = state.trip;
  let acId = trip?.aircraftId || state.aircraft[0]?.id || '';
  let editing: AircraftProfile | null = null;

  function main() {
    const ac = state.aircraft.find((a) => a.id === acId) || state.aircraft[0];
    acId = ac?.id || '';
    view.innerHTML = `
    <div class="card no-print">
      <div class="row between"><h2>Weight &amp; Balance</h2>
        <div class="row">
          <select id="acSel">${state.aircraft.map((a) => `<option value="${a.id}" ${a.id === acId ? 'selected' : ''}>${esc(a.name)}${a.registration ? ' – ' + esc(a.registration) : ''}</option>`).join('')}</select>
          <button class="btn" id="edit">แก้ไขโปรไฟล์</button><button class="btn" id="new">+ ใหม่</button><button class="btn" id="dup">ทำสำเนา</button><button class="btn danger" id="del">ลบ</button>
        </div></div>
      ${ac?.example ? `<p class="warnbox">⚠️ โปรไฟล์นี้เป็น <b>ข้อมูลตัวอย่าง</b> (คล้าย C172S) เพื่อสาธิตเท่านั้น — ต้องแก้ไขค่า Empty weight/arm, stations และ CG envelope ให้ตรงกับ POH และ Weight &amp; Balance Report ของเครื่องจริง</p>` : ''}
      ${!trip ? `<p class="muted">ยังไม่ได้เลือกทริป – ค่าน้ำหนักจะไม่ถูกบันทึก</p>` : ''}
    </div>
    ${ac ? `<div class="split2">
      <div class="card"><h3>การบรรทุก (Loading) – ${esc(ac.weightUnit)}</h3>
        <table class="tbl compact"><thead><tr><th>Station</th><th>Arm (${esc(ac.armUnit)})</th><th>น้ำหนัก</th><th>Max</th></tr></thead><tbody>
        ${ac.stations.map((s) => `<tr><td>${esc(s.name)}</td><td>${s.arm}</td><td><input class="load" data-st="${esc(s.id)}" type="number" inputmode="decimal" value="${loads()[s.id] ?? ''}" /></td><td class="muted">${s.maxWeight ?? ''}</td></tr>`).join('')}
        <tr><td>Fuel (${esc(ac.fuelUnit)}) @ ${ac.fuelDensity} ${esc(ac.weightUnit)}/${esc(ac.fuelUnit)}</td><td>${ac.fuelArm}</td><td><input id="fuelQ" type="number" inputmode="decimal" value="${fuelQty() || ''}" /></td><td class="muted">${ac.fuelCapacity ?? ''}</td></tr>
        <tr><td>Trip fuel (ใช้คำนวณ landing CG)</td><td></td><td><input id="tripF" type="number" inputmode="decimal" value="${num(tripFuel(), 1)}" /></td><td class="muted">${trip ? 'จาก Nav Log' : ''}</td></tr>
        </tbody></table>
        ${trip && trip.fuelUnit !== ac.fuelUnit ? `<p class="warnbox">หน่วยน้ำมันของทริป (${esc(trip.fuelUnit)}) ไม่ตรงกับโปรไฟล์ (${esc(ac.fuelUnit)})</p>` : ''}
      </div>
      <div class="card"><h3>ผลลัพธ์</h3><div id="res"></div></div>
    </div>
    <div class="card"><h3>CG Envelope</h3><div id="chart" class="chart"></div></div>` : ''}`;

    $('#acSel', view)?.addEventListener('change', (e) => {
      acId = (e.target as HTMLSelectElement).value;
      if (trip) { trip.aircraftId = acId; saveTrip(); }
      main();
    });
    $('#edit', view)?.addEventListener('click', () => { if (ac) { editing = JSON.parse(JSON.stringify(ac)); editor(); } });
    $('#new', view)?.addEventListener('click', () => {
      editing = { ...exampleC172(uuid()), example: false, name: 'เครื่องบินใหม่', registration: '', notes: '', stations: [{ id: uuid(), name: 'Pilot', arm: 0, kind: 'payload' }], envelope: [] };
      editing.emptyWeight = 0; editing.emptyArm = 0; editing.mtow = 0; editing.fuelArm = 0;
      editor();
    });
    $('#dup', view)?.addEventListener('click', async () => { if (!ac) return; const c = { ...JSON.parse(JSON.stringify(ac)), id: uuid(), name: ac.name + ' (สำเนา)', example: false }; await put('aircraft', c); state.aircraft.push(c); acId = c.id; main(); });
    $('#del', view)?.addEventListener('click', async () => {
      if (!ac || !confirm('ลบโปรไฟล์ ' + ac.name + '?')) return;
      await remove('aircraft', ac.id); state.aircraft = state.aircraft.filter((a) => a.id !== ac.id); acId = state.aircraft[0]?.id || ''; main();
    });
    if (!ac) { view.insertAdjacentHTML('beforeend', '<div class="card"><p>ยังไม่มีโปรไฟล์เครื่องบิน กด "+ ใหม่"</p></div>'); return; }

    view.querySelectorAll<HTMLInputElement>('.load').forEach((i) => i.addEventListener('input', () => { loads()[i.dataset.st!] = i.value === '' ? 0 : +i.value; persist(); calc(); }));
    $<HTMLInputElement>('#fuelQ', view).addEventListener('input', (e) => { const v = +(e.target as HTMLInputElement).value || 0; if (trip) trip.fuel.onBoard = v; else scratch.fuel = v; persist(); calc(); });
    $<HTMLInputElement>('#tripF', view).addEventListener('input', (e) => { scratch.tripFuel = +(e.target as HTMLInputElement).value || 0; tripOverride = true; calc(); });

    function calc() {
      const r = computeWB(ac!, loads(), fuelQty(), tripFuel());
      $('#res', view).innerHTML = resultHtml(ac!, r);
      $('#chart', view).innerHTML = chartSvg(ac!, r);
    }
    calc();
  }

  let tripOverride = false;
  const loads = () => (trip ? (trip.wbLoads ||= {}) : scratch.loads);
  const fuelQty = () => (trip ? trip.fuel.onBoard || 0 : scratch.fuel);
  const tripFuel = () => {
    if (tripOverride || !trip || trip.waypoints.length < 2) return scratch.tripFuel;
    const p = computePlan(trip, (x) => magVar(x));
    return p.fuel.trip + (p.fuel.taxi ? 0 : 0);
  };
  const persist = () => { if (trip) saveTrip(); };

  function editor() {
    const e = editing!;
    view.innerHTML = `<div class="card">
      <div class="row between"><h2>แก้ไขโปรไฟล์เครื่องบิน</h2><div class="row"><button class="btn" id="cancel">ยกเลิก</button><button class="btn primary" id="save">บันทึก</button></div></div>
      <p class="muted small">ใช้ข้อมูลจาก POH / AFM และ Weight &amp; Balance Report ล่าสุดของเครื่อง · Arm วัดจาก datum ตาม POH · Moment = Weight × Arm</p>
      <div class="grid4">
        <label>ชื่อโปรไฟล์<input id="e_name" value="${esc(e.name)}" /></label>
        <label>ทะเบียน<input id="e_registration" value="${esc(e.registration || '')}" /></label>
        <label>แบบ (Type)<input id="e_type" value="${esc(e.type || '')}" /></label>
        <label>หน่วยน้ำหนัก<select id="e_weightUnit"><option ${e.weightUnit === 'lb' ? 'selected' : ''}>lb</option><option ${e.weightUnit === 'kg' ? 'selected' : ''}>kg</option></select></label>
        <label>หน่วย Arm<select id="e_armUnit">${['in', 'mm', 'cm', 'm'].map((u) => `<option ${e.armUnit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
        <label>Empty weight<input id="e_emptyWeight" type="number" value="${e.emptyWeight}" /></label>
        <label>Empty arm<input id="e_emptyArm" type="number" value="${e.emptyArm}" /></label>
        <label>MTOW<input id="e_mtow" type="number" value="${e.mtow}" /></label>
        <label>MLW<input id="e_mlw" type="number" value="${e.mlw ?? ''}" /></label>
        <label>MZFW<input id="e_mzfw" type="number" value="${e.mzfw ?? ''}" /></label>
        <label>Fuel arm<input id="e_fuelArm" type="number" value="${e.fuelArm}" /></label>
        <label>หน่วยน้ำมัน<select id="e_fuelUnit">${['USG', 'L', 'lb', 'kg'].map((u) => `<option ${e.fuelUnit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
        <label>ความหนาแน่น (น้ำหนัก/หน่วยน้ำมัน)<input id="e_fuelDensity" type="number" step="0.01" value="${e.fuelDensity}" /></label>
        <label>ความจุ usable<input id="e_fuelCapacity" type="number" value="${e.fuelCapacity ?? ''}" /></label>
        <label>TAS cruise (kt)<input id="e_tas" type="number" value="${e.tas ?? ''}" /></label>
        <label>Burn (หน่วย/ชม.)<input id="e_burn" type="number" value="${e.burn ?? ''}" /></label>
      </div>
      <h3>Climb / Descent (สำหรับ TOC/TOD)</h3>
      <div class="grid4">
        <label>Climb TAS (kt)<input id="c_climbTas" type="number" value="${e.climb?.climbTas ?? ''}" /></label>
        <label>Rate of climb (ft/min)<input id="c_climbRoc" type="number" value="${e.climb?.climbRoc ?? ''}" /></label>
        <label>Climb burn (หน่วย/ชม.)<input id="c_climbBurn" type="number" value="${e.climb?.climbBurn ?? ''}" /></label>
        <span></span>
        <label>Descent TAS (kt)<input id="c_descTas" type="number" value="${e.climb?.descTas ?? ''}" /></label>
        <label>Rate of descent (ft/min)<input id="c_descRod" type="number" value="${e.climb?.descRod ?? ''}" /></label>
        <label>Descent burn (หน่วย/ชม.)<input id="c_descBurn" type="number" value="${e.climb?.descBurn ?? ''}" /></label>
      </div>
      <h3>ค่าเริ่มต้น ICAO FPL</h3>
      <div class="grid4">
        <label>ICAO type designator (Doc 8643)<input id="e_icaoType" value="${esc(e.icaoType || '')}" placeholder="C172" /></label>
        <label>Wake turbulence (L/M/H/J)<input id="e_wake" value="${esc(e.wake || 'L')}" /></label>
        <label>Item 10a Equipment<input id="e_equipment" value="${esc(e.equipment || '')}" placeholder="SDFGY" /></label>
        <label>Item 10b Surveillance<input id="e_surveillance" value="${esc(e.surveillance || '')}" placeholder="S / C / N" /></label>
        <label>สีเครื่อง (Item 19 A/)<input id="e_colour" value="${esc(e.colour || '')}" /></label>
      </div>
      <p class="muted small">ตาราง Takeoff/Landing performance แก้ไขได้ที่หน้า <a href="#/perf">Perf</a></p>
      <label>หมายเหตุ<textarea id="e_notes" rows="2">${esc(e.notes || '')}</textarea></label>
      <div class="split2">
        <div><h3>Stations</h3><table class="tbl compact" id="stT"><thead><tr><th>ชื่อ</th><th>Arm</th><th>Max</th><th></th></tr></thead><tbody>
          ${e.stations.map((s, i) => `<tr><td><input data-s="${i}" data-f="name" value="${esc(s.name)}" /></td><td><input data-s="${i}" data-f="arm" type="number" value="${s.arm}" /></td><td><input data-s="${i}" data-f="maxWeight" type="number" value="${s.maxWeight ?? ''}" /></td><td><button class="btn xs danger" data-rs="${i}">✕</button></td></tr>`).join('')}
          </tbody></table><button class="btn" id="addSt">+ station</button></div>
        <div><h3>CG Envelope (จุดเรียงตามขอบ polygon)</h3><table class="tbl compact" id="envT"><thead><tr><th>น้ำหนัก</th><th>CG arm</th><th></th></tr></thead><tbody>
          ${e.envelope.map((p, i) => `<tr><td><input data-p="${i}" data-f="weight" type="number" value="${p.weight}" /></td><td><input data-p="${i}" data-f="arm" type="number" value="${p.arm}" /></td><td><button class="btn xs danger" data-rp="${i}">✕</button></td></tr>`).join('')}
          </tbody></table><button class="btn" id="addP">+ จุด</button></div>
      </div></div>`;
    const read = () => {
      const g = (k: string) => ($<HTMLInputElement>('#e_' + k, view)).value;
      const n = (k: string) => (g(k) === '' ? null : +g(k));
      Object.assign(e, { name: g('name'), registration: g('registration'), type: g('type'), weightUnit: g('weightUnit'), armUnit: g('armUnit'), emptyWeight: n('emptyWeight') || 0, emptyArm: n('emptyArm') || 0, mtow: n('mtow') || 0, mlw: n('mlw'), mzfw: n('mzfw'), fuelArm: n('fuelArm') || 0, fuelUnit: g('fuelUnit'), fuelDensity: n('fuelDensity') || 0, fuelCapacity: n('fuelCapacity'), tas: n('tas'), burn: n('burn'), notes: g('notes') });
      const c = (k: string) => { const v = ($<HTMLInputElement>('#c_' + k, view)).value; return v === '' ? 0 : +v; };
      e.climb = { climbTas: c('climbTas'), climbRoc: c('climbRoc'), climbBurn: c('climbBurn'), descTas: c('descTas'), descRod: c('descRod'), descBurn: c('descBurn') };
      Object.assign(e, { icaoType: g('icaoType').toUpperCase(), wake: g('wake').toUpperCase(), equipment: g('equipment').toUpperCase(), surveillance: g('surveillance').toUpperCase(), colour: g('colour') });
      view.querySelectorAll<HTMLInputElement>('[data-s]').forEach((i) => { const s: any = e.stations[+i.dataset.s!]; s[i.dataset.f!] = i.dataset.f === 'name' ? i.value : i.value === '' ? null : +i.value; });
      view.querySelectorAll<HTMLInputElement>('[data-p]').forEach((i) => { (e.envelope[+i.dataset.p!] as any)[i.dataset.f!] = +i.value; });
    };
    (view.firstElementChild as HTMLElement).addEventListener('click', onClick);
    function onClick(ev: Event) {
      const b = (ev.target as HTMLElement).closest('button') as HTMLElement; if (!b) return;
      if (b.id === 'addSt') { read(); e.stations.push({ id: uuid(), name: 'Station', arm: 0, kind: 'payload' }); rerender(); }
      if (b.dataset.rs) { read(); e.stations.splice(+b.dataset.rs, 1); rerender(); }
      if (b.id === 'addP') { read(); e.envelope.push({ weight: 0, arm: 0 }); rerender(); }
      if (b.dataset.rp) { read(); e.envelope.splice(+b.dataset.rp, 1); rerender(); }
      if (b.id === 'cancel') { view.removeEventListener('click', onClick); editing = null; main(); }
      if (b.id === 'save') {
        read();
        if (!e.name) return toast('ใส่ชื่อโปรไฟล์', 'err');
        view.removeEventListener('click', onClick);
        put('aircraft', e).then(() => {
          const i = state.aircraft.findIndex((a) => a.id === e.id);
          if (i >= 0) state.aircraft[i] = e; else state.aircraft.push(e);
          acId = e.id; editing = null; toast('บันทึกโปรไฟล์แล้ว', 'ok'); main();
        });
      }
    }
    function rerender() { view.removeEventListener('click', onClick); editor(); }
  }
  main();
}

function resultHtml(ac: AircraftProfile, r: WBResult) {
  const u = ac.weightUnit;
  return `<table class="tbl compact"><thead><tr><th>รายการ</th><th class="r">Weight</th><th class="r">Arm</th><th class="r">Moment</th></tr></thead><tbody>
    ${r.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="r">${num(i.weight, 1)}</td><td class="r">${num(i.arm, 2)}</td><td class="r">${num(i.moment, 0)}</td></tr>`).join('')}
    </tbody><tfoot>
    <tr><td>Zero fuel</td><td class="r">${num(r.zfw, 1)}</td><td class="r">${num(r.zfwCg, 2)}</td><td></td></tr>
    <tr class="total ${r.inEnvelope && !r.overMtow ? 'good' : 'bad'}"><td>Takeoff</td><td class="r">${num(r.totalWeight, 1)}</td><td class="r">${num(r.cg, 2)}</td><td class="r">${num(r.totalMoment, 0)}</td></tr>
    <tr class="${r.landingInEnvelope && !r.overMlw ? 'good' : 'bad'}"><td>Landing (หลังใช้ trip fuel)</td><td class="r">${num(r.landingWeight, 1)}</td><td class="r">${num(r.landingCg, 2)}</td><td></td></tr>
    </tfoot></table>
    <p>MTOW ${ac.mtow} ${u} · คงเหลือ <b>${num(ac.mtow - r.totalWeight, 1)}</b> ${u}</p>
    ${r.warnings.length ? `<div class="warnbox">${r.warnings.map(esc).join('<br>')}</div>` : `<div class="okbox">✓ อยู่ในขีดจำกัดน้ำหนักและ CG envelope</div>`}`;
}

function chartSvg(ac: AircraftProfile, r: WBResult) {
  const env = ac.envelope;
  if (env.length < 3) return '<p class="muted">ยังไม่ได้กำหนด CG envelope</p>';
  const W = 640, H = 380, pl = 60, pr = 20, pt = 20, pb = 45;
  const arms = [...env.map((p) => p.arm), r.cg, r.landingCg, r.zfwCg].filter(isFinite);
  const wts = [...env.map((p) => p.weight), r.totalWeight, r.landingWeight, r.zfw].filter(isFinite);
  let x0 = Math.min(...arms), x1 = Math.max(...arms), y0 = Math.min(...wts), y1 = Math.max(...wts);
  const dx = (x1 - x0) * 0.1 || 1, dy = (y1 - y0) * 0.1 || 1; x0 -= dx; x1 += dx; y0 -= dy; y1 += dy;
  const X = (a: number) => pl + ((a - x0) / (x1 - x0)) * (W - pl - pr), Y = (w: number) => H - pb - ((w - y0) / (y1 - y0)) * (H - pt - pb);
  const ticks = (a: number, b: number, n: number) => { const s = (b - a) / n; return Array.from({ length: n + 1 }, (_, i) => a + i * s); };
  const pt_ = (a: number, w: number, cls: string, label: string) => `<circle cx="${X(a)}" cy="${Y(w)}" r="6" class="${cls}"/><text x="${X(a) + 9}" y="${Y(w) + 4}" class="lbl">${label}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="envchart">
    ${ticks(x0, x1, 6).map((t) => `<line x1="${X(t)}" x2="${X(t)}" y1="${pt}" y2="${H - pb}" class="grid"/><text x="${X(t)}" y="${H - pb + 16}" text-anchor="middle" class="lbl">${t.toFixed(1)}</text>`).join('')}
    ${ticks(y0, y1, 6).map((t) => `<line x1="${pl}" x2="${W - pr}" y1="${Y(t)}" y2="${Y(t)}" class="grid"/><text x="${pl - 6}" y="${Y(t) + 4}" text-anchor="end" class="lbl">${t.toFixed(0)}</text>`).join('')}
    <polygon points="${env.map((p) => `${X(p.arm)},${Y(p.weight)}`).join(' ')}" class="env"/>
    <line x1="${pl}" x2="${W - pr}" y1="${Y(ac.mtow)}" y2="${Y(ac.mtow)}" class="mtow"/><text x="${W - pr}" y="${Y(ac.mtow) - 4}" text-anchor="end" class="lbl">MTOW</text>
    <line x1="${X(r.cg)}" y1="${Y(r.totalWeight)}" x2="${X(r.landingCg)}" y2="${Y(r.landingWeight)}" class="burnline"/>
    ${pt_(r.zfwCg, r.zfw, 'p-zfw', 'ZFW')}${pt_(r.landingCg, r.landingWeight, r.landingInEnvelope ? 'p-ok' : 'p-bad', 'LDG')}${pt_(r.cg, r.totalWeight, r.inEnvelope ? 'p-ok' : 'p-bad', 'TO')}
    <text x="${(W + pl) / 2}" y="${H - 5}" text-anchor="middle" class="lbl">CG arm (${esc(ac.armUnit)})</text>
    <text x="14" y="${H / 2}" transform="rotate(-90 14 ${H / 2})" text-anchor="middle" class="lbl">Weight (${esc(ac.weightUnit)})</text>
  </svg>`;
}
