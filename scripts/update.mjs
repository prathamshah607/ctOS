#!/usr/bin/env node
// Refreshes everything that drifts, so nothing has to be edited by hand:
//   1. VETTED_RELEASE in app.js: the newest Overture release (from Overture STAC) whose tiles exist for every theme
//      the app reads. Each theme's PMTiles header and metadata are read, and the layer and field names the tiles
//      carry are recorded in overture-schema.json (`tileLayers`), so the tests can check the app against them.
//   2. overture-schema.json: every class / subtype / material / flag list the app filters or classifies on, read from
//      Overture's published JSON schemas at the exact schema version that release was built with, plus the
//      taxonomy's top-level groups. The app loads it at startup.
//   3. The offline fallback copies of the flat class lists in app.js.
//   4. taxonomy.csv: Overture's official Places taxonomy, for the release the docs name.
//   5. Vendored libraries in vendor/: the newest stable release within the SAME major version that has been public
//      for at least COOLDOWN_DAYS, downloaded from the npm registry and verified against the registry's sha512 digest.
//   6. The Subresource Integrity hashes in index.html, and the versions and release named in README.md.
//
// Nothing is written until every step has succeeded, so a failure leaves the working tree exactly as it was.
// Whether the result is safe to ship is decided afterwards by the tests (tests/vocabulary.test.cjs checks every
// hand-written mapping in app.js against the refreshed overture-schema.json).
//
// Usage: node scripts/update.mjs [--check]
// Exit codes: 0 = done (or, with --check, nothing to update); 1 = with --check, updates exist; 2 = the refresh failed.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

// Any failure, including a rejected top-level await, exits 2 with a GitHub annotation and writes nothing.
process.on('uncaughtException', error => {
  console.error(`::error title=Overture refresh failed::${String(error?.message || error).replace(/\r?\n/g, ' ')}`);
  if (error?.stack) console.error(error.stack);
  process.exit(2);
});

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const check = process.argv.includes('--check');
const TILE_ROOT = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles';
const THEMES = ['base', 'buildings', 'transportation', 'divisions', 'places', 'addresses'];
const LIBS = {
  // MapLibre 6 loads dist/maplibre-gl-worker.mjs from beside the main file at runtime; it must ship with it.
  'maplibre-gl': { files: ['dist/maplibre-gl.mjs', 'dist/maplibre-gl-worker.mjs', 'dist/maplibre-gl.css'], readme: 'MapLibre GL JS' },
  pmtiles: { files: ['dist/pmtiles.js'], readme: 'PMTiles' },
  earcut: { files: ['dist/earcut.min.js'], readme: 'Earcut' },
};
// A version must have been on npm this long before it is adopted, so a hijacked or broken publish is usually
// caught and pulled by the ecosystem first.
const COOLDOWN_DAYS = 7;
// The offline fallback lists in app.js and the schema key each mirrors.
const FALLBACK_LISTS = { waterClasses: 'waterClass', facilityClassList: 'infrastructureClass', buildingClasses: 'buildingClass', landUseClasses: 'landUseClass' };
const RELEASE_RE = /^\d{4}-\d{2}-\d{2}\.\d+$/;
const VALUE_RE = /^[a-z0-9][a-z0-9_.\-]{0,63}$/;

const changes = [];
const outputs = new Map(); // repo-relative path -> new contents (string or Buffer)
const fail = message => { throw new Error(message); };
const read = file => (outputs.has(file) ? String(outputs.get(file)) : fs.readFileSync(path.join(root, file), 'utf8'));
const exists = file => outputs.has(file) || fs.existsSync(path.join(root, file));
const stage = (file, contents) => { if (String(contents) !== (exists(file) ? read(file) : null)) outputs.set(file, contents); };
// Replaces exactly one match, or stops: a pattern that silently matches nothing would let a file drift unnoticed.
function replaceOnce(text, pattern, replacement, what) {
  const count = (text.match(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)) || []).length;
  if (count !== 1) fail(`Expected exactly one ${what}, found ${count}; update scripts/update.mjs`);
  return text.replace(pattern, replacement);
}

async function get(url, init = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60000), ...init });
      if (response.ok) return response;
      await response.body?.cancel();
      // 4xx is an answer, not a hiccup: do not retry it.
      if (response.status < 500 || attempt === 3) throw Object.assign(new Error(`${url}: HTTP ${response.status}`), { status: response.status });
    } catch (error) {
      if (error.status || attempt === 3) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, attempt * 3000));
  }
}
const getJson = async (url, init) => (await get(url, init)).json();
const getBytes = async (url, init) => Buffer.from(await (await get(url, init)).arrayBuffer());

const semver = v => v.split('.').map(Number);
const newer = (a, b) => { const [x, y] = [semver(a), semver(b)]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const releaseOrder = (a, b) => { const [da, na] = a.split('.'); const [db, nb] = b.split('.'); return da === db ? Number(na) - Number(nb) : da < db ? -1 : 1; };

// 1. Overture release and its tiles --------------------------------------------------
const app = read('app.js');
const current = app.match(/^const VETTED_RELEASE = '([^']+)';$/m)?.[1] || fail('VETTED_RELEASE not found in app.js; update scripts/update.mjs');
const { latest } = await getJson('https://stac.overturemaps.org/catalog.json');
if (!RELEASE_RE.test(latest || '')) fail(`Unexpected release string from STAC: ${latest}`);
if (releaseOrder(latest, current) < 0) fail(`STAC names ${latest}, which is older than the vetted ${current}; refusing to go backwards.`);
const releaseCatalog = await getJson(`https://stac.overturemaps.org/${latest}/catalog.json`);
const schemaVersion = releaseCatalog['schema:version'];
if (!/^\d+\.\d+\.\d+$/.test(schemaVersion || '')) fail(`Release ${latest} does not name its schema version (schema:version = ${schemaVersion}); update scripts/update.mjs`);

// Reads a PMTiles v3 archive's header and JSON metadata with two range requests, and returns its layers' field names.
async function tileLayers(theme) {
  const url = `${TILE_ROOT}/${latest}/${theme}.pmtiles`;
  let header;
  try { header = await getBytes(url, { headers: { Range: 'bytes=0-126' } }); }
  catch (error) { fail(`Release ${latest} has no ${theme} tiles yet (${error.message}); try again once Overture publishes them.`); }
  if (header.length < 127 || header.subarray(0, 7).toString() !== 'PMTiles' || header[7] !== 3) fail(`${theme}.pmtiles for ${latest} is not a PMTiles v3 archive`);
  const offset = Number(header.readBigUInt64LE(24)), length = Number(header.readBigUInt64LE(32)), compression = header[97];
  if (!length || length > 4 * 1024 * 1024) fail(`${theme}.pmtiles for ${latest} has implausible metadata (${length} bytes)`);
  const raw = await getBytes(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` } });
  const text = compression === 2 ? zlib.gunzipSync(raw) : compression === 1 ? raw : fail(`${theme}.pmtiles uses unsupported metadata compression ${compression}`);
  const layers = JSON.parse(text.toString('utf8')).vector_layers;
  if (!Array.isArray(layers) || !layers.length) fail(`${theme}.pmtiles for ${latest} lists no vector layers`);
  return Object.fromEntries(layers.map(layer => [layer.id, Object.keys(layer.fields || {}).sort()]).sort(([a], [b]) => a.localeCompare(b)));
}
const tiles = Object.fromEntries(await Promise.all(THEMES.map(async theme => [theme, await tileLayers(theme)])));
if (latest !== current) {
  stage('app.js', replaceOnce(app, /^const VETTED_RELEASE = '[^']*';$/m, `const VETTED_RELEASE = '${latest}';`, 'VETTED_RELEASE line in app.js'));
  changes.push(`Overture release ${current} → ${latest} (schema ${schemaVersion})`);
}

// 2. Overture schema vocabulary, at the schema version this release was built with ------------------
async function schemaRoot() {
  for (const tag of [`v${schemaVersion}`, `overture-schema-v${schemaVersion}`]) {
    const base = `https://raw.githubusercontent.com/OvertureMaps/schema/${tag}/packages`;
    try { await get(`${base}/overture-schema-theme-buildings/tests/building_baseline_schema.json`, { method: 'HEAD' }); return base; }
    catch (error) { if (error.status !== 404) throw error; }
  }
  fail(`No tag for Overture schema ${schemaVersion} in OvertureMaps/schema; update scripts/update.mjs`);
}
const schemaBase = await schemaRoot();
const load = async file => (await getJson(`${schemaBase}/${file}_baseline_schema.json`)).$defs || fail(`${file} has no $defs`);
const [infra, water, landUse, landCover, division, divisionArea, building, segment, place] = await Promise.all([
  'overture-schema-theme-base/tests/infrastructure', 'overture-schema-theme-base/tests/water', 'overture-schema-theme-base/tests/land_use',
  'overture-schema-theme-base/tests/land_cover', 'overture-schema-theme-divisions/tests/division', 'overture-schema-theme-divisions/tests/division_area',
  'overture-schema-theme-buildings/tests/building', 'overture-schema-theme-transportation/tests/segment', 'overture-schema-theme-places/tests/place',
].map(load));
const values = (defs, name) => {
  const list = defs?.[name]?.enum;
  if (!Array.isArray(list) || !list.length || !list.every(v => typeof v === 'string' && VALUE_RE.test(v))) fail(`Schema enum ${name} is missing or malformed in schema ${schemaVersion}; update scripts/update.mjs`);
  if (new Set(list).size !== list.length) fail(`Schema enum ${name} repeats a value`);
  return list;
};
// Segment subtypes are not an enum: each *Segment definition pins `subtype` to a constant.
const segmentSubtypes = Object.entries(segment).filter(([name]) => /Segment$/.test(name)).map(([, def]) => {
  const find = node => (node && typeof node === 'object' ? (node.properties?.subtype?.const ?? Object.values(node).map(find).find(Boolean)) : undefined);
  return find(def);
}).filter(Boolean);
if (segmentSubtypes.length < 2 || !segmentSubtypes.every(v => VALUE_RE.test(v))) fail(`Could not read the segment subtypes from schema ${schemaVersion}; update scripts/update.mjs`);

// 3. Places taxonomy ---------------------------------------------------------------
const mdx = await (await get('https://raw.githubusercontent.com/OvertureMaps/docs/main/docs/guides/places/taxonomy-explorer.mdx')).text();
const taxonomyRelease = mdx.match(/CSV files for the `(\d{4}-\d{2}-\d{2}\.\d+)` release/)?.[1] || fail('Could not find the taxonomy release in the Overture docs; update scripts/update.mjs');
const csv = (await (await get(`https://labs.overturemaps.org/web-tools/taxonomy-explorer/taxonomy/${taxonomyRelease}/taxonomy.csv`)).text()).replace(/\r\n/g, '\n').trim();
const lines = csv.split('\n');
if (lines[0] !== 'taxonomy,primary,displayName,level,isBasic,basicCategory' || lines.length < 1000) fail('Downloaded taxonomy.csv has an unexpected shape; refusing to use it.');
const previousCsv = exists('taxonomy.csv') ? read('taxonomy.csv') : '';
const previousRows = previousCsv ? previousCsv.trim().split(/\r?\n/).length : 0;
if (previousRows && lines.length < previousRows * 0.9) fail(`Safety stop: taxonomy shrank from ${previousRows} to ${lines.length} rows. Review by hand.`);
if (previousCsv.trim() !== csv) changes.push(`Places taxonomy → ${taxonomyRelease} (${lines.length - 1} categories)`);
stage('taxonomy.csv', `${csv}\n`);
const placeGroups = lines.slice(1).map(line => line.split(',')).filter(cols => cols[3] === '0').map(cols => ({ id: cols[1], label: cols[2] }));
if (!placeGroups.length || !placeGroups.every(group => VALUE_RE.test(group.id))) fail('Could not read the taxonomy\'s top-level groups');

const schema = {
  release: latest,
  schemaVersion,
  roadClass: values(segment, 'RoadClass'),
  roadSubclass: values(segment, 'RoadSubclass'),
  roadSurface: values(segment, 'RoadSurface'),
  roadFlag: values(segment, 'RoadFlag'),
  railClass: values(segment, 'RailClass'),
  segmentSubtype: segmentSubtypes,
  buildingSubtype: values(building, 'BuildingSubtype'),
  buildingClass: values(building, 'BuildingClass'),
  facadeMaterial: values(building, 'FacadeMaterial'),
  roofShape: values(building, 'RoofShape'),
  infrastructureSubtype: values(infra, 'InfrastructureSubtype'),
  infrastructureClass: values(infra, 'InfrastructureClass'),
  waterSubtype: values(water, 'WaterSubtype'),
  waterClass: values(water, 'WaterClass'),
  landUseSubtype: values(landUse, 'LandUseSubtype'),
  landUseClass: values(landUse, 'LandUseClass'),
  landCoverSubtype: values(landCover, 'LandCoverSubtype'),
  divisionSubtype: values(division, 'DivisionSubtype'),
  divisionAreaClass: values(divisionArea, 'AreaClass'),
  placeOperatingStatus: values(place, 'OperatingStatus'),
  placeGroups,
  taxonomyRelease,
  taxonomyCount: lines.length - 1,
  tileLayers: tiles,
};
const previous = exists('overture-schema.json') ? JSON.parse(read('overture-schema.json')) : {};
const ids = list => list.map(v => (typeof v === 'string' ? v : v.id));
for (const [key, list] of Object.entries(schema)) {
  if (!Array.isArray(list) || !Array.isArray(previous[key])) continue;
  const now = new Set(ids(list)), was = ids(previous[key]);
  const removed = was.filter(v => !now.has(v)), added = ids(list).filter(v => !was.includes(v));
  if (removed.length > Math.max(5, was.length * 0.25)) fail(`Safety stop: ${key} would lose ${removed.length} of ${was.length} values. Review by hand.`);
  if (added.length || removed.length) changes.push(`${key}: ${[...added.map(v => `+${v}`), ...removed.map(v => `-${v}`)].join(' ')}`);
}
for (const [theme, layers] of Object.entries(tiles)) {
  const was = previous.tileLayers?.[theme] || {};
  for (const layer of new Set([...Object.keys(layers), ...Object.keys(was)])) {
    if (!was[layer]) { if (previous.tileLayers) changes.push(`tiles: new layer ${theme}/${layer}`); continue; }
    if (!layers[layer]) { changes.push(`tiles: layer ${theme}/${layer} removed`); continue; }
    const added = layers[layer].filter(f => !was[layer].includes(f)), removed = was[layer].filter(f => !layers[layer].includes(f));
    if (added.length || removed.length) changes.push(`tiles ${theme}/${layer}: ${[...added.map(f => `+${f}`), ...removed.map(f => `-${f}`)].join(' ')}`);
  }
}
stage('overture-schema.json', `${JSON.stringify(schema, null, 2)}\n`);

// Offline fallback lists in app.js mirror the schema exactly.
{
  let text = read('app.js');
  for (const [name, key] of Object.entries(FALLBACK_LISTS)) {
    text = replaceOnce(text, new RegExp(`^const ${name} = \`[^\`]*\`\\.split\\(' '\\);$`, 'm'), `const ${name} = \`${schema[key].join(' ')}\`.split(' ');`, `${name} line in app.js`);
  }
  stage('app.js', text);
}

// 4. Vendored libraries ---------------------------------------------------------------
const versions = JSON.parse(read('vendor/versions.json'));
const vendorFiles = new Map(); // basename -> Buffer
for (const [name, { files }] of Object.entries(LIBS)) {
  const installed = versions[name] || fail(`vendor/versions.json does not record ${name}`);
  const meta = await getJson(`https://registry.npmjs.org/${name}`); // the full document: it carries publish times
  const cutoff = Date.now() - COOLDOWN_DAYS * 86400000;
  const candidates = Object.keys(meta.versions).filter(v => /^\d+\.\d+\.\d+$/.test(v) && semver(v)[0] === semver(installed)[0]
    && !meta.versions[v].deprecated && Date.parse(meta.time?.[v]) < cutoff);
  const best = candidates.reduce((a, b) => (newer(b, a) ? b : a), installed);
  if (best === installed) continue;
  const { tarball, integrity } = meta.versions[best].dist;
  if (!/^sha512-/.test(integrity || '')) fail(`${name}@${best} has no sha512 integrity in the registry`);
  const bytes = await getBytes(tarball);
  if (createHash('sha512').update(bytes).digest('base64') !== integrity.slice(7)) fail(`${name}@${best}: tarball digest mismatch`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctos-'));
  try {
    fs.writeFileSync(path.join(tmp, 'pkg.tgz'), bytes);
    execFileSync('tar', ['-xzf', path.join(tmp, 'pkg.tgz'), '-C', tmp, '--no-same-owner', '--no-same-permissions']);
    for (const file of files) {
      const from = path.join(tmp, 'package', file);
      if (!fs.existsSync(from) || !fs.lstatSync(from).isFile()) fail(`${name}@${best} no longer ships ${file}; update scripts/update.mjs`);
      vendorFiles.set(path.basename(file), fs.readFileSync(from));
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  versions[name] = best;
  changes.push(`${name} ${installed} → ${best}`);
}
for (const [file, bytes] of vendorFiles) outputs.set(`vendor/${file}`, bytes);
stage('vendor/versions.json', `${JSON.stringify(versions, null, 2)}\n`);

// 5. SRI hashes and README -----------------------------------------------------------------
{
  let html = read('index.html');
  for (const file of fs.readdirSync(path.join(root, 'vendor')).filter(f => /\.(js|css|mjs)$/.test(f))) {
    const bytes = vendorFiles.get(file) || fs.readFileSync(path.join(root, 'vendor', file));
    const hash = `sha384-${createHash('sha384').update(bytes).digest('base64')}`;
    html = html.replace(new RegExp(`(\\./vendor/${file.replace(/\./g, '\\.')}" integrity=")[^"]*`), `$1${hash}`);
  }
  stage('index.html', html);

  const sha = createHash('sha256').update(`${csv}\n`).digest('hex');
  const month = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${taxonomyRelease.slice(0, 10)}T00:00:00Z`));
  let readme = read('README.md');
  readme = replaceOnce(readme, /(The map opens on `)\d{4}-\d{2}-\d{2}\.\d+(`, the release)/, `$1${latest}$2`, 'vetted release in README.md');
  readme = replaceOnce(readme, /[\d,]+-category Places taxonomy \([^)]*\)/, `${(lines.length - 1).toLocaleString('en-US')}-category Places taxonomy (${month})`, 'taxonomy summary in README.md');
  readme = replaceOnce(readme, /for release `[\d.-]+`; SHA-256: `[0-9a-f]{64}`/, `for release \`${taxonomyRelease}\`; SHA-256: \`${sha}\``, 'taxonomy hash in README.md');
  for (const [name, { readme: label }] of Object.entries(LIBS)) {
    readme = replaceOnce(readme, new RegExp(`(${label} )\\d+\\.\\d+\\.\\d+(,| are vendored)`), `$1${versions[name]}$2`, `${label} version in README.md`);
  }
  stage('README.md', readme);
}

// Write -----------------------------------------------------------------------------------
if (!check) for (const [file, contents] of outputs) fs.writeFileSync(path.join(root, file), contents);
if (changes.length) console.log(changes.map(c => `- ${c}`).join('\n'));
else console.log(outputs.size ? `Refreshed ${[...outputs.keys()].join(', ')} (no vocabulary or version changes).` : 'Everything is up to date.');
// Exit explicitly so a lingering keep-alive socket can never hang CI.
process.exit(check && outputs.size ? 1 : 0);
