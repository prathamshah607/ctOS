const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const html = read('index.html');

test('every vendored asset referenced by index.html matches its integrity hash', () => {
  const tags = [...html.matchAll(/(?:src|href)="\.\/(vendor\/[^"]+)" integrity="([^"]+)"/g)];
  assert.ok(tags.length >= 3);
  for (const [, file, integrity] of tags) {
    const actual = `sha384-${crypto.createHash('sha384').update(fs.readFileSync(path.join(root, file))).digest('base64')}`;
    assert.equal(integrity, actual, `${file} is out of sync; run node scripts/update.mjs`);
  }
});

test('page loads no third-party scripts or styles', () => {
  const loaded = [...html.matchAll(/<script[^>]+src="([^"]+)"/g), ...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)];
  assert.ok(loaded.length >= 4);
  for (const [, url] of loaded) assert.doesNotMatch(url, /^(https?:)?\/\//, `external resource ${url}`);
  assert.doesNotMatch(read('app.js'), /^import .*https?:/m);
  assert.doesNotMatch(html, /<script(?![^>]*(?:src=|type="application\/ld\+json"))[^>]*>/, 'inline script');
});

test('meta CSP matches the CSP in _headers and stays strict', () => {
  const meta = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  const header = read('_headers').match(/Content-Security-Policy: (.+)/)[1];
  assert.equal(header, `${meta}; frame-ancestors 'none'`);
  for (const directive of ["default-src 'none'", "object-src 'none'", "base-uri 'none'", "script-src 'self'"]) assert.ok(meta.includes(directive), directive);
  assert.doesNotMatch(meta, /script-src[^;]*(unsafe-inline|unsafe-eval|\*)/);
});

test('every file revalidates, so a deploy reaches visitors on their next load', () => {
  const rules = read('_headers').match(/^\s*Cache-Control:.*$/gim) || [];
  assert.deepEqual(rules.map(rule => rule.trim()), ['Cache-Control: no-cache'], 'one Cache-Control rule, no-cache, under /*');
  assert.match(read('_headers'), /^\/\*\n(?:  .*\n)*  Cache-Control: no-cache$/m);
});

test('vendored versions are recorded and the vetted release is well formed', () => {
  const versions = JSON.parse(read('vendor/versions.json'));
  assert.deepEqual(Object.keys(versions).sort(), ['earcut', 'maplibre-gl', 'pmtiles']);
  assert.match(read('app.js'), /^const VETTED_RELEASE = '\d{4}-\d{2}-\d{2}\.\d+';$/m);
});

test('vendored MapLibre ships the worker file it loads at runtime', () => {
  assert.ok(fs.existsSync(path.join(root, 'vendor/maplibre-gl-worker.mjs')));
});
