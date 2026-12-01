// Airport/runway/frequency/navaid datasets: bundled JSON (works offline from first install) +
// background refresh from OurAirports into IndexedDB when online.
import { cacheGet, cacheSet, getLocal, setLocal } from './db.ts';
import { OA_BASE, DATASETS, REDUCERS, type DatasetName, type DatasetFile } from './ourairports.ts';

export interface DatasetStatus { name: DatasetName; source: string; count: number; origin: 'bundled' | 'updated'; generated: string; sourceLastModified?: string | null; lastCheck?: number; error?: string }
const mem = new Map<DatasetName, Promise<DatasetFile>>();
const listeners = new Set<() => void>();
export const onDatasetChange = (f: () => void) => { listeners.add(f); return () => listeners.delete(f); };

export function getDataset(name: DatasetName): Promise<DatasetFile> {
  if (!mem.has(name)) mem.set(name, (async () => {
    const stored = await cacheGet<DatasetFile>('datasets', name);
    if (stored?.rows?.length) return stored;
    const r = await fetch(new URL(`data/${name}.json`, document.baseURI).href);
    return r.json();
  })());
  return mem.get(name)!;
}

export async function datasetStatus(): Promise<DatasetStatus[]> {
  const checks = await getLocal<Record<string, { at: number; error?: string }>>('datasets.check', {});
  const out: DatasetStatus[] = [];
  for (const name of Object.keys(DATASETS) as DatasetName[]) {
    const stored = await cacheGet<DatasetFile>('datasets', name);
    const d = await getDataset(name);
    out.push({ name, source: OA_BASE + DATASETS[name], count: d.rows.length, origin: stored ? 'updated' : 'bundled', generated: d.generated, sourceLastModified: d.sourceLastModified, lastCheck: checks[name]?.at, error: checks[name]?.error });
  }
  return out;
}

let running: Promise<number> | null = null;
/**
 * Check OurAirports for newer data. Uses a cheap HEAD (Last-Modified is CORS-readable) and only downloads
 * when the source changed AND our copy is older than `minAgeDays` (or force). Parsing runs in a Web Worker.
 */
export function updateDatasets(opts: { force?: boolean; ignoreAge?: boolean; minAgeDays?: number; onProgress?: (msg: string) => void } = {}): Promise<number> {
  if (running) return running;
  running = (async () => {
    if (!navigator.onLine) return 0;
    const conn = (navigator as any).connection;
    if (!opts.force && conn?.saveData) return 0;
    const checks = await getLocal<Record<string, { at: number; error?: string }>>('datasets.check', {});
    let updated = 0;
    for (const name of Object.keys(DATASETS) as DatasetName[]) {
      const url = OA_BASE + DATASETS[name];
      try {
        const cur = await getDataset(name);
        const head = await fetch(url, { method: 'HEAD', cache: 'no-store' });
        const lm = head.headers.get('last-modified');
        const changed = !cur.sourceLastModified || (lm && Date.parse(lm) > Date.parse(cur.sourceLastModified));
        const ageDays = (Date.now() - Date.parse(cur.generated)) / 864e5;
        if (opts.force || (changed && (opts.ignoreAge || ageDays >= (opts.minAgeDays ?? 7)))) {
          opts.onProgress?.(`กำลังอัปเดต ${name}…`);
          const text = await (await fetch(url, { cache: 'no-store' })).text();
          const rows = await reduceInWorker(name, text);
          if (rows.length < cur.rows.length * 0.8) throw new Error(`ข้อมูลใหม่น้อยผิดปกติ (${rows.length}) – ไม่แทนที่`);
          const file: DatasetFile = { source: 'OurAirports (public domain) ' + url, generated: new Date().toISOString(), sourceLastModified: lm, fields: REDUCERS[name].fields, rows };
          await cacheSet('datasets', name, file);
          mem.set(name, Promise.resolve(file));
          updated++;
        }
        checks[name] = { at: Date.now() };
      } catch (e: any) { checks[name] = { at: Date.now(), error: e.message || String(e) }; }
    }
    await setLocal('datasets.check', checks);
    if (updated) listeners.forEach((f) => f());
    return updated;
  })().finally(() => { running = null; });
  return running;
}

function reduceInWorker(name: DatasetName, text: string): Promise<any[][]> {
  return new Promise((res, rej) => {
    const w = new Worker(new URL('./dataset-worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => { w.terminate(); e.data.error ? rej(new Error(e.data.error)) : res(e.data.rows); };
    w.onerror = (e) => { w.terminate(); rej(new Error(e.message)); };
    w.postMessage({ name, text });
  });
}
export const resetDatasetMemo = () => mem.clear();
