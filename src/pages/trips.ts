import { state, createTrip, selectTrip } from '../app.ts';
import { all, put, remove, uuid } from '../lib/db.ts';
import { esc, toast } from '../ui.ts';
import { gcDistance } from '../lib/nav.ts';
import type { Trip } from '../lib/plan.ts';

export function render(view: HTMLElement) {
  view.innerHTML = `
  <div class="card">
    <div class="row between"><h2>ทริป / แผนการบิน</h2>
      <div class="row"><input id="newName" placeholder="ชื่อทริป เช่น VTBD–VTCC 12 ธ.ค." /><button class="btn primary" id="newBtn">+ สร้างทริปใหม่</button></div>
    </div>
    <div id="tripList" class="list"></div>
  </div>
  <div class="card help">
    <h3>เริ่มต้นใช้งาน</h3>
    <ol>
      <li>สร้างทริป → เลือกเครื่องบิน (หน้า W&amp;B มีตัวอย่าง C172S ให้แก้ไข/สร้างใหม่ <b>ต้องตรวจกับ POH จริง</b>)</li>
      <li>หน้า <b>เส้นทาง</b>: เพิ่มจุดด้วยรหัส ICAO, พิกัด Lat/Long (ทศนิยมหรือ DMS) หรือคลิกบนแผนที่ และดาวน์โหลดแผนที่ไว้ใช้ออฟไลน์</li>
      <li>หน้า <b>Nav Log</b>: ใส่ TAS, ลม, ความสูง, อัตราสิ้นเปลือง → ได้ TC/MH/GS/ETE/ETA/น้ำมัน, ดึงความสูงภูมิประเทศ และพิมพ์ Doghouse</li>
      <li>หน้า <b>บันทึก</b>: สถานที่ เบอร์ติดต่อ งานประสาน (ATC/FBO/Handling/Permit) และ checklist</li>
      <li>หน้า <b>ตั้งค่า</b>: สำรองข้อมูล (JSON) และตั้งค่าซิงค์ระหว่างอุปกรณ์ผ่าน GitHub Gist (ฟรี)</li>
    </ol>
    <p class="muted">⚠️ แอปนี้เป็นเครื่องมือช่วยวางแผนเท่านั้น ไม่ใช่แหล่งข้อมูลการบินที่ได้รับการรับรอง ต้องตรวจสอบกับ AIP, NOTAM, แผนที่การบินฉบับปัจจุบัน และ POH ทุกครั้ง (PIC รับผิดชอบตาม ICAO Annex 2, 2.3/2.4 และ Annex 6)</p>
  </div>`;
  const list = view.querySelector('#tripList') as HTMLElement;
  const draw = async () => {
    const trips = (await all<Trip>('trips')).sort((a, b) => b.updatedAt - a.updatedAt);
    if (!trips.length) { list.innerHTML = `<p class="muted">ยังไม่มีทริป – สร้างทริปแรกได้เลย</p>`; return; }
    list.innerHTML = trips.map((t) => {
      const route = t.waypoints.map((w) => w.ident || w.name).join(' → ') || '(ยังไม่มีเส้นทาง)';
      let d = 0; for (let i = 1; i < t.waypoints.length; i++) d += gcDistance(t.waypoints[i - 1], t.waypoints[i]);
      return `<div class="item ${state.trip?.id === t.id ? 'current' : ''}">
        <div><b>${esc(t.name)}</b> <span class="muted">${esc(t.date)} · ${t.flightRules}</span><br><small>${esc(route)} ${d ? '· ' + d.toFixed(0) + ' NM' : ''}</small></div>
        <div class="row">
          <button class="btn" data-open="${t.id}">เปิด</button>
          <button class="btn" data-dup="${t.id}">ทำสำเนา</button>
          <button class="btn danger" data-del="${t.id}">ลบ</button>
        </div></div>`;
    }).join('');
  };
  draw();
  view.querySelector('#newBtn')!.addEventListener('click', async () => {
    const n = (view.querySelector('#newName') as HTMLInputElement).value.trim();
    await createTrip(n || undefined);
    window.dispatchEvent(new Event('trip-changed'));
    location.hash = '#/route';
  });
  list.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button'); if (!b) return;
    if (b.dataset.open) { await selectTrip(b.dataset.open); window.dispatchEvent(new Event('trip-changed')); location.hash = '#/route'; }
    if (b.dataset.dup) {
      const src = (await all<Trip>('trips')).find((t) => t.id === b.dataset.dup)!;
      const copy: Trip = JSON.parse(JSON.stringify(src));
      copy.id = uuid(); copy.name = src.name + ' (สำเนา)';
      await put('trips', copy); toast('ทำสำเนาแล้ว', 'ok'); draw();
    }
    if (b.dataset.del && confirm('ลบทริปนี้? (จะลบในทุกอุปกรณ์เมื่อซิงค์)')) {
      await remove('trips', b.dataset.del);
      if (state.trip?.id === b.dataset.del) state.trip = null;
      window.dispatchEvent(new Event('trip-changed')); draw();
    }
  });
}
