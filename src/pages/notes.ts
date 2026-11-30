import { state, saveTrip } from '../app.ts';
import { uuid } from '../lib/db.ts';
import { parseLatLonPair, formatDMS } from '../lib/nav.ts';
import { esc, toast, $ } from '../ui.ts';

export const needsTrip = true;
const COORD_TYPES = ['ATC / Flight plan', 'FBO', 'Ground handling', 'Permit (overflight/landing)', 'Customs / Immigration / Quarantine', 'Fuel', 'Parking / Hangar', 'Slot / PPR', 'Hotel / Transport', 'Weather / NOTAM briefing', 'อื่นๆ'];
const DEFAULT_CHECKLIST = [
  'NOTAM ต้นทาง/ปลายทาง/เส้นทาง/สนามสำรอง', 'METAR/TAF/SIGMET/แผนที่อากาศ', 'ยื่น Flight plan (ICAO FPL) และยืนยันการรับ',
  'Weight & Balance และ performance (takeoff/landing distance)', 'น้ำมัน: ตรวจปริมาณจริง + fuel sample', 'เอกสารเครื่อง: C of A, C of R, Radio licence, Insurance, POH, W&B',
  'เอกสารนักบิน: License, Medical, Logbook, Passport (ถ้าข้ามประเทศ)', 'แผนที่/ชาร์ต/AIP ฉบับปัจจุบัน (ดาวน์โหลดออฟไลน์แล้ว)', 'Survival/life vest (ถ้าบินเหนือทะเล)', 'แจ้งผู้ติดต่อ/ETA กับคนที่ไว้ใจ'
];

export function render(view: HTMLElement) {
  const trip = state.trip!;
  const n = trip.notes ||= { text: '', places: [], contacts: [], coordination: [], checklist: [] };

  function draw() {
    const done = n.checklist.filter((c) => c.done).length;
    view.innerHTML = `
    <div class="row between no-print"><h2>บันทึกการเดินทาง – ${esc(trip.name)}</h2><button class="btn" id="print">🖨 พิมพ์</button></div>
    <div class="split2">
      <div class="card"><h3>📍 สถานที่ (Places)</h3>
        <div class="list">${n.places.map((p, i) => `<div class="item"><div><b>${esc(p.name)}</b>${p.address ? '<br>' + esc(p.address) : ''}
          ${p.phone ? `<br>📞 <a href="tel:${esc(p.phone.replace(/[^\d+]/g, ''))}">${esc(p.phone)}</a>` : ''}
          ${p.lat != null ? `<br><small class="mono">${formatDMS(p.lat, 'lat')} ${formatDMS(p.lon!, 'lon')}</small> <a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${p.lat},${p.lon}">แผนที่</a>` : ''}
          ${p.note ? `<br><small>${esc(p.note)}</small>` : ''}</div><button class="btn xs danger no-print" data-del="places" data-i="${i}">✕</button></div>`).join('') || '<p class="muted">—</p>'}</div>
        <div class="grid2 no-print">
          <input id="pl_name" placeholder="ชื่อสถานที่ (เช่น FBO VTCC, โรงแรม)" /><input id="pl_phone" placeholder="เบอร์โทร" inputmode="tel" />
          <input id="pl_addr" placeholder="ที่อยู่" /><input id="pl_ll" placeholder="พิกัด (ไม่บังคับ)" />
          <input id="pl_note" placeholder="หมายเหตุ" /><button class="btn primary" id="addPlace">+ เพิ่มสถานที่</button>
        </div></div>
      <div class="card"><h3>☎️ ผู้ติดต่อ (Contacts)</h3>
        <div class="list">${n.contacts.map((c, i) => `<div class="item"><div><b>${esc(c.name)}</b> ${c.role ? `<span class="muted">· ${esc(c.role)}</span>` : ''}
          ${c.phone ? `<br>📞 <a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${esc(c.phone)}</a>` : ''}${c.email ? `<br>✉️ <a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ''}
          ${c.freq ? `<br>📻 ${esc(c.freq)}` : ''}${c.note ? `<br><small>${esc(c.note)}</small>` : ''}</div><button class="btn xs danger no-print" data-del="contacts" data-i="${i}">✕</button></div>`).join('') || '<p class="muted">—</p>'}</div>
        <div class="grid2 no-print">
          <input id="ct_name" placeholder="ชื่อ / หน่วยงาน" /><input id="ct_role" placeholder="บทบาท (ATC, FBO, Handling…)" />
          <input id="ct_phone" placeholder="เบอร์โทร" inputmode="tel" /><input id="ct_email" placeholder="อีเมล" inputmode="email" />
          <input id="ct_freq" placeholder="ความถี่วิทยุ (เช่น TWR 118.1)" /><input id="ct_note" placeholder="หมายเหตุ" />
          <span></span><button class="btn primary" id="addContact">+ เพิ่มผู้ติดต่อ</button>
        </div></div>
    </div>
    <div class="card"><h3>🤝 งานประสาน (Coordination)</h3>
      <div class="scroll"><table class="tbl compact"><thead><tr><th>ประเภท</th><th>รายการ</th><th>เลขอ้างอิง</th><th>กำหนด</th><th>สถานะ</th><th>หมายเหตุ</th><th class="no-print"></th></tr></thead><tbody>
      ${n.coordination.map((c, i) => `<tr class="${c.status === 'done' ? 'good' : ''}"><td>${esc(c.type)}</td><td>${esc(c.item)}</td><td>${esc(c.ref || '')}</td><td>${esc(c.due || '')}</td>
        <td><select data-cst="${i}">${[['todo', 'ต้องทำ'], ['pending', 'รอผล'], ['done', 'เสร็จ']].map(([v, l]) => `<option value="${v}" ${c.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
        <td>${esc(c.note || '')}</td><td class="no-print"><button class="btn xs danger" data-del="coordination" data-i="${i}">✕</button></td></tr>`).join('')}
      </tbody></table></div>
      <div class="grid4 no-print">
        <select id="co_type">${COORD_TYPES.map((t) => `<option>${esc(t)}</option>`).join('')}</select>
        <input id="co_item" placeholder="รายการ (เช่น ขอ PPR, จองเติมน้ำมัน)" /><input id="co_ref" placeholder="เลขอ้างอิง/Permit no." />
        <input id="co_due" type="datetime-local" /><input id="co_note" placeholder="หมายเหตุ" /><button class="btn primary" id="addCoord">+ เพิ่มงาน</button>
      </div></div>
    <div class="card"><div class="row between"><h3>✅ Checklist (${done}/${n.checklist.length})</h3><button class="btn no-print" id="loadDef">+ เพิ่มรายการมาตรฐาน</button></div>
      <div class="list">${n.checklist.map((c, i) => `<label class="chk item"><span><input type="checkbox" data-chk="${i}" ${c.done ? 'checked' : ''}/> ${esc(c.text)}</span><button class="btn xs danger no-print" data-del="checklist" data-i="${i}">✕</button></label>`).join('')}</div>
      <div class="row no-print"><input id="ck_text" placeholder="รายการใหม่" /><button class="btn primary" id="addCk">+ เพิ่ม</button></div></div>
    <div class="card"><h3>📝 บันทึกอิสระ</h3><textarea id="freeText" rows="6" placeholder="ข้อมูลอื่นๆ เช่น ความถี่, runway, taxi route, ข้อจำกัด, เบอร์ฉุกเฉิน">${esc(n.text)}</textarea></div>`;
  }
  draw();
  const v = (id: string) => ($<HTMLInputElement>('#' + id, view)?.value || '').trim();
  const save = () => { saveTrip(); draw(); };
  view.addEventListener('click', onClick);
  view.addEventListener('change', onChange);
  view.addEventListener('input', onInput);
  function onClick(e: Event) {
    const b = (e.target as HTMLElement).closest('button') as HTMLElement; if (!b) return;
    if (b.id === 'print') window.print();
    if (b.dataset.del) { (n as any)[b.dataset.del].splice(+b.dataset.i!, 1); save(); }
    if (b.id === 'addPlace') {
      if (!v('pl_name')) return toast('ใส่ชื่อสถานที่', 'err');
      const ll = v('pl_ll') ? parseLatLonPair(v('pl_ll')) : null;
      if (v('pl_ll') && !ll) return toast('พิกัดไม่ถูกต้อง', 'err');
      n.places.push({ id: uuid(), name: v('pl_name'), phone: v('pl_phone'), address: v('pl_addr'), note: v('pl_note'), lat: ll?.lat ?? null, lon: ll?.lon ?? null }); save();
    }
    if (b.id === 'addContact') {
      if (!v('ct_name')) return toast('ใส่ชื่อผู้ติดต่อ', 'err');
      n.contacts.push({ id: uuid(), name: v('ct_name'), role: v('ct_role'), phone: v('ct_phone'), email: v('ct_email'), freq: v('ct_freq'), note: v('ct_note') }); save();
    }
    if (b.id === 'addCoord') {
      if (!v('co_item')) return toast('ใส่รายการ', 'err');
      n.coordination.push({ id: uuid(), type: v('co_type'), item: v('co_item'), ref: v('co_ref'), due: v('co_due').replace('T', ' '), note: v('co_note'), status: 'todo' }); save();
    }
    if (b.id === 'addCk') { if (v('ck_text')) { n.checklist.push({ id: uuid(), text: v('ck_text'), done: false }); save(); } }
    if (b.id === 'loadDef') { for (const t of DEFAULT_CHECKLIST) if (!n.checklist.some((c) => c.text === t)) n.checklist.push({ id: uuid(), text: t, done: false }); save(); }
  }
  function onChange(e: Event) {
    const t = e.target as HTMLInputElement;
    if (t.dataset.chk) { n.checklist[+t.dataset.chk].done = t.checked; save(); }
    if (t.dataset.cst) { n.coordination[+t.dataset.cst].status = t.value as any; save(); }
  }
  function onInput(e: Event) { const t = e.target as HTMLTextAreaElement; if (t.id === 'freeText') { n.text = t.value; saveTrip(); } }
  return () => { view.removeEventListener('click', onClick); view.removeEventListener('change', onChange); view.removeEventListener('input', onInput); };
}
