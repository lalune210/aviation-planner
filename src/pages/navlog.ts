import { state, saveTrip, currentAircraft } from '../app.ts';
import { computePlan, headingStr, legMinAltitude, type PlanResult } from '../lib/plan.ts';
import { magVar, fmtVar } from '../lib/magvar.ts';
import { legTerrain, legKey } from '../lib/elevation.ts';
import { fmtHM, fmtClock, formatDMS } from '../lib/nav.ts';
import { esc, bind, num, numOr, toast, $ } from '../ui.ts';
import { windsAloft } from '../lib/weather.ts';
import { sunTimes, fmtUtc } from '../lib/sun.ts';
import { gcInterpolate, gcDistance } from '../lib/nav.ts';
import { getLocal, setLocal } from '../lib/db.ts';
import { loadNavaids, navaidFreq } from '../lib/airports.ts';

export const needsTrip = true;

export function render(view: HTMLElement) {
  const trip = state.trip!;
  const acOpts = state.aircraft.map((a) => `<option value="${a.id}">${esc(a.name)}${a.registration ? ' – ' + esc(a.registration) : ''}</option>`).join('');
  view.innerHTML = `
  <div class="card no-print">
    <div class="row between"><h2>Nav Log – ${esc(trip.name)}</h2>
      <div class="row"><button class="btn" id="windBtn">🌬 ลมพยากรณ์ตามความสูง</button><button class="btn" id="terrBtn">⛰ ดึงความสูงภูมิประเทศ</button><button class="btn primary" id="printBtn">🖨 พิมพ์ / PDF</button></div></div>
    <div class="grid4">
      <label>ชื่อทริป<input data-bind="name" /></label>
      <label>วันที่<input type="date" data-bind="date" /></label>
      <label>ETD (UTC) HH:MM<input data-bind="etdUtc" placeholder="0130" /></label>
      <label>กฎการบิน<select data-bind="flightRules"><option>VFR</option><option>IFR</option></select></label>
      <label>เครื่องบิน<select id="acSel"><option value="">—</option>${acOpts}</select></label>
      <label>TAS (kt)<input data-bind="tas" data-type="number" inputmode="decimal" /></label>
      <label>อัตราสิ้นเปลือง (ต่อชม.)<input data-bind="burn" data-type="number" inputmode="decimal" /></label>
      <label>หน่วยน้ำมัน<select data-bind="fuelUnit"><option>USG</option><option>L</option><option>lb</option><option>kg</option></select></label>
      <label>ความกว้าง corridor ภูมิประเทศ ± (NM)<input data-bind="terrain.corridorNm" data-type="number" /></label>
      <label>ระยะปลอดภัยเหนือภูมิประเทศ (ft)<select data-bind="terrain.margin" data-type="number"><option value="500">+500</option><option value="1000">+1000 (ทั่วไป)</option><option value="2000">+2000 (ภูเขา)</option></select></label>
      <label class="chk"><input type="checkbox" data-bind="vprofile.enabled" /> ใช้ Climb/Descent profile (TOC/TOD)</label>
      <label>ร่อนลงถึงความสูงเหนือสนาม (AGL ft)<input data-bind="vprofile.patternAgl" data-type="number" /></label>
    </div>
    <p class="muted small" id="vpInfo"></p>
    <p class="muted small">MSA ที่แนะนำ = ภูมิประเทศสูงสุดใน corridor (ไม่รวมสิ่งกีดขวาง เช่น เสา/อาคาร) + ระยะปลอดภัย ปัดขึ้น 100 ft · อ้างอิง ICAO Annex 2: IFR 5.1.2 (1000 ft / 2000 ft เหนือภูเขา ภายใน 8 km), VFR 4.6 · ตรวจกับแผนที่การบิน/AIP เสมอ</p>
  </div>
  <div class="card no-print">
    <div class="row between"><h3>ข้อมูลรายขา (Leg)</h3>
      <div class="row small"><input id="allAlt" placeholder="Alt ทุกขา" size="7" /><input id="allWd" placeholder="ทิศลม" size="5" /><input id="allWs" placeholder="kt" size="4" /><button class="btn xs" id="applyAll">ใช้กับทุกขา</button></div></div>
    <div class="scroll"><table class="tbl compact" id="legEdit"></table></div>
  </div>
  <div class="card no-print">
    <h3>แผนน้ำมัน (Fuel planning – ICAO Annex 6 style)</h3>
    <div class="grid4">
      <label>น้ำมันบนเครื่อง (Fuel on board)<input data-bind="fuel.onBoard" data-type="number" inputmode="decimal" /></label>
      <label>Taxi fuel<input data-bind="fuel.taxi" data-type="number" inputmode="decimal" /></label>
      <label>Climb extra (เพิ่มสำหรับไต่)<input data-bind="fuel.climbExtra" data-type="number" inputmode="decimal" /></label>
      <label>Contingency (% ของ trip)<input data-bind="fuel.contingencyPct" data-type="number" /></label>
      <label>Contingency ขั้นต่ำ (นาที)<input data-bind="fuel.contingencyMinMinutes" data-type="number" /></label>
      <label>Alternate (นาที, ว่าง=คิดจากระยะ)<input data-bind="fuel.alternateMinutes" data-type="number" /></label>
      <label>Final reserve (นาที)<select data-bind="fuel.finalReserveMin" data-type="number"><option value="30">30 (turbine / VFR day GA)</option><option value="45">45 (piston / IFR / night)</option><option value="0">0</option><option value="60">60</option></select></label>
      <label>Additional<input data-bind="fuel.additional" data-type="number" /></label>
      <label>Extra / Discretionary<input data-bind="fuel.extra" data-type="number" /></label>
    </div>
  </div>
  <div id="out"></div>`;

  const acSel = $<HTMLSelectElement>('#acSel', view);
  acSel.value = trip.aircraftId || '';
  acSel.addEventListener('change', () => {
    trip.aircraftId = acSel.value || null;
    const ac = currentAircraft();
    if (ac) { if (ac.tas) trip.tas = ac.tas; if (ac.burn) trip.burn = ac.burn; trip.fuelUnit = ac.fuelUnit; }
    saveTrip(); render(view);
  });
  bind(view, trip, (p) => { if (p === 'name') window.dispatchEvent(new Event('trip-changed')); if (p.startsWith('terrain.corridorNm')) trip.waypoints.forEach((w) => { w.terrainFt = null; w.terrainKey = null; }); saveTrip(); refresh(); });

  const legEdit = $('#legEdit', view);
  function drawLegEdit() {
    const w = trip.waypoints;
    if (w.length < 2) { legEdit.innerHTML = '<tr><td class="muted">ต้องมีอย่างน้อย 2 จุดในหน้าเส้นทาง</td></tr>'; return; }
    legEdit.innerHTML = `<thead><tr><th>Leg</th><th>Alt (ft)</th><th>Wind dir (°T)</th><th>Wind (kt)</th><th>TAS (ว่าง=${trip.tas})</th><th>Var (ว่าง=WMM, E+)</th></tr></thead><tbody>` +
      w.slice(1).map((b, k) => `<tr><td class="nowrap">${esc(w[k].ident || w[k].name)} → ${esc(b.ident || b.name)}</td>
        <td><input data-bind="waypoints.${k + 1}.alt" data-type="number" size="6" inputmode="numeric" /></td>
        <td><input data-bind="waypoints.${k + 1}.wd" data-type="number" size="4" inputmode="numeric" /></td>
        <td><input data-bind="waypoints.${k + 1}.ws" data-type="number" size="4" inputmode="numeric" /></td>
        <td><input data-bind="waypoints.${k + 1}.tas" data-type="number" size="4" inputmode="numeric" /></td>
        <td><input data-bind="waypoints.${k + 1}.varOverride" data-type="number" size="4" /></td></tr>`).join('') + '</tbody>';
    bind(legEdit, trip, () => {}, false); // changes handled by the view-level binding
  }
  $('#applyAll', view).addEventListener('click', () => {
    const a = $<HTMLInputElement>('#allAlt', view).value, d = $<HTMLInputElement>('#allWd', view).value, s = $<HTMLInputElement>('#allWs', view).value;
    trip.waypoints.slice(1).forEach((w) => { if (a !== '') w.alt = +a; if (d !== '') w.wd = +d; if (s !== '') w.ws = +s; });
    saveTrip(); drawLegEdit(); refresh();
  });

  const vmag = (p: { lat: number; lon: number }) => magVar(p, trip.date ? new Date(trip.date + 'T12:00:00Z') : new Date());

  function refresh() {
    const out = $('#out', view);
    if (trip.waypoints.length < 2) { out.innerHTML = ''; return; }
    const ac = currentAircraft();
    const plan = computePlan(trip, vmag, ac?.climb || null);
    const vpi = $('#vpInfo', view);
    vpi.textContent = trip.vprofile?.enabled ? (ac?.climb ? `Climb ${ac.climb.climbTas} kt / ${ac.climb.climbRoc} fpm / ${ac.climb.climbBurn} ต่อชม. · Descent ${ac.climb.descTas} kt / ${ac.climb.descRod} fpm / ${ac.climb.descBurn} ต่อชม. (จากโปรไฟล์เครื่องบิน – แก้ได้ที่หน้า W&B)` : '⚠ โปรไฟล์เครื่องบินยังไม่มีข้อมูล climb/descent – แก้ไขที่หน้า W&B') : '';
    out.innerHTML = detailed
      ? navTableHtml(plan) + sunHtml(plan) + fuelHtml(plan) + doghouseHtml(plan) + profileHtml(plan)
      : simpleTableHtml(plan) + doghouseHtml(plan);
  }
  let detailed = false;
  const wpFreq = (w: { kind?: string; freq?: string | null }) => (w.kind === 'navaid' && w.freq ? `<div class="small muted nowrap">${esc(w.freq)}</div>` : '');
  const toggleHtml = () => `<label class="chk no-print"><input type="checkbox" id="detailToggle" ${detailed ? 'checked' : ''} /> แสดงแบบละเอียด (W/V, WCA, TH, Var, GS, ETA/ATA, MSA, สรุปน้ำมัน ICAO, profile)</label>`;

  /** Simple flight log: direction, distance, time, fuel used, fuel remaining. */
  function simpleTableHtml(p: PlanResult) {
    const u = esc(trip.fuelUnit); const f = p.fuel; const ac = currentAircraft();
    const atDest = f.onBoard - f.taxi - f.trip;
    return `<div class="card print-block"><div class="print-only"><h2>FLIGHT LOG – ${esc(trip.name)}</h2><p>${esc(trip.date)} · ${esc(ac?.registration || '')} ${esc(ac?.type || '')} · TAS ${trip.tas} kt · ETD ${esc(trip.etdUtc || '____')}Z · Fuel ${num(f.onBoard, 1)} ${u}</p></div>
    <div class="row between no-print"><h3>Flight log</h3>${toggleHtml()}</div>
    <div class="scroll"><table class="tbl navlog simple"><thead><tr>
      <th>From → To</th><th>MH</th><th>MC</th><th>Dist (NM)</th><th>ETE</th><th>Σ เวลา</th><th>น้ำมันที่ใช้ (${u})</th><th>เหลือ (${u})</th></tr></thead><tbody>
      ${p.legs.map((l) => `<tr class="${l.fuelRem < 0 ? 'bad' : ''}">
        <td><b>${esc(l.from.ident || l.from.name)}</b> → <b>${esc(l.to.ident || l.to.name)}</b>${wpFreq(l.to)}</td>
        <td class="big"><b>${headingStr(l.mh)}°</b></td><td>${headingStr(l.mc)}°</td>
        <td>${l.dist.toFixed(1)}</td><td>${fmtHM(l.eteH)}</td><td>${fmtHM(l.cumH)}</td>
        <td>${num(l.fuel, 1)}</td><td class="${l.fuelRem < 0 ? 'err' : ''}"><b>${num(l.fuelRem, 1)}</b></td></tr>`).join('')}
      </tbody><tfoot><tr><td><b>รวม</b></td><td></td><td></td><td><b>${p.totalDist.toFixed(1)}</b></td><td><b>${fmtHM(p.totalH)}</b></td><td></td><td><b>${num(f.trip, 1)}</b></td><td><b>${num(atDest, 1)}</b></td></tr></tfoot></table></div>
      <div class="row fuelsum">
        <span class="badge">น้ำมันบนเครื่อง ${num(f.onBoard, 1)} ${u}</span><span class="badge">ใช้ (taxi+trip) ${num(f.taxi + f.trip, 1)}</span>
        <span class="badge ${atDest < f.finalReserve + f.contingency + f.alternate ? 'err' : 'ok'}">เหลือที่ปลายทาง ${num(atDest, 1)} (≈ ${fmtHM(trip.burn ? atDest / trip.burn : 0)})</span>
        <span class="badge ${f.margin < 0 ? 'err' : 'ok'}">${f.margin < 0 ? '⚠ ไม่พอตามแผน ICAO (ขาด ' + num(-f.margin, 1) + ')' : '✓ พอตามแผน ICAO (+' + num(f.margin, 1) + ')'}</span></div>
      <p class="muted small no-print">MH = Magnetic heading (แก้ลมแล้ว) · MC = Magnetic course · ETE ตาม GS ที่คำนวณจากลม · "เหลือ" = น้ำมันบนเครื่อง − taxi − ที่ใช้สะสม · เปิด "แบบละเอียด" เพื่อดูทุกคอลัมน์และสรุปน้ำมัน ICAO Annex 6</p></div>`;
  }

  function sunHtml(p: PlanResult) {
    const w = trip.waypoints; if (!trip.date || w.length < 2) return '';
    const rows = [w[0], w[w.length - 1]].map((x) => { const s = sunTimes(trip.date, x.lat, x.lon); return `<tr><td><b>${esc(x.ident || x.name)}</b></td><td>${fmtUtc(s.civilDawn)}</td><td>${fmtUtc(s.sunrise)}</td><td>${fmtUtc(s.sunset)}</td><td>${fmtUtc(s.civilDusk)}</td></tr>`; }).join('');
    const night = p.legs.some((l) => l.night);
    return `<div class="card print-block"><h3>☀️ Sunrise / Sunset (${esc(trip.date)}, UTC)</h3><table class="tbl compact"><thead><tr><th>สนาม</th><th>Civil dawn</th><th>Sunrise</th><th>Sunset</th><th>Civil dusk (สิ้นสุด)</th></tr></thead><tbody>${rows}</tbody></table>
      ${night ? '<p class="warnbox">🌙 มีขาที่ ETA ตกอยู่ในช่วงกลางคืน (ICAO Annex 1/2: ระหว่างสิ้นสุด evening civil twilight ถึงเริ่ม morning civil twilight) – ตรวจคุณสมบัติ night rating, อุปกรณ์, final reserve 45 นาที และข้อกำหนด night VFR ของรัฐ</p>' : ''}</div>`;
  }

  function fuelHtml(p: PlanResult) {
    const f = p.fuel, u = esc(trip.fuelUnit);
    const row = (k: string, v: number, extra = '') => `<tr><td>${k}</td><td class="r">${num(v, 1)}</td><td class="muted">${extra}</td></tr>`;
    return `<div class="card print-block"><h3>สรุปน้ำมัน (${u}) · burn ${trip.burn}/ชม. · ระยะรวม ${p.totalDist.toFixed(1)} NM · ETE รวม ${fmtHM(p.totalH)}</h3>
      <table class="tbl fuel"><tbody>
      ${row('Taxi', f.taxi)}${row('Trip', f.trip, fmtHM(p.totalH))}${f.climbExtra ? row('Climb extra', f.climbExtra) : ''}
      ${row('Contingency', f.contingency, `${trip.fuel.contingencyPct}% / ≥${trip.fuel.contingencyMinMinutes} นาที`)}
      ${row('Alternate' + (trip.fuel.alternateIdent ? ' ' + esc(trip.fuel.alternateIdent) : ''), f.alternate, f.alternateMin ? fmtHM(f.alternateMin / 60) + (trip.fuel.alternateNm ? ` · ${trip.fuel.alternateNm} NM` : '') : '')}
      ${row('Final reserve', f.finalReserve, trip.fuel.finalReserveMin + ' นาที')}
      ${f.additional ? row('Additional', f.additional) : ''}${f.extra ? row('Extra', f.extra) : ''}
      <tr class="total"><td>ต้องใช้ขั้นต่ำ (Minimum required)</td><td class="r">${num(f.required, 1)}</td><td></td></tr>
      <tr><td>บนเครื่อง (On board)</td><td class="r">${num(f.onBoard, 1)}</td><td class="muted">Endurance ${fmtHM(f.enduranceH)}</td></tr>
      <tr class="${f.margin < 0 ? 'bad' : 'good'}"><td>ส่วนเกิน/ขาด (Margin)</td><td class="r">${num(f.margin, 1)}</td><td>${f.margin < 0 ? '⚠ น้ำมันไม่พอตามแผน' : '✓'}</td></tr>
      </tbody></table>
      <p class="muted small">อ้างอิงองค์ประกอบตาม ICAO Annex 6 Part I 4.3.6 / Part II 2.2.3.6 (taxi, trip, contingency, alternate, final reserve, additional, discretionary) — ค่าจริงต้องเป็นไปตามกฎของรัฐ/ผู้ดำเนินการ และ POH</p></div>`;
  }

  function navTableHtml(p: PlanResult) {
    const u = esc(trip.fuelUnit);
    const ac = currentAircraft();
    return `<div class="card print-block"><div class="print-only"><h2>NAV LOG – ${esc(trip.name)}</h2><p>${esc(trip.date)} · ${trip.flightRules} · ${esc(ac?.registration || '')} ${esc(ac?.type || '')} · TAS ${trip.tas} kt · ETD ${esc(trip.etdUtc || '____')} UTC</p></div>
    <div class="row between no-print"><h3>Nav Log (ละเอียด)</h3>${toggleHtml()}</div><div class="scroll"><table class="tbl navlog"><thead><tr>
      <th>From → To</th><th>Alt</th><th>MSA*</th><th>TC</th><th>W/V</th><th>WCA</th><th>TH</th><th>Var</th><th>MH</th><th>Dist</th><th>Σ Dist</th><th>GS</th><th>ETE</th><th>Σ ETE</th><th>ETA (Z)</th><th>ATA</th><th>Fuel</th><th>Rem</th></tr></thead><tbody>
      ${p.legs.map((l) => `<tr class="${l.altWarning ? 'bad' : ''} ${l.windOk ? '' : 'bad'}">
        <td class="nowrap"><b>${esc(l.from.ident || l.from.name)}</b> → <b>${esc(l.to.ident || l.to.name)}</b>${wpFreq(l.to)}</td>
        <td>${numOr(l.alt)}</td><td title="Terrain max ${numOr(l.terrainFt)} ft">${numOr(l.minAlt)}</td>
        <td>${headingStr(l.tc)}</td><td>${l.ws ? headingStr(l.wd) + '/' + l.ws : 'calm'}</td>
        <td>${isFinite(l.wca) ? (l.wca >= 0 ? '+' : '') + l.wca.toFixed(0) : '!'}</td><td>${headingStr(l.th)}</td><td>${fmtVar(l.varE)}</td><td><b>${headingStr(l.mh)}</b></td>
        <td>${l.dist.toFixed(1)}</td><td>${l.cumDist.toFixed(1)}</td><td>${isFinite(l.gs) ? l.gs.toFixed(0) : '!'}</td>
        <td>${fmtHM(l.eteH)}</td><td>${fmtHM(l.cumH)}</td><td>${l.etaMin == null ? '' : fmtClock(l.etaMin)}${l.night ? ' <span title="Night (ICAO: หลังสิ้นสุด civil twilight)">🌙</span>' : ''}</td>
        <td class="blank"><input class="ata no-print" data-ata="${l.i}" value="${esc(l.to.ata || '')}" placeholder="hh:mm" size="5" /><span class="print-only">${esc(l.to.ata || '')}</span></td>
        <td>${num(l.fuel, 1)}</td><td class="${l.fuelRem < 0 ? 'err' : ''}">${num(l.fuelRem, 1)}</td></tr>
        ${l.toc ? `<tr class="sub"><td>↗ TOC ${Math.round(l.toc.alt)} ft</td><td colspan="8" class="muted">ไต่ ${l.toc.timeMin.toFixed(1)} นาที · ${l.toc.dist.toFixed(1)} NM จาก ${esc(l.from.ident || l.from.name)}${l.cannotReachAlt ? ' ⚠ ขาสั้นเกินกว่าจะถึงความสูงที่ตั้ง' : ''}</td><td>${l.toc.dist.toFixed(1)}</td><td colspan="6"></td><td>${num(l.toc.fuel, 1)}</td><td></td></tr>` : ''}
        ${l.tod ? `<tr class="sub"><td>↘ TOD</td><td colspan="8" class="muted">เริ่มร่อน ${l.tod.timeMin.toFixed(1)} นาที ก่อนถึง ${esc(l.to.ident || l.to.name)} · ${(l.dist - l.tod.dist).toFixed(1)} NM ก่อนถึง (ถึง ${Math.round(l.endAlt ?? 0)} ft)</td><td>${l.tod.dist.toFixed(1)}</td><td colspan="6"></td><td>${num(l.tod.fuel, 1)}</td><td></td></tr>` : ''}`).join('')}
      </tbody><tfoot><tr><td><b>รวม</b></td><td colspan="8"></td><td><b>${p.totalDist.toFixed(1)}</b></td><td></td><td></td><td><b>${fmtHM(p.totalH)}</b></td><td colspan="3"></td><td><b>${num(p.fuel.trip, 1)}</b></td><td>${u}</td></tr></tfoot></table></div>
      <p class="muted small">*MSA = ภูมิประเทศสูงสุด ± ${trip.terrain.corridorNm} NM + ${trip.terrain.margin} ft (ว่าง = ยังไม่ดึงข้อมูล) · TC = great-circle initial course · Var จาก WMM2025 (E+) · ETA = ETD + Σ ETE · แถวสีแดง = ความสูงต่ำกว่า MSA หรือลมแรงเกิน TAS</p>
      <div class="print-only small">Waypoints: ${trip.waypoints.map((w, i) => `${i + 1}. ${esc(w.ident || w.name)} ${formatDMS(w.lat, 'lat')} ${formatDMS(w.lon, 'lon')}`).join(' · ')}</div></div>`;
  }

  function profileHtml(p: PlanResult) {
    if (!p.legs.some((l) => l.to.terrainProfile?.length)) return '';
    const W = 900, H = 200, pad = 30;
    const pts: { d: number; e: number }[] = []; const alts: { d0: number; d1: number; a: number | null; msa: number | null }[] = [];
    let d0 = 0;
    for (const l of p.legs) {
      const prof = l.to.terrainProfile || [];
      prof.forEach((e, k) => pts.push({ d: d0 + (prof.length > 1 ? (k / (prof.length - 1)) * l.dist : 0), e }));
      alts.push({ d0, d1: d0 + l.dist, a: l.alt, msa: l.minAlt });
      d0 += l.dist;
    }
    const maxE = Math.max(1000, ...pts.map((x) => x.e), ...alts.map((a) => Math.max(a.a || 0, a.msa || 0))) * 1.15;
    const X = (d: number) => pad + (d / (d0 || 1)) * (W - 2 * pad), Y = (e: number) => H - pad - (e / maxE) * (H - 2 * pad);
    const poly = `${X(0)},${Y(0)} ` + pts.map((x) => `${X(x.d).toFixed(1)},${Y(x.e).toFixed(1)}`).join(' ') + ` ${X(d0)},${Y(0)}`;
    const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => { const e = Math.round(maxE * f / 100) * 100; return `<line x1="${pad}" x2="${W - pad}" y1="${Y(e)}" y2="${Y(e)}" class="grid"/><text x="2" y="${Y(e) + 4}" class="lbl">${e}</text>`; }).join('');
    return `<div class="card print-block"><h3>Vertical profile (ภูมิประเทศตามแนวเส้นทาง)</h3>
      <svg viewBox="0 0 ${W} ${H}" class="profile">${grid}<polygon points="${poly}" class="terrain"/>
      ${alts.map((a) => (a.msa ? `<line x1="${X(a.d0)}" x2="${X(a.d1)}" y1="${Y(a.msa)}" y2="${Y(a.msa)}" class="msa"/>` : '') + (a.a ? `<line x1="${X(a.d0)}" x2="${X(a.d1)}" y1="${Y(a.a)}" y2="${Y(a.a)}" class="alt"/>` : '')).join('')}
      ${p.legs.map((l) => `<line x1="${X(l.cumDist)}" x2="${X(l.cumDist)}" y1="${pad}" y2="${H - pad}" class="grid"/><text x="${X(l.cumDist) - 4}" y="${H - 10}" class="lbl" text-anchor="end">${esc(l.to.ident || l.to.name)}</text>`).join('')}
      </svg><p class="muted small">เส้นน้ำเงิน = ความสูงที่วางแผน · เส้นประแดง = MSA ที่แนะนำ · พื้นที่น้ำตาล = ภูมิประเทศตามเส้นกลาง (ft)</p></div>`;
  }

  function doghouseHtml(p: PlanResult) {
    return `<div class="card print-block"><h3>Doghouse</h3><div class="doghouses">${p.legs.map((l) => `
      <div class="dh"><div class="roof"><span>${esc(l.to.ident || l.to.name)}</span></div>
        <div class="body">
          <div class="mh"><small>MH</small>${headingStr(l.mh)}°</div>
          <div class="cells">${!detailed ? `
            <div><small>MC</small>${headingStr(l.mc)}</div><div><small>DIST</small>${l.dist.toFixed(0)}</div>
            <div><small>ETE</small>${fmtHM(l.eteH)}</div><div><small>FUEL</small>${num(l.fuel, 1)}</div>
            <div><small>REM</small>${num(l.fuelRem, 1)}</div><div><small>Σ</small>${fmtHM(l.cumH)}</div>
          </div>` : `
            <div><small>TC</small>${headingStr(l.tc)}</div><div><small>MC</small>${headingStr(l.mc)}</div>
            <div><small>DIST</small>${l.dist.toFixed(0)}</div><div><small>ETE</small>${fmtHM(l.eteH)}</div>
            <div><small>GS</small>${isFinite(l.gs) ? l.gs.toFixed(0) : '!'}</div><div><small>ALT</small>${numOr(l.alt)}</div>
            <div><small>MSA</small>${numOr(l.minAlt)}</div><div><small>FUEL</small>${num(l.fuel, 1)}</div>
          </div>`}
          <div class="from">จาก ${esc(l.from.ident || l.from.name)}${l.etaMin != null ? ' · ETA ' + fmtClock(l.etaMin) + 'Z' : ''}</div>
        </div></div>`).join('')}</div></div>`;
  }

  $('#printBtn', view).addEventListener('click', () => window.print());
  $('#out', view).addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'detailToggle') { detailed = t.checked; setLocal('navlog.detailed', detailed); refresh(); return; }
    if (t.dataset.ata) { trip.waypoints[+t.dataset.ata].ata = t.value.trim() || null; saveTrip(); }
  });
  $('#windBtn', view).addEventListener('click', async () => {
    const w = trip.waypoints; if (w.length < 2) return;
    if (!navigator.onLine) return toast('ต้องออนไลน์เพื่อดึงลมพยากรณ์', 'err');
    const plan = computePlan(trip, vmag, currentAircraft()?.climb || null);
    const base = trip.date && trip.etdUtc ? Date.parse(trip.date + 'T00:00:00Z') : Date.now();
    const pts = plan.legs.map((l) => {
      const mid = gcInterpolate(l.from, l.to, 0.5);
      const t = l.etaMin != null && trip.date ? new Date(base + (l.etaMin - (l.eteH * 30)) * 60000) : new Date();
      return { lat: mid.lat, lon: mid.lon, altFt: l.alt ?? 3000, time: t };
    });
    try {
      const winds = await windsAloft(pts);
      winds.forEach((wa, k) => { w[k + 1].wd = wa.dir; w[k + 1].ws = wa.spd; });
      saveTrip(); drawLegEdit(); refresh();
      toast('ใส่ลมพยากรณ์แล้ว (Open-Meteo GFS/ECMWF, ' + winds.map((x) => `${x.dir}/${x.spd}${x.tempC != null ? ' ' + x.tempC + '°C' : ''}`).join(' · ') + ')', 'ok', 7000);
    } catch (e: any) { toast('ดึงลมไม่สำเร็จ: ' + e.message, 'err'); }
  });
  $('#terrBtn', view).addEventListener('click', async () => {
    const w = trip.waypoints; const btn = $<HTMLButtonElement>('#terrBtn', view);
    btn.disabled = true;
    let ok = 0, fail = 0;
    for (let i = 1; i < w.length; i++) {
      btn.textContent = `⛰ กำลังดึง ${i}/${w.length - 1}…`;
      try {
        const t = await legTerrain(w[i - 1], w[i], trip.terrain.corridorNm ?? 5);
        w[i].terrainFt = t.maxFt; w[i].terrainProfile = t.profileFt; w[i].terrainKey = t.key; ok++;
      } catch (e: any) { fail++; console.warn(e); if (i === 1) toast(e.message, 'err', 5000); }
    }
    btn.disabled = false; btn.textContent = '⛰ ดึงความสูงภูมิประเทศ';
    saveTrip(); refresh();
    toast(`ภูมิประเทศ: สำเร็จ ${ok} ขา${fail ? `, ล้มเหลว ${fail}` : ''} (Open-Meteo / Copernicus DEM)`, fail ? 'err' : 'ok');
  });
  // stale terrain warning
  trip.waypoints.forEach((b, i) => { if (i && b.terrainKey && b.terrainKey !== legKey(trip.waypoints[i - 1], b, trip.terrain.corridorNm ?? 5)) { b.terrainFt = null; b.terrainProfile = null; } });
  void legMinAltitude;
  drawLegEdit(); refresh();
  getLocal<boolean>('navlog.detailed', false).then((v) => { if (v !== detailed) { detailed = !!v; refresh(); } });
  // upgrade stored navaid frequency strings (adds TACAN/DME channel) from the navaid database
  if (trip.waypoints.some((w) => w.kind === 'navaid')) loadNavaids().then(({ list }) => {
    let ch = false;
    for (const w of trip.waypoints) if (w.kind === 'navaid') {
      const n = list.find((x) => x.ident === w.ident && gcDistance(x, w) < 2);
      if (n) { const f = navaidFreq(n); if (f && f !== w.freq) { w.freq = f; ch = true; } }
    }
    if (ch) { saveTrip(); refresh(); }
  }).catch(() => {});
}
