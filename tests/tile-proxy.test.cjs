// On the live site tiles go through the Cloudflare /tiles/ proxy. When the daily Functions quota is used up, Cloudflare
// answers without the proxy's x-tile-proxy marker, and the browser must switch to S3 until midnight UTC.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load-app.cjs');

const S3 = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles';
const ORIGIN = 'https://ctos2k.pages.dev';

function storage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key), data };
}
function response(status, headers = {}, body = new ArrayBuffer(4)) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { ok: status >= 200 && status < 300, status, headers: { get: name => h.get(name.toLowerCase()) ?? null }, body: { cancel: async () => {} }, arrayBuffer: async () => body };
}
// proxy(url): the response the /tiles/ route gives. S3 always answers 206.
function site({ proxy, local = {} }) {
  const calls = [];
  const localStorage = storage(local);
  const fetch = async url => {
    calls.push(url);
    return url.startsWith(S3) ? response(206, { 'content-length': '4' }) : proxy(url);
  };
  class FetchSource {
    constructor(url) { this.url = url; }
    async getBytes() { calls.push(`FetchSource ${this.url}`); return { data: new ArrayBuffer(4) }; }
  }
  const app = loadApp({ localStorage, fetch, Headers, location: { hostname: 'ctos2k.pages.dev', origin: ORIGIN }, pmtiles: { FetchSource } });
  return { ...app, calls, localStorage };
}
const source = app => app.evaluate(`new CachingSource('${ORIGIN}/tiles/2026-12-16.0/base.pmtiles')`);

test('tiles go through the proxy while it answers with its marker', async () => {
  const app = site({ proxy: () => response(206, { 'x-tile-proxy': '1', 'content-length': '4' }) });
  await source(app).fetchWithRetry(0, 4);
  assert.deepEqual(app.calls, [`${ORIGIN}/tiles/2026-12-16.0/base.pmtiles`]);
  assert.equal(app.localStorage.getItem('ctos-tile-direct-until'), null);
});

test('an unmarked answer (quota used up) switches to S3 until midnight UTC, and stays there', async () => {
  for (const status of [200, 404, 429, 503]) {
    const app = site({ proxy: () => response(status, { 'content-type': 'text/html' }) });
    const tiles = source(app);
    await tiles.fetchWithRetry(0, 4);
    await tiles.fetchWithRetry(4, 4);
    assert.deepEqual(app.calls, [`${ORIGIN}/tiles/2026-12-16.0/base.pmtiles`, `FetchSource ${S3}/2026-12-16.0/base.pmtiles`, `FetchSource ${S3}/2026-12-16.0/base.pmtiles`], `HTTP ${status}`);
    const until = new Date(Number(app.localStorage.getItem('ctos-tile-direct-until')));
    assert.equal(until.toISOString().slice(11), '00:00:00.000Z');
    assert.ok(until - Date.now() > 0 && until - Date.now() <= 86400000);
  }
});

test('a marked proxy error is not mistaken for the quota', async () => {
  const app = site({ proxy: () => response(404, { 'x-tile-proxy': '1' }) });
  await assert.rejects(source(app).fetchWithRetry(0, 4), /Bad response code: 404/);
  assert.equal(app.localStorage.getItem('ctos-tile-direct-until'), null);
});

test('a later visit the same day goes straight to S3; after the reset it uses the proxy again', async () => {
  const today = site({ proxy: () => assert.fail('proxy used'), local: { 'ctos-tile-direct-until': String(Date.now() + 60000) } });
  await source(today).fetchWithRetry(0, 4);
  assert.equal(today.evaluate('tileRoot()'), S3);
  const tomorrow = site({ proxy: () => response(206, { 'x-tile-proxy': '1', 'content-length': '4' }), local: { 'ctos-tile-direct-until': String(Date.now() - 1) } });
  assert.equal(tomorrow.evaluate('tileRoot()'), `${ORIGIN}/tiles`);
});

test('the release probe also falls back to S3 when the proxy is out of quota', async () => {
  const app = site({ proxy: () => response(200, { 'content-type': 'text/html' }) });
  assert.equal(await app.evaluate("releaseHasTiles('2026-12-16.0')"), true);
  assert.deepEqual(app.calls, [`${ORIGIN}/tiles/2026-12-16.0/base.pmtiles`, `${S3}/2026-12-16.0/base.pmtiles`]);
});
