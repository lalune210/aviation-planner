import { state, saveTrip } from '../app.ts';
import { put } from '../lib/db.ts';
import { computePerf, newTable, defaultFactors, exampleC172Perf, type PerfTable, type PerfFactors, type AircraftPerf } from '../lib/perf.ts';
import { computeWB } from '../lib/wb.ts';
import { computePlan } from '../lib/plan.ts';
import { magVar } from '../lib/magvar.ts';
import { findAirport, runwaysOf, declaredDistances, type Runway } from '../lib/airports.ts';
import { getWx } from '../lib/weather.ts';
import { decodeMetar } from '../lib/metar.ts';
import { pressureAltitude, windComponents } from '../lib/nav.ts';
import { esc, num, toast, $ } from '../ui.ts';

export function render(view: HTMLElement) {
  const trip = state.trip;
  let acId = trip?.aircraftId || state.aircraft[0]?.id || '';
  let kind: 'to' | 'ldg' = 'to';
  const inp = { apt: '', rwyKey: '', tora: 0, lda: 0, hdg: 0, elev: 0, qnh: 1013, oat: 15, wd: 0, ws: 0, slope: 0, surface: 'paved' as 'paved' | 'grass' | 'wetgrass', weight: 0 };
  let runways: Runway[] = [];
  const ac = () => state.aircraft.find((a) => a.id === acId);
  const perf = (): AircraftPerf => { const a = ac()!; a.perf ||= { takeoff: null, landing: null, toFactors: defaultFactors('to'), ldgFactors: defaultFactors('ldg') }; return a.perf; };

  function draw() {
    const a = ac();
    view.innerHTML = `
    <div class="card"><div class="row between"><h2>Takeoff / Landing Performance</h2>
      <div class="row"><select id="acSel">${state.aircraft.map((x) => `<option value="${x.id}" ${x.id === acId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      <div class="seg"><button class="btn ${kind === 'to' ? 'primary' : ''}" data-kind="to">🛫 Takeoff</button><button class="btn ${kind === 'ldg' ? 'primary' : ''}" data-kind="ldg">🛬 Landing</button></div></div></div>
      <p class="warnbox small">ใช้ตารางจาก POH/AFM ของเครื่องจริงเท่านั้น · ค่าตัวอย่างใช้สาธิต · ระยะ runway จาก OurAirports เป็นค่าประมาณ (TORA≈ความยาว, LDA≈ความยาว−displaced threshold) ต้องตรวจ declared distances ใน AIP AD 2.13</p>
    </div>
    ${!a ? '<div class="card">ยังไม่มีโปรไฟล์เครื่องบิน</div>' : `
    <div class="split2">
      <div class="card"><h3>เงื่อนไข</h3>
        <div class="grid2">
          <label>สนามบิน (ICAO)<div class="row"><input id="p_apt" value="${esc(inp.apt)}" data-upper /><button class="btn" id="p_load">โหลด</button></div></label>
          <label>Runway<select id="p_rwy"><option value="">— กำหนดเอง —</option>${runways.flatMap((r, i) => (['le', 'he'] as const).filter((e) => r[e].ident).map((e) => `<option value="${i}:${e}" ${inp.rwyKey === `${i}:${e}` ? 'selected' : ''}>${esc(r[e].ident)} · ${r.length ?? '?'} ft · ${esc(r.surface)}</option>`)).join('')}</select></label>
          <label>TORA (ft)<input id="p_tora" type="number" value="${inp.tora || ''}" /></label>
          <label>LDA (ft)<input id="p_lda" type="number" value="${inp.lda || ''}" /></label>
          <label>Runway heading (°)<input id="p_hdg" type="number" value="${inp.hdg}" /></label>
          <label>Elevation (ft)<input id="p_elev" type="number" value="${inp.elev}" /></label>
          <label>QNH (hPa)<input id="p_qnh" type="number" value="${inp.qnh}" /></label>
          <label>OAT (°C)<input id="p_oat" type="number" value="${inp.oat}" /></label>
          <label>ทิศลม (°)<input id="p_wd" type="number" value="${inp.wd}" /></label>
          <label>ความเร็วลม (kt)<input id="p_ws" type="number" value="${inp.ws}" /></label>
          <label>Slope (% + = ขึ้นเนิน ในทิศที่วิ่ง)<input id="p_slope" type="number" step="0.1" value="${inp.slope}" /></label>
          <label>พื้นผิว<select id="p_surf"><option value="paved">Paved (แข็ง)</option><option value="grass">Dry grass</option><option value="wetgrass">Wet grass</option></select></label>
          <label>น้ำหนัก (${esc(a.weightUnit)})<div class="row"><input id="p_wt" type="number" value="${inp.weight ? inp.weight.toFixed(0) : ''}" />${trip ? '<button class="btn xs" id="p_wtwb">จาก W&amp;B</button>' : ''}</div></label>
          <span><button class="btn" id="p_wx">ใช้ METAR ล่าสุด</button></span>
        </div>
      </div>
      <div class="card"><h3>ผลลัพธ์</h3><div id="p_res"></div></div>
    </div>
    <div class="card"><details ${perf()[kind === 'to' ? 'takeoff' : 'landing'] ? '' : 'open'}><summary><b>ตาราง ${kind === 'to' ? 'Takeoff' : 'Landing'} (จาก POH) และตัวคูณแก้ไข</b></summary><div id="p_tbl"></div></details></div>`}`;
    if (!a) return;
    ($<HTMLSelectElement>('#p_surf', view)).value = inp.surface;
    wire(); calc(); drawTable();
  }

  function wire() {
    view.querySelector('#acSel')!.addEventListener('change', (e) => { acId = (e.target as HTMLSelectElement).value; draw(); });
    view.querySelectorAll<HTMLElement>('[data-kind]').forEach((b) => b.addEventListener('click', () => { kind = b.dataset.kind as any; autoFill(); }));
    const ids = ['tora', 'lda', 'hdg', 'elev', 'qnh', 'oat', 'wd', 'ws', 'slope'] as const;
    for (const k of ids) $<HTMLInputElement>('#p_' + k, view).addEventListener('input', (e) => { (inp as any)[k] = +(e.target as HTMLInputElement).value || 0; calc(); });
    $<HTMLInputElement>('#p_wt', view).addEventListener('input', (e) => { inp.weight = +(e.target as HTMLInputElement).value || 0; calc(); });
    $<HTMLSelectElement>('#p_surf', view).addEventListener('change', (e) => { inp.surface = (e.target as HTMLSelectElement).value as any; calc(); });
    $('#p_load', view).addEventListener('click', async () => { inp.apt = $<HTMLInputElement>('#p_apt', view).value.trim().toUpperCase(); await loadApt(); draw(); });
    $<HTMLSelectElement>('#p_rwy', view).addEventListener('change', (e) => { inp.rwyKey = (e.target as HTMLSelectElement).value; applyRwy(); draw(); });
    $('#p_wtwb', view)?.addEventListener('click', () => { wbWeight(); draw(); });
    $('#p_wx', view).addEventListener('click', async () => { if (await applyMetar()) draw(); else toast('ไม่มี METAR ใน cache สำหรับ ' + inp.apt + ' (ดูหน้าอากาศ)', 'info'); });
  }
  async function loadApt() {
    const ap = await findAirport(inp.apt);
    runways = ap ? await runwaysOf(ap.ident) : [];
    if (ap) { inp.elev = ap.elev ?? 0; inp.rwyKey = ''; }
    // choose the end most into the wind (from cached METAR) or the longest runway
    await applyMetar();
    let best = ''; let bestScore = -1e9;
    runways.forEach((r, i) => (['le', 'he'] as const).forEach((e) => { if (r[e].hdgTrue == null && !r[e].ident) return; const h = r[e].hdgTrue ?? (+(r[e].ident.match(/\d+/)?.[0] || 0) * 10); const hw = windComponents(h, inp.wd, inp.ws).headwind; const sc = (r.length ?? 0) / 1000 + hw; if (sc > bestScore) { bestScore = sc; best = `${i}:${e}`; } }));
    inp.rwyKey = best; applyRwy();
  }
  function applyRwy() {
    if (!inp.rwyKey) return;
    const [i, e] = inp.rwyKey.split(':'); const r = runways[+i]; if (!r) return;
    const d = declaredDistances(r, e as 'le' | 'he');
    inp.tora = d.tora; inp.lda = d.lda;
    inp.hdg = d.hdgTrue ?? (+(d.ident.match(/\d+/)?.[0] || 0) * 10);
    if (d.elev != null) inp.elev = d.elev;
    const other = r[e === 'le' ? 'he' : 'le'];
    inp.slope = d.elev != null && other.elev != null && r.length ? +(((other.elev - d.elev) / r.length) * 100).toFixed(2) : 0;
    inp.surface = r.paved ? 'paved' : /GR|TURF/i.test(r.surface) ? 'grass' : 'paved';
  }
  async function applyMetar() {
    if (!inp.apt) return false;
    const w = await getWx(inp.apt); if (!w.metar) return false;
    const d = decodeMetar(w.metar.raw);
    if (d.wind) { inp.wd = d.wind.dir === 'VRB' ? inp.hdg + 180 : (d.wind.dir ?? 0); inp.ws = d.wind.dir === 'VRB' ? d.wind.speed : d.wind.speed; } // VRB treated as tailwind (conservative)
    if (d.temp != null) inp.oat = d.temp;
    if (d.qnhHpa != null) inp.qnh = d.qnhHpa;
    return true;
  }
  function wbWeight() {
    const a = ac(); if (!a || !trip) return;
    const tf = trip.waypoints.length > 1 ? computePlan(trip, (x) => magVar(x)).fuel.trip : 0;
    const r = computeWB(a, trip.wbLoads || {}, trip.fuel.onBoard || 0, tf);
    inp.weight = kind === 'to' ? r.totalWeight : r.landingWeight;
  }
  async function autoFill() {
    if (trip && trip.waypoints.length) {
      const w = kind === 'to' ? trip.waypoints[0] : trip.waypoints[trip.waypoints.length - 1];
      if (w.kind === 'airport' && w.ident) { inp.apt = w.ident; await loadApt(); }
      wbWeight();
    }
    if (!inp.weight) inp.weight = ac()?.mtow || 0;
    draw();
  }

  function calc() {
    const a = ac()!; const el = $('#p_res', view); if (!el) return;
    const tb = kind === 'to' ? perf().takeoff : perf().landing;
    const pa = pressureAltitude(inp.elev, inp.qnh);
    const wc = windComponents(inp.hdg, inp.wd, inp.ws);
    const avail = kind === 'to' ? inp.tora : inp.lda;
    if (!tb) { el.innerHTML = `<p>ยังไม่มีตาราง ${kind === 'to' ? 'takeoff' : 'landing'} – ใส่ตารางด้านล่าง</p>`; return; }
    try {
      const r = computePerf(tb, kind === 'to' ? perf().toFactors : perf().ldgFactors, { weight: inp.weight, pa, temp: inp.oat, headwind: wc.headwind, slopePct: inp.slope, surface: inp.surface }, kind);
      const ok = avail ? r.over50 <= avail : null;
      el.innerHTML = `<table class="tbl compact"><tbody>
        <tr><td>Pressure altitude</td><td class="r">${pa.toFixed(0)} ft</td></tr>
        <tr><td>Headwind / Crosswind</td><td class="r">${wc.headwind.toFixed(0)} / ${Math.abs(wc.crosswind).toFixed(0)} kt ${wc.crosswind >= 0 ? 'R' : 'L'}</td></tr>
        <tr><td>Ground roll</td><td class="r"><b>${r.groundRoll.toFixed(0)} ft</b> <span class="muted">(${(r.groundRoll * 0.3048).toFixed(0)} m)</span></td></tr>
        <tr><td>Total over 50 ft obstacle</td><td class="r"><b>${r.over50.toFixed(0)} ft</b> <span class="muted">(${(r.over50 * 0.3048).toFixed(0)} m)</span></td></tr>
        <tr><td>${kind === 'to' ? 'TORA' : 'LDA'} ที่มี</td><td class="r">${avail ? avail.toFixed(0) + ' ft' : '–'}</td></tr>
        ${avail ? `<tr class="${ok ? 'good' : 'bad'}"><td>ใช้ไป / เหลือ</td><td class="r">${((r.over50 / avail) * 100).toFixed(0)}% / ${(avail - r.over50).toFixed(0)} ft</td></tr>` : ''}
      </tbody></table>
      <p class="small muted">${r.steps.map(esc).join(' → ')}</p>
      ${r.extrapolated ? `<div class="warnbox">⚠ เงื่อนไขอยู่นอกช่วงของตาราง (${Object.entries(r.outOfRange).filter(([, v]) => v).map(([k]) => k).join(', ')}) – ใช้ค่าขอบตาราง (ไม่ปลอดภัยที่จะ extrapolate) ตรวจ POH</div>` : ''}
      ${inp.weight > a.mtow ? `<div class="warnbox">น้ำหนักเกิน MTOW ${a.mtow}</div>` : ''}
      ${avail && !ok ? '<div class="warnbox">❌ ระยะที่ต้องใช้มากกว่าระยะที่มี</div>' : avail ? '<div class="okbox">✓ ระยะเพียงพอ (รวม safety factor แล้ว)</div>' : ''}`;
    } catch (e: any) { el.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }

  function drawTable() {
    const host = $('#p_tbl', view); if (!host) return;
    const key = kind === 'to' ? 'takeoff' : 'landing';
    const tb: PerfTable = perf()[key] || newTable();
    const f: PerfFactors = kind === 'to' ? perf().toFactors : perf().ldgFactors;
    host.innerHTML = `<div class="grid4">
      <label>น้ำหนัก (คั่นด้วย ,)<input id="t_w" value="${tb.weights.join(', ')}" /></label>
      <label>Pressure altitude ft (คั่นด้วย ,)<input id="t_p" value="${tb.pas.join(', ')}" /></label>
      <label>อุณหภูมิ °C (คั่นด้วย ,)<input id="t_t" value="${tb.temps.join(', ')}" /></label>
      <span class="row"><button class="btn" id="t_axes">ปรับแกนตาราง</button><button class="btn" id="t_ex">ใส่ค่าตัวอย่าง</button></span></div>
      <p class="muted small">แต่ละช่อง: <b>ground roll / total over 50 ft</b> (ft)</p>
      ${tb.weights.map((w, wi) => `<h4>น้ำหนัก ${w}</h4><div class="scroll"><table class="tbl compact perfgrid"><thead><tr><th>PA \\ °C</th>${tb.temps.map((t) => `<th>${t}</th>`).join('')}</tr></thead><tbody>
        ${tb.pas.map((p, pi) => `<tr><th>${p}</th>${tb.temps.map((_, ti) => { const v = tb.values[wi]?.[pi]?.[ti] || [null, null]; return `<td class="nowrap"><input data-c="${wi},${pi},${ti},0" value="${v[0] ?? ''}" size="4" /><input data-c="${wi},${pi},${ti},1" value="${v[1] ?? ''}" size="4" /></td>`; }).join('')}</tr>`).join('')}
      </tbody></table></div>`).join('')}
      <h4>ตัวคูณแก้ไข (ตาม Notes ใน POH)</h4>
      <div class="grid4">
        <label>Headwind: ลด % <input data-f="headwindPct" type="number" value="${f.headwindPct}" /></label><label>ต่อทุก kt<input data-f="headwindPerKt" type="number" value="${f.headwindPerKt}" /></label>
        <label>Tailwind: เพิ่ม %<input data-f="tailwindPct" type="number" value="${f.tailwindPct}" /></label><label>ต่อทุก kt<input data-f="tailwindPerKt" type="number" value="${f.tailwindPerKt}" /></label>
        <label>Dry grass +% (ของ ground roll)<input data-f="grassPct" type="number" value="${f.grassPct}" /></label><label>Wet grass เพิ่มอีก +%<input data-f="wetGrassPct" type="number" value="${f.wetGrassPct}" /></label>
        <label>Slope: % ต่อ 1% ความชัน<input data-f="slopePctPer1" type="number" value="${f.slopePctPer1}" /></label><label>Safety factor (×)<input data-f="safetyFactor" type="number" step="0.01" value="${f.safetyFactor}" /></label>
      </div>
      <div class="row"><button class="btn primary" id="t_save">บันทึกตารางลงโปรไฟล์เครื่องบิน</button></div>`;
    const readTable = () => {
      host.querySelectorAll<HTMLInputElement>('[data-c]').forEach((i) => { const [wi, pi, ti, k] = i.dataset.c!.split(',').map(Number); tb.values[wi][pi][ti][k] = i.value === '' ? null : +i.value; });
      host.querySelectorAll<HTMLInputElement>('[data-f]').forEach((i) => { (f as any)[i.dataset.f!] = +i.value; });
    };
    host.addEventListener('input', () => { readTable(); perf()[key] = tb; calc(); });
    $('#t_axes', host).addEventListener('click', () => {
      const parse = (id: string) => $<HTMLInputElement>(id, host).value.split(/[,\s]+/).filter(Boolean).map(Number).filter(isFinite);
      const w = parse('#t_w'), p = parse('#t_p'), t = parse('#t_t');
      if (!w.length || !p.length || !t.length) return toast('แกนตารางไม่ถูกต้อง', 'err');
      const nt = newTable(w, p, t);
      // keep values where axis values match
      w.forEach((wv, wi) => p.forEach((pv, pi) => t.forEach((tv, ti) => { const a = tb.weights.indexOf(wv), b = tb.pas.indexOf(pv), c = tb.temps.indexOf(tv); if (a >= 0 && b >= 0 && c >= 0) nt.values[wi][pi][ti] = tb.values[a][b][c]; })));
      perf()[key] = nt; drawTable(); calc();
    });
    $('#t_ex', host).addEventListener('click', () => { if (!confirm('แทนที่ด้วยตารางตัวอย่าง (คล้าย C172S – ต้องตรวจกับ POH)?')) return; const ex = exampleC172Perf(); perf()[key] = ex[key]; if (kind === 'to') perf().toFactors = ex.toFactors; else perf().ldgFactors = ex.ldgFactors; drawTable(); calc(); });
    $('#t_save', host).addEventListener('click', async () => { readTable(); perf()[key] = tb; await put('aircraft', ac()!); toast('บันทึกตารางแล้ว', 'ok'); });
  }
  void num; void saveTrip;
  autoFill();
}
