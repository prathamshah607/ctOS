// Checks every hand-written Overture list and mapping in app.js against overture-schema.json, which
// scripts/update.mjs regenerates from Overture's published schema, taxonomy and tile metadata.
//
// When Overture adds, renames or removes a value, these tests fail, and so does the Overture refresh, which then
// pushes nothing. The visitors' copy keeps running on the release it was tested with. Each failure says which table
// in app.js needs the value. Fix it locally, run `node scripts/update.mjs && node --test tests/*.test.cjs`, and commit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp, root, readJson } = require('./load-app.cjs');

const schema = readJson('overture-schema.json');
const { evaluate, plain } = loadApp();
const words = text => text.split(' ').filter(Boolean);

// Every value Overture publishes for `key` must sit in exactly one bucket, and no bucket may hold a value Overture
// does not publish. `extra` lists app-only values that are allowed (such as the catch-all "unknown").
function assertPartition(key, buckets, { extra = [] } = {}) {
  const published = schema[key];
  assert.ok(Array.isArray(published) && published.length, `overture-schema.json has no ${key}; run node scripts/update.mjs`);
  const problems = [];
  const homes = new Map();
  for (const [bucket, values] of Object.entries(buckets)) {
    for (const value of values) {
      if (homes.has(value)) problems.push(`"${value}" is in both ${homes.get(value)} and ${bucket}`);
      homes.set(value, bucket);
      if (!published.includes(value) && !extra.includes(value)) problems.push(`"${value}" in ${bucket} is not an Overture ${key} value (removed or renamed?); remove it`);
    }
  }
  const missing = published.filter(value => !homes.has(value));
  if (missing.length) problems.push(`Overture ${key} has ${missing.map(v => `"${v}"`).join(', ')}, which app.js does not place yet; add each to one of: ${Object.keys(buckets).join(', ')}`);
  assert.deepEqual(problems, [], `${key}:\n  ${problems.join('\n  ')}`);
}
const ids = list => list.map(entry => entry[0]);

test('overture-schema.json describes the vetted release', () => {
  assert.equal(schema.release, evaluate('VETTED_RELEASE'), 'overture-schema.json and VETTED_RELEASE must come from the same refresh; run node scripts/update.mjs');
  assert.match(schema.schemaVersion, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(Object.keys(schema.tileLayers).sort(), ['addresses', 'base', 'buildings', 'divisions', 'places', 'transportation']);
});

test('README names the vetted release and the vendored versions', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const versions = readJson('vendor/versions.json');
  assert.ok(readme.includes(`opens on \`${schema.release}\``), 'README release is stale; run node scripts/update.mjs');
  for (const [name, label] of [['maplibre-gl', 'MapLibre GL JS'], ['pmtiles', 'PMTiles'], ['earcut', 'Earcut']]) {
    assert.ok(readme.includes(`${label} ${versions[name]}`), `README names the wrong ${label} version; run node scripts/update.mjs`);
  }
});

// ---- Tiles ---------------------------------------------------------------------------------------------
const styleVariants = () => {
  const state = evaluate('state');
  const styles = [];
  for (const [road] of plain('roadModes')) {
    for (const building of ['function', 'facade_color', 'facade_material', 'height', 'roof_shape']) {
      Object.assign(state, { roadColor: road, buildingColor: building, buildingMinHeight: 10 });
      styles.push(evaluate("buildStyle('2026-12-16.0')"));
    }
  }
  Object.assign(state, { roadColor: 'class', buildingColor: 'function', buildingMinHeight: 0 });
  return styles;
};
function fieldsRead(expression, out) {
  if (!expression || typeof expression !== 'object') return out;
  if (Array.isArray(expression) && expression[0] === 'literal') return out;
  if (Array.isArray(expression) && ['get', 'has'].includes(expression[0]) && typeof expression[1] === 'string' && expression.length === 2) out.add(expression[1]);
  for (const part of Object.values(expression)) fieldsRead(part, out);
  return out;
}

test('every tile layer Overture publishes is drawn, and every layer the map draws is published', () => {
  const drawn = new Set(evaluate("buildStyle('2026-12-16.0')").layers.filter(layer => layer['source-layer']).map(layer => `${layer.source}/${layer['source-layer']}`));
  const published = new Set(Object.entries(schema.tileLayers).flatMap(([theme, layers]) => Object.keys(layers).map(layer => `${theme}/${layer}`)));
  assert.deepEqual([...published].filter(pair => !drawn.has(pair)), [], 'Overture publishes a tile layer the app has no map layer for; add one in buildStyle()');
  assert.deepEqual([...drawn].filter(pair => !published.has(pair)), [], 'The map draws a tile layer Overture no longer publishes');
});

test('every field the map style reads exists in the tiles', () => {
  const problems = new Set();
  for (const style of styleVariants()) {
    for (const layer of style.layers.filter(item => item['source-layer'])) {
      const fields = schema.tileLayers[layer.source]?.[layer['source-layer']] || [];
      for (const field of fieldsRead({ filter: layer.filter, paint: layer.paint, layout: layer.layout }, new Set())) {
        if (!fields.includes(field)) problems.add(`${layer.id} reads "${field}", which ${layer.source}/${layer['source-layer']} tiles do not carry`);
      }
    }
  }
  assert.deepEqual([...problems], []);
});

test('fields the app reads in JavaScript exist in the tiles', () => {
  // Reads outside the map style: inspectors, legends, roof meshes, place search and region measurement.
  const reads = {
    'transportation/segment': ['class', 'subtype', 'subclass', 'speed_limits', 'road_surface', 'road_flags', 'connectors', 'routes', 'names', 'rail_flags', 'level_rules', 'subclass_rules', 'width_rules', 'access_restrictions', 'destinations', 'prohibited_transitions'],
    // `id` ties a building to its parts and to the roof meshes and bases keyed by it; without it both vanish silently.
    'buildings/building': ['id', 'subtype', 'class', 'height', 'min_height', 'min_floor', 'num_floors', 'roof_shape', 'roof_height', 'roof_direction', 'roof_orientation', 'roof_color', 'roof_material', 'facade_color', 'facade_material', 'has_parts', 'is_underground', 'num_floors_underground', '@height_source', '@geometry_source', 'names'],
    'buildings/building_part': ['id', 'building_id', 'height', 'min_height', 'min_floor', 'num_floors', 'roof_shape', 'roof_height', 'roof_direction', 'roof_orientation', 'roof_color', 'roof_material', 'is_underground', 'facade_material', 'facade_color', '@height_source', 'names'],
    'places/place': ['taxonomy', 'basic_category', 'operating_status', 'confidence', 'brand', 'names', 'addresses', 'websites', 'socials', 'phones', 'emails'],
    'divisions/division_area': ['division_id', 'subtype', 'class'],
    'base/infrastructure': ['subtype', 'class', 'source_tags', 'level', 'height', 'wikidata'],
    'transportation/connector': ['id'],
    'addresses/address': ['number', 'street'],
    'base/land_use': ['subtype', 'class', 'source_tags', 'wikidata'],
    'base/land_cover': ['subtype'],
  };
  const problems = [];
  for (const [pair, fields] of Object.entries(reads)) {
    const [theme, layer] = pair.split('/');
    const have = schema.tileLayers[theme]?.[layer] || [];
    for (const field of fields) if (!have.includes(field)) problems.push(`${pair} no longer carries "${field}"`);
  }
  assert.deepEqual(problems, []);
});

// ---- Presentation tables: every value has a hand-picked label and colour ---------------------------------
test('subtype and class tables cover exactly what Overture publishes', () => {
  const groups = plain('groups');
  assertPartition('roadClass', { 'groups.roads': ids(groups.roads.items) });
  assertPartition('railClass', { 'groups.rail': ids(groups.rail.items) });
  assertPartition('buildingSubtype', { 'groups.buildings': ids(groups.buildings.items) }, { extra: ['unknown'] });
  assertPartition('infrastructureSubtype', { 'groups.facilities': ids(groups.facilities.items) }, { extra: ['unknown'] });
  assertPartition('waterSubtype', { 'groups.water': ids(groups.water.items) }, { extra: ['unknown'] });
  assertPartition('landCoverSubtype', { landCoverItems: ids(plain('landCoverItems')) });
  assertPartition('roofShape', { roofShapes: ids(plain('roofShapes')) });
  assertPartition('roofMaterial', { roofMaterials: ids(plain('roofMaterials')) });
  assertPartition('facadeMaterial', { facadeMaterials: ids(plain('facadeMaterials')) });
  assertPartition('placeOperatingStatus', { placeStatuses: ids(plain('placeStatuses')) });
});

test('place groups follow the taxonomy\'s top-level groups', () => {
  const published = schema.placeGroups.map(group => group.id);
  const listed = ids(plain('placeGroups')).filter(id => id !== 'uncategorized');
  assert.deepEqual(published.filter(id => !listed.includes(id)), [], 'a new taxonomy group needs a label and colour in placeGroups');
  assert.deepEqual(listed.filter(id => !published.includes(id)), [], 'placeGroups lists a group the taxonomy no longer has');
});

test('region levels keep Overture\'s coarse-to-fine order and each has an outline colour', () => {
  assert.deepEqual(ids(plain('divisionLevels')), schema.divisionSubtype, 'divisionLevels must list Overture\'s DivisionSubtype values in Overture\'s order');
  assert.deepEqual(Object.keys(plain('divisionLevelColors')).sort(), [...schema.divisionSubtype].sort(), 'divisionLevelColors needs one colour per level');
});

test('offline fallback class lists match the schema exactly', () => {
  for (const [name, key] of [['waterClasses', 'waterClass'], ['facilityClassList', 'infrastructureClass'], ['buildingClasses', 'buildingClass'], ['landUseClasses', 'landUseClass']]) {
    assert.deepEqual(plain(name), schema[key], `${name} is stale; run node scripts/update.mjs`);
  }
});

// ---- Semantic mappings: each value has been deliberately placed ------------------------------------------
test('land use: every class and subtype belongs to one family', () => {
  const families = plain('landUseFamilies');
  assertPartition('landUseSubtype', Object.fromEntries(families.map(family => [`landUseFamilies.${family.id}.subtypes`, words(family.subtypes)])));
  assertPartition('landUseClass', Object.fromEntries(families.map(family => [`landUseFamilies.${family.id}.classes`, words(family.classes)])));
});

test('roads: every surface, flag, subclass and class is classified', () => {
  assertPartition('roadSurface', { ...Object.fromEntries(plain('roadSurfaceFamilies').map(family => [`roadSurfaceFamilies.${family.id}`, words(family.values)])), roadSurfaceNotRecorded: plain('roadSurfaceNotRecorded') });
  const structures = plain('roadStructures');
  assertPartition('roadFlag', { ...Object.fromEntries(structures.map(item => [`roadStructures.${item.id}.flags`, item.flags || []])), roadFlagsIgnored: plain('roadFlagsIgnored') });
  assertPartition('roadSubclass', { ...Object.fromEntries(structures.map(item => [`roadStructures.${item.id}.subclasses`, item.subclasses || []])), roadSubclassesIgnored: plain('roadSubclassesIgnored') });
  assertPartition('roadClass', { drivableClasses: plain('drivableClasses'), nonDrivableClasses: plain('nonDrivableClasses') });
});

test('rail: every class is filed under railways or transit lines', () => {
  assertPartition('railClass', { railwayClasses: plain('railwayClasses'), transitRailClasses: plain('transitRailClasses') });
});

test('inspector: every rail and road class has a plain-language note', () => {
  assert.deepEqual(Object.keys(plain('railClassNotes')).sort(), [...schema.railClass].sort(), 'railClassNotes must describe exactly the published rail classes');
  assert.deepEqual(Object.keys(plain('roadClassNotes')).sort(), [...schema.roadClass].sort(), 'roadClassNotes must describe exactly the published road classes');
});

test('roofs: every shape is either meshed or deliberately left flat', () => {
  assertPartition('roofShape', { ROOF_SHAPES: [...evaluate('ROOF_SHAPES')], UNMESHED_ROOF_SHAPES: plain('UNMESHED_ROOF_SHAPES') });
});

test('segments: every subtype has map layers that filter on it', () => {
  const table = plain('segmentSubtypeLayers');
  assertPartition('segmentSubtype', { segmentSubtypeLayers: Object.keys(table) });
  const style = evaluate("buildStyle('2026-12-16.0')");
  for (const [subtype, layerIds] of Object.entries(table)) {
    for (const id of layerIds) {
      const layer = style.layers.find(item => item.id === id);
      assert.ok(layer, `segmentSubtypeLayers names a missing layer ${id}`);
      assert.ok(JSON.stringify(layer.filter).includes(`["==",["get","subtype"],"${subtype}"]`), `${id} does not filter on subtype ${subtype}`);
    }
  }
});

test('literal Overture values used in filters and inspectors still exist', () => {
  // [value, schema key, where app.js uses it]
  for (const [value, key, where] of [
    ['physical', 'waterSubtype', 'water-fill skips named seas and capes'],
    ['maritime', 'divisionAreaClass', 'division outlines and region land area skip sea areas'],
    ['transit', 'infrastructureSubtype', 'the stop inspector'],
    ['link', 'roadSubclass', 'roadStructures'],
    ['unknown', 'roadClass', 'the road catch-all'],
    ['unknown', 'railClass', 'the rail catch-all'],
  ]) assert.ok(schema[key].includes(value), `Overture dropped "${value}" from ${key}; update ${where} in app.js`);
});

// ---- The vocabulary test itself catches additions --------------------------------------------------------
test('a value Overture adds is reported with where to put it', () => {
  const saved = schema.roadSurface;
  schema.roadSurface = [...saved, 'brand_new_surface'];
  try {
    assert.throws(() => assertPartition('roadSurface', { roadSurfaceFamilies: ['paved', 'unpaved', 'gravel', 'dirt', 'paving_stones', 'metal'], roadSurfaceNotRecorded: ['unknown'] }), /"brand_new_surface".*add each to one of: roadSurfaceFamilies, roadSurfaceNotRecorded/s);
    assert.throws(() => assertPartition('roadSurface', { a: ['paved', 'paved'] }), /"paved" is in both a and a/);
  } finally { schema.roadSurface = saved; }
});

// ---- Transit view: it rebuilds lines and stations from these values, so a renamed one empties it silently ------
test('transit: every rail class is a transit mode or main-line rail', () => {
  assertPartition('railClass', { 'TRANSIT_MODE_OF_CLASS keys': Object.keys(plain('TRANSIT_MODE_OF_CLASS')), MAINLINE_CLASSES: plain('MAINLINE_CLASSES') });
  for (const value of plain('STREET_RAIL_CLASSES')) assert.ok(schema.railClass.includes(value), `STREET_RAIL_CLASSES has "${value}", which is not an Overture rail class`);
});

test('transit: the stop and station classes it reads are Overture infrastructure classes', () => {
  const used = { RAIL_STATION_CLASSES: plain('RAIL_STATION_CLASSES'), TRANSIT_STOP_CLASSES: plain('TRANSIT_STOP_CLASSES'), 'transitStopKind and collectBusStops': ['ferry_terminal', 'bus_station', 'bus_stop'] };
  const problems = Object.entries(used).flatMap(([where, list]) => list.filter(value => !schema.infrastructureClass.includes(value)).map(value => `"${value}" in ${where}`));
  assert.deepEqual(problems, [], 'Overture renamed or dropped a transit class; update the transit view in app.js');
  assert.ok(schema.infrastructureSubtype.includes('transit'), 'Overture dropped the "transit" infrastructure subtype; the transit view filters on it');
  for (const subtype of ['rail', 'water', 'road']) assert.ok(schema.segmentSubtype.includes(subtype), `Overture dropped segment subtype "${subtype}"; transit-fetch-segments and transitQuery filter on it`);
  for (const value of plain('TRANSIT_MAJOR_ROADS')) assert.ok(schema.roadClass.includes(value), `TRANSIT_MAJOR_ROADS has "${value}", which is not an Overture road class`);
});

test('transit: rail flags are all described, and the out-of-service ones still exist', () => {
  assert.ok(Array.isArray(schema.railFlag) && schema.railFlag.length, 'overture-schema.json has no railFlag; run node scripts/update.mjs');
  for (const flag of plain('TRANSIT_OUT_OF_SERVICE')) assert.ok(schema.railFlag.includes(flag), `Overture dropped rail flag "${flag}"; closed track would show as a live line. Update TRANSIT_OUT_OF_SERVICE`);
  const described = new Set([...Object.keys(plain('segmentFlagLabels')), ...plain('segmentStatusFlags')]);
  assert.deepEqual(schema.railFlag.filter(flag => !described.has(flag)), [], 'a new rail flag needs a label in segmentFlagLabels (or segmentStatusFlags), and a decision on TRANSIT_OUT_OF_SERVICE');
});

test('transit: the tile fields it reads exist', () => {
  const problems = [];
  for (const [pair, fields] of Object.entries({ 'transportation/segment': ['id', 'subtype', 'class', 'names', 'connectors', 'rail_flags'], 'base/infrastructure': ['id', 'subtype', 'class', 'names', 'source_tags'] })) {
    const [theme, layer] = pair.split('/');
    for (const field of fields) if (!(schema.tileLayers[theme]?.[layer] || []).includes(field)) problems.push(`${pair} no longer carries "${field}"`);
  }
  assert.deepEqual(problems, []);
});

test('the bundled taxonomy is large enough for the app to accept it', () => {
  assert.ok(schema.taxonomyCount >= evaluate('TAXONOMY_MIN_ROWS'), `taxonomy.csv has ${schema.taxonomyCount} categories; the app rejects fewer than ${evaluate('TAXONOMY_MIN_ROWS')}`);
});

test('one-way arrows and turn restrictions read road-rule fields and values Overture defines', () => {
  const rules = schema.segmentRules;
  assert.ok(rules && schema.accessType && schema.heading, 'overture-schema.json has no segmentRules, accessType or heading; run node scripts/update.mjs');
  const need = (list, values, what) => {
    const missing = values.filter(value => !list.includes(value));
    assert.deepEqual(missing, [], `${what} no longer has ${missing.join(', ')}; update app.js (one-way arrows, describeAccessRule, turn restrictions)`);
  };
  need(schema.accessType, ['denied'], 'AccessType');
  need(schema.heading, ['forward', 'backward'], 'Heading');
  need(rules.accessRule, ['access_type', 'when', 'between'], 'AccessRule');
  need(rules.accessWhen, ['heading', 'mode', 'using', 'recognized', 'during'], 'AccessRule.when');
  need(rules.transitionRule, ['sequence', 'when', 'between'], 'ProhibitedTransitionRule');
  need(rules.transitionWhen, ['heading', 'mode', 'using', 'recognized', 'during'], 'ProhibitedTransitionRule.when');
  need(rules.transitionStep, ['connector_id', 'segment_id'], 'ProhibitedTransitionSequenceEntry');
  // The text the arrow filter searches for must be a valid rule: it may use only fields and values the schema has.
  for (const heading of schema.heading) {
    const rule = JSON.parse(evaluate('ONE_WAY_RULE_JSON').replace('HEADING', heading));
    need(rules.accessRule, Object.keys(rule), 'AccessRule');
    need(rules.accessWhen, Object.keys(rule.when), 'AccessRule.when');
    need(schema.accessType, [rule.access_type], 'AccessType');
  }
});
