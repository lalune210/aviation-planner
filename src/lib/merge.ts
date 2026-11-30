export interface SyncRecord { id: string; updatedAt: number; deleted?: boolean; [k: string]: any }

/** Last-write-wins merge per record id by updatedAt (tombstones included). */
export function mergeLWW(local: SyncRecord[], remote: SyncRecord[]) {
  const map = new Map<string, SyncRecord>();
  for (const r of local) map.set(r.id, r);
  const toLocal: SyncRecord[] = [];
  let remoteNeedsUpdate = false;
  const remoteIds = new Set<string>();
  for (const r of remote) {
    remoteIds.add(r.id);
    const l = map.get(r.id);
    if (!l || r.updatedAt > l.updatedAt) { map.set(r.id, r); toLocal.push(r); }
    else if (l.updatedAt > r.updatedAt) remoteNeedsUpdate = true;
  }
  for (const l of local) if (!remoteIds.has(l.id)) remoteNeedsUpdate = true;
  return { merged: [...map.values()], toLocal, remoteNeedsUpdate };
}

