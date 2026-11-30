import { state, saveTrip } from '../app.ts';
import { uuid } from '../lib/db.ts';
import { findAirport, searchAirports, runwaysOf, frequenciesOf, loadNavaids, navaidFreq, findAlternates, declaredDistances, TYPE_NAME, type Airport } from '../lib/airports.ts';
import { magVar, fmtVar } from '../lib/magvar.ts';
import { sunTimes, fmtUtc } from '../lib/sun.ts';
import { getWx } from '../lib/weather.ts';
import { decodeMetar, CAT_COLOR } from '../lib/metar.ts';
import { formatDMS, gcDistance, gcInitialCourse, norm360, fmtHM } from '../lib/nav.ts';
import { headingStr } from '../lib/plan.ts';
import { esc, toast, $ } from '../ui.ts';

const qs = () => new URLSearchParams(location.hash.split('?')[1] || '');

export function render(view: HTMLElement) {
  const trip = state.trip;
  const dest = trip?.waypoints[trip.waypoints.length - 1];
  view.innerHTML = `
  <div class="card"><div class="row between"><h2>ข้อมูลสนามบิน</h2>
    <div class="row"><input id="aq" placeholder="ICAO / IATA / ชื่อ" data-upper /><input id="adate" type="date" value="${esc(trip?.date || new Date().toISOString().slice(0, 10))}" /><button class="btn primary" id="ago">แสดง</button></div></div>
    <div id="asug" class="suggest"></div></div>
  <div id="adetail"></div>
  <div class="card" id="finder"><h2>🔍 ค้นหาสนามบินสำรอง / สนามใกล้ที่สุด</h2>
    <div class="grid4">
      <label>จากจุด<select id="f_from"><option value="dest">ปลายทางของทริป ${dest ? '(' + esc(dest.ident || dest.name) + ')' : ''}</option><option value="cur">สนามบินที่แสดงอยู่</option></select></label>
      <label>รัศมี (NM)<input id="f_r" type="number" value="60" /></label>
      <label>Runway ยาวอย่างน้อย (ft)<input id="f_len" type="number" value="2500" /></label>
      <label>ประเภท<select id="f_types"><option value="LM">Large + Medium</option><option value="LMS" selected>รวม Small</option><option value="LMSW">รวม Seaplane</option></select></label>
      <label class="chk"><input type="checkbox" id="f_paved" checked /> Paved เท่านั้น</label>
      <label class="chk"><input type="checkbox" id="f_lit" /> มีไฟทางวิ่ง (ข้อมูลอาจไม่ครบ)</label>
      <label class="chk"><input type="checkbox" id="f_icao" /> ต้องมีรหัส ICAO</label>
      <span><button class="btn primary" id="f_go">ค้นหา</button></span>
    </div>
    <div id="f_res"></div>
    <p class="muted small">ข้อมูล OurAirports (ไม่ใช่ AIP ทางการ) · การเลือก alternate ต้องพิจารณา weather minima, เวลาเปิดทำการ, PPR, เชื้อเพลิง และ NOTAM (ICAO Annex 6 Part I 4.3.4 / Part II 2.2.3.5)</p>
  </div>`;
  let cur: Airport | null = null;
  const aq = $<HTMLInputElement>('#aq', view), sug = $('#asug', view);
  let sl: Airport[] = [];
  aq.addEventListener('input', async () => { sl = await searchAirports(aq.value, 8); sug.innerHTML = sl.map((a, i) => `<div class="sug" data-i="${i}"><b>${esc(a.icao || a.ident)}</b> ${esc(a.name)} <span class="muted">${esc(a.city)} ${esc(a.country)}</span></div>`).join(''); });
  sug.addEventListener('click', (e) => { const d = (e.target as HTMLElement).closest('.sug') as HTMLElement; if (d) { show(sl[+d.dataset.i!]); sug.innerHTML = ''; } });
  $('#ago', view).addEventListener('click', async () => { const a = (await findAirport(aq.value)) || sl[0]; if (a) { show(a); sug.innerHTML = ''; } else toast('ไม่พบสนามบิน', 'err'); });
  $('#adate', view).addEventListener('change', () => cur && show(cur));

  async function show(a: Airport) {
    cur = a; aq.value = a.icao || a.ident;
    const date = $<HTMLInputElement>('#adate', view).value;
    const [rws, fq, navs, wx] = await Promise.all([runwaysOf(a.ident), frequenciesOf(a.ident), loadNavaids(), getWx(a.icao || a.ident)]);
    const v = magVar(a, date ? new Date(date + 'T12:00:00Z') : new Date());
    const sun = sunTimes(date, a.lat, a.lon);
    const nearN = navs.list.map((n) => ({ n, d: gcDistance(a, n) })).filter((x) => x.d < 40).sort((x, y) => x.d - y.d).slice(0, 8);
    const d = wx.metar ? decodeMetar(wx.metar.raw) : null;
    $('#adetail', view).innerHTML = `<div class="split2">
      <div class="card"><div class="row between"><h2>${esc(a.icao || a.ident)} ${a.iata ? '/ ' + esc(a.iata) : ''} – ${esc(a.name)}</h2>${d ? `<span class="cat" style="background:${CAT_COLOR[d.category]}">${d.category}</span>` : ''}</div>
        <p>${esc(a.city)} · ${esc(a.country)} · ${TYPE_NAME[a.type] || a.type}<br><span class="mono">${formatDMS(a.lat, 'lat')} ${formatDMS(a.lon, 'lon')}</span> · Elev ${a.elev ?? '?'} ft · Var ${fmtVar(v)} (WMM)</p>
        <div class="row"><button class="btn" id="d_add">+ เพิ่มเข้าเส้นทาง</button><button class="btn" id="d_alt">ตั้งเป็น Alternate</button><a class="btn" href="#/wx">ดูอากาศ</a><a class="btn" target="_blank" rel="noopener" href="https://ourairports.com/airports/${encodeURIComponent(a.ident)}/">OurAirports ↗</a></div>
        ${wx.metar ? `<pre class="mono raw">${esc(wx.metar.raw)}</pre>` : '<p class="muted small">ยังไม่มี METAR ใน cache</p>'}
        <h3>☀️ ${esc(date)} (UTC)</h3>
        <table class="tbl compact"><tbody><tr><td>Civil dawn</td><td>${fmtUtc(sun.civilDawn)}</td><td>Sunrise</td><td>${fmtUtc(sun.sunrise)}</td></tr><tr><td>Sunset</td><td>${fmtUtc(sun.sunset)}</td><td>Civil dusk</td><td>${fmtUtc(sun.civilDusk)}</td></tr></tbody></table>
        <p class="muted small">เวลาท้องถิ่นเครื่องนี้: sunrise ${sun.sunrise?.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) ?? '—'} · sunset ${sun.sunset?.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) ?? '—'} · กลางคืน (ICAO) = หลัง civil dusk ถึงก่อน civil dawn</p>
      </div>
      <div class="card"><h3>Runways</h3>
        ${rws.length ? `<table class="tbl compact"><thead><tr><th>RWY</th><th>ยาว × กว้าง</th><th>พื้นผิว</th><th>ไฟ</th><th>QFU (M)</th><th>TORA/LDA*</th></tr></thead><tbody>
        ${rws.map((r) => (['le', 'he'] as const).filter((e) => r[e].ident).map((e) => { const dd = declaredDistances(r, e); return `<tr><td><b>${esc(r[e].ident)}</b></td><td>${r.length ?? '?'} × ${r.width ?? '?'} ft<br><small>${r.length ? Math.round(r.length * 0.3048) + ' m' : ''}</small></td><td>${esc(r.surface)} ${r.paved ? '' : '<small class="muted">(unpaved)</small>'}</td><td>${r.lighted ? '✓' : '–'}</td><td>${dd.hdgTrue != null ? headingStr(norm360(dd.hdgTrue - v)) : dd.identMag != null ? '~' + headingStr(dd.identMag) : '–'}</td><td>${dd.tora}/${dd.lda}</td></tr>`; }).join('')).join('')}
        </tbody></table><p class="muted small">*ประมาณจากความยาวและ displaced threshold – declared distances จริงดู AIP AD 2.13</p>` : '<p class="muted">ไม่มีข้อมูล runway</p>'}
        <h3>ความถี่ (Frequencies)</h3>
        ${fq.length ? `<table class="tbl compact"><tbody>${fq.map((f) => `<tr><td><b>${esc(f.type)}</b></td><td>${esc(f.desc)}</td><td class="mono">${f.mhz?.toFixed(3) ?? ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">ไม่มีข้อมูลความถี่</p>'}
        <h3>Navaids ใกล้เคียง (≤40 NM)</h3>
        ${nearN.length ? `<table class="tbl compact"><tbody>${nearN.map((x) => `<tr><td><b>${esc(x.n.ident)}</b></td><td>${esc(x.n.type)}</td><td class="mono">${esc(navaidFreq(x.n))}</td><td>${esc(x.n.name)}</td><td>${headingStr(norm360(gcInitialCourse(x.n, a) - v))}°M / ${x.d.toFixed(1)} NM</td></tr>`).join('')}</tbody></table><p class="muted small">radial (°M จากสถานี) โดยประมาณด้วย variation WMM</p>` : '<p class="muted">—</p>'}
        <p class="muted small">ข้อมูล: OurAirports (public domain) – ชุมชนดูแล ไม่ใช่ AIP/AIRAC ทางการ ตรวจกับ AIP ก่อนใช้งาน</p>
      </div></div>`;
    $('#d_add', view).addEventListener('click', () => {
      if (!trip) return toast('ยังไม่ได้เลือกทริป', 'err');
      trip.waypoints.push({ id: uuid(), name: a.name, ident: a.icao || a.ident, lat: a.lat, lon: a.lon, elevFt: a.elev, kind: 'airport' });
      saveTrip(); toast('เพิ่มแล้ว', 'ok');
    });
    $('#d_alt', view).addEventListener('click', () => setAlt(a));
  }
  function setAlt(a: Airport) {
    if (!trip) return toast('ยังไม่ได้เลือกทริป', 'err');
    trip.fuel.alternateIdent = a.icao || a.ident; trip.fuel.alternateLat = a.lat; trip.fuel.alternateLon = a.lon;
    const last = trip.waypoints[trip.waypoints.length - 1];
    if (last) trip.fuel.alternateNm = +gcDistance(last, a).toFixed(1);
    saveTrip(); toast(`Alternate = ${trip.fuel.alternateIdent}`, 'ok');
  }

  $('#f_go', view).addEventListener('click', async () => {
    const from = $<HTMLSelectElement>('#f_from', view).value === 'cur' && cur ? cur : dest;
    if (!from) return toast('เลือกสนามบิน หรือสร้างเส้นทางก่อน', 'err');
    const res = await findAlternates(from, { radiusNm: +$<HTMLInputElement>('#f_r', view).value || 60, minRunwayFt: +$<HTMLInputElement>('#f_len', view).value || 0, pavedOnly: $<HTMLInputElement>('#f_paved', view).checked, lightedOnly: $<HTMLInputElement>('#f_lit', view).checked, types: $<HTMLSelectElement>('#f_types', view).value, requireIcao: $<HTMLInputElement>('#f_icao', view).checked, exclude: [((from as any).ident || '')] });
    const tas = trip?.tas || 100, burn = trip?.burn || 0;
    const rows: string[] = [];
    for (const r of res) {
      const w = await getWx(r.a.icao || r.a.ident); const cat = w.metar ? decodeMetar(w.metar.raw).category : null;
      rows.push(`<tr><td><b>${esc(r.a.icao || r.a.ident)}</b> ${cat ? `<span class="cat" style="background:${CAT_COLOR[cat]}">${cat}</span>` : ''}<br><small>${esc(r.a.name)}</small></td><td>${r.dist.toFixed(1)}</td><td>${headingStr(r.brg)}°T</td><td>${r.longest ? `${r.longest.length} ft ${esc(r.longest.surface)}${r.longest.lighted ? ' 💡' : ''}` : '–'}</td><td>${fmtHM(r.dist / tas)}</td><td>${burn ? ((r.dist / tas) * burn).toFixed(1) : ''}</td>
        <td class="nowrap"><button class="btn xs primary" data-setalt="${esc(r.a.ident)}">Alternate</button><button class="btn xs" data-show="${esc(r.a.ident)}">ข้อมูล</button></td></tr>`);
    }
    $('#f_res', view).innerHTML = res.length ? `<div class="scroll"><table class="tbl compact"><thead><tr><th>สนามบิน</th><th>NM</th><th>BRG</th><th>Runway ยาวสุด</th><th>ETE @TAS</th><th>Fuel</th><th></th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<p class="muted">ไม่พบสนามบินตามเงื่อนไข – ลองขยายรัศมี/ลดความยาว runway</p>';
  });
  $('#f_res', view).addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLElement; if (!b) return;
    const a = await findAirport(b.dataset.setalt || b.dataset.show || ''); if (!a) return;
    if (b.dataset.setalt) setAlt(a); else { show(a); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  });

  const q = qs();
  if (q.get('id')) findAirport(q.get('id')!).then((a) => a && show(a));
  else if (dest?.kind === 'airport' && dest.ident) findAirport(dest.ident).then((a) => a && show(a));
  if (q.get('finder')) setTimeout(() => { $('#finder', view).scrollIntoView(); $('#f_go', view).click(); }, 300);
}
