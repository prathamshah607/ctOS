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

// ---- Merging neighbouring ranges -------------------------------------------
// fetch stub for the proxy that serves `bytes=a-b` from a fake archive whose byte i is i % 251, and records each range.
function mergingSite() {
  const ranges = [];
  const fetch = async (url, init = {}) => {
    const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(init.headers.get('range'));
    ranges.push(`${a}-${b}`);
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const body = new Uint8Array(Number(b) - Number(a) + 1).map((_, i) => (Number(a) + i) % 251).buffer;
    return response(206, { 'x-tile-proxy': '1', 'content-length': String(body.byteLength) }, body);
  };
  const app = loadApp({ localStorage: storage(), fetch, Headers, AbortController, DOMException, location: { hostname: 'ctos2k.pages.dev', origin: ORIGIN }, pmtiles: { FetchSource: class {} } });
  return { tiles: source(app), ranges };
}
const bytesOf = result => [...new Uint8Array(result.data)];
const expected = (offset, length) => Array.from({ length }, (_, i) => (offset + i) % 251);

test('ranges asked for together that sit side by side are fetched as one request, and each gets its own bytes', async () => {
  const { tiles, ranges } = mergingSite();
  const far = 50 * 1024 * 1024;
  const [a, b, c, d] = await Promise.all([tiles.getBytes(1000, 100), tiles.getBytes(1100, 50), tiles.getBytes(1150 + 4096, 10), tiles.getBytes(far, 20)]);
  assert.deepEqual(ranges.sort(), [`1000-${1150 + 4096 + 9}`, `${far}-${far + 19}`].sort());
  assert.deepEqual(bytesOf(a), expected(1000, 100));
  assert.deepEqual(bytesOf(b), expected(1100, 50));
  assert.deepEqual(bytesOf(c), expected(1150 + 4096, 10));
  assert.deepEqual(bytesOf(d), expected(far, 20));
});

test('the header read at offset 0 is never merged, and a merged request stays under the size cap', async () => {
  const { tiles, ranges } = mergingSite();
  const max = 4 * 1024 * 1024;
  await Promise.all([tiles.getBytes(0, 16384), tiles.getBytes(16384, 100), tiles.getBytes(16484, max)]);
  assert.deepEqual(ranges.sort(), ['0-16383', '16384-16483', `16484-${16484 + max - 1}`].sort());
});

test('a merged download goes on while any of its callers still wants it', async () => {
  const { tiles, ranges } = mergingSite();
  const gone = new AbortController();
  gone.abort();
  const leaving = new AbortController();
  const first = tiles.getBytes(1000, 100, leaving.signal);
  const second = tiles.getBytes(1100, 100);
  leaving.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.deepEqual(bytesOf(await second), expected(1100, 100));
  await assert.rejects(tiles.getBytes(5000, 10, gone.signal), { name: 'AbortError' });
  assert.deepEqual(ranges, ['1100-1199']);
});

// ---- The Pages Function's Cloudflare cache ---------------------------------
const { pathToFileURL } = require('node:url');
const path = require('node:path');
async function proxyFunction() {
  const { onRequest } = await import(pathToFileURL(path.join(__dirname, '..', 'functions', 'tiles', '[[path]].js')));
  const store = new Map();
  const upstream = [];
  globalThis.caches = { default: { match: async key => store.get(key.url)?.clone(), put: async (key, value) => { store.set(key.url, new Response(await value.arrayBuffer(), value)); } } };
  globalThis.fetch = async (url, init) => {
    upstream.push(`${url} ${init.headers.get('range') || ''}`);
    return new Response('abcd', { status: 206, headers: { 'content-range': 'bytes 10-13/999', 'content-length': '4', etag: '"e1"' } });
  };
  const call = async range => {
    const waits = [];
    const request = new Request(`${ORIGIN}/tiles/2026-12-16.0/base.pmtiles`, { headers: range ? { range } : {} });
    const reply = await onRequest({ request, params: { path: ['2026-12-16.0', 'base.pmtiles'] }, waitUntil: p => waits.push(p) });
    const text = await reply.text();
    await Promise.all(waits);
    return { reply, text };
  };
  return { call, upstream, store };
}

test('the proxy serves a repeated range from the Cloudflare cache, with the same status and headers', async t => {
  const saved = { caches: globalThis.caches, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, saved));
  const { call, upstream } = await proxyFunction();
  const first = await call('bytes=10-13');
  const second = await call('bytes=10-13');
  assert.equal(upstream.length, 1);
  for (const { reply, text } of [first, second]) {
    assert.equal(reply.status, 206);
    assert.equal(text, 'abcd');
    assert.equal(reply.headers.get('content-range'), 'bytes 10-13/999');
    assert.equal(reply.headers.get('etag'), '"e1"');
    assert.equal(reply.headers.get('x-tile-proxy'), '1');
    assert.equal(reply.headers.get('cache-control'), 'no-store');
  }
  assert.equal(first.reply.headers.get('x-tile-cache'), 'miss');
  assert.equal(second.reply.headers.get('x-tile-cache'), 'hit');
});

test('the proxy never caches the one-byte release probe or a request without a plain range', async t => {
  const saved = { caches: globalThis.caches, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, saved));
  const { call, upstream, store } = await proxyFunction();
  for (const range of ['bytes=0-0', 'bytes=0-0', 'bytes=10-', undefined]) await call(range);
  assert.equal(upstream.length, 4);
  assert.equal(store.size, 0);
});
