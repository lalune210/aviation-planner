import L from 'leaflet';
import { state, saveTrip, currentAircraft } from '../app.ts';
import { uuid, getLocal, setLocal } from '../lib/db.ts';
import { searchAirports, findAirport, loadAirports, searchNavaids, loadNavaids, navaidFreq, type Airport, type Navaid } from '../lib/airports.ts';
import { loadAirspaces, AS_TYPE, AS_CLASS, asColor, openAipKey } from '../lib/airspace.ts';
import { refreshSigmets } from '../lib/weather.ts';
import { navState, type GpsFix } from '../lib/gps.ts';
import { computePlan, headingStr } from '../lib/plan.ts';
import { magVar } from '../lib/magvar.ts';
import { fmtHM, fmtClock, gcInitialCourse, norm360 } from '../lib/nav.ts';
import { radialDmePoint, radialDmeOf, radialLabel, fplBearingDistance, type RadialRef } from '../lib/radial.ts';
import { fmtVar } from '../lib/magvar.ts';
import { cacheGet, cacheSet } from '../lib/db.ts';
import { parseLatLonPair, formatDMS, gcDistance, gcInterpolate, type LatLon } from '../lib/nav.ts';
import { LAYERS, tileList, downloadTiles, deleteTiles, storageEstimate, MAX_TILES, type BBox } from '../lib/tiles.ts';
import type { Waypoint } from '../lib/plan.ts';
import { parseKml, kmlTextFromBytes, importRows, matchRows, routeToKml, type KmlDoc, type ImportRow } from '../lib/kml.ts';
import { esc, toast, $ } from '../ui.ts';

export const needsTrip = true;
interface OfflineArea { id: string; name: string; layer: string; bbox: BBox; zMin: number; zMax: number; tiles: number; at: number }

export function render(view: HTMLElement) {
  const trip = state.trip!;
  view.innerHTML = `
  <div class="split">
    <div class="mapwrap card"><div id="map"></div></div>
    <div class="side">
      <div class="card">
        <h3>เพิ่มจุดเส้นทาง (Waypoint)</h3>
        <label>รหัสสนามบิน ICAO/IATA, VOR/NDB หรือชื่อ</label>
        <div class="row"><input id="apQ" placeholder="เช่น VTBS, VTCC, Chiang Mai, BKK (VOR)" autocomplete="off" data-upper /><button class="btn primary" id="apAdd">เพิ่ม</button></div>
        <div id="apSug" class="suggest"></div>
        <label>พิกัด Lat/Long (ทศนิยม หรือ DMS)</label>
        <div class="row"><input id="llQ" placeholder="13.6811, 100.747 หรือ 13°40'52&quot;N 100°44'49&quot;E" /></div>
        <div class="row"><input id="llName" placeholder="ชื่อจุด (เช่น VRP-1)" /><button class="btn primary" id="llAdd">เพิ่ม</button></div>
        <label class="chk"><input type="checkbox" id="clickAdd" /> คลิกบนแผนที่เพื่อเพิ่มจุด</label>
        <label class="chk"><input type="checkbox" id="showAp" /> แสดงสนามบิน + VOR/NDB ในมุมมอง (ซูม ≥ 7)</label>
        <label class="chk"><input type="checkbox" id="showAs" /> แสดง Airspace (openAIP – ต้องใส่ key ในตั้งค่า, เก็บไว้ใช้ออฟไลน์)</label>
        <label class="chk"><input type="checkbox" id="showSig" /> แสดง SIGMET (aviationweather.gov)</label>
      </div>
      <div class="card" id="rdCard">
        <h3>📐 จุดจาก Radial / DME</h3>
        <p class="muted small">อ้างอิง: navaid (เช่น BKK), สนามบิน ICAO (VTBS), จุดในเส้นทาง (#2) หรือพิกัด · Radial = ทิศ "จาก" จุดอ้างอิง (magnetic ใช้ค่า variation ของสถานี/WMM)</p>
        <div class="grid2">
          <label>จุดอ้างอิง (Ref)<input id="rdRef" placeholder="BKK / VTBS / #2 / 13.7,100.6" data-upper autocomplete="off" /></label>
          <label>Radial (°)<input id="rdRad" type="number" inputmode="decimal" min="0" max="360" placeholder="045" /></label>
          <label>DME (NM)<input id="rdDme" type="number" inputmode="decimal" min="0" step="0.1" placeholder="25" /></label>
          <label class="chk"><input type="checkbox" id="rdTrue" /> Radial เป็น True (°T)</label>
        </div>
        <div id="rdInfo" class="small muted"></div>
        <div class="row"><button class="btn primary" id="rdAdd" disabled>+ เพิ่มจุดเข้าเส้นทาง</button><button class="btn" id="rdClr">ล้าง preview</button></div>
        <label>แสดง Radial/DME ของทุกจุดเทียบกับ<input id="rdShow" placeholder="เช่น BKK (ว่าง = ไม่แสดง)" data-upper autocomplete="off" /></label>
      </div>
      <div class="card" id="kmlCard">
        <h3>📂 นำเข้า / ส่งออก KML · KMZ</h3>
        <p class="muted small">อ่านไฟล์ในเครื่อง (ใช้ออฟไลน์ได้) จาก Google Earth / My Maps · ชื่อจุดที่ตรงกับรหัส ICAO (เช่น "VTBS" หรือ "VTBS - Suvarnabhumi") จะใช้สนามบินจากฐานข้อมูล</p>
        <input type="file" id="kmlFile" accept=".kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz" />
        <div id="kmlOpts" class="row wrap" style="display:none">
          <label class="chk"><input type="checkbox" id="kmlLines" /> รวมจุดยอดของเส้น (LineString/Track)</label>
          <label class="chk"><input type="checkbox" id="kmlNav" checked /> จับคู่ชื่อกับ VOR/NDB (เช่น BKK)</label>
        </div>
        <div id="kmlPrev"></div>
        <div id="kmlAct" class="row wrap" style="display:none">
          <button class="btn" id="kmlRev">⇅ กลับลำดับ</button><button class="btn" id="kmlAll">เลือกทั้งหมด</button><button class="btn" id="kmlNone">ไม่เลือก</button>
          <button class="btn primary" id="kmlAppend">+ ต่อท้ายเส้นทาง</button><button class="btn primary" id="kmlReplace">แทนที่เส้นทาง</button>
          <button class="btn" id="kmlOverlay">🗺 แสดงเป็นเลเยอร์บนแผนที่เท่านั้น</button>
        </div>
        <div class="row wrap"><button class="btn" id="kmlExport">⬇ ส่งออกเส้นทางเป็น KML</button><button class="btn danger" id="kmlOvClr" style="display:none">ล้างเลเยอร์ KML</button></div>
        <div id="kmlOvList" class="small muted"></div>
      </div>
      <div class="card" id="measCard">
        <div class="row between"><h3>📏 วัดระยะ / ทิศทาง</h3><div class="row"><button class="btn" id="measBtn">เริ่มวัด</button><button class="btn" id="measUndo">↶</button><button class="btn danger" id="measClr">ล้าง</button></div></div>
        <div id="measInfo" class="small muted">กด "เริ่มวัด" แล้วคลิกบนแผนที่ทีละจุด (ใช้ได้ออฟไลน์) · ระยะ great-circle, ทิศ True และ Magnetic (WMM)</div>
      </div>
      <div class="card" id="gpsCard">
        <div class="row between"><h3>📡 GPS สด (ใช้ได้ออฟไลน์)</h3><div class="row"><label class="chk"><input type="checkbox" id="gpsFollow" checked /> ตามตำแหน่ง</label><button class="btn primary" id="gpsBtn">เริ่ม GPS</button></div></div>
        <div id="gpsInfo" class="muted small">กด "เริ่ม GPS" – ใช้ Geolocation ของอุปกรณ์ แสดงตำแหน่ง เส้นทางที่บินจริง ระยะออกนอกเส้นทาง (XTK) และ ETA ใหม่ · ใช้ประกอบการเดินอากาศเท่านั้น</div>
      </div>
      <div class="card">
        <div class="row between"><h3>เส้นทาง</h3><button class="btn" id="reverse">⇅ กลับทิศ</button></div>
        <div id="wpList"></div>
        <label>สนามบินสำรอง (Alternate)</label>
        <div class="row"><input id="altQ" placeholder="ICAO" data-upper value="${esc(trip.fuel.alternateIdent || '')}" /><button class="btn" id="altSet">ตั้งค่า</button></div>
        <div id="altInfo" class="muted"></div>
        <a class="btn" href="#/airport?finder=1">🔍 ค้นหาสนามบินสำรองที่เหมาะสม (ความยาว/พื้นผิว runway)</a>
      </div>
      <div class="card">
        <h3>แผนที่ออฟไลน์</h3>
        <p class="muted small">ดาวน์โหลด tile ของพื้นที่ใช้งานเก็บไว้ในเครื่อง (Cache Storage) เพื่อใช้เมื่อไม่มีอินเทอร์เน็ต</p>
        <div class="grid2">
          <label>ชั้นแผนที่<select id="olLayer">${LAYERS.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label>
          <label>พื้นที่<select id="olArea"><option value="route">ตามเส้นทาง + ระยะขอบ</option><option value="view">มุมมองปัจจุบัน</option></select></label>
          <label>ซูมต่ำสุด<input id="olZmin" type="number" min="1" max="18" value="6" /></label>
          <label>ซูมสูงสุด<input id="olZmax" type="number" min="1" max="18" value="11" /></label>
          <label>ระยะขอบ (NM)<input id="olPad" type="number" min="0" max="100" value="15" /></label>
          <label>ชื่อพื้นที่<input id="olName" placeholder="เช่น CNX area" /></label>
        </div>
        <div id="olEst" class="muted small"></div>
        <div class="row"><button class="btn primary" id="olGo">⬇ ดาวน์โหลด</button><button class="btn" id="olStop" disabled>หยุด</button></div>
        <progress id="olProg" max="1" value="0" style="width:100%;display:none"></progress>
        <div id="olAreas"></div>
        <p class="muted small">เคารพนโยบายผู้ให้บริการ tile: OpenStreetMap ไม่อนุญาตการดาวน์โหลดจำนวนมาก (bulk/offline prefetch) จึงปิดไว้สำหรับชั้น OSM; ชั้นอื่นจำกัด ${MAX_TILES} tile/ครั้ง ใช้เพื่อการวางแผนส่วนตัวเท่านั้น</p>
      </div>
    </div>
  </div>`;

  // ---------- map ----------
  let gone = false; // set by cleanup: async work must not touch the removed map
  const map = L.map($('#map', view), { zoomControl: true, worldCopyJump: true }).setView([13.7, 100.75], 6);
  const base: Record<string, L.TileLayer> = {};
  for (const l of LAYERS) base[l.name] = L.tileLayer(l.url, { maxZoom: l.maxZoom, attribution: l.attribution, subdomains: l.subdomains || 'abc', crossOrigin: true } as any);
  let currentLayer = LAYERS[0].name;
  getLocal('map.layer', LAYERS[0].name).then((n: string) => { currentLayer = base[n] ? n : LAYERS[0].name; base[currentLayer].addTo(map); });
  L.control.layers(base, {}, { position: 'topright' }).addTo(map);
  L.control.scale({ imperial: true, metric: true }).addTo(map);
  map.on('baselayerchange', (e: any) => { currentLayer = e.name; setLocal('map.layer', e.name); });
  const routeLayer = L.layerGroup().addTo(map);
  const apLayer = L.layerGroup().addTo(map);

  const wpIcon = (i: number, kind: string) => L.divIcon({ className: 'wp-icon ' + kind, html: `<span>${i + 1}</span>`, iconSize: [24, 24], iconAnchor: [12, 12] });

  function drawRoute(fit = false) {
    routeLayer.clearLayers();
    const wps = trip.waypoints;
    // great-circle polyline (densified)
    const line: L.LatLngExpression[] = [];
    for (let i = 1; i < wps.length; i++) for (let k = 0; k <= 20; k++) { const p = gcInterpolate(wps[i - 1], wps[i], k / 20); line.push([p.lat, p.lon]); }
    if (line.length) L.polyline(line, { color: '#ff00cc', weight: 4, opacity: 0.85 }).addTo(routeLayer);
    wps.forEach((w, i) => {
      const m = L.marker([w.lat, w.lon], { icon: wpIcon(i, w.kind), draggable: true, title: w.ident || w.name }).addTo(routeLayer);
      m.bindTooltip(`${i + 1}. ${esc(w.ident || w.name)}`, { permanent: false });
      m.on('dragend', () => { const ll = m.getLatLng(); w.lat = +ll.lat.toFixed(6); w.lon = +ll.lng.toFixed(6); w.kind = 'user'; w.terrainFt = null; w.terrainKey = null; if (wps[i + 1]) { wps[i + 1].terrainFt = null; wps[i + 1].terrainKey = null; } changed(); });
    });
    if (trip.fuel.alternateLat != null && wps.length) {
      const last = wps[wps.length - 1];
      L.polyline([[last.lat, last.lon], [trip.fuel.alternateLat!, trip.fuel.alternateLon!]], { color: '#ffaa00', dashArray: '6 6', weight: 3 }).addTo(routeLayer);
      L.circleMarker([trip.fuel.alternateLat!, trip.fuel.alternateLon!], { radius: 7, color: '#ffaa00' }).bindTooltip('ALTN ' + esc(trip.fuel.alternateIdent)).addTo(routeLayer);
    }
    try {
      const ac = currentAircraft();
      const plan = computePlan(trip, (p) => magVar(p), ac?.climb || null);
      for (const l of plan.legs) for (const [k, v] of [['TOC', l.toc], ['TOD', l.tod]] as const) if (v)
        L.circleMarker([v.pos.lat, v.pos.lon], { radius: 5, color: k === 'TOC' ? '#00ff88' : '#ffcc00', weight: 2 }).bindTooltip(`${k} ${Math.round(v.alt)} ft · ${v.dist.toFixed(1)} NM จาก ${esc(l.from.ident || l.from.name)}`).addTo(routeLayer);
    } catch { /* ignore */ }
    if (fit && wps.length) map.fitBounds(L.latLngBounds(wps.map((w) => [w.lat, w.lon] as [number, number])).pad(0.2), { maxZoom: 10 });
  }

  function drawList() {
    const wps = trip.waypoints;
    const el = $('#wpList', view);
    if (!wps.length) { el.innerHTML = `<p class="muted">ยังไม่มีจุด – เพิ่มสนามบินต้นทางก่อน</p>`; return; }
    let total = 0;
    const R = showRef;
    el.innerHTML = `<table class="tbl compact"><thead><tr><th>#</th><th>จุด</th><th>พิกัด</th>${R ? `<th title="Radial (°M) / DME จาก ${esc(R.ident)}">${esc(R.ident)} R/DME</th>` : ''}<th>NM</th><th></th></tr></thead><tbody>` + wps.map((w, i) => {
      const d = i ? gcDistance(wps[i - 1], w) : 0; total += d;
      const rd = R ? radialDmeOf(R, w, R.varE) : null;
      return `<tr><td>${i + 1}</td>
        <td><input class="wpname" data-i="${i}" value="${esc(w.ident || w.name)}" title="${esc(w.name)}" /><div class="muted small">${esc(w.ident ? w.name : '')}${w.elevFt != null ? ' · ' + w.elevFt + ' ft' : ''}</div></td>
        <td class="small mono">${formatDMS(w.lat, 'lat')}<br>${formatDMS(w.lon, 'lon')}${w.kind === 'navaid' && w.freq ? `<br><span class="muted">${esc(w.freq)}</span>` : ''}</td>
        ${rd ? `<td class="mono small nowrap">${rd.dme < 0.05 ? '—' : `R${String((Math.round(rd.radial) % 360) || 360).padStart(3, "0")} / ${rd.dme.toFixed(1)}`}</td>` : ''}
        <td>${i ? d.toFixed(1) : ''}</td>
        <td class="nowrap"><button class="btn xs" data-up="${i}" title="ขึ้น">↑</button><button class="btn xs" data-down="${i}" title="ลง">↓</button><button class="btn xs danger" data-rm="${i}" title="ลบ">✕</button></td></tr>`;
    }).join('') + `</tbody><tfoot><tr><td></td><td colspan="${R ? 3 : 2}"><b>รวม</b></td><td><b>${total.toFixed(1)}</b></td><td></td></tr></tfoot></table>`;
    const altInfo = $('#altInfo', view);
    if (trip.fuel.alternateLat != null && wps.length) altInfo.textContent = `ระยะจากปลายทางถึง ${trip.fuel.alternateIdent}: ${(trip.fuel.alternateNm || 0).toFixed(1)} NM`;
    else altInfo.textContent = '';
  }

  function updateAlternate() {
    const wps = trip.waypoints;
    if (trip.fuel.alternateLat != null && wps.length) trip.fuel.alternateNm = +gcDistance(wps[wps.length - 1], { lat: trip.fuel.alternateLat!, lon: trip.fuel.alternateLon! }).toFixed(1);
  }
  function changed(fit = false) { updateAlternate(); drawRoute(fit); drawList(); estimate(); saveTrip(); }

  function addWaypoint(w: Omit<Waypoint, 'id'>) {
    const ac = currentAircraft();
    const prev = trip.waypoints[trip.waypoints.length - 1];
    trip.waypoints.push({ id: uuid(), alt: prev?.alt ?? null, wd: prev?.wd ?? null, ws: prev?.ws ?? null, tas: null, ...w });
    if (ac && !trip.tas && ac.tas) trip.tas = ac.tas;
    changed(trip.waypoints.length <= 2);
    toast(`เพิ่ม ${w.ident || w.name}`, 'ok', 1500);
  }
  const fromAirport = (a: Airport): Omit<Waypoint, 'id'> => ({ name: a.name, ident: a.icao || a.ident, lat: a.lat, lon: a.lon, elevFt: a.elev, kind: 'airport' });

  // ---------- airport search ----------
  const apQ = $<HTMLInputElement>('#apQ', view), sug = $('#apSug', view);
  type Sug = { kind: 'apt'; a: Airport } | { kind: 'nav'; n: Navaid };
  let sugList: Sug[] = [];
  const fromNavaid = (n: Navaid): Omit<Waypoint, 'id'> => ({ name: `${n.name} ${n.type}`, ident: n.ident, lat: n.lat, lon: n.lon, elevFt: n.elev, kind: 'navaid', freq: navaidFreq(n) });
  apQ.addEventListener('input', async () => {
    const near = trip.waypoints[trip.waypoints.length - 1] || { lat: map.getCenter().lat, lon: map.getCenter().lng };
    const [aps, navs] = await Promise.all([searchAirports(apQ.value, 7), searchNavaids(apQ.value, 5, near)]);
    sugList = [...aps.map((a) => ({ kind: 'apt' as const, a })), ...navs.map((n) => ({ kind: 'nav' as const, n }))];
    sug.innerHTML = sugList.map((x, i) => x.kind === 'apt'
      ? `<div class="sug" data-i="${i}">✈ <b>${esc(x.a.icao || x.a.ident)}</b>${x.a.iata ? ' / ' + esc(x.a.iata) : ''} – ${esc(x.a.name)} <span class="muted">${esc(x.a.city)} ${esc(x.a.country)}</span></div>`
      : `<div class="sug" data-i="${i}">📡 <b>${esc(x.n.ident)}</b> ${esc(x.n.type)} ${esc(navaidFreq(x.n))} – ${esc(x.n.name)} <span class="muted">${esc(x.n.country)}</span></div>`).join('');
  });
  const addSug = (x: Sug) => addWaypoint(x.kind === 'apt' ? fromAirport(x.a) : fromNavaid(x.n));
  sug.addEventListener('click', (e) => {
    const d = (e.target as HTMLElement).closest('.sug') as HTMLElement; if (!d) return;
    addSug(sugList[+d.dataset.i!]); apQ.value = ''; sug.innerHTML = '';
  });
  const addByCode = async () => {
    const a = await findAirport(apQ.value);
    if (a) addWaypoint(fromAirport(a)); else if (sugList[0]) addSug(sugList[0]); else return toast('ไม่พบสนามบิน/navaid', 'err');
    apQ.value = ''; sug.innerHTML = '';
  };
  $('#apAdd', view).addEventListener('click', addByCode);
  apQ.addEventListener('keydown', (e) => { if (e.key === 'Enter') addByCode(); });

  // ---------- lat/lon ----------
  const addLL = () => {
    const p = parseLatLonPair($<HTMLInputElement>('#llQ', view).value);
    if (!p) return toast('รูปแบบพิกัดไม่ถูกต้อง (เช่น 13.68, 100.75 หรือ 13 40 52N 100 44 49E)', 'err', 5000);
    const name = $<HTMLInputElement>('#llName', view).value.trim() || `WP${trip.waypoints.length + 1}`;
    addWaypoint({ name, ident: name, lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), kind: 'user' });
    $<HTMLInputElement>('#llQ', view).value = ''; $<HTMLInputElement>('#llName', view).value = '';
    map.panTo([p.lat, p.lon]);
  };
  $('#llAdd', view).addEventListener('click', addLL);

  map.on('click', (e: L.LeafletMouseEvent) => {
    if (measuring) { meas.push({ lat: e.latlng.lat, lon: L.Util.wrapNum(e.latlng.lng, [-180, 180], true) as number }); drawMeasure(); return; }
    if (!$<HTMLInputElement>('#clickAdd', view).checked) return;
    const n = `WP${trip.waypoints.length + 1}`;
    addWaypoint({ name: n, ident: n, lat: +e.latlng.lat.toFixed(6), lon: +L.Util.wrapNum(e.latlng.lng, [-180, 180], true).toFixed(6), kind: 'user' });
  });

  // ---------- airports in view ----------
  async function drawAirports() {
    if (gone) return;
    apLayer.clearLayers();
    if (!$<HTMLInputElement>('#showAp', view).checked || map.getZoom() < 7) return;
    const { list } = await loadAirports();
    if (gone) return;
    const b = map.getBounds();
    const types = map.getZoom() >= 9 ? 'LMSWH' : 'LM';
    let n = 0;
    for (const a of list) {
      if (!types.includes(a.type) || !b.contains([a.lat, a.lon])) continue;
      if (++n > 400) break;
      const m = L.circleMarker([a.lat, a.lon], { radius: a.type === 'L' ? 6 : a.type === 'M' ? 5 : 3, color: '#0af', weight: 1, fillOpacity: 0.7 }).addTo(apLayer);
      m.bindPopup(`<b>${esc(a.icao || a.ident)}</b> ${esc(a.name)}<br>${a.elev ?? '?'} ft · ${esc(a.city)}<br><button class="btn xs primary" data-addap="${esc(a.ident)}">+ เพิ่มเข้าเส้นทาง</button> <a class="btn xs" href="#/airport?id=${esc(a.ident)}">ข้อมูล</a>`);
    }
    if (map.getZoom() >= 8) {
      const { list: navs } = await loadNavaids();
      if (gone) return;
      for (const nv of navs) {
        if (!b.contains([nv.lat, nv.lon])) continue;
        const m = L.circleMarker([nv.lat, nv.lon], { radius: 5, color: /NDB/.test(nv.type) ? '#c9a000' : '#00c8a0', weight: 2, fillOpacity: 0.2 }).addTo(apLayer);
        m.bindPopup(`<b>${esc(nv.ident)}</b> ${esc(nv.type)} ${esc(navaidFreq(nv))}<br>${esc(nv.name)}<br><button class="btn xs primary" data-addnav="${esc(nv.ident)}|${nv.lat}|${nv.lon}">+ เพิ่มเข้าเส้นทาง</button>`);
      }
    }
  }
  map.on('moveend', drawAirports);
  $('#showAp', view).addEventListener('change', drawAirports);
  map.on('popupopen', (e: any) => {
    const btn = e.popup.getElement()?.querySelector('[data-addap]');
    btn?.addEventListener('click', async () => { const a = await findAirport(btn.dataset.addap); if (a) addWaypoint(fromAirport(a)); map.closePopup(); });
    const nb = e.popup.getElement()?.querySelector('[data-addnav]');
    nb?.addEventListener('click', async () => {
      const [id, la, lo] = nb.dataset.addnav.split('|');
      const n = (await loadNavaids()).list.find((x) => x.ident === id && Math.abs(x.lat - +la) < 1e-4 && Math.abs(x.lon - +lo) < 1e-4);
      if (n) addWaypoint(fromNavaid(n)); map.closePopup();
    });
  });

  // ---------- radial / DME ----------
  let showRef: RadialRef | null = null;
  const rdLayer = L.layerGroup().addTo(map);
  async function resolveRef(q: string): Promise<RadialRef | null> {
    q = q.trim().toUpperCase(); if (!q) return null;
    const wps = trip.waypoints;
    const wmm = (p: LatLon) => magVar(p, trip.date ? new Date(trip.date + 'T12:00:00Z') : new Date());
    const m = q.match(/^#(\d+)$/);
    if (m) { const w = wps[+m[1] - 1]; return w ? { lat: w.lat, lon: w.lon, ident: w.ident || w.name, kind: 'waypoint', varE: wmm(w), varSource: 'wmm' } : null; }
    const ll = parseLatLonPair(q);
    if (ll && /\d/.test(q) && /[\s,]/.test(q)) return { ...ll, ident: `${ll.lat.toFixed(3)},${ll.lon.toFixed(3)}`, kind: 'latlon', varE: wmm(ll), varSource: 'wmm' };
    const near = wps[0] || { lat: map.getCenter().lat, lon: map.getCenter().lng };
    const navs = (await loadNavaids()).list.filter((n) => n.ident === q).sort((a, b) => gcDistance(a, near) - gcDistance(b, near));
    // prefer the VOR/VORTAC/VOR-DME over a co-located NDB/TACAN with the same ident
    const nv = navs.find((n) => /VOR/.test(n.type) && gcDistance(n, navs[0]) < 30) || navs[0];
    const ap = await findAirport(q);
    const wp = wps.find((w) => (w.ident || w.name).toUpperCase() === q);
    const asNav = (n: Navaid): RadialRef => ({ lat: n.lat, lon: n.lon, ident: n.ident, kind: 'navaid', varE: n.magvar ?? wmm(n), varSource: n.magvar != null ? 'station' : 'wmm' });
    const asAp = (a: Airport): RadialRef => ({ lat: a.lat, lon: a.lon, ident: a.icao || a.ident, kind: 'airport', varE: wmm(a), varSource: 'wmm' });
    if (q.length <= 3 && nv) return asNav(nv);
    if (ap) return asAp(ap);
    if (nv) return asNav(nv);
    if (wp) return { lat: wp.lat, lon: wp.lon, ident: wp.ident || wp.name, kind: 'waypoint', varE: wmm(wp), varSource: 'wmm' };
    return null;
  }
  let rdPoint: { p: LatLon; ref: RadialRef; radial: number; dme: number; isTrue: boolean } | null = null;
  async function rdPreview() {
    if (gone) return;
    rdLayer.clearLayers(); rdPoint = null;
    const info = $('#rdInfo', view), add = $<HTMLButtonElement>('#rdAdd', view);
    add.disabled = true;
    const q = $<HTMLInputElement>('#rdRef', view).value, rv = $<HTMLInputElement>('#rdRad', view).value, dv = $<HTMLInputElement>('#rdDme', view).value;
    if (!q.trim()) { info.textContent = ''; return; }
    const ref = await resolveRef(q);
    if (gone) return;
    if (!ref) { info.innerHTML = '<span class="err">ไม่พบจุดอ้างอิง</span>'; return; }
    const isTrue = $<HTMLInputElement>('#rdTrue', view).checked;
    const refTxt = `Ref <b>${esc(ref.ident)}</b> (${ref.kind}) ${formatDMS(ref.lat, 'lat')} ${formatDMS(ref.lon, 'lon')} · Var ${fmtVar(ref.varE)} (${ref.varSource === 'station' ? 'ของสถานี' : 'WMM'})`;
    L.circleMarker([ref.lat, ref.lon], { radius: 6, color: '#00e5ff', weight: 2 }).bindTooltip(ref.ident).addTo(rdLayer);
    if (rv === '' || dv === '' || !isFinite(+rv) || !isFinite(+dv) || +dv < 0) { info.innerHTML = refTxt; return; }
    const radial = norm360(+rv), dme = +dv;
    const p = radialDmePoint(ref, radial, dme, ref.varE, isTrue);
    rdPoint = { p, ref, radial, dme, isTrue };
    const trueBrg = isTrue ? radial : norm360(radial + ref.varE);
    info.innerHTML = `${refTxt}<br>→ <b>${esc(radialLabel(ref.ident, radial, dme, isTrue))}</b> = ${formatDMS(p.lat, 'lat')} ${formatDMS(p.lon, 'lon')} (${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}) · ${isTrue ? '' : `True ${trueBrg.toFixed(0)}° · `}`;
    L.polyline([[ref.lat, ref.lon], [p.lat, p.lon]], { color: '#00e5ff', weight: 2, dashArray: '5 5' }).addTo(rdLayer);
    L.circleMarker([p.lat, p.lon], { radius: 7, color: '#fff', fillColor: '#00e5ff', fillOpacity: 0.9, weight: 2 }).bindTooltip(radialLabel(ref.ident, radial, dme, isTrue), { permanent: true, direction: 'right' }).addTo(rdLayer);
    map.fitBounds(L.latLngBounds([[ref.lat, ref.lon], [p.lat, p.lon]]).pad(0.4), { maxZoom: 10, animate: false });
    add.disabled = false;
  }
  let rdTimer: any;
  ['#rdRef', '#rdRad', '#rdDme', '#rdTrue'].forEach((id) => $(id, view).addEventListener(id === '#rdTrue' ? 'change' : 'input', () => { clearTimeout(rdTimer); rdTimer = setTimeout(rdPreview, 250); }));
  $('#rdClr', view).addEventListener('click', () => { rdLayer.clearLayers(); rdPoint = null; $<HTMLButtonElement>('#rdAdd', view).disabled = true; $('#rdInfo', view).textContent = ''; });
  $('#rdAdd', view).addEventListener('click', () => {
    if (!rdPoint) return;
    const { p, ref, radial, dme, isTrue } = rdPoint;
    const label = radialLabel(ref.ident, radial, dme, isTrue);
    const radialMag = isTrue ? norm360(radial - ref.varE) : radial;
    addWaypoint({ name: label, ident: label, lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), kind: 'user',
      fpl: ref.kind === 'navaid' ? fplBearingDistance(ref.ident, radialMag, dme) : null, rd: { ref: ref.ident, radial, dme, isTrue } });
    rdLayer.clearLayers(); rdPoint = null; $<HTMLButtonElement>('#rdAdd', view).disabled = true;
  });
  const rdShow = $<HTMLInputElement>('#rdShow', view);
  getLocal<string>('route.rdShow', '').then(async (v) => { rdShow.value = v; showRef = await resolveRef(v); drawList(); });
  rdShow.addEventListener('change', async () => { setLocal('route.rdShow', rdShow.value.trim().toUpperCase()); showRef = await resolveRef(rdShow.value); if (rdShow.value.trim() && !showRef) toast('ไม่พบจุดอ้างอิง', 'err'); drawList(); });

  // ---------- KML / KMZ import ----------
  let kmlDoc: KmlDoc | null = null, kmlName = '', kmlRows: ImportRow[] = [];
  const kmlPrev = $('#kmlPrev', view);
  async function kmlBuild() {
    if (!kmlDoc) return;
    const navIdx = new Map<string, Navaid[]>();
    if ($<HTMLInputElement>('#kmlNav', view).checked) for (const n of (await loadNavaids()).list) { const a = navIdx.get(n.ident); if (a) a.push(n); else navIdx.set(n.ident, [n]); }
    kmlRows = await matchRows(importRows(kmlDoc, { lineVertices: $<HTMLInputElement>('#kmlLines', view).checked }),
      { airport: (c) => findAirport(c), navaids: (i) => navIdx.get(i) || [] }, { navaids: $<HTMLInputElement>('#kmlNav', view).checked });
    kmlDraw();
  }
  function kmlDraw() {
    const shapes = kmlDoc ? kmlDoc.placemarks.reduce((n, p) => n + p.lines.length + p.polygons.length, 0) : 0;
    const nApt = kmlRows.filter((r) => r.match?.kind === 'airport').length;
    kmlPrev.innerHTML = kmlDoc ? `<p class="small"><b>${esc(kmlName)}</b>${kmlDoc.name ? ' · ' + esc(kmlDoc.name) : ''} · ${kmlRows.length} จุด (${nApt} สนามบิน) · ${shapes} เส้น/พื้นที่</p>` + (kmlRows.length ? `<div class="scroll" style="max-height:300px"><table class="tbl compact kmlprev"><thead><tr><th></th><th>ชื่อ</th><th>ประเภท</th><th>พิกัด</th><th>Alt</th></tr></thead><tbody>${kmlRows.map((r, i) => {
      const m = r.match; const lat = m ? m.lat : r.lat, lon = m ? m.lon : r.lon;
      const type = m?.kind === 'airport' ? `<span class="badge ok">✈ ${esc(m.code)}</span><br><span class="small muted">${esc(m.ref.name)}</span>` : m?.kind === 'navaid' ? `<span class="badge ok">📡 ${esc(m.code)}</span><br><span class="small muted">${esc(m.ref.type)} ${esc(navaidFreq(m.ref))}</span>` : `<span class="badge">${r.source === 'vertex' ? '〰 จุดบนเส้น' : '📍 พิกัด'}</span>`;
      return `<tr class="${r.include ? '' : 'muted'}"><td><input type="checkbox" data-ki="${i}" ${r.include ? 'checked' : ''} /></td><td>${esc(r.name)}${r.folder ? `<br><span class="small muted">${esc(r.folder)}</span>` : ''}${r.warn ? `<br><span class="small err">⚠ ${esc(r.warn)}</span>` : ''}</td><td>${type}</td><td class="mono small">${formatDMS(lat, 'lat')}<br>${formatDMS(lon, 'lon')}</td><td>${r.altFt != null ? r.altFt + ' ft' : ''}</td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="muted small">ไม่มีจุด (Point) – เปิด "รวมจุดยอดของเส้น" หรือแสดงเป็นเลเยอร์</p>') : '';
    $('#kmlOpts', view).style.display = kmlDoc ? '' : 'none';
    $('#kmlAct', view).style.display = kmlDoc ? '' : 'none';
  }
  $<HTMLInputElement>('#kmlFile', view).addEventListener('change', async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
    try {
      kmlDoc = parseKml(kmlTextFromBytes(new Uint8Array(await f.arrayBuffer()))); kmlName = f.name;
      if (!kmlDoc.placemarks.length) throw new Error('ไม่พบ Placemark ในไฟล์');
      await kmlBuild();
    } catch (err: any) { kmlDoc = null; kmlRows = []; kmlDraw(); toast('อ่านไฟล์ไม่ได้: ' + err.message, 'err', 6000); }
  });
  ['#kmlLines', '#kmlNav'].forEach((id) => $(id, view).addEventListener('change', () => kmlBuild()));
  kmlPrev.addEventListener('change', (e) => { const c = e.target as HTMLInputElement; if (c.dataset.ki) { kmlRows[+c.dataset.ki].include = c.checked; c.closest('tr')?.classList.toggle('muted', !c.checked); } });
  $('#kmlRev', view).addEventListener('click', () => { kmlRows.reverse(); kmlDraw(); });
  $('#kmlAll', view).addEventListener('click', () => { kmlRows.forEach((r) => (r.include = true)); kmlDraw(); });
  $('#kmlNone', view).addEventListener('click', () => { kmlRows.forEach((r) => (r.include = false)); kmlDraw(); });
  const rowToWp = (r: ImportRow): Omit<Waypoint, 'id'> => {
    const altHint = r.altFt != null && r.altFt > 0 ? Math.round(r.altFt / 100) * 100 : null;
    if (r.match?.kind === 'airport') return fromAirport(r.match.ref);
    const base = r.match?.kind === 'navaid' ? fromNavaid(r.match.ref) : { name: r.name, ident: r.name.slice(0, 24), lat: +r.lat.toFixed(6), lon: +r.lon.toFixed(6), kind: 'user' as const };
    return altHint ? { ...base, alt: altHint } : base;
  };
  function kmlApply(replace: boolean) {
    const sel = kmlRows.filter((r) => r.include);
    if (!sel.length) return toast('ยังไม่ได้เลือกจุด', 'err');
    if (replace && trip.waypoints.length && !confirm(`แทนที่เส้นทางเดิม (${trip.waypoints.length} จุด) ด้วย ${sel.length} จุดจาก KML?`)) return;
    if (replace) trip.waypoints = [];
    const ac = currentAircraft();
    for (const r of sel) {
      const w = rowToWp(r); const prev = trip.waypoints[trip.waypoints.length - 1];
      trip.waypoints.push({ id: uuid(), alt: prev?.alt ?? null, wd: prev?.wd ?? null, ws: prev?.ws ?? null, tas: null, ...w });
    }
    if (ac && !trip.tas && ac.tas) trip.tas = ac.tas;
    trip.waypoints.forEach((w) => { w.terrainFt = null; w.terrainKey = null; });
    changed(true);
    toast(`นำเข้า ${sel.length} จุด (${sel.filter((r) => r.match?.kind === 'airport').length} สนามบินจากฐานข้อมูล)`, 'ok');
  }
  $('#kmlAppend', view).addEventListener('click', () => kmlApply(false));
  $('#kmlReplace', view).addEventListener('click', () => kmlApply(true));
  // overlay-only (training areas, lines): saved on this device, drawn on the map, works offline
  type Overlay = { id: string; name: string; lines: [number, number][][]; polygons: [number, number][][]; points: { name: string; ll: [number, number] }[] };
  const ovLayer = L.layerGroup().addTo(map);
  let overlays: Overlay[] = [];
  function drawOverlays() {
    ovLayer.clearLayers();
    for (const o of overlays) {
      o.polygons.forEach((r) => L.polygon(r, { color: '#c050ff', weight: 2, fillOpacity: 0.08 }).bindTooltip(o.name, { sticky: true }).addTo(ovLayer));
      o.lines.forEach((l) => L.polyline(l, { color: '#c050ff', weight: 2, dashArray: '6 4' }).bindTooltip(o.name, { sticky: true }).addTo(ovLayer));
      o.points.forEach((p) => L.circleMarker(p.ll, { radius: 4, color: '#c050ff', weight: 2, fillOpacity: 0.6 }).bindTooltip(p.name).addTo(ovLayer));
    }
    $('#kmlOvClr', view).style.display = overlays.length ? '' : 'none';
    $('#kmlOvList', view).innerHTML = overlays.length ? 'เลเยอร์ KML: ' + overlays.map((o) => `${esc(o.name)} <button class="btn xs" data-ovrm="${o.id}">✕</button>`).join(' · ') : '';
  }
  getLocal<Overlay[]>('route.kmlOverlays', []).then((v) => { if (gone) return; overlays = v || []; drawOverlays(); });
  $('#kmlOverlay', view).addEventListener('click', async () => {
    if (!kmlDoc) return;
    const ll = (p: LatLon) => [+p.lat.toFixed(6), +p.lon.toFixed(6)] as [number, number];
    const o: Overlay = { id: uuid(), name: kmlDoc.name || kmlName, lines: [], polygons: [], points: [] };
    for (const pm of kmlDoc.placemarks) { pm.lines.forEach((l) => o.lines.push(l.map(ll))); pm.polygons.forEach((r) => o.polygons.push(r.map(ll))); pm.points.forEach((p) => o.points.push({ name: pm.name, ll: ll(p) })); }
    overlays.push(o); await setLocal('route.kmlOverlays', overlays); drawOverlays();
    const all = [...o.lines.flat(), ...o.polygons.flat(), ...o.points.map((p) => p.ll)];
    if (all.length) map.fitBounds(L.latLngBounds(all).pad(0.2), { animate: false });
    toast('เพิ่มเลเยอร์ KML บนแผนที่แล้ว (ไม่เปลี่ยนเส้นทาง)', 'ok');
  });
  $('#kmlOvList', view).addEventListener('click', async (e) => { const b = (e.target as HTMLElement).closest('[data-ovrm]') as HTMLElement; if (!b) return; overlays = overlays.filter((o) => o.id !== b.dataset.ovrm); await setLocal('route.kmlOverlays', overlays); drawOverlays(); });
  $('#kmlOvClr', view).addEventListener('click', async () => { overlays = []; await setLocal('route.kmlOverlays', []); drawOverlays(); });
  $('#kmlExport', view).addEventListener('click', () => {
    if (!trip.waypoints.length) return toast('ยังไม่มีจุดในเส้นทาง', 'err');
    const blob = new Blob([routeToKml(trip.name || 'route', trip.waypoints)], { type: 'application/vnd.google-earth.kml+xml' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (trip.name || 'route').replace(/[^\w\-ก-๙]+/g, '_') + '.kml';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });

  // ---------- measure tool ----------
  let measuring = false; const meas: LatLon[] = [];
  const measLayer = L.layerGroup().addTo(map);
  function drawMeasure() {
    measLayer.clearLayers();
    const info = $('#measInfo', view);
    meas.forEach((p, i) => L.circleMarker([p.lat, p.lon], { radius: 5, color: '#ffea00', weight: 2, fillOpacity: 1 }).bindTooltip(String(i + 1)).addTo(measLayer));
    if (meas.length < 2) { info.innerHTML = measuring ? (meas.length ? 'คลิกจุดถัดไป…' : 'คลิกจุดแรกบนแผนที่…') : 'กด "เริ่มวัด" แล้วคลิกบนแผนที่ทีละจุด (ใช้ได้ออฟไลน์)'; return; }
    let tot = 0; const rows: string[] = [];
    for (let i = 1; i < meas.length; i++) {
      const a = meas[i - 1], b = meas[i];
      const d = gcDistance(a, b), t = gcInitialCourse(a, b), v = magVar(a), mg = norm360(t - v);
      tot += d;
      const line: [number, number][] = []; for (let k = 0; k <= 16; k++) { const q = gcInterpolate(a, b, k / 16); line.push([q.lat, q.lon]); }
      L.polyline(line, { color: '#ffea00', weight: 3, dashArray: '6 4' }).addTo(measLayer);
      const mid = gcInterpolate(a, b, 0.5);
      L.marker([mid.lat, mid.lon], { icon: L.divIcon({ className: 'meas-lbl', html: `${d.toFixed(1)} NM · ${headingStr(mg)}°M`, iconSize: [120, 18], iconAnchor: [60, 9] }), interactive: false }).addTo(measLayer);
      rows.push(`<tr><td>${i}→${i + 1}</td><td>${headingStr(t)}°T</td><td><b>${headingStr(mg)}°M</b></td><td>${d.toFixed(1)}</td><td>${(d * 1.852).toFixed(1)}</td><td>${tot.toFixed(1)}</td></tr>`);
    }
    const tas = trip.tas || 0;
    info.innerHTML = `<table class="tbl compact meas"><thead><tr><th>ช่วง</th><th>True</th><th>Mag</th><th>NM</th><th>km</th><th>Σ NM</th></tr></thead><tbody>${rows.join('')}</tbody>
      <tfoot><tr><td colspan="3"><b>รวม</b></td><td><b>${tot.toFixed(1)}</b></td><td><b>${(tot * 1.852).toFixed(1)}</b></td><td>${tas ? 'ETE @' + tas + 'kt ' + fmtHM(tot / tas) : ''}</td></tr></tfoot></table>
      <p class="muted">ทิศเป็น initial great-circle course ของแต่ละช่วง · Mag = True − Var (WMM ที่จุดเริ่มช่วง)</p>`;
  }
  $('#measBtn', view).addEventListener('click', () => {
    measuring = !measuring;
    $('#measBtn', view).textContent = measuring ? 'หยุดวัด' : 'เริ่มวัด';
    $('#measBtn', view).classList.toggle('primary', measuring);
    $('#map', view).classList.toggle('measuring', measuring);
    drawMeasure();
  });
  $('#measUndo', view).addEventListener('click', () => { meas.pop(); drawMeasure(); });
  $('#measClr', view).addEventListener('click', () => { meas.length = 0; drawMeasure(); });

  // ---------- list actions ----------
  $('#wpList', view).addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLElement; if (!b) return;
    const w = trip.waypoints;
    const clearT = (i: number) => { if (w[i]) { w[i].terrainFt = null; w[i].terrainKey = null; } };
    if (b.dataset.rm) { const i = +b.dataset.rm; w.splice(i, 1); clearT(i); }
    if (b.dataset.up && +b.dataset.up > 0) { const i = +b.dataset.up; [w[i - 1], w[i]] = [w[i], w[i - 1]]; [i - 1, i, i + 1].forEach(clearT); }
    if (b.dataset.down && +b.dataset.down < w.length - 1) { const i = +b.dataset.down; [w[i + 1], w[i]] = [w[i], w[i + 1]]; [i, i + 1, i + 2].forEach(clearT); }
    changed();
  });
  $('#wpList', view).addEventListener('change', (e) => {
    const inp = e.target as HTMLInputElement;
    if (inp.classList.contains('wpname')) { const w = trip.waypoints[+inp.dataset.i!]; w.ident = inp.value.trim(); if (w.kind === 'user') w.name = w.ident; changed(); }
  });
  $('#reverse', view).addEventListener('click', () => {
    const w = trip.waypoints.reverse();
    w.forEach((x) => { x.terrainFt = null; x.terrainKey = null; });
    changed();
  });
  $('#altSet', view).addEventListener('click', async () => {
    const q = $<HTMLInputElement>('#altQ', view).value.trim();
    if (!q) { trip.fuel.alternateIdent = ''; trip.fuel.alternateLat = trip.fuel.alternateLon = null; trip.fuel.alternateNm = null; changed(); return; }
    const a = await findAirport(q);
    if (!a) return toast('ไม่พบสนามบินสำรอง', 'err');
    trip.fuel.alternateIdent = a.icao || a.ident; trip.fuel.alternateLat = a.lat; trip.fuel.alternateLon = a.lon;
    changed(); toast(`Alternate: ${a.name}`, 'ok');
  });

  // ---------- offline tiles ----------
  function areaBBox(): BBox | null {
    if ($<HTMLSelectElement>('#olArea', view).value === 'view') {
      const b = map.getBounds(); return { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
    }
    const w = trip.waypoints; if (!w.length) return null;
    const pts: LatLon[] = [];
    for (let i = 0; i < w.length; i++) { pts.push(w[i]); if (i) for (let k = 1; k < 10; k++) pts.push(gcInterpolate(w[i - 1], w[i], k / 10)); }
    if (trip.fuel.alternateLat != null) pts.push({ lat: trip.fuel.alternateLat!, lon: trip.fuel.alternateLon! });
    const pad = +$<HTMLInputElement>('#olPad', view).value || 0;
    const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
    const s = Math.min(...lats), n = Math.max(...lats);
    const dLat = pad / 60, dLon = pad / 60 / Math.max(0.2, Math.cos(((s + n) / 2) * Math.PI / 180));
    return { south: s - dLat, north: n + dLat, west: Math.min(...lons) - dLon, east: Math.max(...lons) + dLon };
  }
  function estimate() {
    const bb = areaBBox(); const est = $('#olEst', view);
    if (!bb) { est.textContent = 'เพิ่มเส้นทางก่อน หรือเลือก "มุมมองปัจจุบัน"'; return 0; }
    const zMin = +$<HTMLInputElement>('#olZmin', view).value, zMax = +$<HTMLInputElement>('#olZmax', view).value;
    const n = tileList(bb, zMin, zMax).length;
    est.innerHTML = `ประมาณ <b>${n}</b> tiles (~${(n * 0.025).toFixed(1)} MB)${n > MAX_TILES ? ` <span class="err">เกิน ${MAX_TILES}</span>` : ''}`;
    return n;
  }
  ['#olArea', '#olZmin', '#olZmax', '#olPad'].forEach((s) => $(s, view).addEventListener('change', estimate));
  map.on('moveend', () => { if ($<HTMLSelectElement>('#olArea', view).value === 'view') estimate(); });

  async function drawAreas() {
    const areas = await getLocal<OfflineArea[]>('offlineAreas', []);
    const est = await storageEstimate();
    $('#olAreas', view).innerHTML = (areas.length ? `<h4>พื้นที่ที่บันทึกไว้</h4>` : '') + areas.map((a) => `<div class="item"><div><b>${esc(a.name)}</b><br><small>${esc(LAYERS.find((l) => l.id === a.layer)?.name)} · z${a.zMin}-${a.zMax} · ${a.tiles} tiles · ${new Date(a.at).toLocaleDateString('th-TH')}</small></div>
      <div class="row"><button class="btn xs" data-show="${a.id}">ดู</button><button class="btn xs danger" data-delarea="${a.id}">ลบ</button></div></div>`).join('') +
      (est ? `<p class="muted small">พื้นที่เก็บข้อมูลที่ใช้: ${((est.usage || 0) / 1048576).toFixed(1)} MB / ${((est.quota || 0) / 1048576).toFixed(0)} MB</p>` : '');
  }
  drawAreas();
  $('#olAreas', view).addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLElement; if (!b) return;
    const areas = await getLocal<OfflineArea[]>('offlineAreas', []);
    const a = areas.find((x) => x.id === (b.dataset.show || b.dataset.delarea)); if (!a) return;
    if (b.dataset.show) { map.fitBounds([[a.bbox.south, a.bbox.west], [a.bbox.north, a.bbox.east]]); L.rectangle([[a.bbox.south, a.bbox.west], [a.bbox.north, a.bbox.east]], { color: '#0f0', weight: 1, fill: false }).addTo(routeLayer); }
    if (b.dataset.delarea && confirm('ลบ tile ของพื้นที่นี้?')) {
      const l = LAYERS.find((x) => x.id === a.layer)!;
      await deleteTiles(l, a.bbox, a.zMin, a.zMax);
      await setLocal('offlineAreas', areas.filter((x) => x.id !== a.id)); drawAreas();
    }
  });

  let abort: AbortController | null = null;
  $('#olGo', view).addEventListener('click', async () => {
    const l = LAYERS.find((x) => x.id === $<HTMLSelectElement>('#olLayer', view).value)!;
    if (!l.bulkOk) return toast('OpenStreetMap ไม่อนุญาตการดาวน์โหลดจำนวนมาก – เลือกชั้นดาวเทียม (Esri) หรือ OpenTopoMap', 'err', 6000);
    if (!navigator.onLine) return toast('ต้องออนไลน์เพื่อดาวน์โหลด', 'err');
    const bb = areaBBox(); if (!bb) return toast('ยังไม่มีพื้นที่', 'err');
    const zMin = Math.max(1, +$<HTMLInputElement>('#olZmin', view).value), zMax = Math.min(l.maxZoom, +$<HTMLInputElement>('#olZmax', view).value);
    if (zMin > zMax) return toast('ระดับซูมไม่ถูกต้อง', 'err');
    const prog = $<HTMLProgressElement>('#olProg', view); prog.style.display = '';
    abort = new AbortController();
    $<HTMLButtonElement>('#olGo', view).disabled = true; $<HTMLButtonElement>('#olStop', view).disabled = false;
    try {
      const r = await downloadTiles(l, bb, zMin, zMax, (d, t, f) => { prog.max = t; prog.value = d; $('#olEst', view).textContent = `ดาวน์โหลด ${d}/${t}${f ? ` (ล้มเหลว ${f})` : ''}`; }, abort.signal);
      const areas = await getLocal<OfflineArea[]>('offlineAreas', []);
      areas.push({ id: uuid(), name: $<HTMLInputElement>('#olName', view).value.trim() || `${trip.name} (${l.id})`, layer: l.id, bbox: bb, zMin, zMax, tiles: r.total, at: Date.now() });
      await setLocal('offlineAreas', areas);
      toast(abort.signal.aborted ? 'หยุดดาวน์โหลดแล้ว (บันทึกส่วนที่ได้)' : `ดาวน์โหลดเสร็จ ${r.total - r.failed}/${r.total} tiles`, 'ok');
      drawAreas();
    } catch (e: any) { toast(e.message, 'err', 6000); }
    finally { $<HTMLButtonElement>('#olGo', view).disabled = false; $<HTMLButtonElement>('#olStop', view).disabled = true; prog.style.display = 'none'; }
  });
  $('#olStop', view).addEventListener('click', () => abort?.abort());

  // ---------- airspace overlay (openAIP, cached) ----------
  const asLayer = L.layerGroup().addTo(map), sigLayer = L.layerGroup().addTo(map);
  let asTimer: any = null;
  async function drawAirspace() {
    if (gone) return;
    asLayer.clearLayers();
    if (!$<HTMLInputElement>('#showAs', view).checked) return;
    if (map.getZoom() < 6) return toast('ซูมเข้า (≥6) เพื่อแสดง airspace', 'info', 2000);
    const b = map.getBounds();
    // free-tier friendly: zoomed out -> cached cells only (route corridor is prefetched by auto-update); zoomed in -> fetch up to 4 new cells
    const w = trip.waypoints;
    const corridor = w.length ? await loadAirspaces({ south: Math.min(...w.map((p) => p.lat)) - 0.5, north: Math.max(...w.map((p) => p.lat)) + 0.5, west: Math.min(...w.map((p) => p.lon)) - 0.5, east: Math.max(...w.map((p) => p.lon)) + 0.5 }, { maxFetch: 12 }) : null;
    if (gone) return;
    const r = await loadAirspaces({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }, { noFetch: map.getZoom() < 8, maxFetch: 4 });
    if (corridor) { const seen = new Set(r.items.map((a) => a.id)); r.items.push(...corridor.items.filter((a) => !seen.has(a.id))); r.errors.push(...corridor.errors); }
    if (gone || !$('#showAs', view)) return;
    if (!r.hasKey && !r.items.length) toast('ยังไม่มี openAIP API key (ฟรี) – ใส่ได้ที่หน้าตั้งค่า', 'info', 5000);
    if (r.errors.length) toast('openAIP: ' + r.errors[0], 'err');
    for (const a of r.items) {
      if (a.type === 10 || a.type === 11) continue; // skip FIR/UIR clutter
      try {
        L.geoJSON(a.geometry, { style: { color: asColor(a), weight: 1.5, fillOpacity: 0.06 } })
          .bindPopup(`<b>${esc(a.name)}</b><br>${esc(AS_TYPE[a.type] || 'type ' + a.type)} · Class ${esc(AS_CLASS[a.icaoClass] ?? '?')}<br>${esc(a.lower)} – ${esc(a.upper)}<br><small>openAIP (CC BY-NC) – ตรวจกับ AIP</small>`).addTo(asLayer);
      } catch { /* bad geometry */ }
    }
  }
  $('#showAs', view).addEventListener('change', () => { setLocal('map.showAs', $<HTMLInputElement>('#showAs', view).checked); drawAirspace(); });
  map.on('moveend', () => { clearTimeout(asTimer); asTimer = setTimeout(() => { if (!gone && $<HTMLInputElement>('#showAs', view).checked) drawAirspace(); }, 600); });
  getLocal('map.showAs', false).then(async (v: boolean) => { if (v && (await openAipKey())) { $<HTMLInputElement>('#showAs', view).checked = true; drawAirspace(); } });
  async function drawSigmets() {
    if (gone) return;
    sigLayer.clearLayers();
    if (!$<HTMLInputElement>('#showSig', view).checked) return;
    const items = await refreshSigmets();
    if (gone) return;
    const now = Date.now();
    for (const s of items) if (s.coords.length > 2 && s.to > now)
      L.polygon(s.coords.map((c) => [c.lat, c.lon] as [number, number]), { color: '#ff4040', weight: 2, dashArray: '4 4', fillOpacity: 0.12 })
        .bindPopup(`<b>SIGMET ${esc(s.hazard)} ${esc(s.qualifier || '')}</b><br>${esc(s.fir || '')}<br>${s.base ?? 'SFC'}–${s.top ?? '?'} ft<br>${new Date(s.from).toISOString().slice(5, 16)}Z → ${new Date(s.to).toISOString().slice(5, 16)}Z<pre class="small">${esc(s.raw)}</pre>`).addTo(sigLayer);
    if (!items.length) toast('ไม่มีข้อมูล SIGMET (ออฟไลน์/ยังไม่ตั้ง proxy?)', 'info');
  }
  $('#showSig', view).addEventListener('change', drawSigmets);

  // ---------- live GPS ----------
  let watchId: number | null = null, prevFix: GpsFix | null = null, hintLeg = 1;
  const gpsLayer = L.layerGroup().addTo(map);
  const track: [number, number][] = [];
  const trackLine = L.polyline([], { color: '#00ff66', weight: 3 }).addTo(gpsLayer);
  const me = L.circleMarker([0, 0], { radius: 8, color: '#fff', fillColor: '#00ff66', fillOpacity: 1, weight: 2 });
  const accC = L.circle([0, 0], { radius: 10, color: '#00ff66', weight: 1, fillOpacity: 0.08 });
  cacheGet<{ pts: [number, number, number][] }>('tracks', trip.id).then((t) => { if (t?.pts?.length) { t.pts.forEach((p) => track.push([p[0], p[1]])); trackLine.setLatLngs(track); } });
  let lastSave = 0;
  function onFix(pos: GeolocationPosition) {
    const c = pos.coords;
    const fix: GpsFix = { lat: c.latitude, lon: c.longitude, t: pos.timestamp, speedKt: c.speed != null && isFinite(c.speed) ? c.speed * 1.943844 : null, trackDeg: c.heading != null && isFinite(c.heading) && (c.speed ?? 0) > 1 ? c.heading : null, altFt: c.altitude != null ? c.altitude / 0.3048 : null, acc: c.accuracy };
    me.setLatLng([fix.lat, fix.lon]).addTo(gpsLayer); accC.setLatLng([fix.lat, fix.lon]).setRadius(c.accuracy || 10).addTo(gpsLayer);
    track.push([fix.lat, fix.lon]); trackLine.setLatLngs(track);
    if ($<HTMLInputElement>('#gpsFollow', view).checked) map.panTo([fix.lat, fix.lon], { animate: false });
    const ns = navState(trip.waypoints, fix, prevFix, hintLeg);
    prevFix = fix;
    const info = $('#gpsInfo', view);
    const etd = trip.etdUtc;
    const nowMin = new Date().getUTCHours() * 60 + new Date().getUTCMinutes() + new Date().getUTCSeconds() / 60;
    if (ns) {
      hintLeg = ns.leg;
      const nx = trip.waypoints[ns.leg];
      const side = ns.xtk >= 0 ? 'R' : 'L';
      info.className = 'gps-panel';
      info.innerHTML = `<div class="gps-grid">
        <div><small>GS</small>${ns.gs != null ? ns.gs.toFixed(0) : '–'} kt</div><div><small>TRK (T)</small>${fix.trackDeg != null ? headingStr(fix.trackDeg) : '–'}</div>
        <div><small>DTK (T)</small>${headingStr(ns.desiredTrack)}</div><div class="${Math.abs(ns.xtk) > 1 ? 'err' : ''}"><small>XTK</small>${Math.abs(ns.xtk).toFixed(2)} NM ${side}</div>
        <div><small>ถัดไป</small>${esc(nx.ident || nx.name)}</div><div><small>BRG / DIST</small>${headingStr(ns.bearingToNext)} / ${ns.distToNext.toFixed(1)}</div>
        <div><small>ETE / ETA ถัดไป</small>${ns.eteNextH != null ? fmtHM(ns.eteNextH) + ' / ' + fmtClock(nowMin + ns.eteNextH * 60) + 'Z' : '–'}</div>
        <div><small>ETA ปลายทาง</small>${ns.eteDestH != null ? fmtClock(nowMin + ns.eteDestH * 60) + 'Z' : '–'} (${ns.distToDest.toFixed(0)} NM)</div>
        <div><small>Track error</small>${ns.trackError != null ? (ns.trackError > 0 ? '+' : '') + ns.trackError.toFixed(0) + '°' : '–'}</div>
        <div><small>ALT GPS</small>${fix.altFt != null ? Math.round(fix.altFt) + ' ft' : '–'}</div>
      </div><div class="small muted">ความแม่นยำ ±${Math.round(c.accuracy)} m · ETD แผน ${esc(etd || '-')}Z · ${new Date(pos.timestamp).toISOString().slice(11, 19)}Z</div>`;
    } else info.textContent = `ตำแหน่ง ${fix.lat.toFixed(5)}, ${fix.lon.toFixed(5)} (ต้องมีเส้นทาง ≥ 2 จุดเพื่อคำนวณ XTK/ETA)`;
    if (Date.now() - lastSave > 15000) { lastSave = Date.now(); cacheSet('tracks', trip.id, { pts: track.slice(-20000).map((p) => [p[0], p[1], 0]) }); }
  }
  $('#gpsBtn', view).addEventListener('click', () => {
    const btn = $<HTMLButtonElement>('#gpsBtn', view);
    if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; btn.textContent = 'เริ่ม GPS'; return; }
    if (!('geolocation' in navigator)) return toast('อุปกรณ์ไม่รองรับ GPS/Geolocation', 'err');
    watchId = navigator.geolocation.watchPosition(onFix, (e) => toast('GPS: ' + e.message, 'err', 5000), { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    btn.textContent = 'หยุด GPS';
  });
  $('#gpsCard', view).insertAdjacentHTML('beforeend', '<button class="btn xs" id="clrTrack">ล้างเส้นทางที่บิน</button>');
  $('#clrTrack', view).addEventListener('click', () => { track.length = 0; trackLine.setLatLngs([]); cacheSet('tracks', trip.id, { pts: [] }); });

  drawRoute(true); drawList(); estimate();
  setTimeout(() => map.invalidateSize(), 100);
  return () => { gone = true; clearTimeout(rdTimer); clearTimeout(asTimer); map.stop(); abort?.abort(); if (watchId != null) navigator.geolocation.clearWatch(watchId); map.remove(); };
}
