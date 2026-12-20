const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const geocoder = import('../geocoder.mjs');

test('bundled city index finds and disambiguates populated places', async () => {
  const { parseCities, searchCityIndex } = await geocoder;
  const index = parseCities(fs.readFileSync(path.join(root, 'cities.tsv'), 'utf8'));
  assert.equal(index.cities.length, 50000);
  const paris = searchCityIndex(index, 'Paris');
  assert.equal(paris[0].lat, 48.8534);
  assert.equal(paris[0].lng, 2.3488);
  assert.ok(paris.some(hit => hit.subtitle.includes('Texas')));
  assert.equal(searchCityIndex(index, 'Paris Texas')[0].lng, -95.5555);
  assert.equal(searchCityIndex(index, 'France').length, 0);
  assert.ok(searchCityIndex(index, 'Pa').some(hit => hit.title === 'Paris'));
});

test('decimal coordinates are valid at boundaries and reject out-of-range values', async () => {
  const { parseCoordinates } = await geocoder;
  assert.deepEqual(parseCoordinates(' 28.6139, 77.2090 '), {
    title: '28.6139, 77.209', subtitle: 'Coordinates · latitude, longitude', lat: 28.6139, lng: 77.209, kind: 'coordinates',
  });
  assert.equal(parseCoordinates('-90 180').lng, 180);
  assert.equal(parseCoordinates('91, 0'), null);
  assert.equal(parseCoordinates('0, 181'), null);
  assert.equal(parseCoordinates('Paris, France'), null);
});

test('degrees, minutes and seconds are accepted in the forms people paste', async () => {
  const { parseCoordinates } = await geocoder;
  const at = text => { const hit = parseCoordinates(text); return hit && [hit.lat, hit.lng]; };
  const bengaluru = [12.9175, 77.646889];
  assert.deepEqual(at(`12°55'03"N 77°38'48.8"E`), bengaluru);
  assert.deepEqual(at(`12°55'03''N 77°38'48.8''E`), bengaluru, 'two apostrophes for seconds');
  assert.deepEqual(at('12° 55′ 3″ N, 77° 38′ 48.8″ E'), bengaluru, 'prime marks and spaces');
  assert.deepEqual(at('12°55’03”N 77°38’48.8”E'), bengaluru, 'curly quotes');
  assert.deepEqual(at('12.9175° N, 77.6469° E'), [12.9175, 77.6469], 'the format the sidebar shows');
  assert.deepEqual(at(`12°55.05'N, 77°38.8'E`), [12.9175, 77.646667], 'decimal minutes');
  assert.deepEqual(at(`40°41'21"S 74°02'40"W`), [-40.689167, -74.044444], 'south and west are negative');
  assert.deepEqual(at(`77°38'E 12°55'N`), [12.916667, 77.633333], 'letters decide the order');
  assert.deepEqual(at('N12 E77'), [12, 77]);
  assert.deepEqual(at('12 N 77 E'), [12, 77]);
  assert.deepEqual(at('12 deg 30\' N, 77 deg E'), [12.5, 77]);
  for (const bad of [`12°60'N 77°E`, `12.5°30'N 77E`, '-12 S, 77 E', '12 N 77 N', `91°N 0°E`, `0°N 181°E`]) assert.equal(at(bad), null, bad);
  assert.equal(parseCoordinates(`12°55'03"N 77°38'48.8"E`).title, '12.9175, 77.646889');
});

test('local data load is shared and retried after a failed read', async () => {
  const { createGeocoder } = await geocoder;
  const sample = 'city_name\tcity_name_local\tadministrative_region\tcountry_name\tiso2\tlatitude\tlongitude\tpopulation\tfeature_code\nTestville\t\tState\tCountry\tXX\t12\t34\t10000\tPPL\n';
  let calls = 0;
  const search = createGeocoder({ fetchText: async () => { if (++calls === 1) throw new Error('offline'); return sample; } });
  await assert.rejects(search.search('Testville'), /offline/);
  assert.equal((await search.search('Testville'))[0].lng, 34);
  assert.equal((await search.search('Testville'))[0].lng, 34);
  assert.equal(calls, 2);
  assert.equal((await search.search('0, 0'))[0].kind, 'coordinates');
  assert.equal(calls, 2);
});

test('submitted searches use Wikidata then Nominatim only after empty earlier stages', async () => {
  const { createGeocoder } = await geocoder;
  const sample = 'city_name\tcity_name_local\tadministrative_region\tcountry_name\tiso2\tlatitude\tlongitude\tpopulation\tfeature_code\nTestville\t\tState\tCountry\tXX\t12\t34\t10000\tPPL\n';
  const calls = [];
  const saved = new Map();
  const cache = {
    get: async key => saved.get(key),
    set: (key, hits) => saved.set(key, hits),
    shared: async (key, task) => task(new AbortController().signal),
  };
  const search = createGeocoder({
    fetchText: async () => sample,
    cache,
    providers: [
      { id: 'wikidata', timeout: 100, run: async query => { calls.push(`wikidata:${query}`); return query === 'Known landmark' ? [{ title: 'Known landmark', lat: 1, lng: 2 }] : []; } },
      { id: 'nominatim', timeout: 100, run: async query => { calls.push(`nominatim:${query}`); return [{ title: query, lat: 3, lng: 4 }]; } },
    ],
  });
  assert.equal((await search.search('Testville', { remote: true }))[0].lng, 34);
  assert.deepEqual(calls, []);
  assert.deepEqual(await search.search('Unknown place'), []);
  assert.deepEqual(calls, []);
  assert.deepEqual(await search.searchStage('wikidata', 'Unknown place'), []);
  assert.deepEqual(calls, ['wikidata:Unknown place']);
  assert.equal((await search.searchStage('nominatim', 'Unknown place'))[0].lng, 4);
  assert.deepEqual(calls, ['wikidata:Unknown place', 'nominatim:Unknown place']);
  assert.equal((await search.search('Known landmark', { remote: true }))[0].lng, 2);
  assert.deepEqual(calls, ['wikidata:Unknown place', 'nominatim:Unknown place', 'wikidata:Known landmark']);
  assert.equal((await search.search('Unknown place', { remote: true }))[0].lng, 4);
  assert.equal(calls.length, 3);
  await search.search('Unknown place', { remote: true });
  assert.equal(calls.length, 3, 'empty Wikidata and successful Nominatim answers are cached');
});

test('provided provider parsers retain geographic coordinates and reject non-places', async () => {
  const { parseWikidata, parseNominatim, nominatimSearchUrl } = await import('../geocode-providers.mjs');
  const wikidata = parseWikidata({ results: { bindings: [{
    item: { value: 'http://www.wikidata.org/entity/Q123' }, itemLabel: { value: 'Test mountain' },
    coord: { value: 'Point(2.5 48.5)' }, itemDescription: { value: 'mountain' },
  }] } });
  assert.equal(wikidata[0].lat, 48.5);
  assert.equal(wikidata[0].lng, 2.5);
  const nominatim = parseNominatim([
    { category: 'place', type: 'city', name: 'Test city', lat: '12', lon: '34', address: { country: 'Country' } },
  ]);
  assert.equal(nominatim.length, 1);
  assert.equal(nominatim[0].lng, 34);
  assert.doesNotMatch(nominatimSearchUrl('Test city'), /layer=/);
  assert.equal(parseNominatim([{ category: 'amenity', type: 'university', name: 'IIT Madras', lat: '13', lon: '80' }]).length, 1);
});
