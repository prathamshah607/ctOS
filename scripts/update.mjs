#!/usr/bin/env node
// Refreshes everything that drifts, so nothing has to be edited by hand:
//   1. the fallback Overture release in app.js (from Overture STAC)
//   2. vendored libraries in vendor/ (newest stable release within the SAME major version,
//      downloaded from the npm registry and verified against the registry's sha512 digest)
//   3. the Subresource Integrity hashes in index.html
//   4. taxonomy.csv: Overture's official Places taxonomy (the ~2,300 categories), for the release the docs name
//   5. overture-schema.json: every class / subtype / material list the app filters on, read from Overture's
//      published JSON schemas, plus the taxonomy's top-level groups. The app loads it at startup.
// Usage: node scripts/update.mjs [--check]   (--check changes nothing, exits 1 if updates exist)
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const check = process.argv.includes('--check');
const LIBS = {
  // MapLibre 6 loads dist/maplibre-gl-worker.mjs from beside the main file at runtime; it must ship with it.
  'maplibre-gl': ['dist/maplibre-gl.mjs', 'dist/maplibre-gl-worker.mjs', 'dist/maplibre-gl.css'],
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
  await probe.body?.cancel(); // release the connection; an unread body can keep the process alive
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


// 4. Places taxonomy -------------------------------------------------------------
{
  const mdx = await (await get('https://raw.githubusercontent.com/OvertureMaps/docs/main/docs/guides/places/taxonomy-explorer.mdx')).text();
  const release = mdx.match(/CSV files for the `(\d{4}-\d{2}-\d{2}\.\d+)` release/)?.[1];
  if (!release) throw new Error('Could not find the taxonomy release in the Overture docs; update scripts/update.mjs');
  const csv = await (await get(`https://labs.overturemaps.org/web-tools/taxonomy-explorer/taxonomy/${release}/taxonomy.csv`)).text();
  const lines = csv.trim().split(/\r?\n/);
  if (lines[0] !== 'taxonomy,primary,displayName,level,isBasic,basicCategory' || lines.length < 1000) throw new Error('Downloaded taxonomy.csv has an unexpected shape; refusing to use it.');
  const current = fs.existsSync(path.join(root, 'taxonomy.csv')) ? read('taxonomy.csv') : '';
  const previousRows = current ? current.trim().split(/\r?\n/).length : 0;
  if (previousRows && lines.length < previousRows * 0.9) throw new Error(`Safety stop: taxonomy shrank from ${previousRows} to ${lines.length} rows. Review by hand.`);
  if (current !== csv.trim() + '\n' && current !== csv) {
    write('taxonomy.csv', csv.endsWith('\n') ? csv : `${csv}\n`);
    changes.push(`Places taxonomy → ${release} (${lines.length - 1} categories)`);
  }
  const sha = createHash('sha256').update(fs.readFileSync(path.join(root, 'taxonomy.csv'))).digest('hex');
  const month = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${release.slice(0, 10)}T00:00:00Z`));
  let readme = read('README.md');
  readme = readme
    .replace(/[\d,]+-category Places taxonomy \([^)]*\)/, `${(lines.length - 1).toLocaleString('en-US')}-category Places taxonomy (${month})`)
    .replace(/for release `[\d.-]+`; SHA-256: `[0-9a-f]{64}`/, `for release \`${release}\`; SHA-256: \`${sha}\``);
  write('README.md', readme);
  globalThis.taxonomy = { release, lines };
}

// 5. Overture schema vocabulary --------------------------------------------------
{
  const raw = 'https://raw.githubusercontent.com/OvertureMaps/schema/main/packages';
  const load = async file => (await (await get(`${raw}/${file}`)).json()).$defs;
  const [infra, water, landUse, landCover, division, building, segment] = await Promise.all([
    load('overture-schema-theme-base/tests/infrastructure_baseline_schema.json'),
    load('overture-schema-theme-base/tests/water_baseline_schema.json'),
    load('overture-schema-theme-base/tests/land_use_baseline_schema.json'),
    load('overture-schema-theme-base/tests/land_cover_baseline_schema.json'),
    load('overture-schema-theme-divisions/tests/division_baseline_schema.json'),
    load('overture-schema-theme-buildings/tests/building_baseline_schema.json'),
    load('overture-schema-theme-transportation/tests/segment_baseline_schema.json'),
  ]);
  const values = (defs, name) => {
    const list = defs?.[name]?.enum;
    if (!Array.isArray(list) || !list.length || !list.every(v => typeof v === 'string' && /^[a-z0-9][a-z0-9_.\-]{0,63}$/.test(v))) throw new Error(`Schema enum ${name} is missing or malformed; update scripts/update.mjs`);
    return list;
  };
  const placeGroups = globalThis.taxonomy.lines.slice(1).map(line => line.split(',')).filter(cols => cols[3] === '0').map(cols => ({ id: cols[1], label: cols[2] }));
  const schema = {
    roadClass: values(segment, 'RoadClass'),
    railClass: values(segment, 'RailClass'),
    buildingSubtype: values(building, 'BuildingSubtype'),
    buildingClass: values(building, 'BuildingClass'),
    facadeMaterial: values(building, 'FacadeMaterial'),
    infrastructureSubtype: values(infra, 'InfrastructureSubtype'),
    infrastructureClass: values(infra, 'InfrastructureClass'),
    waterSubtype: values(water, 'WaterSubtype'),
    waterClass: values(water, 'WaterClass'),
    landUseSubtype: values(landUse, 'LandUseSubtype'),
    landUseClass: values(landUse, 'LandUseClass'),
    landCoverSubtype: values(landCover, 'LandCoverSubtype'),
    divisionSubtype: values(division, 'DivisionSubtype'),
    roofShape: values(building, 'RoofShape'),
    placeGroups,
    taxonomyRelease: globalThis.taxonomy.release,
    taxonomyCount: globalThis.taxonomy.lines.length - 1,
  };
  const previous = fs.existsSync(path.join(root, 'overture-schema.json')) ? JSON.parse(read('overture-schema.json')) : {};
  for (const [key, list] of Object.entries(schema)) {
    const was = previous[key];
    if (!Array.isArray(was) || !Array.isArray(list)) continue;
    const removed = was.filter(v => !JSON.stringify(list).includes(JSON.stringify(v))).length;
    if (removed > Math.max(5, was.length * 0.25)) throw new Error(`Safety stop: ${key} would lose ${removed} of ${was.length} values. Review by hand.`);
  }
  const text = `${JSON.stringify(schema, null, 2)}\n`;
  const file = 'overture-schema.json';
  const before = fs.existsSync(path.join(root, file)) ? read(file) : '';
  if (before !== text) {
    const old = before ? JSON.parse(before) : {};
    for (const [key, list] of Object.entries(schema)) {
      if (!Array.isArray(list) || typeof list[0] !== 'string') continue;
      const added = list.filter(v => !(old[key] || []).includes(v)), removed = (old[key] || []).filter(v => !list.includes(v));
      if (added.length || removed.length) changes.push(`${key}: ${[...added.map(v => `+${v}`), ...removed.map(v => `-${v}`)].join(' ')}`);
    }
    write(file, text);
    if (!changes.some(c => c.startsWith('overture-schema'))) changes.push('overture-schema.json refreshed');
  }
}

if (changes.length) console.log(changes.map(c => `- ${c}`).join('\n'));
else console.log('Everything is up to date.');
// Exit explicitly so a lingering keep-alive socket can never hang CI.
process.exit(check && changes.length ? 1 : 0);
