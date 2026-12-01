import { state, saveSettings } from '../app.ts';
import { snapshot, applySnapshot, getLocal, setLocal } from '../lib/db.ts';
import { syncNow, onSyncState } from '../lib/sync.ts';
import { TILE_CACHE } from '../lib/tiles.ts';
import { esc, toast, download, pickFile, $ } from '../ui.ts';
import { datasetStatus, onDatasetChange } from '../lib/datasets.ts';
import { wxCacheSummary, ageLabel, DEFAULT_PROXY } from '../lib/weather.ts';
import { airspaceCacheInfo } from '../lib/airspace.ts';
import { elevCount } from '../lib/db.ts';
import { onAutoStatus, runAutoUpdate } from '../lib/autoupdate.ts';
import { saveTrip } from '../app.ts';
import { airacCycle } from '../lib/airac.ts';

export function render(view: HTMLElement) {
  view.innerHTML = `
  <div class="split2">
    <div class="card"><h2>การตั้งค่า</h2>
      <div class="grid2">
        <label>ธีม<select id="theme"><option value="dark">มืด (Cockpit)</option><option value="light">สว่าง</option></select></label>
        <label>Final reserve เริ่มต้น (นาที)<select id="defRes"><option>30</option><option>45</option></select></label>
        <label>Corridor ภูมิประเทศเริ่มต้น ± (NM)<input id="defCor" type="number" /></label>
        <label>ระยะปลอดภัยเหนือภูมิประเทศเริ่มต้น (ft)<input id="defMar" type="number" /></label>
      </div></div>
    <div class="card"><h2>สำรอง / กู้คืนข้อมูล</h2>
      <p class="muted">ไฟล์ JSON รวมทริป โปรไฟล์เครื่องบิน และสูตรทั้งหมด (ไม่รวม token) – การนำเข้าใช้หลักรวมข้อมูลล่าสุดต่อรายการ (last-write-wins)</p>
      <div class="row"><button class="btn primary" id="exp">⬇ ส่งออก (Export)</button><button class="btn" id="imp">⬆ นำเข้า (Import)</button></div>
      <h3>แคช</h3>
      <div class="row"><button class="btn" id="clrTiles">ล้าง tile แผนที่ออฟไลน์</button><button class="btn" id="upd">ตรวจสอบอัปเดตแอป</button></div>
      <p class="muted small" id="ver"></p>
    </div>
  </div>
  <div class="card"><h2>ซิงค์ระหว่างอุปกรณ์ (ฟรี) – GitHub Gist</h2>
    <p>เก็บข้อมูลเป็นไฟล์ JSON ใน <b>secret gist</b> ของบัญชี GitHub คุณเอง ไม่มีค่าใช้จ่าย · ทำงานออฟไลน์ได้ตามปกติ การแก้ไขจะถูกเข้าคิวและซิงค์อัตโนมัติเมื่อกลับมาออนไลน์ (หรือกด "ซิงค์เดี๋ยวนี้") · ความขัดแย้งตัดสินด้วยเวลาแก้ไขล่าสุดต่อรายการ (last-write-wins) – ตั้งเวลาเครื่องให้ถูกต้อง</p>
    <ol class="small">
      <li>ที่ GitHub → Settings → Developer settings → Personal access tokens → <b>Tokens (classic)</b> → Generate new token → เลือก scope <b>gist</b> เท่านั้น</li>
      <li>วาง token ด้านล่างในแต่ละอุปกรณ์ (token เก็บในเครื่องนี้เท่านั้น ไม่ถูกส่งออก/ซิงค์)</li>
      <li>อุปกรณ์แรกจะสร้าง gist ชื่อไฟล์ <span class="mono">aviation-planner-sync.json</span> อุปกรณ์อื่นจะค้นหา gist เดิมให้อัตโนมัติ</li>
    </ol>
    <div class="grid2">
      <label>GitHub token (scope: gist)<input id="tok" type="password" autocomplete="off" placeholder="ghp_…" /></label>
      <label>Gist ID (ไม่บังคับ – ว่างไว้เพื่อค้นหา/สร้างอัตโนมัติ)<input id="gid" autocomplete="off" /></label>
    </div>
    <div class="row"><button class="btn primary" id="saveSync">บันทึกและซิงค์</button><button class="btn" id="syncNow">⟳ ซิงค์เดี๋ยวนี้</button><button class="btn danger" id="offSync">ยกเลิกการซิงค์</button></div>
    <p id="syncStatus" class="small"></p>
    <p class="muted small">หมายเหตุความปลอดภัย: token ที่มีสิทธิ์ gist สามารถอ่าน/เขียน gist ทั้งหมดของบัญชี – ใช้บนอุปกรณ์ส่วนตัวเท่านั้น และเพิกถอนได้ที่ GitHub ทุกเมื่อ · ระบบรองรับการเพิ่มผู้ให้บริการอื่น (เช่น Supabase free tier) ในอนาคต</p>
  </div>
  <div class="card" id="dataStatus"><div class="row between"><h2>สถานะข้อมูล &amp; อัปเดตอัตโนมัติ</h2><button class="btn primary" id="updNow">⟳ อัปเดตข้อมูลทั้งหมดเดี๋ยวนี้</button></div>
    <p class="small">เมื่อออนไลน์ แอปจะอัปเดตเองอัตโนมัติ (ตอนเปิดแอป, ตอนกลับมาออนไลน์ และทุก 5 นาทีขณะเปิดอยู่): อากาศทุก 10 นาที (snapshot ฟรีจาก GitHub Actions ทุก ~10 นาที) · ภูมิประเทศของ leg ที่ยังไม่มี · airspace ทุก 6 ชม. (ถ้ามี key) · ตรวจชุดข้อมูลสนามบินวันละครั้ง (HEAD Last-Modified) · ตรวจเวอร์ชันแอปทุกชั่วโมง – ใช้เฉพาะบริการฟรีและเคารพ rate limit</p>
    <div class="grid4">
      <label>ดาวน์โหลดข้อมูลสนามบินใหม่เมื่อเก่ากว่า (วัน)<input id="dsAge" type="number" min="1" /></label>
      <label class="chk"><input type="checkbox" id="autoTer" /> เติมข้อมูลภูมิประเทศอัตโนมัติ</label>
    </div>
    <div id="dsTable" class="scroll"></div><div id="autoInfo" class="small"></div>
    <p class="warnbox small">AIRAC: ข้อมูล OurAirports เป็นข้อมูลชุมชน (public domain) ไม่ใช่ข้อมูล AIP/AIRAC ทางการ และไม่ผูกกับรอบ AIRAC 28 วัน – ความถี่ runway และ navaid อาจล้าสมัย ตรวจกับ AIP ฉบับปัจจุบัน (AIRAC cycle ปัจจุบัน: <b id="airac"></b>) ก่อนบินเสมอ</p>
  </div>
  <div class="card"><h2>แหล่งข้อมูลเสริม (ฟรี · ไม่บังคับ · key เก็บในเครื่องนี้เท่านั้น ไม่ส่งออก/ไม่ซิงค์)</h2>
    <h3>Weather proxy (Cloudflare Worker – ฟรี)</h3>
    <p class="small muted">aviationweather.gov (NOAA) ไม่อนุญาตให้เบราว์เซอร์เรียกข้ามโดเมน (CORS) แอปจึงใช้ Worker ของแอปบน Cloudflare Workers Free plan (<span class="mono">${DEFAULT_PROXY.replace('https://', '')}</span>) ดึง METAR/TAF/SIGMET/PIREP สดได้ทุกสนามบินทั่วโลก · ถ้า Worker ใช้ไม่ได้ จะใช้ snapshot สำรองจาก GitHub Actions (ทุก 30 นาที) และข้อมูลที่เก็บในเครื่อง · ช่องด้านล่างเว้นว่างไว้ได้ ใส่เฉพาะเมื่อมี proxy ของตัวเอง (จำเป็นสำหรับ FAA NOTAM)</p>
    <label>Proxy URL ของคุณเอง (ไม่บังคับ)<input id="pxy" placeholder="เว้นว่าง = ใช้ Worker ของแอป" autocomplete="off" /></label>
    <h3>openAIP (airspace overlay)</h3>
    <p class="small muted">สมัครฟรีที่ <a href="https://www.openaip.net" target="_blank" rel="noopener">openaip.net</a> → Profile → API clients → สร้าง API key · ข้อมูล CC BY-NC 4.0 (ใช้ส่วนตัว/ไม่ใช่เชิงพาณิชย์)</p>
    <label>openAIP API key<input id="oak" type="password" autocomplete="off" /></label>
    <h3>FAA NOTAM API</h3>
    <p class="small muted">สมัครฟรีที่ <a href="https://api.faa.gov" target="_blank" rel="noopener">api.faa.gov</a> (NOTAM API) – ต้องใช้ผ่าน proxy ด้านบน (FAA ไม่เปิด CORS) · ครอบคลุมหลักในสหรัฐฯ</p>
    <div class="grid2"><label>client_id<input id="fid" type="password" autocomplete="off" /></label><label>client_secret<input id="fsec" type="password" autocomplete="off" /></label></div>
    <div class="row"><button class="btn primary" id="saveKeys">บันทึก</button><button class="btn" id="testPxy">ทดสอบ proxy</button><button class="btn danger" id="clrKeys">ลบ key ทั้งหมด</button></div>
    <p class="small" id="keyMsg"></p>
  </div>
  <div class="card"><h2>อ้างอิงและแหล่งข้อมูล</h2>
    <ul class="small">
      <li>ICAO Annex 2 – Rules of the Air (4.6 VFR minimum heights, 5.1.2 IFR minimum levels, 3.3 flight plans)</li>
      <li>ICAO Annex 6 – Operation of Aircraft (Part I 4.3.6 / Part II 2.2.3.6 fuel requirements; mass & balance)</li>
      <li>ICAO Annex 11 / Doc 4444 PANS-ATM (flight plan format, ATS)</li>
      <li>ICAO Doc 8168 PANS-OPS (MSA / obstacle clearance), Doc 7488 Standard Atmosphere</li>
      <li>CAAT (กพท.) – AIP Thailand, ข้อกำหนดการบินในประเทศ · FAA/EASA ใช้เทียบเคียง</li>
      <li>ข้อมูลสนามบิน: <a href="https://ourairports.com/data/" target="_blank" rel="noopener">OurAirports</a> (Public Domain) · Magnetic variation: NOAA WMM2025 · ภูมิประเทศ: <a href="https://open-meteo.com/en/docs/elevation-api" target="_blank" rel="noopener">Open-Meteo Elevation API</a> (Copernicus DEM GLO-90, CC-BY 4.0)</li>
      <li>อากาศ: <a href="https://aviationweather.gov/data/api/" target="_blank" rel="noopener">NOAA aviationweather.gov Data API</a> (สาธารณะ ฟรี ≈100 req/นาที) · Winds aloft: Open-Meteo forecast (ฟรีสำหรับใช้ส่วนตัว/ไม่ใช่เชิงพาณิชย์ ≈10,000 calls/วัน) · Airspace: openAIP (CC BY-NC 4.0) · NOTAM: FAA NOTAM API (ไม่บังคับ)</li>
      <li>แผนที่: © OpenStreetMap contributors · Esri World Imagery · OpenTopoMap (CC-BY-SA)</li>
    </ul>
    <p class="warnbox">แอปนี้เป็นเครื่องมือช่วยวางแผนส่วนตัว ไม่ได้รับการรับรองสำหรับการเดินอากาศ ข้อมูลสนามบิน/ภูมิประเทศ/สนามแม่เหล็กอาจคลาดเคลื่อน ต้องตรวจสอบกับ AIP, NOTAM, ชาร์ตการบินฉบับปัจจุบัน และ POH/AFM เสมอ</p>
  </div>`;

  const s = state.settings;
  const theme = $<HTMLSelectElement>('#theme', view), defRes = $<HTMLSelectElement>('#defRes', view), defCor = $<HTMLInputElement>('#defCor', view), defMar = $<HTMLInputElement>('#defMar', view);
  theme.value = s.theme; defRes.value = String(s.defaultReserveMin); defCor.value = String(s.corridorNm); defMar.value = String(s.terrainMargin);
  const saveS = () => { s.theme = theme.value as any; s.defaultReserveMin = +defRes.value; s.corridorNm = +defCor.value || 5; s.terrainMargin = +defMar.value || 1000; saveSettings(); (window as any).__applyTheme?.(); };
  [theme, defRes, defCor, defMar].forEach((el) => el.addEventListener('change', saveS));

  $('#exp', view).addEventListener('click', async () => download(`aviation-planner-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await snapshot(), null, 1)));
  $('#imp', view).addEventListener('click', async () => {
    const txt = await pickFile(); if (!txt) return;
    try { const r = await applySnapshot(JSON.parse(txt)); await setLocal('syncDirty', true); toast(`นำเข้าแล้ว ${r.changed} รายการ`, 'ok'); window.dispatchEvent(new Event('trip-changed')); }
    catch (e: any) { toast('นำเข้าไม่สำเร็จ: ' + e.message, 'err', 6000); }
  });
  $('#clrTiles', view).addEventListener('click', async () => { if (confirm('ลบ tile แผนที่ออฟไลน์ทั้งหมด?')) { await caches.delete(TILE_CACHE); await setLocal('offlineAreas', []); toast('ล้างแล้ว', 'ok'); } });
  $('#upd', view).addEventListener('click', async () => {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) return toast('Service worker ยังไม่ทำงาน (โหมดพัฒนา?)', 'info');
    await reg.update(); toast(reg.waiting || reg.installing ? 'มีเวอร์ชันใหม่ – กด "อัปเดต" ที่แถบด้านบน' : 'ตรวจสอบแล้ว – เป็นเวอร์ชันล่าสุด', 'ok');
  });
  caches.keys().then((k) => { const v = k.find((x) => x.startsWith('ap-shell-')); $('#ver', view).textContent = v ? 'App cache: ' + v : 'App cache: (ยังไม่ติดตั้ง/โหมดพัฒนา)'; }).catch(() => {});

  getLocal<{ token?: string; gistId?: string }>('sync.gist', {}).then((c) => { $<HTMLInputElement>('#tok', view).value = c.token || ''; $<HTMLInputElement>('#gid', view).value = c.gistId || ''; });
  $('#saveSync', view).addEventListener('click', async () => {
    const token = $<HTMLInputElement>('#tok', view).value.trim(), gistId = $<HTMLInputElement>('#gid', view).value.trim();
    if (!token) return toast('ใส่ token ก่อน', 'err');
    await setLocal('sync.gist', { token, gistId: gistId || undefined });
    await setLocal('sync.provider', 'gist');
    await syncNow();
  });
  $('#syncNow', view).addEventListener('click', () => syncNow());
  $('#offSync', view).addEventListener('click', async () => {
    if (!confirm('ยกเลิกการซิงค์และลบ token ออกจากเครื่องนี้? (ข้อมูลในเครื่องยังอยู่)')) return;
    await setLocal('sync.gist', {}); await setLocal('sync.provider', ''); $<HTMLInputElement>('#tok', view).value = ''; $<HTMLInputElement>('#gid', view).value = ''; syncNow();
  });
  const unsub = onSyncState((st) => {
    const el = $('#syncStatus', view); if (!el) return;
    el.innerHTML = `สถานะ: <b>${esc(st.status)}</b> ${esc(st.message || '')} ${st.lastSync ? '· ล่าสุด ' + new Date(st.lastSync).toLocaleString('th-TH') : ''}`;
    el.className = 'small ' + (st.status === 'error' ? 'err' : '');
  });

  // ---- data status
  const ds = $<HTMLInputElement>('#dsAge', view), at = $<HTMLInputElement>('#autoTer', view);
  ds.value = String(s.datasetMaxAgeDays ?? 7); at.checked = s.autoTerrain !== false;
  ds.addEventListener('change', () => { s.datasetMaxAgeDays = Math.max(1, +ds.value || 7); saveSettings(); });
  at.addEventListener('change', () => { s.autoTerrain = at.checked; saveSettings(); });
  const ac = airacCycle();
  $('#airac', view).textContent = `${ac.id} (${ac.start.toISOString().slice(0, 10)} – ${ac.end.toISOString().slice(0, 10)})`;
  const fmtT = (t?: number | null) => (t ? new Date(t).toLocaleString('th-TH') : '—');
  async function drawStatus() {
    const [d, wx, as, el] = await Promise.all([datasetStatus(), wxCacheSummary(), airspaceCacheInfo(), elevCount()]);
    const host = $('#dsTable', view); if (!host) return;
    host.innerHTML = `<table class="tbl compact"><thead><tr><th>ชุดข้อมูล</th><th>แหล่ง</th><th>จำนวน</th><th>ที่มา</th><th>ข้อมูล ณ (Last-Modified)</th><th>ตรวจล่าสุด</th></tr></thead><tbody>
      ${d.map((x) => `<tr><td><b>${esc(x.name)}</b></td><td class="small"><a href="${esc(x.source)}" target="_blank" rel="noopener">OurAirports</a></td><td>${x.count.toLocaleString()}</td><td>${x.origin === 'updated' ? '<span class="badge ok">อัปเดตแล้ว</span>' : '<span class="badge">มากับแอป</span>'}</td><td class="small">${esc(x.sourceLastModified ? new Date(x.sourceLastModified).toLocaleDateString('th-TH') : x.generated?.slice(0, 10))}</td><td class="small">${fmtT(x.lastCheck)}${x.error ? ` <span class="err">${esc(x.error)}</span>` : ''}</td></tr>`).join('')}
      <tr><td><b>METAR/TAF</b></td><td class="small">aviationweather.gov</td><td>${wx.metars}/${wx.tafs}</td><td></td><td class="small">${wx.newest ? 'ล่าสุด ' + ageLabel(wx.newest) + ' ที่แล้ว' : '—'}</td><td></td></tr>
      <tr><td><b>Terrain</b></td><td class="small">Open-Meteo / Copernicus DEM</td><td>${el} legs</td><td></td><td></td><td></td></tr>
      <tr><td><b>Airspace</b></td><td class="small">openAIP</td><td>${as.cells} cells</td><td></td><td></td><td></td></tr></tbody></table>`;
  }
  drawStatus();
  const offDs = onDatasetChange(drawStatus);
  const offAuto = onAutoStatus((a) => {
    const el = $('#autoInfo', view); if (!el) return;
    el.innerHTML = `อัปเดตอัตโนมัติล่าสุด – อากาศ: ${fmtT(a.weather)} · ภูมิประเทศ: ${fmtT(a.terrain)} · airspace: ${fmtT(a.airspace)} · ชุดข้อมูล: ${fmtT(a.datasets)} · แอป: ${fmtT(a.app)}${a.message ? ' · ' + esc(a.message) : ''}${a.errors?.length ? `<br><span class="err">${a.errors.map(esc).join('<br>')}</span>` : ''}`;
    drawStatus();
  });
  $('#updNow', view).addEventListener('click', async () => {
    if (!navigator.onLine) return toast('ออฟไลน์อยู่', 'err');
    toast('กำลังอัปเดต…', 'info');
    await runAutoUpdate(() => state.trip, () => saveTrip(), { force: true });
    drawStatus(); toast('อัปเดตเสร็จ', 'ok');
  });

  // ---- optional keys (device-local only)
  Promise.all([getLocal<string>('wx.proxy', ''), getLocal<string>('openaip.key', ''), getLocal<any>('notam.faa', {})]).then(([p, k, f]) => {
    $<HTMLInputElement>('#pxy', view).value = p; $<HTMLInputElement>('#oak', view).value = k;
    $<HTMLInputElement>('#fid', view).value = f.clientId || ''; $<HTMLInputElement>('#fsec', view).value = f.clientSecret || '';
  });
  $('#saveKeys', view).addEventListener('click', async () => {
    const p = $<HTMLInputElement>('#pxy', view).value.trim().replace(/\/+$/, '');
    if (p && !/^https:\/\//.test(p)) return toast('Proxy ต้องเป็น https://', 'err');
    await setLocal('wx.proxy', p);
    await setLocal('openaip.key', $<HTMLInputElement>('#oak', view).value.trim());
    const clientId = $<HTMLInputElement>('#fid', view).value.trim(), clientSecret = $<HTMLInputElement>('#fsec', view).value.trim();
    await setLocal('notam.faa', clientId ? { clientId, clientSecret } : {});
    toast('บันทึกแล้ว (เก็บในเครื่องนี้เท่านั้น)', 'ok');
  });
  $('#testPxy', view).addEventListener('click', async () => {
    const p = $<HTMLInputElement>('#pxy', view).value.trim().replace(/\/+$/, '') || DEFAULT_PROXY; const m = $('#keyMsg', view);
    try { const r = await fetch(p + '/awc/api/data/metar?ids=KJFK&format=json'); const j = await r.json(); m.textContent = r.ok && Array.isArray(j) ? `✓ ใช้งานได้ (KJFK: ${j[0]?.rawOb || 'ไม่มีข้อมูล'})` : `✗ HTTP ${r.status}`; }
    catch (e: any) { m.textContent = '✗ ' + e.message; }
  });
  $('#clrKeys', view).addEventListener('click', async () => {
    if (!confirm('ลบ proxy URL, openAIP key และ FAA key ออกจากเครื่องนี้?')) return;
    await setLocal('wx.proxy', ''); await setLocal('openaip.key', ''); await setLocal('notam.faa', {});
    ['#pxy', '#oak', '#fid', '#fsec'].forEach((id) => ($<HTMLInputElement>(id, view).value = ''));
    toast('ลบแล้ว', 'ok');
  });
  return () => { unsub(); offDs(); offAuto(); };
}
