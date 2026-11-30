// Map layer definitions + offline tile download into Cache Storage (served by the service worker).
export interface LayerDef { id: string; name: string; url: string; subdomains?: string; maxZoom: number; attribution: string; bulkOk: boolean }
export const LAYERS: LayerDef[] = [
  { id: 'osm', name: 'OpenStreetMap', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19, bulkOk: false,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
  { id: 'esri', name: 'ดาวเทียม (Esri World Imagery)', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', maxZoom: 18, bulkOk: true,
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community' },
  { id: 'topo', name: 'ภูมิประเทศ (OpenTopoMap)', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', subdomains: 'abc', maxZoom: 17, bulkOk: true,
    attribution: 'Map data: &copy; OpenStreetMap contributors, SRTM | Style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)' }
];
export const TILE_CACHE = 'ap-tiles-v1';
export const MAX_TILES = 4000;

const lon2x = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat: number, z: number) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); };
export interface BBox { south: number; west: number; north: number; east: number }

export function tileList(b: BBox, zMin: number, zMax: number) {
  const out: { z: number; x: number; y: number }[] = [];
  for (let z = zMin; z <= zMax; z++) {
    const x0 = lon2x(b.west, z), x1 = lon2x(b.east, z), y0 = lat2y(Math.min(85, b.north), z), y1 = lat2y(Math.max(-85, b.south), z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
  }
  return out;
}
/** Canonical URL used as cache key (subdomain removed so any a/b/c request hits the cache). */
export function tileUrl(l: LayerDef, t: { z: number; x: number; y: number }) {
  return l.url.replace('{s}.', '').replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y));
}

export async function downloadTiles(l: LayerDef, b: BBox, zMin: number, zMax: number, onProgress: (done: number, total: number, failed: number) => void, signal?: AbortSignal) {
  const tiles = tileList(b, zMin, zMax);
  if (tiles.length > MAX_TILES) throw new Error(`จำนวน tile ${tiles.length} เกินขีดจำกัด ${MAX_TILES} – ลดระดับซูมหรือพื้นที่`);
  const cache = await caches.open(TILE_CACHE);
  let done = 0, failed = 0, i = 0;
  const worker = async () => {
    while (i < tiles.length && !signal?.aborted) {
      const t = tiles[i++];
      const url = tileUrl(l, t);
      try {
        if (!(await cache.match(url))) {
          const fetchUrl = l.subdomains ? l.url.replace('{s}', l.subdomains[(t.x + t.y) % l.subdomains.length]).replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y)) : url;
          const r = await fetch(fetchUrl, { mode: 'cors' });
          if (!r.ok) throw new Error(String(r.status));
          await cache.put(url, r);
        }
      } catch { failed++; }
      done++; onProgress(done, tiles.length, failed);
    }
  };
  await Promise.all([worker(), worker(), worker()]); // polite concurrency
  return { total: tiles.length, failed };
}
export async function deleteTiles(l: LayerDef, b: BBox, zMin: number, zMax: number) {
  const cache = await caches.open(TILE_CACHE);
  for (const t of tileList(b, zMin, zMax)) await cache.delete(tileUrl(l, t));
}
export async function storageEstimate() {
  try { const e = await navigator.storage.estimate(); return e; } catch { return null; }
}
