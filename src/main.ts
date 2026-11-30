import 'leaflet/dist/leaflet.css';
import './style.css';
import { init, state, selectTrip } from './app.ts';
import { all, onChange } from './lib/db.ts';
import { initSync, onSyncState } from './lib/sync.ts';
import { esc } from './ui.ts';
import type { Trip } from './lib/plan.ts';
import * as trips from './pages/trips.ts';
import * as route from './pages/route.ts';
import * as navlog from './pages/navlog.ts';
import * as wb from './pages/wb.ts';
import * as notes from './pages/notes.ts';
import * as calcPage from './pages/calc.ts';
import * as settings from './pages/settings.ts';
import * as wx from './pages/wx.ts';
import * as airport from './pages/airport.ts';
import * as perf from './pages/perf.ts';
import * as fpl from './pages/fpl.ts';
import * as log from './pages/log.ts';
import { initAutoUpdate } from './lib/autoupdate.ts';
import { saveTrip } from './app.ts';

type Page = { render: (el: HTMLElement) => void | (() => void); needsTrip?: boolean };
const PAGES: Record<string, Page> = { trips, route, navlog, wb, notes, calc: calcPage, settings, wx, airport, perf, fpl, log };
let cleanup: void | (() => void);

export async function renderRoute() {
  const name = (location.hash.replace(/^#\/?/, '') || 'trips').split('?')[0];
  const page = PAGES[name] || trips;
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#/' + name));
  if (typeof cleanup === 'function') cleanup();
  // fresh element per page: drops every listener the previous page attached to it (bind() delegates on the root)
  const old = document.getElementById('view')!;
  const view = old.cloneNode(false) as HTMLElement;
  old.replaceWith(view);
  view.className = 'page-' + name;
  if (page.needsTrip && !state.trip) {
    view.innerHTML = `<div class="card empty"><p>ยังไม่ได้เลือกทริป</p><a class="btn primary" href="#/trips">ไปที่หน้าทริป เพื่อสร้าง/เลือกทริป</a></div>`;
    return;
  }
  cleanup = page.render(view);
}

async function refreshTripSelect() {
  const sel = document.getElementById('tripSelect') as HTMLSelectElement;
  const list = (await all<Trip>('trips')).sort((a, b) => b.updatedAt - a.updatedAt);
  sel.innerHTML = `<option value="">— เลือกทริป —</option>` + list.map((t) => `<option value="${t.id}">${esc(t.name)} ${t.date ? '(' + esc(t.date) + ')' : ''}</option>`).join('');
  sel.value = state.trip?.id || '';
}

function applyTheme() { document.documentElement.dataset.theme = state.settings.theme; }
(window as any).__applyTheme = applyTheme;

async function main() {
  await init();
  applyTheme();
  await refreshTripSelect();
  const sel = document.getElementById('tripSelect') as HTMLSelectElement;
  sel.addEventListener('change', async () => { if (sel.value) { await selectTrip(sel.value); renderRoute(); } });
  onChange((s) => { if (s === 'trips') refreshTripSelect(); });
  window.addEventListener('hashchange', renderRoute);
  window.addEventListener('trip-changed', () => refreshTripSelect());
  window.addEventListener('trip-reloaded', () => {
    // data arrived from sync: re-render unless the user is typing
    const a = document.activeElement as HTMLElement | null;
    if (!a || !/INPUT|TEXTAREA|SELECT/.test(a.tagName)) renderRoute();
  });

  const net = document.getElementById('netBadge')!;
  const upd = () => { net.textContent = navigator.onLine ? '● ออนไลน์' : '○ ออฟไลน์'; net.className = 'badge ' + (navigator.onLine ? 'ok' : 'warn'); };
  window.addEventListener('online', upd); window.addEventListener('offline', upd); upd();
  const sb = document.getElementById('syncBadge')!;
  onSyncState((s) => {
    const map: Record<string, string> = { off: '', idle: '⟳ ซิงค์แล้ว', syncing: '⟳ กำลังซิงค์', error: '⚠ ซิงค์ผิดพลาด', offline: '⟳ รอออนไลน์', pending: '⟳ รอซิงค์' };
    sb.textContent = map[s.status]; sb.title = s.message || ''; sb.style.display = s.status === 'off' ? 'none' : '';
    sb.className = 'badge ' + (s.status === 'error' ? 'err' : s.status === 'idle' ? 'ok' : 'warn');
  });
  initSync();
  renderRoute();
  initAutoUpdate(() => state.trip, () => { saveTrip(); window.dispatchEvent(new Event('trip-reloaded')); });

  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !import.meta.env.DEV) {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      const offer = (w: ServiceWorker | null) => { if (w && navigator.serviceWorker.controller) showUpdateBanner(w); };
      offer(reg.waiting);
      reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); }); });
    }).catch((e) => console.warn('SW registration failed', e));
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
  }
}
function showUpdateBanner(w: ServiceWorker) {
  if (document.getElementById('updBanner')) return;
  const d = document.createElement('div');
  d.id = 'updBanner'; d.className = 'upd-banner no-print';
  d.innerHTML = '🆕 มีแอปเวอร์ชันใหม่ <button class="btn xs primary">อัปเดตเดี๋ยวนี้</button> <button class="btn xs">ภายหลัง</button>';
  const [ok, later] = d.querySelectorAll('button');
  ok.addEventListener('click', () => w.postMessage('skipWaiting'));
  later.addEventListener('click', () => d.remove());
  document.body.appendChild(d);
}
main();
