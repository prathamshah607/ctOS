#!/usr/bin/env node
// Refreshes everything that drifts, so nothing has to be edited by hand:
//   1. the fallback Overture release in app.js (from Overture STAC)
//   2. vendored libraries in vendor/ (newest stable release within the SAME major version,
//      downloaded from the npm registry and verified against the registry's sha512 digest)
//   3. the Subresource Integrity hashes in index.html
// Usage: node scripts/update.mjs [--check]   (--check changes nothing, exits 1 if updates exist)
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const check = process.argv.includes('--check');
const LIBS = {
  'maplibre-gl': ['dist/maplibre-gl.mjs', 'dist/maplibre-gl.css'],
  pmtiles: ['dist/pmtiles.js'],
  earcut: ['dist/earcut.min.js'],
};
const RELEASE_RE = /^\d{4}-\d{2}-\d{2}\.\d+$/;
const changes = [];
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const write = (file, text) => { if (!check) fs.writeFileSync(path.join(root, file), text); };
const get = async (url, init) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000), ...init });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
};
const semver = v => v.split('.').map(Number);
const newer = (a, b) => { const [x, y] = [semver(a), semver(b)]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

// 1. Overture release ---------------------------------------------------------
{
  const { latest } = await (await get('https://stac.overturemaps.org/catalog.json')).json();
  if (!RELEASE_RE.test(latest)) throw new Error(`Unexpected release string: ${latest}`);
  // Only adopt a release whose tiles are actually published.
  const probe = await fetch(`https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/${latest}/base.pmtiles`, { headers: { Range: 'bytes=0-0' } });
  if (!probe.ok) throw new Error(`Release ${latest} has no tiles yet (HTTP ${probe.status}); skipping.`);
  const app = read('app.js');
  const next = app.replace(/(const FALLBACK_RELEASE = ')[^']*(')/, `$1${latest}$2`);
  if (next !== app) { write('app.js', next); changes.push(`Overture release → ${latest}`); }
  const readme = read('README.md');
  const nextReadme = readme.replace(/(or `)\d{4}-\d{2}-\d{2}\.\d+(` on a first visit)/, `$1${latest}$2`);
  if (nextReadme !== readme) write('README.md', nextReadme);
}

// 2. Vendored libraries ---------------------------------------------------------
const versionsFile = 'vendor/versions.json';
const versions = JSON.parse(read(versionsFile));
for (const [name, files] of Object.entries(LIBS)) {
  const current = versions[name];
  const meta = await (await get(`https://registry.npmjs.org/${name}`, { headers: { Accept: 'application/vnd.npm.install-v1+json' } })).json();
  const candidates = Object.keys(meta.versions).filter(v => /^\d+\.\d+\.\d+$/.test(v) && semver(v)[0] === semver(current)[0]);
  const best = candidates.reduce((a, b) => (newer(b, a) ? b : a), current);
  if (best === current) continue;
  const { tarball, integrity } = meta.versions[best].dist;
  const bytes = Buffer.from(await (await get(tarball)).arrayBuffer());
  const [algo, expected] = integrity.split('-');
  if (createHash(algo).update(bytes).digest('base64') !== expected) throw new Error(`${name}@${best}: tarball digest mismatch`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctos-'));
  fs.writeFileSync(path.join(tmp, 'pkg.tgz'), bytes);
  execFileSync('tar', ['-xzf', path.join(tmp, 'pkg.tgz'), '-C', tmp]);
  for (const file of files) {
    const from = path.join(tmp, 'package', file);
    if (!fs.existsSync(from)) throw new Error(`${name}@${best} no longer ships ${file}; update scripts/update.mjs`);
    if (!check) fs.copyFileSync(from, path.join(root, 'vendor', path.basename(file)));
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  versions[name] = best;
  changes.push(`${name} ${current} → ${best}`);
}
write(versionsFile, `${JSON.stringify(versions, null, 2)}\n`);

// 3. SRI hashes -------------------------------------------------------------------
if (!check) {
  let html = read('index.html');
  for (const file of fs.readdirSync(path.join(root, 'vendor')).filter(f => /\.(js|css|mjs)$/.test(f))) {
    const hash = `sha384-${createHash('sha384').update(fs.readFileSync(path.join(root, 'vendor', file))).digest('base64')}`;
    html = html.replace(new RegExp(`(\\./vendor/${file.replace(/\./g, '\\.')}" integrity=")[^"]*`), `$1${hash}`);
  }
  write('index.html', html);
}

if (changes.length) console.log(changes.map(c => `- ${c}`).join('\n'));
else console.log('Everything is up to date.');
if (check && changes.length) process.exit(1);
