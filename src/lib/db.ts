import { openDB, type IDBPDatabase } from 'idb';
import { mergeLWW, type SyncRecord } from './merge.ts';
export { mergeLWW };

export const SYNC_STORES = ['trips', 'aircraft', 'formulas', 'logbook'] as const;
export const CACHE_STORES = ['datasets', 'wx', 'airspace', 'tracks', 'notam'] as const;
export type SyncStore = (typeof SYNC_STORES)[number];
export type { SyncRecord };

let dbp: Promise<IDBPDatabase> | null = null;
export function db() {
  if (!dbp) dbp = openDB('aviation-planner', 2, {
    upgrade(d) {
      const has = (n: string) => d.objectStoreNames.contains(n);
      for (const s of SYNC_STORES) if (!has(s)) d.createObjectStore(s, { keyPath: 'id' });
      if (!has('local')) d.createObjectStore('local'); // key-value, device-only (settings, sync config, offline areas)
      if (!has('elev')) d.createObjectStore('elev');   // elevation cache
      for (const s of CACHE_STORES) if (!has(s)) d.createObjectStore(s); // device-only caches (datasets, weather, airspace, GPS tracks, NOTAM)
    },
    blocked() { console.warn('DB upgrade blocked by another open tab'); }
  });
  return dbp;
}

export const uuid = () => (crypto as any).randomUUID ? crypto.randomUUID() :
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); });

type Listener = (store: string) => void;
const listeners = new Set<Listener>();
export const onChange = (fn: Listener) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (s: string) => listeners.forEach((l) => l(s));

export async function all<T = SyncRecord>(store: SyncStore, includeDeleted = false): Promise<T[]> {
  const rows = (await (await db()).getAll(store)) as SyncRecord[];
  return (includeDeleted ? rows : rows.filter((r) => !r.deleted)) as any;
}
export async function get<T = SyncRecord>(store: SyncStore, id: string): Promise<T | undefined> {
  const r = await (await db()).get(store, id);
  return r && !r.deleted ? r : undefined;
}
/** Save a record locally; bumps updatedAt and marks the sync queue dirty. */
export async function put<T extends SyncRecord>(store: SyncStore, rec: T, opts: { silent?: boolean } = {}): Promise<T> {
  rec.updatedAt = Math.max(Date.now(), (rec.updatedAt || 0) + 1);
  await (await db()).put(store, JSON.parse(JSON.stringify(rec)));
  await setLocal('syncDirty', true);
  if (!opts.silent) emit(store);
  return rec;
}
/** Soft-delete (tombstone) so the deletion syncs to other devices. */
export async function remove(store: SyncStore, id: string) {
  const d = await db();
  const r = await d.get(store, id);
  if (!r) return;
  await d.put(store, { id, updatedAt: Math.max(Date.now(), r.updatedAt + 1), deleted: true });
  await setLocal('syncDirty', true);
  emit(store);
}
/** Write a record exactly as given (used by sync/import, keeps updatedAt). */
export async function putRaw(store: SyncStore, rec: SyncRecord) { await (await db()).put(store, rec); }
export const emitChange = emit;

export async function getLocal<T = any>(key: string, def?: T): Promise<T> {
  const v = await (await db()).get('local', key);
  return v === undefined ? (def as T) : v;
}
export async function setLocal(key: string, v: any) { await (await db()).put('local', v, key); }

export async function getElev(key: string) { return (await db()).get('elev', key); }
export async function setElev(key: string, v: any) { await (await db()).put('elev', v, key); }

// ---------- merge (last-write-wins per record) ----------
export interface Snapshot { app: 'aviation-planner'; schema: 1; exportedAt: number; records: Record<SyncStore, SyncRecord[]> }

export async function snapshot(): Promise<Snapshot> {
  const records = {} as Record<SyncStore, SyncRecord[]>;
  for (const s of SYNC_STORES) records[s] = await all(s, true);
  return { app: 'aviation-planner', schema: 1, exportedAt: Date.now(), records };
}

/** Merge a snapshot into local DB. Returns whether the remote copy is stale (needs push). */
export async function applySnapshot(snap: Snapshot): Promise<{ changed: number; remoteNeedsUpdate: boolean; merged: Snapshot }> {
  if (!snap || snap.app !== 'aviation-planner') throw new Error('ไฟล์ไม่ใช่ข้อมูลของ Aviation Planner');
  let changed = 0, remoteNeedsUpdate = false;
  const merged = { app: 'aviation-planner', schema: 1, exportedAt: Date.now(), records: {} } as Snapshot;
  for (const s of SYNC_STORES) {
    const local = await all(s, true);
    const r = mergeLWW(local, snap.records?.[s] || []);
    for (const rec of r.toLocal) await putRaw(s, rec);
    changed += r.toLocal.length; remoteNeedsUpdate ||= r.remoteNeedsUpdate;
    merged.records[s] = r.merged;
    if (r.toLocal.length) emit(s);
  }
  return { changed, remoteNeedsUpdate, merged };
}

// ---------- device-only caches ----------
export type CacheStore = (typeof CACHE_STORES)[number];
export async function cacheGet<T = any>(store: CacheStore, key: string): Promise<T | undefined> { return (await db()).get(store, key); }
export async function cacheSet(store: CacheStore, key: string, v: any) { await (await db()).put(store, v, key); }
export async function cacheDel(store: CacheStore, key: string) { await (await db()).delete(store, key); }
export async function cacheKeys(store: CacheStore): Promise<string[]> { return (await (await db()).getAllKeys(store)) as string[]; }
export async function cacheAll<T = any>(store: CacheStore): Promise<T[]> { return (await (await db()).getAll(store)) as T[]; }
export async function elevCount() { return (await (await db()).count('elev')); }
