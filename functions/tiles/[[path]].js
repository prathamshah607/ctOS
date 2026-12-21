// Cloudflare Pages Function: /tiles/<release>/<theme>.pmtiles forwards to the same file in Overture's public S3 bucket.
// Visitors then connect only to Cloudflare (nearby, HTTP/2, many requests at once), and Cloudflare fetches from S3.
// Only Overture release archives are forwarded; anything else is a 404.
const S3_TILE_ROOT = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles';
const PATH_PATTERN = /^\d{4}-\d{2}-\d{2}\.\d+\/[a-z_]+\.pmtiles$/;
const REQUEST_HEADERS = ['range', 'if-match', 'if-none-match', 'if-range'];
const RESPONSE_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];

export async function onRequest({ request, params }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  const path = Array.isArray(params.path) ? params.path.join('/') : String(params.path || '');
  if (!PATH_PATTERN.test(path)) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const upstream = await fetch(`${S3_TILE_ROOT}/${path}`, { method: request.method, headers });

  const out = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  return new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers: out });
}
