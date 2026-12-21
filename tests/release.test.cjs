// The browser must stay on the release the weekly gates vetted, and leave it only when Overture has deleted its tiles.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load-app.cjs');

function storage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key), data };
}
// tiles: release -> HTTP status of its base.pmtiles (or 'offline' to throw); latest: what STAC names.
function browser({ local = {}, tiles = {}, latest = '2027-01-20.0' } = {}) {
  const calls = [];
  let reloads = 0;
  const localStorage = storage(local), sessionStorage = storage();
  const fetch = async url => {
    calls.push(url);
    if (url === 'https://stac.overturemaps.org/catalog.json') return { ok: true, status: 200, json: async () => ({ latest }) };
    const release = url.match(/\/(\d{4}-\d{2}-\d{2}\.\d+)\/base\.pmtiles$/)?.[1];
    const status = tiles[release] ?? 206;
    if (status === 'offline') throw new TypeError('Failed to fetch');
    return { ok: status >= 200 && status < 300, status, body: { cancel: async () => {} } };
  };
  const app = loadApp({ localStorage, sessionStorage, fetch, location: { reload: () => { reloads++; } } });
  return { ...app, localStorage, calls, reloads: () => reloads };
}

test('a first visit, and a visit with an old STAC-era cache, start on the vetted release', () => {
  const { evaluate, localStorage } = browser({ local: { 'groundwork-overture-release': '2027-05-01.0' } });
  assert.equal(evaluate('startRelease()'), evaluate('VETTED_RELEASE'));
  assert.equal(localStorage.getItem('groundwork-overture-release'), null, 'the old cache that bypassed the gates is cleared');
});

test('an override is honoured only for the vetted release it replaced', () => {
  const vetted = loadApp().evaluate('VETTED_RELEASE');
  const current = browser({ local: { 'ctos-release-override': JSON.stringify({ vetted, release: '2027-01-20.0' }) } });
  assert.equal(current.evaluate('startRelease()'), '2027-01-20.0');
  const stale = browser({ local: { 'ctos-release-override': JSON.stringify({ vetted: '2020-01-01.0', release: '2027-01-20.0' }) } });
  assert.equal(stale.evaluate('startRelease()'), vetted, 'a newer deploy brings its own vetted release');
  assert.equal(stale.localStorage.getItem('ctos-release-override'), null);
  const hostile = browser({ local: { 'ctos-release-override': JSON.stringify({ vetted, release: '../../evil' }) } });
  assert.equal(hostile.evaluate('startRelease()'), vetted);
  const broken = browser({ local: { 'ctos-release-override': '{not json' } });
  assert.equal(broken.evaluate('startRelease()'), vetted);
});

test('a map error does not switch releases while the vetted tiles still exist', async () => {
  const b = browser();
  b.evaluate('activeRelease = VETTED_RELEASE');
  await b.evaluate('recoverRelease()');
  assert.equal(b.reloads(), 0);
  assert.equal(b.localStorage.getItem('ctos-release-override'), null);
  assert.ok(!b.calls.includes('https://stac.overturemaps.org/catalog.json'), 'STAC is not even asked');
});

test('a map error while offline does not switch releases', async () => {
  const vetted = loadApp().evaluate('VETTED_RELEASE');
  const b = browser({ tiles: { [vetted]: 'offline' } });
  b.evaluate('activeRelease = VETTED_RELEASE');
  await b.evaluate('recoverRelease()');
  assert.equal(b.reloads(), 0);
  assert.equal(b.localStorage.getItem('ctos-release-override'), null);
});

test('when Overture has deleted the vetted release, the app moves to the newest one once', async () => {
  const vetted = loadApp().evaluate('VETTED_RELEASE');
  const b = browser({ tiles: { [vetted]: 404 }, latest: '2027-01-20.0' });
  b.evaluate('activeRelease = VETTED_RELEASE');
  await b.evaluate('recoverRelease()');
  assert.equal(b.reloads(), 1);
  assert.deepEqual(JSON.parse(b.localStorage.getItem('ctos-release-override')), { vetted, release: '2027-01-20.0' });
  await b.evaluate('recoverRelease()');
  assert.equal(b.reloads(), 1, 'at most one attempt per session');
});

test('a release the tile host reports as gone (410) counts as deleted too', async () => {
  const vetted = loadApp().evaluate('VETTED_RELEASE');
  const b = browser({ tiles: { [vetted]: 410 }, latest: '2027-01-20.0' });
  b.evaluate('activeRelease = VETTED_RELEASE');
  await b.evaluate('recoverRelease()');
  assert.equal(b.reloads(), 1);
  assert.deepEqual(JSON.parse(b.localStorage.getItem('ctos-release-override')), { vetted, release: '2027-01-20.0' });
});

test('the app does not move to a newest release whose tiles are missing too', async () => {
  const vetted = loadApp().evaluate('VETTED_RELEASE');
  const b = browser({ tiles: { [vetted]: 403, '2027-01-20.0': 404 } });
  b.evaluate('activeRelease = VETTED_RELEASE');
  await b.evaluate('recoverRelease()');
  assert.equal(b.reloads(), 0);
});
