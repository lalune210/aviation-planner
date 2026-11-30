// Download OurAirports CSVs (public domain) and reduce them to compact JSON bundled with the app.
// Usage: node scripts/build-datasets.mjs [localDirWithCsvs]
import fs from 'node:fs'; import path from 'node:path';
import { OA_BASE, DATASETS, REDUCERS } from '../src/lib/ourairports.ts';
const outDir = new URL('../public/data/', import.meta.url).pathname;
fs.mkdirSync(outDir, { recursive: true });
const local = process.argv[2];
const meta = {};
for (const [name, file] of Object.entries(DATASETS)) {
  let text, lastMod = null;
  if (local && fs.existsSync(path.join(local, file))) { text = fs.readFileSync(path.join(local, file), 'utf8'); lastMod = fs.statSync(path.join(local, file)).mtime.toUTCString(); }
  else { const r = await fetch(OA_BASE + file); if (!r.ok) throw new Error(file + ' ' + r.status); text = await r.text(); lastMod = r.headers.get('last-modified'); }
  const { fn, fields } = REDUCERS[name];
  const rows = fn(text);
  const out = { source: 'OurAirports (public domain) ' + OA_BASE + file, generated: new Date().toISOString(), sourceLastModified: lastMod, fields, rows };
  const json = JSON.stringify(out);
  fs.writeFileSync(path.join(outDir, name + '.json'), json);
  meta[name] = { count: rows.length, bytes: Buffer.byteLength(json), generated: out.generated, sourceLastModified: lastMod };
  console.log(name, rows.length, 'rows', (Buffer.byteLength(json) / 1e6).toFixed(2), 'MB');
}
fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 1));
