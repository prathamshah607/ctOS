// The transit view rebuilds lines from Overture rail pieces, links stations to them, and draws only transit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load-app.cjs');

// A rail piece along a straight run of longitudes at latitude 51.5 (about 70 m per 0.001°).
const rail = (id, name, from, to, extra = {}) => ({
  properties: { id, subtype: 'rail', class: extra.class || 'standard_gauge', ...(name ? { names: JSON.stringify({ primary: name }) } : {}), connectors: JSON.stringify(extra.connectors || []), ...(extra.flags ? { rail_flags: JSON.stringify(extra.flags) } : {}) },
  geometry: { type: 'LineString', coordinates: [[from, extra.lat ?? 51.5], [to, extra.lat ?? 51.5]] },
});
const joins = (...ids) => ids.map((connector_id, index) => ({ connector_id, at: index }));
const stop = (id, name, lng, lat, kind, tags = {}) => ({
  properties: { id, subtype: 'transit', class: kind, names: JSON.stringify({ primary: name }), source_tags: JSON.stringify(tags) },
  geometry: { type: 'Point', coordinates: [lng, lat] },
});

// Arrays made inside the VM have the VM's prototypes; compare copies.
const plainOf = value => JSON.parse(JSON.stringify(value));

function build(app, input) {
  app.context.__input = input;
  return app.evaluate('buildTransitNetwork(__input)');
}

test('track qualifiers fold into one line; a line of its own keeps its name', () => {
  const { evaluate } = loadApp();
  for (const [raw, line] of [
    ['Western Railway (Slow)', 'Western Railway'], ['Western Railway (Fast)', 'Western Railway'], ['Northern Line (Bank Branch)', 'Northern Line'],
    ['Northern Line (Charing Cross Branch) Southbound', 'Northern Line'], ['Central Line - Westbound', 'Central Line'], ['Midland Main Line Up', 'Midland Main Line'],
    ['Central Railways Slow Line', 'Central Railways'], ['Central Railway (Harbour Line)', 'Central Railway (Harbour Line)'], ['東海道本線（横須賀線）', '東海道本線（横須賀線）'],
    ['Line 1', 'Line 1'],
  ]) assert.equal(evaluate(`transitLineName(${JSON.stringify(raw)})`), line, raw);
});

test('pieces group by line name; unnamed track joins the one line it connects, not a junction', () => {
  const app = loadApp();
  const { lines } = build(app, { rail: [
    rail('a', 'Western Railway (Slow)', 0, 0.01, { connectors: joins('c1', 'c2') }),
    rail('b', 'Western Railway (Fast)', 0, 0.01, { lat: 51.5001 }),
    rail('gap', '', 0.01, 0.012, { connectors: joins('c2', 'c3') }),
    rail('c', 'Western Railway', 0.012, 0.02, { connectors: joins('c3', 'c4') }),
    rail('d', 'Harbour Line', 0.02, 0.03, { connectors: joins('c4', 'c5') }),
    rail('junction', '', 0.03, 0.031, { connectors: joins('c5', 'c6') }),
    rail('e', 'Port Railway', 0.031, 0.04, { connectors: joins('c6', 'c7') }),
    rail('junction2', '', 0.031, 0.032, { connectors: joins('c6', 'c5') }),
    rail('yard', 'Wadi Bunder Yard', 0.04, 0.05),
    rail('closed', 'Old Line', 0.05, 0.06, { flags: [{ values: ['is_abandoned'] }] }),
  ] });
  const byName = Object.fromEntries(lines.map(line => [line.name, line]));
  assert.deepEqual(plainOf(Object.keys(byName).sort()), ['Harbour Line', 'Port Railway', 'Western Railway']);
  const western = byName['Western Railway'];
  assert.deepEqual(plainOf(western.pieces.map(piece => piece.id).sort()), ['a', 'b', 'c', 'gap']);
  assert.deepEqual(plainOf([...western.tracks].sort()), ['Western Railway', 'Western Railway (Fast)', 'Western Railway (Slow)']);
  assert.ok(!lines.some(line => line.pieces.some(piece => piece.id.startsWith('junction'))), 'track between two lines stays plain track');
});

test('a line takes the mode most of its length is classed as', () => {
  const app = loadApp();
  const { lines } = build(app, { rail: [
    rail('m1', 'Metro Line 3', 0, 0.02, { class: 'subway' }),
    rail('m2', 'Metro Line 3', 0.02, 0.022, { class: 'standard_gauge' }),
    rail('m3', 'Metro Line 3', 0.022, 0.03, { class: 'unknown' }),
    rail('t1', 'Line 1', 0, 0.01, { class: 'tram', lat: 51.51 }),
    rail('r1', 'Line 1', 0, 0.01, { class: 'subway', lat: 51.52 }),
  ] });
  const metro = lines.filter(line => line.name === 'Metro Line 3');
  assert.equal(metro.length, 1);
  assert.equal(metro[0].mode, 'subway');
  assert.equal(metro[0].pieces.length, 3);
  assert.deepEqual(plainOf(lines.filter(line => line.name === 'Line 1').map(line => line.mode).sort()), ['light', 'subway'], 'a tram and a metro that share a name stay apart');
});

test('stations join lines by their line tag, else the nearest line, and same-name stations make one interchange', () => {
  const app = loadApp();
  const network = build(app, {
    rail: [
      rail('v', 'Victoria Line', 0, 0.02, { class: 'subway' }),
      rail('p', 'Piccadilly Line', 0, 0.02, { class: 'subway', lat: 51.5012 }),
      rail('n', 'Northern Line', 0, 0.02, { class: 'subway', lat: 51.503 }),
    ],
    infrastructure: [
      // Tagged with both lines though Piccadilly passes 130 m away: the tag wins.
      stop('s1', 'Green Park', 0.005, 51.5000, 'subway_station', { line: 'Victoria;Piccadilly' }),
      // Untagged, 20 m from Victoria and 110 m from Piccadilly: only the clearly nearest line.
      stop('s2', 'Oxford Circus', 0.012, 51.5002, 'subway_station'),
      // The same station mapped twice, once with a macron.
      stop('s3', 'Tōkyō', 0.018, 51.5030, 'subway_station'),
      stop('s4', 'Tokyo', 0.0185, 51.5000, 'subway_station'),
    ],
  });
  const station = name => network.stations.find(item => item.name === name);
  const lineName = key => network.lines.find(line => line.key === key).name;
  assert.deepEqual(plainOf([...station('Green Park').lines].map(lineName).sort()), ['Piccadilly Line', 'Victoria Line']);
  assert.deepEqual(plainOf([...station('Oxford Circus').lines].map(lineName)), ['Victoria Line']);
  assert.equal(network.stations.filter(item => /^T[oō]ky[oō]$/.test(item.name)).length, 1, 'one interchange for both Tokyo stations');
  assert.deepEqual(plainOf([...station('Tōkyō').lines].map(lineName).sort()), ['Northern Line', 'Victoria Line']);
  const victoria = network.lines.find(line => line.name === 'Victoria Line');
  assert.deepEqual(plainOf(victoria.stations.map(item => item.name)), ['Green Park', 'Oxford Circus', 'Tōkyō'], 'ordered west to east along the line');
});

test('recorded line colours need two stops to agree, and black or white is never used', () => {
  const app = loadApp();
  const coloured = (id, lng, colour) => stop(id, `Stop ${id}`, lng, 51.5, 'stop_position', { subway: 'yes', colour });
  const lines = build(app, {
    rail: [rail('g', 'Ginza Line', 0, 0.02, { class: 'subway' }), rail('h', 'Hibiya Line', 0, 0.02, { class: 'subway', lat: 51.51 }), rail('k', 'Broadway Line', 0, 0.02, { class: 'subway', lat: 51.52 })],
    infrastructure: [coloured('1', 0.001, 'orange'), coloured('2', 0.01, 'orange'),
      { ...coloured('3', 0.001, 'gray'), geometry: { type: 'Point', coordinates: [0.001, 51.51] } },
      { ...coloured('4', 0.002, 'black'), geometry: { type: 'Point', coordinates: [0.002, 51.52] } }, { ...coloured('5', 0.003, 'black'), geometry: { type: 'Point', coordinates: [0.003, 51.52] } }],
  }).lines;
  const colour = name => lines.find(line => line.name === name);
  assert.equal(colour('Ginza Line').color, 'orange');
  assert.equal(colour('Ginza Line').recordedColor, true);
  assert.equal(colour('Hibiya Line').recordedColor, false, 'one stop is not enough');
  assert.equal(colour('Broadway Line').recordedColor, false, 'black would vanish on dark palettes');
  assert.equal(app.evaluate("transitCssColor('#ffffff')"), '');
  assert.equal(app.evaluate("transitCssColor('#00ac9b')"), '#00ac9b');
});

test('lines in view get different colours, and keep them while the map moves', () => {
  const app = loadApp();
  const names = Array.from({ length: 12 }, (_, index) => `Line ${index + 1}`);
  const first = build(app, { rail: names.map((name, index) => rail(name, name, 0, 0.02, { lat: 51.5 + index * 0.01 })) }).lines;
  const colours = first.map(line => line.color);
  assert.equal(new Set(colours).size, colours.length, 'no two lines share a colour while the palette has room');
  const again = build(app, { rail: names.slice(4).map((name, index) => rail(name, name, 0, 0.02, { lat: 51.6 + index * 0.01 })) }).lines;
  for (const line of again) assert.equal(line.color, first.find(item => item.key === line.key).color, `${line.name} kept its colour`);
});

test('bus routes come from the stops that list them, in natural order', () => {
  const app = loadApp();
  const { bus } = build(app, { infrastructure: [
    stop('b1', 'A', 0, 51.5, 'bus_stop', { route_ref: 'M101;M7;10' }),
    stop('b2', 'B', 0.001, 51.5, 'bus_stop', { route_ref: 'M7' }),
    stop('b3', 'C', 0.002, 51.5, 'platform', { bus: 'yes', highway: 'bus_stop' }),
    stop('b4', 'D', 0.003, 51.5, 'stop_position', { bus: 'yes', route_ref: 'X' }),
  ] });
  assert.equal(bus.stops.length, 3, 'a stop position duplicates its stop and is left out');
  assert.deepEqual(JSON.parse(JSON.stringify(bus.routes)), [['10', 1], ['M7', 2], ['M101', 1]]);
  const geojson = JSON.parse(JSON.stringify(app.evaluate('transitGeojson(buildTransitNetwork(__input))')));
  assert.equal(geojson.stops.features[0].properties.routes, ';M101;M7;10;', 'routes are delimited so a filter can match one exactly');
});

test('the transit view draws only transit, and leaving it restores every layer as it was', () => {
  const { evaluate, plain } = loadApp();
  evaluate("state.selected.roads.delete('motorway'); state.cards.buildings = false");
  const before = plain('layerVisibility()');
  const transitIds = plain('cardLayers.transit');
  for (const id of transitIds) assert.equal(before[id], false, `${id} is hidden outside the view`);
  evaluate('state.transit.on = true');
  const inView = plain('layerVisibility()');
  const shown = Object.entries(inView).filter(([, visible]) => visible).map(([id]) => id).sort();
  assert.deepEqual(shown, [...transitIds, 'water-fill', 'water-lines', 'division-labels'].sort());
  evaluate('state.transit.options.busStops = false; state.transit.options.roads = false');
  const trimmed = plain('layerVisibility()');
  assert.equal(trimmed['transit-stops'], false);
  assert.equal(trimmed['transit-roads'], false);
  assert.equal(trimmed['transit-fetch-stops'], true, 'stations still load with bus stops hidden');
  evaluate('state.transit.on = false');
  assert.deepEqual(plain('layerVisibility()'), before);
  assert.equal(evaluate("state.selected.roads.has('motorway')"), false);
  assert.equal(evaluate('state.cards.buildings'), false);
});
