// Place-search providers for the top bar. This is for EXPLORING: cities, towns,
// villages, countries, regions, natural features and well-recognised landmarks.
// It is deliberately not a venue finder; shops, restaurants and the like are
// filtered out of every provider (Anthro mode handles those via Overture).
// Adapted from the supplied geocode-providers.js for this standalone app.
const privacyFetch = (url, options) => fetch(url, { credentials: 'omit', ...options });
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

/* ------------------------------------------------------------------ Wikidata */
// One SPARQL request: name search (same index as the Wikidata search box), then
// a class WHITELIST evaluated server-side. Events, people, works etc. can never
// match because they are not subclasses of anything below.
const WIKIDATA_SPARQL = 'https://query.wikidata.org/sparql';
const CANDIDATES = 30;

// [class QID, minimum Wikipedia sitelinks]. 0 = always a place. A floor means
// "only if well-recognised" (the POI branch).
export const WIKIDATA_ROOTS = [
  ['Q486972', 0],   // human settlement (city, town, village, hamlet...)
  ['Q3257686', 0],  // locality
  ['Q123705', 0],   // neighbourhood
  ['Q56061', 0],    // administrative territorial entity (districts, states, municipalities)
  ['Q6256', 0],     // country
  ['Q3624078', 0],  // sovereign state
  ['Q5107', 0],     // continent
  ['Q82794', 0],    // geographic region
  ['Q618123', 0],   // geographical feature
  ['Q271669', 0],   // landform (mountains, valleys, islands)
  ['Q15324', 0],    // body of water
  ['Q473972', 10],  // protected area / national park
  ['Q570116', 25],  // tourist attraction
  ['Q9259', 25],    // UNESCO World Heritage Site
  ['Q839954', 25],  // archaeological site
  ['Q4989906', 25], // monument
  ['Q811979', 25],  // architectural structure (towers, bridges, temples...)
];

export function wikidataSparql(query) {
  const search = clean(query).replace(/[\\"]/g, ' ');
  const values = WIKIDATA_ROOTS.map(([id, min]) => `(wd:${id} ${min})`).join(' ');
  return `SELECT ?item ?itemLabel ?itemDescription (SAMPLE(?c) AS ?coord) (MAX(?sl) AS ?sitelinks) WHERE {
  SERVICE wikibase:mwapi {
    bd:serviceParam wikibase:endpoint "www.wikidata.org" ;
                    wikibase:api "EntitySearch" ;
                    mwapi:search "${search}" ;
                    mwapi:language "en" ;
                    mwapi:limit "${CANDIDATES}" .
    ?item wikibase:apiOutputItem mwapi:item .
  }
  ?item wdt:P625 ?c ; wikibase:sitelinks ?sl .
  VALUES (?root ?min) { ${values} }
  ?item wdt:P31/wdt:P279* ?root .
  FILTER(?sl >= ?min)
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
}
GROUP BY ?item ?itemLabel ?itemDescription
ORDER BY DESC(?sitelinks)
LIMIT 12`;
}

export const wikidataUrl = query => `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(wikidataSparql(query))}`;
export const wikidataEntitySearchUrl = (query, limit = 10) => `https://www.wikidata.org/w/api.php?${new URLSearchParams({
  action: 'wbsearchentities', search: clean(query), language: 'en', uselang: 'en', limit: String(Math.max(1, Math.min(20, limit))), format: 'json', origin: '*',
})}`;

// Nearest-settlement fallback for a camera centre whose closest bundled city is
// remote. Deliberately bounded to 50 km and filtered to human settlements only.
export function wikidataNearbySettlementSparql(lat, lng, radiusKm = 50) {
  const latitude = Number(lat); const longitude = Number(lng);
  if (!validCoordinate(latitude, longitude)) throw new TypeError('Invalid camera coordinates');
  const radius = Math.max(1, Math.min(50, Number(radiusKm) || 50));
  const point = `Point(${longitude.toFixed(5)} ${latitude.toFixed(5)})`;
  return `SELECT ?item ?itemLabel ?itemDescription ?coord ?distance WHERE {
  SERVICE wikibase:around {
    ?item wdt:P625 ?coord .
    bd:serviceParam wikibase:center "${point}"^^geo:wktLiteral ;
                    wikibase:radius "${radius}" ;
                    wikibase:distance ?distance .
  }
  VALUES ?settlementType { wd:Q486972 wd:Q515 wd:Q3957 wd:Q532 }
  ?item wdt:P31/wdt:P279* ?settlementType .
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
}
ORDER BY ASC(?distance)
LIMIT 1`;
}

export const wikidataNearbySettlementUrl = (lat, lng, radiusKm = 50) =>
  `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(wikidataNearbySettlementSparql(lat, lng, radiusKm))}`;

export function parseWikidataNearbySettlement(data) {
  const rows = Array.isArray(data?.results?.bindings) ? data.results.bindings : [];
  const hits = parseWikidata(data);
  const byQid = new Map(rows.map(row => [/(Q\d{1,12})$/.exec(row?.item?.value ?? '')?.[1], row]));
  return hits.map(hit => {
    const distanceKm = Number(byQid.get(hit.qid)?.distance?.value);
    return { ...hit, kind: 'Settlement', class: 'settlement', source: 'Wikidata', provider: 'Wikidata', distanceKm: Number.isFinite(distanceKm) ? distanceKm : undefined };
  }).sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
}

export function parseWikidata(data) {
  const rows = Array.isArray(data?.results?.bindings) ? data.results.bindings : [];
  const seen = new Set();
  return rows.flatMap(row => {
    const qid = /\/(Q\d{1,12})$/.exec(row?.item?.value ?? '')?.[1];
    const title = clean(row?.itemLabel?.value);
    // Earth only: other globes arrive as "<http://www.wikidata.org/entity/Q405> Point(...)".
    const point = /^Point\(\s*(-?[\d.]+(?:e[+-]?\d+)?)\s+(-?[\d.]+(?:e[+-]?\d+)?)\s*\)$/i.exec(clean(row?.coord?.value, 80));
    if (!qid || seen.has(qid) || !title || /^Q\d+$/.test(title) || !point) return [];
    const lng = Number(point[1]);
    const lat = Number(point[2]);
    if (!validCoordinate(lat, lng)) return [];
    seen.add(qid);
    const description = clean(row?.itemDescription?.value, 220);
    return [makeHit({ title, kind: 'Place', description, lat, lng, qid, provider: 'Wikidata', attribution: 'Wikidata' })];
  });
}

export async function searchWikidata(query, { signal } = {}) {
  const response = await privacyFetch(wikidataUrl(query), { signal, headers: { Accept: 'application/sparql-results+json' } });
  return parseWikidata(await readJson(response, 400_000));
}

/* ----------------------------------------------------------------- Nominatim */
const NOMINATIM_SEARCH = 'https://nominatim.openstreetmap.org/search';
const NOT_A_PLACE = new Set(['house', 'houses', 'plot', 'allotments', 'isolated_dwelling', 'farm', 'yes']);

export function nominatimSearchUrl(query, limit = 10) {
  return `${NOMINATIM_SEARCH}?${new URLSearchParams({
    q: clean(query), format: 'jsonv2', limit: String(Math.max(1, Math.min(10, limit))),
    addressdetails: '1', 'accept-language': 'en', dedupe: '1',
    layer: 'address,natural', // no shops, restaurants or other POIs
  })}`;
}

// Safety net in case `layer` is ignored: keep only exploration-worthy classes.
export function nominatimKeeps(row) {
  const category = row?.category ?? row?.class;
  const type = row?.type;
  const importance = Number(row?.importance) || 0;
  if (category === 'place') return !NOT_A_PLACE.has(type);
  if (category === 'boundary') return ['administrative', 'national_park', 'protected_area'].includes(type);
  if (category === 'natural' || category === 'waterway') return importance >= 0.12;
  if (category === 'tourism' || category === 'historic') return importance >= 0.3;
  return false;
}

export function parseNominatim(rows) {
  if (!Array.isArray(rows)) return [];
  const hits = rows.filter(nominatimKeeps).flatMap(row => {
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

