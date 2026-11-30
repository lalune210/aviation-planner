// Pluggable sync layer. Providers store one JSON snapshot remotely; merge is LWW per record.
import { snapshot, applySnapshot, getLocal, setLocal, type Snapshot } from './db.ts';

export interface SyncProvider {
  id: string; label: string;
  isConfigured(): Promise<boolean>;
  pull(): Promise<Snapshot | null>;
  push(snap: Snapshot): Promise<void>;
}

const GIST_FILE = 'aviation-planner-sync.json';
const GIST_DESC = 'Aviation Planner sync data (private, do not edit)';

/** GitHub Gist provider – token (gist scope) is stored only in this device's IndexedDB. */
export class GistProvider implements SyncProvider {
  id = 'gist'; label = 'GitHub Gist (secret gist)';
  private async cfg() { return getLocal<{ token?: string; gistId?: string }>('sync.gist', {}); }
  async isConfigured() { return !!(await this.cfg()).token; }
  private async api(path: string, init: RequestInit = {}) {
    const { token } = await this.cfg();
    const r = await fetch('https://api.github.com' + path, {
      ...init,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(init.headers || {}) },
      cache: 'no-store'
    });
    if (!r.ok) throw new Error(`GitHub API ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json();
  }
  private async findGistId(): Promise<string | null> {
    const c = await this.cfg();
    if (c.gistId) return c.gistId;
    for (let page = 1; page <= 5; page++) {
      const list = await this.api(`/gists?per_page=100&page=${page}`);
      const g = list.find((x: any) => x.files && x.files[GIST_FILE]);
      if (g) { await setLocal('sync.gist', { ...c, gistId: g.id }); return g.id; }
      if (list.length < 100) break;
    }
    return null;
  }
  async pull(): Promise<Snapshot | null> {
    const id = await this.findGistId();
    if (!id) return null;
    const g = await this.api(`/gists/${id}`);
    const f = g.files?.[GIST_FILE];
    if (!f) return null;
    let content = f.content;
    if (f.truncated && f.raw_url) content = await (await fetch(f.raw_url, { cache: 'no-store' })).text();
    return content ? JSON.parse(content) : null;
  }
  async push(snap: Snapshot) {
    const c = await this.cfg();
    const body = { description: GIST_DESC, files: { [GIST_FILE]: { content: JSON.stringify(snap) } } };
    const id = await this.findGistId();
    if (id) await this.api(`/gists/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
    else {
      const g = await this.api('/gists', { method: 'POST', body: JSON.stringify({ ...body, public: false }) });
      await setLocal('sync.gist', { ...c, gistId: g.id });
    }
  }
}

// Registry: add e.g. a SupabaseProvider here later implementing the same interface.
export const PROVIDERS: Record<string, SyncProvider> = { gist: new GistProvider() };

export type SyncState = { status: 'off' | 'idle' | 'syncing' | 'error' | 'offline' | 'pending'; message?: string; lastSync?: number };
let state: SyncState = { status: 'off' };
const subs = new Set<(s: SyncState) => void>();
export const onSyncState = (fn: (s: SyncState) => void) => { subs.add(fn); fn(state); return () => subs.delete(fn); };
const setState = (s: Partial<SyncState>) => { state = { ...state, ...s }; subs.forEach((f) => f(state)); };

export async function activeProvider(): Promise<SyncProvider | null> {
  const id = await getLocal<string>('sync.provider', '');
  const p = PROVIDERS[id];
  return p && (await p.isConfigured()) ? p : null;
}

let running: Promise<void> | null = null;
export async function syncNow(): Promise<void> {
  if (running) return running;
  running = (async () => {
    const p = await activeProvider();
    const lastSync = await getLocal<number>('sync.last', 0);
    if (!p) { setState({ status: 'off', lastSync }); return; }
    if (!navigator.onLine) { setState({ status: (await getLocal('syncDirty', false)) ? 'pending' : 'offline', lastSync, message: 'ออฟไลน์ – จะซิงค์เมื่อกลับมาออนไลน์' }); return; }
    setState({ status: 'syncing', message: 'กำลังซิงค์…' });
    try {
      const remote = await p.pull();
      let needPush = true;
      if (remote) {
        const r = await applySnapshot(remote);
        needPush = r.remoteNeedsUpdate;
      }
      if (needPush) await p.push(await snapshot());
      await setLocal('syncDirty', false);
      const now = Date.now();
      await setLocal('sync.last', now);
      setState({ status: 'idle', lastSync: now, message: 'ซิงค์แล้ว' });
    } catch (e: any) {
      setState({ status: 'error', message: e.message || String(e) });
    }
  })().finally(() => { running = null; });
  return running;
}

let timer: any = null;
/** Call after local edits: debounced sync when online, otherwise stays queued (syncDirty flag). */
export function scheduleSync(delay = 4000) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (await activeProvider()) {
      if (navigator.onLine) syncNow(); else setState({ status: 'pending', message: 'มีข้อมูลรอซิงค์ (ออฟไลน์)' });
    }
  }, delay);
}

export function initSync() {
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', async () => { if (await activeProvider()) setState({ status: (await getLocal('syncDirty', false)) ? 'pending' : 'offline', message: 'ออฟไลน์' }); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 5 * 60 * 1000);
  syncNow();
}
