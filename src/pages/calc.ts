import { all, put, remove, uuid, getLocal, setLocal } from '../lib/db.ts';
import { calc, compileFormula, runFormula, FUNCTIONS } from '../lib/expr.ts';
import { BUILTIN_FORMULAS, type FormulaDef } from '../lib/formulas.ts';
import { esc, toast, $ } from '../ui.ts';

const fmt = (x: number) => (!isFinite(x) ? String(x) : Math.abs(x) >= 1e9 || (Math.abs(x) < 1e-6 && x !== 0) ? x.toExponential(6) : String(+x.toFixed(6)));

export function render(view: HTMLElement) {
  let userFormulas: FormulaDef[] = [];
  let selected: FormulaDef | null = null;
  let history: { e: string; r: string }[] = [];
  let ans = 0;

  view.innerHTML = `
  <div class="split2">
    <div class="card"><h2>เครื่องคิดเลข</h2>
      <input id="expr" class="calc-display" placeholder="เช่น 120 * 1.852 หรือ sqrt(2) หรือ ans/60" autocomplete="off" />
      <div id="calcRes" class="calc-result">0</div>
      <div class="keypad">
        ${['7', '8', '9', '÷', '(', '4', '5', '6', '×', ')', '1', '2', '3', '-', '^', '0', '.', 'ans', '+', '%', 'sind(', 'cosd(', 'sqrt(', 'C', '⌫'].map((k) => `<button class="key ${/[÷×\-+^%]/.test(k) ? 'op' : ''}" data-k="${k}">${k}</button>`).join('')}
        <button class="key eq" data-k="=">=</button>
      </div>
      <div id="hist" class="hist"></div>
      <details class="small"><summary>ฟังก์ชันที่ใช้ได้</summary><p class="mono">${Object.keys(FUNCTIONS).join(', ')}, pi, e · ฟังก์ชันลงท้าย d = ใช้หน่วยองศา (sind, cosd, tand, asind, acosd, atand, atan2d)</p></details>
    </div>
    <div class="card"><div class="row between"><h2>คลังสูตร</h2><button class="btn primary" id="newF">+ สูตรใหม่</button></div>
      <input id="fq" placeholder="ค้นหาสูตร…" />
      <div id="flist" class="flist"></div>
    </div>
  </div>
  <div class="card" id="fpanel" style="display:none"></div>`;

  const exprEl = $<HTMLInputElement>('#expr', view), res = $('#calcRes', view);
  const evalNow = (commit = false) => {
    const s = exprEl.value.trim();
    if (!s) { res.textContent = '0'; return; }
    try {
      const r = calc(s, { ans });
      res.textContent = '= ' + fmt(r); res.classList.remove('err');
      if (commit) { history.unshift({ e: s, r: fmt(r) }); history = history.slice(0, 30); ans = r; setLocal('calcHistory', history); drawHist(); exprEl.value = ''; res.textContent = '= ' + fmt(r); }
    } catch (e: any) { res.textContent = commit ? e.message : '…'; res.classList.toggle('err', commit); }
  };
  exprEl.addEventListener('input', () => evalNow());
  exprEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') evalNow(true); });
  view.querySelector('.keypad')!.addEventListener('click', (e) => {
    const k = ((e.target as HTMLElement).closest('[data-k]') as HTMLElement)?.dataset.k; if (!k) return;
    if (k === '=') return evalNow(true);
    if (k === 'C') exprEl.value = '';
    else if (k === '⌫') exprEl.value = exprEl.value.slice(0, -1);
    else exprEl.value += k;
    evalNow();
  });
  const drawHist = () => { $('#hist', view).innerHTML = history.map((h, i) => `<div class="hrow" data-h="${i}"><span class="mono">${esc(h.e)}</span><b>= ${esc(h.r)}</b></div>`).join(''); };
  $('#hist', view).addEventListener('click', (e) => { const d = (e.target as HTMLElement).closest('[data-h]') as HTMLElement; if (d) { exprEl.value = history[+d.dataset.h!].r; evalNow(); } });
  getLocal('calcHistory', []).then((h: any) => { history = h; if (h[0]) ans = +h[0].r || 0; drawHist(); });

  // ---------- formula library ----------
  const allF = () => [...userFormulas, ...BUILTIN_FORMULAS];
  async function loadUser() { userFormulas = (await all<FormulaDef>('formulas')).sort((a, b) => a.name.localeCompare(b.name)); drawList(); }
  function drawList() {
    const q = $<HTMLInputElement>('#fq', view).value.trim().toLowerCase();
    const groups: Record<string, FormulaDef[]> = {};
    for (const f of allF()) {
      if (q && !(f.name + ' ' + f.body + ' ' + f.category).toLowerCase().includes(q)) continue;
      (groups[f.builtin ? f.category : '⭐ สูตรของฉัน' + (f.category ? ' · ' + f.category : '')] ||= []).push(f);
    }
    $('#flist', view).innerHTML = Object.entries(groups).sort(([a], [b]) => (a.startsWith('⭐') ? -1 : b.startsWith('⭐') ? 1 : 0)).map(([g, fs]) => `<h4>${esc(g)}</h4>` + fs.map((f) => `<div class="fitem ${selected?.id === f.id ? 'current' : ''}" data-f="${esc(f.id)}">${esc(f.name)}</div>`).join('')).join('') || '<p class="muted">ไม่พบสูตร</p>';
  }
  $('#fq', view).addEventListener('input', drawList);
  $('#flist', view).addEventListener('click', (e) => {
    const d = (e.target as HTMLElement).closest('[data-f]') as HTMLElement; if (!d) return;
    selected = allF().find((f) => f.id === d.dataset.f) || null; drawList(); showFormula();
  });
  $('#newF', view).addEventListener('click', () => editFormula({ id: uuid(), name: '', category: '', body: '# dist: ระยะทาง (NM)\n# speed: ความเร็ว (kt)\n# burn: อัตราสิ้นเปลือง (ต่อชม.)\ntime_h = dist / speed\nfuel = time_h * burn', note: '' }));

  const panel = $('#fpanel', view);
  async function showFormula() {
    const f = selected; if (!f) { panel.style.display = 'none'; return; }
    panel.style.display = '';
    let cf;
    try { cf = compileFormula(f.body); } catch (e: any) { panel.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const saved = (await getLocal<Record<string, Record<string, number>>>('formulaInputs', {}))[f.id] || {};
    panel.innerHTML = `<div class="row between"><h3>${esc(f.name)}</h3><div class="row">
        ${f.builtin ? `<button class="btn" id="dupF">ทำสำเนาเพื่อแก้ไข</button>` : `<button class="btn" id="editF">แก้ไข</button><button class="btn danger" id="delF">ลบ</button>`}</div></div>
      ${f.note ? `<p class="muted">${esc(f.note)}</p>` : ''}
      <div class="split2"><div><h4>ค่าที่ป้อน</h4><div class="grid2">${cf.inputs.map((v) => `<label>${esc(cf!.labels[v] || v)} <span class="muted mono small">${esc(v)}</span><input data-in="${esc(v)}" type="number" inputmode="decimal" step="any" value="${saved[v] ?? ''}" /></label>`).join('')}</div></div>
      <div><h4>ผลลัพธ์</h4><div id="fout"></div></div></div>
      <details class="small"><summary>ดูสูตร</summary><pre class="mono">${esc(f.body)}</pre></details>`;
    const run = () => {
      const inputs: Record<string, number> = {}; let missing = false;
      panel.querySelectorAll<HTMLInputElement>('[data-in]').forEach((i) => { if (i.value === '') missing = true; else inputs[i.dataset.in!] = +i.value; });
      const out = $('#fout', panel);
      if (missing) { out.innerHTML = '<p class="muted">กรอกค่าให้ครบ</p>'; return; }
      try {
        const r = runFormula(cf!, inputs);
        out.innerHTML = cf!.outputs.map((o) => `<div class="fres"><span>${esc(cf!.labels[o] || o)} <span class="muted mono small">${esc(o)}</span></span><b>${fmt(r[o])}</b></div>`).join('');
        getLocal<Record<string, any>>('formulaInputs', {}).then((all) => { all[f.id] = inputs; setLocal('formulaInputs', all); });
      } catch (e: any) { out.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    };
    panel.querySelectorAll('[data-in]').forEach((i) => i.addEventListener('input', run));
    run();
    $('#dupF', panel)?.addEventListener('click', () => editFormula({ ...f, id: uuid(), builtin: false, name: f.name + ' (ของฉัน)' }));
    $('#editF', panel)?.addEventListener('click', () => editFormula({ ...f }));
    $('#delF', panel)?.addEventListener('click', async () => { if (confirm('ลบสูตรนี้?')) { await remove('formulas', f.id); selected = null; panel.style.display = 'none'; loadUser(); } });
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function editFormula(f: FormulaDef) {
    panel.style.display = '';
    panel.innerHTML = `<h3>${f.name ? 'แก้ไขสูตร' : 'สร้างสูตรใหม่'}</h3>
      <div class="grid2"><label>ชื่อสูตร<input id="f_name" value="${esc(f.name)}" placeholder="เช่น น้ำมันจากระยะทาง" /></label><label>หมวด<input id="f_cat" value="${esc(f.category || '')}" placeholder="เช่น น้ำมัน" /></label></div>
      <label>สูตร (บรรทัดละ 1 สมการ: ชื่อผลลัพธ์ = นิพจน์)<textarea id="f_body" rows="7" class="mono">${esc(f.body)}</textarea></label>
      <label>หมายเหตุ<input id="f_note" value="${esc(f.note || '')}" /></label>
      <div id="f_check" class="small"></div>
      <p class="muted small">ตัวแปรที่ยังไม่ถูกกำหนดจะกลายเป็นช่องป้อนค่า · บรรทัด <span class="mono"># ชื่อตัวแปร: คำอธิบาย</span> ใช้ตั้งชื่อช่อง · ใช้ + - * / ^ ( ) และฟังก์ชัน เช่น sqrt, sind, cosd, round(x,1) · ไม่ใช้ eval (ปลอดภัย)</p>
      <div class="row"><button class="btn" id="f_cancel">ยกเลิก</button><button class="btn primary" id="f_save">บันทึกสูตร</button></div>`;
    const check = () => {
      try { const c = compileFormula($<HTMLTextAreaElement>('#f_body', panel).value); $('#f_check', panel).innerHTML = `✓ ช่องป้อนค่า: <b>${c.inputs.join(', ') || '-'}</b> · ผลลัพธ์: <b>${c.outputs.join(', ')}</b>`; return true; }
      catch (e: any) { $('#f_check', panel).innerHTML = `<span class="err">${esc(e.message)}</span>`; return false; }
    };
    $('#f_body', panel).addEventListener('input', check); check();
    $('#f_cancel', panel).addEventListener('click', () => (selected ? showFormula() : (panel.style.display = 'none')));
    $('#f_save', panel).addEventListener('click', async () => {
      if (!check()) return;
      const name = $<HTMLInputElement>('#f_name', panel).value.trim();
      if (!name) return toast('ใส่ชื่อสูตร', 'err');
      const rec: FormulaDef = { id: f.id, name, category: $<HTMLInputElement>('#f_cat', panel).value.trim(), body: $<HTMLTextAreaElement>('#f_body', panel).value, note: $<HTMLInputElement>('#f_note', panel).value.trim(), builtin: false, updatedAt: f.updatedAt || 0 };
      await put('formulas', rec as any);
      selected = rec; toast('บันทึกสูตรแล้ว', 'ok'); await loadUser(); showFormula();
    });
  }
  loadUser();
}
