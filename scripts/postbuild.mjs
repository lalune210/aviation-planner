// After `vite build`: inject precache list into sw.js and copy the static app to ./app (kept folder).
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const root = new URL('..', import.meta.url).pathname;
const dist = path.join(root, 'dist'), app = path.join(root, 'app');
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : files.push(path.relative(dist, p).split(path.sep).join('/')); } })(dist);
const precache = ['./', ...files.filter((f) => f !== 'sw.js').map((f) => './' + f)];
const hash = crypto.createHash('sha1');
for (const f of files) hash.update(fs.readFileSync(path.join(dist, f)));
const version = hash.digest('hex').slice(0, 10);
const swp = path.join(dist, 'sw.js');
fs.writeFileSync(swp, fs.readFileSync(swp, 'utf8').replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(precache)));
fs.rmSync(app, { recursive: true, force: true });
fs.cpSync(dist, app, { recursive: true });
console.log(`precache ${precache.length} files, version ${version}; copied to app/`);
// sanity check: the generated service worker must parse
new Function(fs.readFileSync(path.join(app, 'sw.js'), 'utf8').replace(/^\s*importScripts.*$/m, ''));
