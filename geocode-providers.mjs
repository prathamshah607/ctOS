// Place-search providers for the top bar. This is for EXPLORING: cities, towns,
// villages, countries, regions, natural features and well-recognised landmarks.
// Adapted from the supplied geocode-providers.js for this standalone app.
const identifiedFetch = (url, options) => fetch(url, { credentials: 'omit', referrerPolicy: 'origin', ...options });
async function readJson(response, maxLength) {
  if (!response.ok) throw new Error(`Geocoder: HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > maxLength) throw new Error('Geocoder response too large');
  return JSON.parse(text);
}

// The public Nominatim instance allows at most one request per second.
let nextNominatimSlot = 0;
async function nominatimSlot(signal) {
  const at = Math.max(Date.now(), nextNominatimSlot);
  nextNominatimSlot = at + 1100;
  const wait = at - Date.now();
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (!wait) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, wait);
    const onAbort = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const clean = (value, maximum = 160) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, maximum) : '';
const humanize = value => clean(value).replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase());
const unique = values => [...new Set(values.map(value => clean(value)).filter(Boolean))];
const validCoordinate = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

const nameKey = value => clean(value).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
const near = (a, b) => Math.abs(a.lat - b.lat) < 0.001 && Math.abs(a.lng - b.lng) < 0.001;

export function mergeWorldResults(groups, limit = 10) {
  const merged = [];
  for (const hit of groups.flat()) {
    const key = nameKey(hit.title || hit.name);
    if (merged.some(other => {
      const otherKey = nameKey(other.title || other.name);
      return near(hit, other) && (otherKey === key || otherKey.includes(key) || key.includes(otherKey));
    })) continue;
    merged.push(hit);
    if (merged.length >= limit) break;
  }
  return merged;
}

function makeHit({ title, area = [], kind, lat, lng, provider, attribution, description, ...extra }) {
  const regions = unique(area).filter(part => part.toLowerCase() !== title.toLowerCase());
  return {
    name: unique([title, ...regions]).join(', '),
    title,
    subtitle: description || [kind, regions.join(', ')].filter(Boolean).join(' · '),
    description, kind, lat, lng, provider, attribution, source: provider, ...extra,
  };
}

/* ----------------------------------------------------------------- Nominatim */
const NOMINATIM_SEARCH = 'https://nominatim.openstreetmap.org/search';

export function nominatimSearchUrl(query, limit = 10) {
  return `${NOMINATIM_SEARCH}?${new URLSearchParams({
    q: clean(query), format: 'jsonv2', limit: String(Math.max(1, Math.min(10, limit))),
    addressdetails: '1', 'accept-language': 'en', dedupe: '1',
  })}`;
}

export function parseNominatim(rows) {
  if (!Array.isArray(rows)) return [];
  const hits = rows.flatMap(row => {
    const lat = Number(row.lat);
    const lng = Number(row.lon);
    const a = row.address ?? {};
    const title = clean(row.name || a[row.addresstype] || String(row.display_name ?? '').split(',')[0]);
    if (!title || !validCoordinate(lat, lng)) return [];
    const locality = a.city || a.town || a.village || a.municipality || a.hamlet;
    return [makeHit({
      title, kind: humanize(row.addresstype || row.type), lat, lng,
      area: [locality, a.state_district || a.county, a.state, a.country],
      provider: 'Nominatim', attribution: '© OpenStreetMap contributors',
      osmType: clean(row.osm_type, 8), osmId: Number(row.osm_id) || undefined,
    })];
  });
  return mergeWorldResults([hits]);
}

export async function searchNominatim(query, { signal, limit = 10 } = {}) {
  await nominatimSlot(signal); // shared 1 request/second gate
  const response = await identifiedFetch(nominatimSearchUrl(query, limit), { signal, headers: { Accept: 'application/json' } });
  return parseNominatim(await readJson(response, 400_000));
}

