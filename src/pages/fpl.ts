import { state, saveTrip, currentAircraft } from '../app.ts';
import { buildFpl } from '../lib/fpl.ts';
import { computePlan, headingStr } from '../lib/plan.ts';
import { computeWB } from '../lib/wb.ts';
import { magVar, fmtVar } from '../lib/magvar.ts';
import { sunTimes, fmtUtc } from '../lib/sun.ts';
import { getWx, ageLabel } from '../lib/weather.ts';
import { tripStations } from '../lib/autoupdate.ts';
import { cacheGet, getLocal } from '../lib/db.ts';
import { fmtHM, fmtClock, formatDMS } from '../lib/nav.ts';
import { esc, bind, num, numOr, toast, $ } from '../ui.ts';

export const needsTrip = true;

export function render(view: HTMLElement) {
  const trip = state.trip!;
  const ac = currentAircraft();
  const f = (trip.fpl ||= {});
  f.acType ||= ac?.icaoType || ac?.type || ''; f.wake ||= ac?.wake || 'L'; f.equipment ||= ac?.equipment || 'S'; f.surveillance ||= ac?.surveillance || 'N'; f.colour ||= ac?.colour || '';
  f.flightType ||= 'G'; f.speedUnit ||= 'N';
  f.acid ||= (ac?.registration || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  view.innerHTML = `
  <div class="card no-print"><div class="row between"><h2>ICAO Flight Plan (FPL) &amp; Briefing pack</h2><button class="btn primary" id="brief">🖨 พิมพ์ Briefing pack (PDF)</button></div>
    <p class="muted small">รูปแบบตาม ICAO Doc 4444 PANS-ATM Appendix 2 · ตรวจสอบกับข้อกำหนดของรัฐ (AIP ENR 1.10) ก่อนยื่น – แอปนี้ไม่ได้ยื่นแผนการบินให้</p>
    <div class="grid4">
      <label>7 Aircraft ID<input data-bind="fpl.acid" data-upper /></label>
      <label>8 ประเภทการบิน<select data-bind="fpl.flightType"><option value="G">G – General aviation</option><option value="S">S – Scheduled</option><option value="N">N – Non-scheduled</option><option value="M">M – Military</option><option value="X">X – Other</option></select></label>
      <label>9 จำนวน (ถ้า >1)<input data-bind="fpl.number" data-type="number" /></label>
      <label>9 Type (Doc 8643)<input data-bind="fpl.acType" data-upper /></label>
      <label>9 Wake (L/M/H/J)<input data-bind="fpl.wake" data-upper /></label>
      <label>10a Equipment<input data-bind="fpl.equipment" data-upper /></label>
      <label>10b Surveillance<input data-bind="fpl.surveillance" data-upper /></label>
      <label>13 EOBT (UTC HHMM)<input data-bind="fpl.eobt" placeholder="${esc(trip.etdUtc || '')}" /></label>
      <label>15 หน่วยความเร็ว<select data-bind="fpl.speedUnit"><option value="N">N (kt)</option><option value="K">K (km/h)</option></select></label>
      <label>15 ระดับ<select data-bind="fpl.levelType"><option value="">อัตโนมัติ</option><option value="A">A (altitude ft/100)</option><option value="F">F (flight level)</option><option value="VFR">VFR</option><option value="S">S (metric level)</option><option value="M">M (metric altitude)</option></select></label>
      <label>16 Alternate ที่ 2<input data-bind="fpl.altn2" data-upper /></label>
      <label>18 อื่นๆ (เช่น PBN/ OPR/ PER/)<input data-bind="fpl.item18" data-upper /></label>
      <label>18 RMK/<input data-bind="fpl.remarks" /></label>
      <label>19 P/ จำนวนคน<input data-bind="fpl.persons" /></label>
      <label>19 R/ วิทยุฉุกเฉิน (U V E)<input data-bind="fpl.radio" data-upper /></label>
      <label>19 S/ Survival (P D M J)<input data-bind="fpl.survival" data-upper /></label>
      <label>19 J/ Jackets (L F U V)<input data-bind="fpl.jackets" data-upper /></label>
      <label>19 A/ สีเครื่อง<input data-bind="fpl.colour" /></label>
      <label>19 C/ ชื่อ PIC<input data-bind="fpl.pilot" /></label>
    </div>
    <label>15 Route (ว่าง = สร้างจากเส้นทาง: DCT + navaid/พิกัด)<input data-bind="fpl.route" data-upper placeholder="เช่น DCT BKK W1 CMA DCT" /></label>
  </div>
  <div class="card"><div class="row between no-print"><h3>FPL message</h3><button class="btn" id="copy">📋 คัดลอก</button></div><pre id="fplOut" class="mono fpl"></pre><div id="fplWarn"></div>
    <p class="muted small no-print">Item 19 (supplementary) แสดงเพื่อกรอกแบบฟอร์ม ปกติไม่ส่งในข้อความ FPL ทาง AFTN · EET รวม = Σ ETE ใน Nav Log · E/ = endurance จากน้ำมันบนเครื่อง</p></div>
  <div id="briefPack" class="print-only"></div>`;
  const gen = () => {
    const plan = computePlan(trip, (p) => magVar(p), ac?.climb || null);
    const r = buildFpl(trip, plan, { registration: ac?.registration, endurance: plan.fuel.enduranceH });
    $('#fplOut', view).textContent = r.text;
    $('#fplWarn', view).innerHTML = r.warnings.map((w) => `<div class="warnbox small">${esc(w)}</div>`).join('');
    return r;
  };
  bind(view, trip, () => { saveTrip(); gen(); });
  gen();
  $('#copy', view).addEventListener('click', async () => { try { await navigator.clipboard.writeText(gen().text); toast('คัดลอกแล้ว', 'ok'); } catch { toast('คัดลอกไม่ได้ – เลือกข้อความเอง', 'err'); } });
  $('#brief', view).addEventListener('click', async () => {
    $('#briefPack', view).innerHTML = await briefingHtml(gen().text);
    document.body.classList.add('print-brief');
    setTimeout(() => { window.print(); document.body.classList.remove('print-brief'); }, 100);
  });
}

async function briefingHtml(fplText: string): Promise<string> {
  const trip = state.trip!; const ac = currentAircraft();
  const plan = computePlan(trip, (p) => magVar(p), ac?.climb || null);
  const w = trip.waypoints;
  let wb = '';
  if (ac) {
    const r = computeWB(ac, trip.wbLoads || {}, trip.fuel.onBoard || 0, plan.fuel.trip);
    wb = `<h3>Weight &amp; Balance – ${esc(ac.name)} ${esc(ac.registration || '')}</h3><table class="tbl"><tbody>
      <tr><td>Takeoff</td><td>${num(r.totalWeight, 0)} ${ac.weightUnit}</td><td>CG ${num(r.cg, 2)}</td><td>${r.inEnvelope && !r.overMtow ? 'OK' : 'OUT OF LIMITS'}</td></tr>
      <tr><td>Landing</td><td>${num(r.landingWeight, 0)}</td><td>CG ${num(r.landingCg, 2)}</td><td>${r.landingInEnvelope ? 'OK' : 'OUT OF LIMITS'}</td></tr>
      <tr><td>MTOW</td><td>${ac.mtow}</td><td colspan="2">${r.warnings.map(esc).join('; ')}</td></tr></tbody></table>`;
  }
  const wx: string[] = [];
  for (const id of tripStations(trip)) {
    const x = await getWx(id);
    wx.push(`<p><b>${esc(id)}</b> ${x.metar ? `<span class="small">(อายุ ${ageLabel(x.metar.time)})</span><br><span class="mono">${esc(x.metar.raw)}</span>` : '— ไม่มี METAR'}${x.taf ? `<br><span class="mono">${esc(x.taf.raw)}</span>` : ''}</p>`);
    const n = await cacheGet<any>('notam', 'notam:' + id);
    if (n?.items?.length) wx.push(`<p class="small"><b>NOTAM ${esc(id)}</b> (${n.items.length}, ดึงเมื่อ ${ageLabel(n.fetchedAt)} ที่แล้ว)<br>${n.items.slice(0, 30).map((i: any) => esc((i.number || '') + ' ' + (i.text || ''))).join('<br>')}</p>`);
  }
  const sun = trip.date && w.length ? [w[0], w[w.length - 1]].map((p) => { const s = sunTimes(trip.date, p.lat, p.lon); return `${esc(p.ident || p.name)}: SR ${fmtUtc(s.sunrise)} SS ${fmtUtc(s.sunset)} ECT ${fmtUtc(s.civilDusk)}`; }).join(' · ') : '';
  const n = trip.notes;
  const u = esc(trip.fuelUnit);
  const navTbl = (await getLocal<boolean>('navlog.detailed', false))
    ? `<h3>Nav log</h3><table class="tbl navlog"><thead><tr><th>Leg</th><th>Alt</th><th>MSA</th><th>TC</th><th>W/V</th><th>MH</th><th>Var</th><th>Dist</th><th>GS</th><th>ETE</th><th>ETA</th><th>ATA</th><th>Fuel</th><th>Rem</th></tr></thead><tbody>
    ${plan.legs.map((l) => `<tr><td>${esc(l.from.ident || l.from.name)}→${esc(l.to.ident || l.to.name)}</td><td>${numOr(l.alt)}</td><td>${numOr(l.minAlt)}</td><td>${headingStr(l.tc)}</td><td>${l.ws ? headingStr(l.wd) + '/' + l.ws : 'calm'}</td><td><b>${headingStr(l.mh)}</b></td><td>${fmtVar(l.varE)}</td><td>${l.dist.toFixed(1)}</td><td>${isFinite(l.gs) ? l.gs.toFixed(0) : '!'}</td><td>${fmtHM(l.eteH)}</td><td>${l.etaMin == null ? '' : fmtClock(l.etaMin)}${l.night ? ' N' : ''}</td><td>${esc(l.to.ata || '')}</td><td>${num(l.fuel, 1)}</td><td>${num(l.fuelRem, 1)}</td></tr>${l.toc ? `<tr><td colspan="14" class="small">TOC ${l.toc.dist.toFixed(1)} NM after ${esc(l.from.ident || '')}</td></tr>` : ''}${l.tod ? `<tr><td colspan="14" class="small">TOD ${(l.dist - l.tod.dist).toFixed(1)} NM before ${esc(l.to.ident || '')}</td></tr>` : ''}`).join('')}
    </tbody></table>`
    : `<h3>Flight log</h3><table class="tbl navlog simple"><thead><tr><th>From → To</th><th>MH</th><th>MC</th><th>Dist</th><th>ETE</th><th>Σ</th><th>ATA</th><th>Fuel (${u})</th><th>Rem</th></tr></thead><tbody>
    ${plan.legs.map((l) => `<tr><td>${esc(l.from.ident || l.from.name)} → ${esc(l.to.ident || l.to.name)}${l.to.freq ? `<br><span class="small">${esc(l.to.freq)}</span>` : ''}</td><td class="big"><b>${headingStr(l.mh)}</b></td><td>${headingStr(l.mc)}</td><td>${l.dist.toFixed(1)}</td><td>${fmtHM(l.eteH)}</td><td>${fmtHM(l.cumH)}</td><td>${esc(l.to.ata || '')}</td><td>${num(l.fuel, 1)}</td><td><b>${num(l.fuelRem, 1)}</b></td></tr>`).join('')}
    </tbody></table>`;
  return `<h1>BRIEFING PACK – ${esc(trip.name)}</h1>
    <p>${esc(trip.date)} · ${trip.flightRules} · ${esc(ac?.registration || '')} ${esc(ac?.type || '')} · ETD ${esc(trip.etdUtc || '____')}Z · พิมพ์เมื่อ ${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z</p>
    <h3>ICAO FPL</h3><pre class="mono">${esc(fplText)}</pre>
    ${navTbl}
    <p class="small">Total ${plan.totalDist.toFixed(1)} NM · ${fmtHM(plan.totalH)} · ${sun}</p>
    <h3>Fuel (${esc(trip.fuelUnit)})</h3><p>Taxi ${num(plan.fuel.taxi, 1)} · Trip ${num(plan.fuel.trip, 1)} · Contingency ${num(plan.fuel.contingency, 1)} · Alternate ${num(plan.fuel.alternate, 1)} · Final reserve ${num(plan.fuel.finalReserve, 1)} · Additional/Extra ${num(plan.fuel.additional + plan.fuel.extra, 1)} · <b>Required ${num(plan.fuel.required, 1)}</b> · On board ${num(plan.fuel.onBoard, 1)} · Margin ${num(plan.fuel.margin, 1)} · Endurance ${fmtHM(plan.fuel.enduranceH)}</p>
    ${wb}
    <h3>Weather / NOTAM (cached)</h3>${wx.join('') || '<p>—</p>'}
    <h3>Contacts &amp; coordination</h3>
    <p>${n.contacts.map((c) => `${esc(c.name)} ${esc(c.role || '')} ${esc(c.phone || '')} ${esc(c.freq || '')}`).join('<br>') || '—'}</p>
    <p>${n.coordination.map((c) => `[${c.status}] ${esc(c.type)}: ${esc(c.item)} ${esc(c.ref || '')}`).join('<br>')}</p>
    <p>${n.checklist.map((c) => `${c.done ? '☑' : '☐'} ${esc(c.text)}`).join('<br>')}</p>
    ${n.text ? `<h3>Notes</h3><p style="white-space:pre-wrap">${esc(n.text)}</p>` : ''}
    <p class="small">Waypoints: ${w.map((p, i) => `${i + 1}. ${esc(p.ident || p.name)} ${formatDMS(p.lat, 'lat')} ${formatDMS(p.lon, 'lon')}${p.freq ? ' ' + esc(p.freq) : ''}`).join(' · ')}</p>
    <p class="small">Planning aid only – verify with official AIP/NOTAM/MET and POH.</p>`;
}
