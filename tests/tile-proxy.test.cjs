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
  const priorities = [];
  const fetch = async (url, options = {}) => {
    calls.push(url);
    priorities.push(options.priority);
    return url.startsWith(S3) ? response(206, { 'content-length': '4' }) : proxy(url, options);
  };
  class FetchSource {
    constructor(url) { this.url = url; }
    async getBytes() { calls.push(`FetchSource ${this.url}`); return { data: new ArrayBuffer(4) }; }
  }
  const app = loadApp({ localStorage, fetch, Headers, Request, AbortController, location: { hostname: 'ctos2k.pages.dev', origin: ORIGIN }, pmtiles: { FetchSource } });
  return { ...app, calls, priorities, localStorage };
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
// `gate`, if given, is a promise every response waits for.
function mergingSite(gate) {
  const ranges = [];
  const fetch = async (url, init = {}) => {
    const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(init.headers.get('range'));
    ranges.push(`${a}-${b}`);
    await gate;
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const body = new Uint8Array(Number(b) - Number(a) + 1).map((_, i) => (Number(a) + i) % 251).buffer;
    return response(206, { 'x-tile-proxy': '1', 'content-length': String(body.byteLength) }, body);
  };
  const app = loadApp({ localStorage: storage(), fetch, Headers, Request, AbortController, DOMException, location: { hostname: 'ctos2k.pages.dev', origin: ORIGIN }, pmtiles: { FetchSource: class {} } });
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

test('a download already sent finishes even when every caller has left, and the next caller gets it without a new request', async () => {
  let release;
  const { tiles, ranges } = mergingSite(new Promise(resolve => { release = resolve; }));
  const leaving = new AbortController();
  const first = tiles.getBytes(1000, 100, leaving.signal);
  await new Promise(resolve => setTimeout(resolve, 30)); // past the merge window: the request is out
  assert.deepEqual(ranges, ['1000-1099']);
  leaving.abort();
  await assert.rejects(first, { name: 'AbortError' });
  const next = tiles.getBytes(1000, 100); // joins the download still running
  release();
  assert.deepEqual(bytesOf(await next), expected(1000, 100));
  assert.deepEqual(ranges, ['1000-1099']);
});

test('prefetch downloads ask for low priority; map tiles, and prefetch ranges the map also wants, ask for high', async () => {
  const app = site({ proxy: () => response(206, { 'x-tile-proxy': '1', 'content-length': '4' }) });
  const tiles = source(app);
  const prefetch = new AbortController().signal;
  app.context.prefetchSignal = prefetch;
  app.evaluate('prefetchController = { signal: prefetchSignal }');
  await tiles.getBytes(100, 4, prefetch);
  await tiles.getBytes(10000000, 4, new AbortController().signal);
  const shared = tiles.getBytes(20000000, 4, prefetch);
  const map = tiles.getBytes(20000000, 4, new AbortController().signal);
  await Promise.all([shared, map]);
  assert.deepEqual(app.priorities, ['low', 'high', 'high']);
});

// A proxy whose answers are held until the test lets them go. Each request is logged by its range.
function heldProxy() {
  const sent = [];
  const waiting = new Map();
  const proxy = (url, options) => {
    const range = options.headers.get('range');
    const [a, b] = range.slice(6).split('-').map(Number);
    sent.push(range);
    return new Promise(resolve => waiting.set(range, () => resolve(response(206, { 'x-tile-proxy': '1', 'content-length': String(b - a + 1) }, new ArrayBuffer(b - a + 1)))));
  };
  return { proxy, sent, answer: range => waiting.get(range)() };
}
const tick = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
const MB = 1024 * 1024;

const range = (start, length) => `bytes=${start}-${start + length - 1}`;
// Fills every download slot with small ranges far apart (so they are not merged), held until answered.
async function fillSlots(app, tiles, held) {
  const cap = app.evaluate('TILE_MAX_IN_FLIGHT');
  const fillers = [];
  for (let i = 0; i < cap; i++) fillers.push({ at: (i + 1) * 100 * MB, promise: tiles.getBytes((i + 1) * 100 * MB, 1000, new AbortController().signal) });
  await tick();
  assert.equal(held.sent.length, cap);
  return fillers;
}

test('never more downloads at once than TILE_MAX_IN_FLIGHT; the rest wait', async () => {
  const held = heldProxy();
  const app = site({ proxy: held.proxy });
  const tiles = source(app);
  const cap = app.evaluate('TILE_MAX_IN_FLIGHT');
  await fillSlots(app, tiles, held);
  tiles.getBytes(5000, 1000, new AbortController().signal);
  await tick();
  assert.equal(held.sent.length, cap);
  held.answer(held.sent[0]);
  await tick();
  assert.equal(held.sent.length, cap + 1);
  assert.equal(held.sent.at(-1), range(5000, 1000));
});

test('when a slot frees, the smallest waiting range goes first', async () => {
  const held = heldProxy();
  const app = site({ proxy: held.proxy });
  const tiles = source(app);
  await fillSlots(app, tiles, held);
  tiles.getBytes(10 * MB, 1782579, new AbortController().signal);
  tiles.getBytes(30 * MB, 20000, new AbortController().signal);
  await tick();
  held.answer(held.sent[0]);
  await tick();
  assert.equal(held.sent.at(-1), range(30 * MB, 20000));
  held.answer(held.sent[1]);
  await tick(800); // its hold: 0.7 s for 0.7 MB over TILE_HOLD_FREE_BYTES
  assert.equal(held.sent.at(-1), range(10 * MB, 1782579));
});

test('a waiting range the map gives up on is never downloaded', async () => {
  const held = heldProxy();
  const app = site({ proxy: held.proxy });
  const tiles = source(app);
  const cap = app.evaluate('TILE_MAX_IN_FLIGHT');
  await fillSlots(app, tiles, held);
  const controller = new AbortController();
  const big = tiles.getBytes(10 * MB, 3 * MB, controller.signal);
  await tick();
  controller.abort();
  await assert.rejects(big, { name: 'AbortError' });
  for (const sent of held.sent.slice()) held.answer(sent);
  await tick();
  assert.equal(held.sent.length, cap);
  assert.ok(!held.sent.includes(range(10 * MB, 3 * MB)));
});

test('a big range that has waited long enough goes before a newer small one', async () => {
  const held = heldProxy();
  const app = site({ proxy: held.proxy });
  const tiles = source(app);
  await fillSlots(app, tiles, held);
  tiles.getBytes(10 * MB, 1 * MB, new AbortController().signal);
  await tick(1300); // 1.3 s of waiting counts as 1.3 MB smaller
  tiles.getBytes(30 * MB, 20000, new AbortController().signal);
  await tick();
  held.answer(held.sent[0]);
  await tick();
  assert.equal(held.sent.at(-1), range(10 * MB, 1 * MB));
});

test('a range only prefetch wants goes after a map range of the same size', async () => {
  const held = heldProxy();
  const app = site({ proxy: held.proxy });
  const tiles = source(app);
  await fillSlots(app, tiles, held);
  const prefetch = new AbortController().signal;
  app.context.prefetchSignal = prefetch;
  app.evaluate('prefetchController = { signal: prefetchSignal }');
  tiles.getBytes(10 * MB, 50000, prefetch);
  tiles.getBytes(30 * MB, 50000, new AbortController().signal);
  await tick();
  held.answer(held.sent[0]);
  await tick();
  assert.equal(held.sent.at(-1), range(30 * MB, 50000));
});

test('a big range waits its hold even with slots free, and is dropped if the map moves on during it', async () => {
  const held = heldProxy();
  const app = site({ proxy: held.proxy });
  const tiles = source(app);
  const passed = new AbortController();
  const skipped = tiles.getBytes(10 * MB, 8 * MB, passed.signal); // a zoom 5 tile the map flies past
  const stopped = tiles.getBytes(30 * MB, 1782579, new AbortController().signal); // a 1.7 MB tile it stays on
  await tick(300);
  assert.deepEqual(held.sent, []);
  passed.abort();
  await assert.rejects(skipped, { name: 'AbortError' });
  await tick(600);
  assert.deepEqual(held.sent, [range(30 * MB, 1782579)]);
  held.answer(held.sent[0]);
  await stopped;
  await tick(2000);
  assert.deepEqual(held.sent, [range(30 * MB, 1782579)]);
});
