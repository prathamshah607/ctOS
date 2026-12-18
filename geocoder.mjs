// Browser-side forward geocoder: bundled cities, then Wikidata, then Nominatim.
// The map UI starts remote fallbacks after a 300 ms typing pause.
import { createGeocodeCache } from './geocode-cache.mjs';
import { searchWikidata, searchNominatim } from './geocode-providers.mjs';

export const CITIES_URL = new URL('./cities.tsv', import.meta.url);
const DEFAULT_PROVIDERS = [
  { id: 'wikidata', timeout: 5000, run: searchWikidata },
  { id: 'nominatim', timeout: 4500, run: searchNominatim },
];
const abortError = () => new DOMException('Aborted', 'AbortError');

function deadline(parent, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const onAbort = () => controller.abort();
  parent?.addEventListener('abort', onAbort, { once: true });
  return { signal: controller.signal, done() { clearTimeout(timer); parent?.removeEventListener('abort', onAbort); } };
}

export function normalizeQuery(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

export function parseCoordinates(value) {
  const match = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*[,\s]\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*$/.exec(String(value ?? ''));
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { title: `${lat}, ${lng}`, subtitle: 'Coordinates · latitude, longitude', lat, lng, kind: 'coordinates' };
}

export function parseCities(text) {
  const cities = [];
  const buckets = new Map();
  const countries = new Set();
  const lines = String(text).split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    const fields = lines[i].split('\t');
    if (fields.length < 9) continue;
    const [name, local, admin, country, iso2, latitude, longitude, population, code] = fields;
    const lat = Number(latitude), lng = Number(longitude);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const nameKey = normalizeQuery(name), localKey = normalizeQuery(local);
    const hay = ` ${nameKey} ${localKey} ${normalizeQuery(admin)} ${normalizeQuery(country)}`;
    const city = { name, local, admin, country, iso2, lat, lng, population: Number(population) || 0, code, nameKey, localKey, hay };
    const index = cities.push(city) - 1;
    countries.add(normalizeQuery(country));
    for (const word of new Set(hay.trim().split(/\s+/).filter(Boolean))) {
      const bucket = word.slice(0, 3);
      if (!buckets.has(bucket)) buckets.set(bucket, []);
      buckets.get(bucket).push(index);
    }
  }
  return { cities, buckets, countries };
}

function cityHit(city) {
  const area = [city.admin, city.country].filter(part => part && part !== city.name);
  const title = city.local || city.name;
  const kind = city.code === 'PPLC' ? 'Capital' : city.code === 'PPLX' ? 'District' : city.population >= 100000 ? 'City' : 'Town';
  return { title, subtitle: [kind, area.join(', ')].filter(Boolean).join(' · '), lat: city.lat, lng: city.lng, kind: 'city', attribution: 'Data from Bamwor' };
}

export function searchCityIndex(index, query, limit = 8) {
  const q = normalizeQuery(query).slice(0, 100);
  const tokens = q.split(' ').filter(Boolean);
  if (!tokens.length) return [];
  const candidateLists = tokens.map(token => token.length < 3 ? index.cities : index.buckets.get(token.slice(0, 3)) ?? []);
  const smallest = candidateLists.reduce((best, list) => list.length < best.length ? list : best, index.cities);
  const scored = [];
  for (const item of smallest) {
    const city = typeof item === 'number' ? index.cities[item] : item;
    if (!tokens.every(token => city.hay.includes(` ${token}`))) continue;
    const inName = tokens.filter(token => ` ${city.nameKey} ${city.localKey}`.includes(` ${token}`)).length;
    if (!inName) continue;
    let score = city.nameKey === q || city.localKey === q ? 1000
      : city.nameKey.startsWith(q) || city.localKey.startsWith(q) ? 600
        : inName === tokens.length ? 400 : 200;
    score += Math.log10(city.population + 1) * 20;
    if (city.code === 'PPLX') score -= 150;
    scored.push({ city, score });
  }
  if (index.countries.has(q) && !scored.some(({ city }) => city.nameKey === q || city.localKey === q)) return [];
  scored.sort((a, b) => b.score - a.score || b.city.population - a.city.population);
  return scored.slice(0, Math.max(0, limit)).map(({ city }) => cityHit(city));
}

export function createGeocoder({ url = CITIES_URL, fetchText, providers = DEFAULT_PROVIDERS, cache = createGeocodeCache() } = {}) {
  let loading;
  const load = () => loading ??= (async () => {
    const text = fetchText ? await fetchText(url) : await (async () => {
      const response = await fetch(url, { credentials: 'omit' });
      if (!response.ok) throw new Error(`City index: HTTP ${response.status}`);
      return response.text();
    })();
    return parseCities(text);
  })().catch(error => { loading = undefined; throw error; });
  async function searchStage(id, query, { signal, limit = 8 } = {}) {
    const stage = providers.find(provider => provider.id === id);
    if (!stage) throw new Error(`Unknown geocoder stage: ${id}`);
    const text = String(query ?? '').trim().slice(0, 160);
    if (signal?.aborted) throw abortError();
    if (normalizeQuery(text).length < 3) return [];
    const key = `${stage.id}:${normalizeQuery(text).slice(0, 100)}`;
    let hits = await cache.get(key);
    if (!hits) {
      hits = await cache.shared(key, async upstream => {
        const guard = deadline(upstream, stage.timeout);
        try { return await stage.run(text, { signal: guard.signal, limit: 10 }); }
        finally { guard.done(); }
      }, signal);
      cache.set(key, hits);
    }
    if (signal?.aborted) throw abortError();
    return hits.slice(0, limit);
  }
  return {
    load,
    searchStage,
    async search(query, { remote = false, signal, limit = 8 } = {}) {
      const text = String(query ?? '').trim().slice(0, 160);
      if (signal?.aborted) throw abortError();
      const coordinates = parseCoordinates(text);
      if (coordinates) return [coordinates];
      const normalized = normalizeQuery(text);
      if (normalized.length < 2) return [];
      let localError;
      try {
        const local = searchCityIndex(await load(), text, limit);
        if (signal?.aborted) throw abortError();
        if (local.length) return local;
      } catch (error) {
        if (signal?.aborted) throw abortError();
        localError = error;
        if (!remote) throw error;
      }
      if (!remote || normalized.length < 3) return [];
      let failures = 0;
      let lastError = localError;
      for (const stage of providers) {
        if (signal?.aborted) throw abortError();
        let hits;
        try { hits = await searchStage(stage.id, text, { signal, limit }); }
        catch (error) {
          if (signal?.aborted) throw abortError();
          failures++;
          lastError = error;
          continue;
        }
        if (hits.length) return hits.slice(0, limit);
      }
      if (failures === providers.length && providers.length) throw lastError;
      return [];
    },
  };
}

export const geocoder = createGeocoder();
