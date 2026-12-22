// Cloudflare Pages Function: /tiles/<release>/<theme>.pmtiles forwards to the same file in Overture's public S3 bucket.
// Visitors then connect only to Cloudflare (nearby, HTTP/2, many requests at once), and Cloudflare fetches from S3.
// Only Overture release archives are forwarded; anything else is a 404.
// Every response this function sends carries `x-tile-proxy: 1`. When the account's daily Functions request quota is
// used up, Cloudflare answers /tiles/ itself (a static page or an error page) without that header; app.js sees it is
// missing and fetches tiles straight from S3 until the quota resets at midnight UTC.
//
// Byte ranges are also kept in the Cloudflare data centre's cache, so the next visitor there who needs the same range
// gets it without the trip to S3 in us-west-2. A cache hit still runs this function and still counts against the
// quota; it saves time, not requests. A release's files never change, so a cached range cannot go stale, but each is
// kept only CACHE_SECONDS so that a release Overture has deleted stops being served soon after. One-byte ranges are
// never cached: app.js asks for one to learn whether a release still exists (releaseHasTiles).
// `x-tile-cache: hit` or `miss` on a response says which way it went.
const S3_TILE_ROOT = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles';
const PATH_PATTERN = /^\d{4}-\d{2}-\d{2}\.\d+\/[a-z_]+\.pmtiles$/;
const REQUEST_HEADERS = ['range', 'if-match', 'if-none-match', 'if-range'];
const RESPONSE_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];
const MARKER = { 'x-tile-proxy': '1' };
const CACHE_SECONDS = 86400;
const MAX_CACHED_BYTES = 8 * 1024 * 1024;

// The cache key for a plain `bytes=a-b` request worth caching, or null.
function cacheKey(request, path) {
  if (request.method !== 'GET' || ['if-match', 'if-none-match', 'if-range'].some(name => request.headers.has(name))) return null;
  const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('range') || '');
  if (!range) return null;
  const length = Number(range[2]) - Number(range[1]) + 1;
  if (length <= 1 || length > MAX_CACHED_BYTES) return null;
  return new Request(`${new URL(request.url).origin}/tiles/${path}?bytes=${range[1]}-${range[2]}`);
}

export async function onRequest({ request, params, waitUntil }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD', ...MARKER } });
  const path = Array.isArray(params.path) ? params.path.join('/') : String(params.path || '');
  if (!PATH_PATTERN.test(path)) return new Response('Not found', { status: 404, headers: MARKER });

  const out = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...MARKER });
  const key = cacheKey(request, path);
  const cache = key && globalThis.caches?.default;
  if (cache) {
    // The cached copy is a 200 (the Cache API refuses to store a 206) carrying the original headers.
    const hit = await cache.match(key).catch(() => null);
    if (hit) {
      for (const name of RESPONSE_HEADERS) {
        const value = hit.headers.get(name === 'content-range' ? 'x-content-range' : name);
        if (value) out.set(name, value);
      }
      out.set('x-tile-cache', 'hit');
      return new Response(hit.body, { status: 206, headers: out });
    }
  }

  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  let upstream;
  try { upstream = await fetch(`${S3_TILE_ROOT}/${path}`, { method: request.method, headers }); }
  catch { return new Response('Upstream unavailable', { status: 502, headers: MARKER }); } // keep the marker: the quota is fine

  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  let body = request.method === 'HEAD' ? null : upstream.body;
  if (cache) {
    out.set('x-tile-cache', 'miss');
    if (upstream.status === 206 && upstream.headers.get('content-range') && body) {
      const [forVisitor, forCache] = body.tee();
      body = forVisitor;
      const stored = new Headers({ 'cache-control': `public, max-age=${CACHE_SECONDS}` });
      for (const name of RESPONSE_HEADERS) {
        const value = upstream.headers.get(name);
        if (value) stored.set(name === 'content-range' ? 'x-content-range' : name, value);
      }
      const put = cache.put(key, new Response(forCache, { status: 200, headers: stored })).catch(() => {});
      if (waitUntil) waitUntil(put);
    }
  }
  return new Response(body, { status: upstream.status, headers: out });
}
