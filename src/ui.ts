export const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
export const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll(sel)) as T[];
export const num = (v: any, d = 0) => (v == null || v === '' || !isFinite(+v) ? '' : (+v).toFixed(d));
export const numOr = (v: any, d = 0, dash = '–') => (v == null || v === '' || !isFinite(+v) ? dash : (+v).toFixed(d));

export function toast(msg: string, kind: 'ok' | 'err' | 'info' = 'info', ms = 3500) {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + kind; t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

const getPath = (o: any, p: string) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o: any, p: string, v: any) {
  const ks = p.split('.'); const last = ks.pop()!;
  const tgt = ks.reduce((a, k) => (a[k] ??= {}), o);
  tgt[last] = v;
}
/**
 * Two-way bind inputs having data-bind="path" (data-type="number" for numbers) to obj.
 * Calls onChange(path) after each change.
 */
export function bind(root: HTMLElement, obj: any, onChange: (path: string, el: HTMLElement) => void, listen = true) {
  for (const el of $$<HTMLInputElement>('[data-bind]', root)) {
    const p = el.dataset.bind!;
    const v = getPath(obj, p);
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = v == null ? '' : String(v);
  }
  if (!listen) return () => {};
  const handler = (ev: Event) => {
    const el = ev.target as HTMLInputElement;
    const p = el.dataset?.bind; if (!p) return;
    let v: any = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.type === 'number') v = el.value.trim() === '' ? null : +el.value.replace(',', '.');
    if (el.dataset.type === 'number' && v != null && !isFinite(v)) return;
    if (el.dataset.upper != null && typeof v === 'string') v = v.toUpperCase();
    setPath(obj, p, v);
    onChange(p, el);
  };
  root.addEventListener('change', handler);
  return () => root.removeEventListener('change', handler);
}

export function download(filename: string, text: string, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function pickFile(accept = '.json,application/json'): Promise<string | null> {
  return new Promise((res) => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept;
    i.onchange = async () => res(i.files?.[0] ? await i.files[0].text() : null);
    i.click();
  });
}
