import { state } from '../app.ts';
import { getLocal, setLocal } from '../lib/db.ts';
import { noMetarAt, snapshotMeta, refreshStations, getWx, refreshSigmets, refreshPireps, refreshNotams, ageLabel, ageMin, NOTAM_LINKS, type SigmetItem } from '../lib/weather.ts';
import { decodeMetar, splitTaf, describeMetar, CAT_COLOR } from '../lib/metar.ts';
import { tripStations } from '../lib/autoupdate.ts';
import { pointInPolygon } from '../lib/wb.ts';
import { gcInterpolate } from '../lib/nav.ts';
import { esc, toast, $ } from '../ui.ts';

export function render(view: HTMLElement) {
  const trip = state.trip;
  view.innerHTML = `
  <div class="card"><div class="row between"><h2>อากาศ &amp; NOTAM</h2>
    <div class="row"><input id="wxExtra" placeholder="สถานีเพิ่ม เช่น VTBD VTSP" data-upper /><button class="btn primary" id="wxRefresh">⟳ อัปเดต</button></div></div>
    <p class="muted small" id="wxSrc"></p></div>
  <div id="wxList"></div>
  <div class="card"><h3>SIGMET ตามเส้นทาง</h3><div id="sigList" class="muted">—</div></div>
  <div class="card"><h3>PIREP (6 ชม.ล่าสุด ใกล้เส้นทาง)</h3><div id="pirepList" class="muted">—</div></div>
  <div class="card"><h3>NOTAM</h3><div id="notamBox"></div>
    <p class="small">แหล่ง NOTAM อย่างเป็นทางการ (ฟรี):</p><ul class="small">${NOTAM_LINKS.map((l) => `<li><a href="${l.url}" target="_blank" rel="noopener">${esc(l.name)}</a></li>`).join('')}</ul>
    <p class="warnbox small">ข้อจำกัด: ไม่มีแหล่ง NOTAM สากลที่ฟรีและไม่ต้องใช้ key – ระบบ FAA NOTAM API (ไม่บังคับ) ต้องสมัคร key ฟรีเองและผ่าน proxy ของคุณ ข้อมูลครอบคลุมหลักสหรัฐฯ (ต่างประเทศอาจไม่ครบ) · ต้องตรวจ NOTAM/AIP SUP ของรัฐนั้นจากแหล่งทางการเสมอก่อนบิน</p></div>`;

  const stations = async () => {
    const inp = view.querySelector<HTMLInputElement>('#wxExtra');
    const typed = inp?.value.trim().toUpperCase() || '';
    if (inp && typed !== (await getLocal<string>('wx.extra', ''))) await setLocal('wx.extra', typed);
    const extra = typed.split(/[\s,]+/).filter(Boolean);
    return [...new Set([...tripStations(trip), ...extra.map((s) => s.toUpperCase())])];
  };
  const extraReady = getLocal<string>('wx.extra', '').then((v) => { $<HTMLInputElement>('#wxExtra', view).value = v; });
  $('#wxExtra', view).addEventListener('change', (e) => setLocal('wx.extra', (e.target as HTMLInputElement).value.toUpperCase()));

  let lastLive = false;
  const hhmmZ = (t: number) => new Date(t).toISOString().slice(11, 16) + 'Z';
  const tafValid = (raw: string) => { const m = raw.match(/\b(\d{2})(\d{2})\/(\d{2})(\d{2})\b/); return m ? `ใช้ได้ ${m[1]}/${m[2]}00Z–${m[3]}/${m[4]}00Z` : ''; };
  async function draw() {
    const st = await stations();
    const meta = await snapshotMeta();
    const list = $('#wxList', view);
    if (!st.length) { list.innerHTML = '<div class="card muted">ยังไม่มีสนามบินในทริป – เพิ่มสนามบินในหน้าเส้นทาง หรือพิมพ์สถานีด้านบน</div>'; return; }
    const cards: string[] = [];
    for (const id of st) {
      const w = await getWx(id);
      const d = w.metar ? decodeMetar(w.metar.raw) : null;
      const old = w.metar && ageMin(w.metar.time) > 90;
      cards.push(`<div class="card wxcard"><div class="row between"><h3>${esc(id)} ${d ? `<span class="cat" style="background:${CAT_COLOR[d.category]}">${d.category}</span>` : ''}</h3>
        <span class="small ${old ? 'err' : 'muted'}">${w.metar ? `สังเกตการณ์ <b>${hhmmZ(w.metar.time)}</b> (อายุ ${ageLabel(w.metar.time)}${old ? ' ⚠ เก่า' : ''}) · ตรวจล่าสุด ${ageLabel(w.metar.fetchedAt)} ที่แล้ว · ${esc(w.metar.source.replace(/snapshot (\S+)/, (_, g) => 'snapshot ' + hhmmZ(Date.parse(g))))}` : (await noMetarAt(id)) || meta?.noData.includes(id) ? 'NOAA ไม่มี METAR ของสถานีนี้ (สถานีไม่ส่งรายงานเข้าระบบสากล หรือรหัสไม่ถูกต้อง)' : navigator.onLine ? 'ยังไม่มีข้อมูล – กด ⟳ อัปเดต' : 'ยังไม่มีข้อมูลใน cache (ออฟไลน์)'}</span></div>
        ${w.metar ? `<pre class="mono raw">${esc(w.metar.raw)}</pre><ul class="small">${describeMetar(d!).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${w.taf ? `<h4>TAF <span class="muted small">ออก ${hhmmZ(w.taf.time)} (${ageLabel(w.taf.time)} ที่แล้ว) · ${tafValid(w.taf.raw)}${ageMin(w.taf.time) > 420 ? ' <span class="err">⚠ อาจมี TAF ฉบับใหม่กว่า</span>' : ''}</span></h4><div class="taf">${splitTaf(w.taf.raw).map((g) => `<div class="tafline"><span class="cat" style="background:${CAT_COLOR[g.cat]}">${g.cat}</span> <span class="mono">${esc(g.text)}</span></div>`).join('')}</div>` : ''}
      </div>`);
    }
    const snapLine = meta && !lastLive ? `<p class="small muted">Snapshot อากาศล่าสุด: <b>${hhmmZ(Date.parse(meta.generated))}</b> (${ageLabel(Date.parse(meta.generated))} ที่แล้ว · สำรองจาก GitHub Actions ทุก ~30 นาที) · ${meta.stations.length} สถานี${meta.noData.length ? ` · ไม่มีรายงานจาก NOAA: ${meta.noData.map(esc).join(' ')}` : ''}</p>` : '';
    list.innerHTML = snapLine + cards.join('') + '<p class="muted small">Flight category ตามเกณฑ์ FAA/NWS (VFR ceiling >3000 ft & vis >5 SM · MVFR 1000–3000 ft / 3–5 SM · IFR 500–<1000 ft / 1–<3 SM · LIFR <500 ft / <1 SM) – ใช้เป็นตัวช่วยดูเท่านั้น เกณฑ์ VMC ตาม ICAO Annex 2 Table 3-1</p>';
  }
  function routeBox(): [number, number, number, number] | null {
    if (!trip || !trip.waypoints.length) return null;
    const la = trip.waypoints.map((w) => w.lat), lo = trip.waypoints.map((w) => w.lon);
    return [Math.min(...la) - 1, Math.min(...lo) - 1, Math.max(...la) + 1, Math.max(...lo) + 1];
  }
  async function drawSig() {
    const items = await refreshSigmets();
    const box = routeBox(); const el = $('#sigList', view);
    const pts = trip ? trip.waypoints.flatMap((w, i) => (i ? [0.25, 0.5, 0.75, 1].map((f) => gcInterpolate(trip.waypoints[i - 1], w, f)) : [w])) : [];
    const now = Date.now();
    const hit = (s: SigmetItem) => s.to > now && s.coords.length > 2 && pts.some((p) => pointInPolygon(p.lon, p.lat, s.coords.map((c) => ({ x: c.lon, y: c.lat }))));
    const near = (s: SigmetItem) => box && s.to > now && s.coords.some((c) => c.lat >= box[0] - 3 && c.lat <= box[2] + 3 && c.lon >= box[1] - 3 && c.lon <= box[3] + 3);
    const rel = items.filter((s) => hit(s) || near(s));
    el.innerHTML = rel.length ? rel.map((s) => `<div class="item ${hit(s) ? 'bad' : ''}"><div><b>${hit(s) ? '⚠ ตัดเส้นทาง · ' : ''}${esc(s.hazard)} ${esc(s.qualifier || '')}</b> ${esc(s.fir || '')} · ${s.base ?? 'SFC'}–${s.top ?? '?'} ft · ถึง ${new Date(s.to).toISOString().slice(11, 16)}Z<pre class="mono small">${esc(s.raw)}</pre></div></div>`).join('') : (items.length ? 'ไม่มี SIGMET ใกล้เส้นทาง' : 'ไม่มีข้อมูล (ออฟไลน์ หรือยังไม่ตั้ง proxy/snapshot)');
  }
  async function drawPirep() {
    const box = routeBox(); const el = $('#pirepList', view); if (!box) return;
    const items = await refreshPireps(box);
    el.innerHTML = items.length ? items.slice(0, 40).map((p) => `<div class="mono small">${esc(p.raw)}</div>`).join('') : 'ไม่มี PIREP ในพื้นที่ (พบบ่อยในสหรัฐฯ เท่านั้น)';
  }
  async function drawNotam(force = false) {
    const el = $('#notamBox', view);
    const cfg = await getLocal<{ clientId?: string }>('notam.faa', {});
    const proxy = await getLocal<string>('wx.proxy', '');
    if (!cfg.clientId || !proxy) { el.innerHTML = '<p class="muted small">ยังไม่ได้ตั้งค่า FAA NOTAM API (ไม่บังคับ) – ตั้งค่า key ของคุณและ proxy ได้ที่หน้าตั้งค่า</p>'; return; }
    const out: string[] = [];
    for (const id of await stations()) {
      try {
        const r = await refreshNotams(id, force);
        out.push(`<h4>${esc(id)} <span class="muted small">${r ? r.items.length + ' รายการ · ' + ageLabel(r.fetchedAt) + ' ที่แล้ว' : ''}</span></h4>` + (r?.items.map((n) => `<pre class="mono small notam">${esc(n.number || '')} ${esc(n.text || '')}\n${esc(n.start || '')} – ${esc(n.end || '')}</pre>`).join('') || '<p class="muted small">ไม่มี/ไม่พบ</p>'));
      } catch (e: any) { out.push(`<p class="err small">${esc(id)}: ${esc(e.message)}</p>`); }
    }
    el.innerHTML = out.join('');
  }
  async function refresh(force: boolean) {
    const src = $('#wxSrc', view);
    if (navigator.onLine) {
      src.textContent = 'กำลังอัปเดต…';
      const r = await refreshStations(await stations(), force, force ? 0 : 10);
      if (r.source) lastLive = r.source !== 'snapshot';
      src.innerHTML = r.errors.length && !r.metars
        ? `⚠ ดึงข้อมูลสดไม่ได้ (${esc(r.errors.join('; '))})${r.source === 'snapshot' ? ' – ใช้ snapshot สำรองจาก GitHub แทน' : ''}`
        : `แหล่ง: ${esc(r.source || 'cache')} · NOAA aviationweather.gov (ฟรี) · อัปเดตเองทุก ~10 นาทีขณะเปิดแอป (หยุดเมื่อซ่อนแท็บ)`;
    } else src.textContent = '○ ออฟไลน์ – แสดงข้อมูลที่เก็บไว้ล่าสุด (ดูอายุข้อมูลแต่ละรายการ)';
    await draw(); drawSig(); drawPirep(); drawNotam(force);
  }
  $('#wxRefresh', view).addEventListener('click', () => refresh(true).catch((e) => toast(e.message, 'err')));
  extraReady.then(() => { draw(); return refresh(false); }).catch((e) => { $('#wxSrc', view).textContent = '⚠ ' + (e?.message || e); console.warn('wx refresh', e); });
  // live refresh while this page is open and visible (paused when the tab is hidden; resumes on return)
  const tick = () => { if (document.visibilityState === 'visible' && navigator.onLine) refresh(false).catch(() => {}); };
  const timer = setInterval(tick, 10 * 60000);
  let hiddenAt = 0;
  const onVis = () => { if (document.visibilityState === 'hidden') hiddenAt = Date.now(); else if (hiddenAt && Date.now() - hiddenAt > 5 * 60000) tick(); };
  document.addEventListener('visibilitychange', onVis);
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVis); };
}
