const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8')
  .replace(/^import .*\n/gm, '')
  .replace(/main\(\)\.catch\([^\n]*\);\s*$/, '');
const elements = new Map();
const document = {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, { textContent: '', innerHTML: '', insertAdjacentHTML() {} });
    return elements.get(id);
  },
};
const context = vm.createContext({ console, document, setTimeout, clearTimeout });
vm.runInContext(app, context);
const evaluate = expression => vm.runInContext(expression, context);

test('bundled taxonomy is complete, unique and hierarchical', () => {
  const csv = fs.readFileSync(path.join(root, 'taxonomy.csv'), 'utf8');
  const rows = evaluate('rowsFromTaxonomyCsv')(csv);
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'overture-schema.json'), 'utf8'));
  assert.equal(rows.length, csv.trim().split('\n').length - 1);
  assert.equal(rows.length, schema.taxonomyCount);
  assert.equal(rows.filter(row => !row.parent).length, schema.placeGroups.length);
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  const ids = new Set(rows.map(row => row.id));
  for (const row of rows) assert.ok(!row.parent || ids.has(row.parent), `${row.id} has missing parent ${row.parent}`);
});

test('overture-schema.json drives the filter vocabulary, adding and removing values', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'overture-schema.json'), 'utf8'));
  const groups = evaluate('groups');
  const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));
  const before = JSON.stringify(groups.roads.items);
  evaluate('applyOvertureSchema')({
    roadClass: ['motorway', 'brand_new_class', 'unknown'], waterClass: ['lake', 'new_water'],
    buildingClass: ['church', 'new_building'], placeGroups: [{ id: 'food_and_drink', label: 'Food' }, { id: 'new_group', label: 'New group' }],
    taxonomyCount: 3000, facadeMaterial: ['brick', 'new_material'], infrastructureClass: ['bench', 'new_thing'],
  });
  same(groups.roads.items.map(item => item[0]), ['motorway', 'brand_new_class', 'unknown']); // map() result is a vm-realm array
  assert.match(groups.roads.items[1][2], /^#[0-9a-f]{6}$/);
  assert.equal(groups.roads.items[0][2], JSON.parse(before)[0][2], 'existing colours are kept');
  same(evaluate('waterClasses'), ['lake', 'new_water']);
  same(evaluate('buildingClasses'), ['church', 'new_building']);
  same(evaluate('placeGroups').map(item => item[0]), ['food_and_drink', 'new_group', 'uncategorized']);
  same(evaluate('facilityClassList'), ['bench', 'new_thing']);
  // class selections reset to "everything, plus other" when the vocabulary changes
  assert.equal(evaluate('classesAllSelected')('facilities'), true);
  assert.equal(evaluate('state').classSel.facilities.size, 3);
  assert.equal(evaluate('state').selected.roads.size, 3);
  assert.equal(evaluate('taxonomyCount'), 3000);
  // hostile or malformed values never reach the page
  evaluate('applyOvertureSchema')({ waterClass: ['"><img src=x onerror=alert(1)>'], roadClass: 'nope' });
  same(evaluate('waterClasses'), ['lake', 'new_water']);
  evaluate('applyOvertureSchema')(schema);
  assert.equal(evaluate('taxonomyCount'), schema.taxonomyCount);
  same(evaluate('waterClasses'), schema.waterClass);
});

test('all published feature types have a visible or optional map layer', () => {
  const style = evaluate("buildStyle('2026-12-16.0')");
  const pairs = new Set(style.layers.filter(layer => layer['source-layer']).map(layer => `${layer.source}/${layer['source-layer']}`));
  for (const pair of [
    'addresses/address', 'base/bathymetry', 'base/infrastructure', 'base/land',
    'base/land_cover', 'base/land_use', 'base/water', 'buildings/building',
    'buildings/building_part', 'divisions/division', 'divisions/division_area',
    'divisions/division_boundary', 'places/place', 'transportation/segment',
    'transportation/connector',
  ]) assert(pairs.has(pair), `Missing ${pair}`);
});

test('appearance presets retain all layers and keep labels and category colors legible', () => {
  const state = evaluate('state');
  const themes = evaluate('mapThemes');
  const groups = evaluate('groups');
  const original = evaluate("buildStyle('2026-12-16.0')");
  assert.equal(JSON.stringify(evaluate("themedStyle('2026-12-16.0')")), JSON.stringify(original));
  const luminance = hex => {
    const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const contrast = (left, right) => {
    const values = [luminance(left), luminance(right)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  };
  for (const [id, palette] of Object.entries(themes)) {
    if (id === 'original') continue;
    state.mapTheme = id;
    const layers = evaluate("themedStyle('2026-12-16.0')").layers;
    const byId = Object.fromEntries(layers.map(layer => [layer.id, layer]));
    assert.equal(layers.length, original.layers.length, `${id} lost a layer`);
    assert.equal(contrast(byId['division-labels'].paint['text-color'], palette.land) >= 4.5, true, `${id} land labels`);
    assert.equal(contrast(byId['water-body-labels'].paint['text-color'], palette.water) >= 4.5, true, `${id} water labels`);
    for (const group of Object.values(groups)) for (const item of group.items) {
      const color = evaluate('featureColor')(item[2]);
      assert.ok(contrast(color, palette.land) >= 4.5, `${id} ${item[1]} on land`);
    }
    assert.notEqual(JSON.stringify(byId.places.paint['circle-color']), JSON.stringify(original.layers.find(layer => layer.id === 'places').paint['circle-color']));
  }
  state.mapTheme = 'original';
});

test('changing appearance updates paint without replacing sources or filters', () => {
  const calls = [];
  context.themeMapStub = {
    getLayer: () => true,
    setPaintProperty: (id, property, value) => calls.push([id, property, value]),
  };
  vm.runInContext("map = themeMapStub; styleLoaded = true; activeRelease = '2026-12-16.0'; state.mapTheme = 'blueprint'; applyMapTheme()", context);
  assert.ok(calls.some(([id, property]) => id === 'places' && property === 'circle-color'));
  assert.ok(calls.some(([id, property]) => id === 'road-labels' && property === 'text-halo-color'));
  assert.ok(calls.some(([id, property]) => id === 'building-part-extrusions' && property === 'fill-extrusion-color'));
  vm.runInContext("state.mapTheme = 'original'; map = undefined; styleLoaded = false; activeRelease = undefined", context);
});

test('recorded building colors use the selected palette in 2D and shaped roofs', () => {
  const state = evaluate('state');
  state.mapTheme = 'white';
  state.buildingColor = 'facade_color';
  const color = evaluate('buildingColor')();
  assert.ok(JSON.stringify(color).includes('"to-rgba"'));
  assert.equal(evaluate('wallPaintHex')({ facade_color: '#fff' }, {}), '#6e6e6e');
  assert.equal(evaluate('roofColorHex')({ roof_color: '#fff' }, {}), '#6e6e6e');
  state.mapTheme = 'slate';
  assert.equal(evaluate('wallPaintHex')({ facade_color: '#000' }, {}), '#c4c4c4');
  state.buildingColor = 'function';
  state.mapTheme = 'original';
});

test('raised building parts use ground-relative top and base heights', () => {
  const style = evaluate("buildStyle('2026-12-16.0')");
  const layer = style.layers.find(item => item.id === 'building-part-extrusions');
  const baseExpression = layer.paint['fill-extrusion-base'];
  const topExpression = layer.paint['fill-extrusion-height'];
  const calculate = (expression, properties) => {
    if (!Array.isArray(expression)) return expression;
    const [operator, ...args] = expression;
    if (operator === 'get') return properties[args[0]];
    if (operator === 'has') return properties[args[0]] !== undefined && properties[args[0]] !== null;
    if (operator === 'coalesce') return args.map(arg => calculate(arg, properties)).find(value => value !== undefined && value !== null);
    if (operator === 'case') return calculate(args[0], properties) ? calculate(args[1], properties) : calculate(args[2], properties);
    if (operator === '+') return args.reduce((sum, arg) => sum + calculate(arg, properties), 0);
    if (operator === '-') return calculate(args[0], properties) - calculate(args[1], properties);
    if (operator === '*') return args.reduce((product, arg) => product * calculate(arg, properties), 1);
    if (operator === 'min') return Math.min(...args.map(arg => calculate(arg, properties)));
    if (operator === 'max') return Math.max(...args.map(arg => calculate(arg, properties)));
    if (operator === 'all') return args.every(arg => calculate(arg, properties));
    if (operator === 'any') return args.some(arg => calculate(arg, properties));
    if (operator === '==') return calculate(args[0], properties) === calculate(args[1], properties);
    if (operator === '<=') return calculate(args[0], properties) <= calculate(args[1], properties);
    if (operator === '>') return calculate(args[0], properties) > calculate(args[1], properties);
    throw new Error(`Unsupported expression: ${operator}`);
  };
  for (const [part, expectedBase, expectedTop] of [
    [{ min_height: 100, height: 130 }, 100, 130],
    [{ min_floor: 10, height: 44 }, 36.6, 44],
    [{ min_height: 100, num_floors: 3 }, 100, 110.98],
    [{ min_floor: 10, num_floors: 13 }, 36.6, 47.58],
    [{ num_floors: 3, roof_height: 2 }, 0, 12.98],
    [{ height: 20 }, 0, 20],
  ]) {
    assert.ok(Math.abs(calculate(baseExpression, part) - expectedBase) < 1e-9);
    assert.ok(Math.abs(calculate(topExpression, part) - expectedTop) < 1e-9);
  }
  // Walls must stop exactly where the roof mesh starts, whichever of the heights had to be estimated.
  const wallTop = style.layers.find(item => item.id === 'building-shaped-walls').paint['fill-extrusion-height'];
  for (const p of [{ height: 20, roof_height: 5 }, { height: 20 }, { height: 4 }, { height: 1.5 }, { height: 90 }, { num_floors: 4 }, { num_floors: 4, roof_height: 3 }, {},
    { height: 40, min_height: 30 }, { min_floor: 2, num_floors: 5 }, { height: 6, roof_height: 9 }]) {
    const spec = evaluate('roofSpec')({ ...p, roof_shape: 'gabled' });
    assert.ok(spec, JSON.stringify(p));
    assert.ok(Math.abs(calculate(wallTop, p) - spec.eave) < 1e-9, `walls meet the roof for ${JSON.stringify(p)}`);
  }
  assert.equal(JSON.stringify(evaluate('activeShapedRoofFilter')()), '["literal",false]', 'no wall is trimmed until its roof mesh exists');
  const roofPaintHex = evaluate('roofPaintHex');
  assert.equal(roofPaintHex({ roof_color: '#000000', roof_material: 'glass' }, { subtype: 'commercial' }), '#74b9f4');
  assert.equal(style.layers.some(item => item.id === 'building-part-roofs' || item.id === 'building-roofs'), false);
});

test('other building functions include values added in future releases', () => {
  const state = evaluate('state');
  const selected = evaluate('isSelectedCategory');
  assert.equal(selected('buildings', 'future_subtype'), true);
  state.selected.buildings.delete('unknown');
  assert.equal(selected('buildings', 'future_subtype'), false);
  state.selected.buildings.add('unknown');
});

test('place group, hierarchy, status, confidence and text filters combine', () => {
  const state = evaluate('state');
  const matches = evaluate('placeMatches');
  const place = {
    name: 'Example Cantonese Cafe', brand: 'Example', primary: 'cantonese_restaurant',
    basic: 'restaurant', hierarchy: ['food_and_drink', 'restaurant', 'cantonese_restaurant'],
    group: 'food_and_drink', status: 'open', confidence: 0.8,
  };
  state.placeCategories.add('restaurant');
  state.placeGroup = 'food_and_drink';
  state.placeStatus = 'open';
  state.placeConfidence = 0.7;
  state.placeQuery = 'cantonese';
  assert.equal(matches(place), true);
  assert.equal(matches({ ...place, confidence: 0.5 }), false);
  assert.equal(matches({ ...place, group: 'shopping' }), false);
  assert.equal(matches({ ...place, status: 'permanently_closed' }), false);
  state.placeCategories.clear();
  state.placeCategories.add('bakery');
  assert.equal(matches({ ...place, alternates: ['bakery'] }), true);
  state.placeCategories.clear();
  state.placeGroup = ''; state.placeStatus = ''; state.placeConfidence = 0; state.placeQuery = '';
});

test('place inspector formats serialized tile fields and rejects unsafe links', () => {
  const makeNode = tagName => ({
    tagName, children: [], style: {}, attributes: {}, textContent: '',
    append(...children) { this.children.push(...children); },
    setAttribute(name, value) { this.attributes[name] = value; },
  });
  document.createElement = makeNode;
  context.URL = URL;
  const content = makeNode('div');
  evaluate('renderPlaceInspector')({
    basic_category: 'education',
    taxonomy: JSON.stringify({ primary: 'school', hierarchy: ['education', 'school'], alternates: ['community_center'] }),
    addresses: JSON.stringify([{ freeform: '50-50 2nd St', locality: 'Long Island City', region: 'US-NY', postcode: '11101', country: 'US' }]),
    websites: JSON.stringify(['https://example.org/visit']),
    socials: JSON.stringify(['javascript:alert(1)', 'https://instagram.com/example']),
    confidence: 0.936218,
    sources: JSON.stringify([{ provider: 'meta', resource: 'meta', update_time: '2026-12-07T00:00:00Z' }]),
  }, content);
  const all = node => [node, ...node.children.flatMap(all)];
  const nodes = all(content);
  assert.deepEqual(nodes.filter(node => node.tagName === 'h3').map(node => node.textContent),
    ['Taxonomy', 'Address', 'Socials', 'Confidence', 'Sources']);
  assert.deepEqual(nodes.filter(node => node.tagName === 'address').flatMap(node => node.children.map(child => child.textContent)),
    ['50-50 2nd St', 'Long Island City, NY 11101', 'US']);
  assert.deepEqual(nodes.filter(node => node.tagName === 'a').map(node => node.href),
    ['https://example.org/visit', 'https://instagram.com/example']);
  assert.ok(nodes.some(node => node.textContent === '93.6%'));
  assert.ok(nodes.some(node => node.textContent === 'Meta'));
  assert.equal(nodes.some(node => node.textContent.includes('"provider"')), false);
});

test('segment, connector and transit stop inspectors prioritize their relationships', () => {
  const makeNode = tagName => ({
    tagName, children: [], style: {}, attributes: {}, textContent: '',
    append(...children) { this.children.push(...children); },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener() {},
  });
  document.createElement = makeNode;
  const all = node => [node, ...node.children.flatMap(all)];
  const connectorId = 'connector-1';
  const segment = {
    id: 'segment-1', sourceLayer: 'segment', properties: {
      id: 'segment-1', subtype: 'rail', class: 'subway', '@name': 'Northern Line',
      connectors: JSON.stringify([{ connector_id: connectorId, at: 0 }, { connector_id: 'connector-2', at: 1 }]),
      rail_flags: JSON.stringify([{ values: ['is_tunnel'] }]),
    },
  };
  const segmentContent = makeNode('div');
  evaluate('renderOtherInspector')('segment', segment.properties, segment, null, segmentContent);
  const segmentNodes = all(segmentContent);
  assert.ok(segmentNodes.some(node => node.textContent === 'Rail line & route'));
  assert.ok(segmentNodes.some(node => node.textContent === 'Northern Line'));
  assert.ok(segmentNodes.some(node => node.textContent === 'Start'));
  assert.ok(segmentNodes.some(node => node.textContent === 'End'));
  assert.ok(segmentNodes.some(node => node.textContent === 'Tunnel'));

  context.testMap = { querySourceFeatures: () => [segment, segment] };
  evaluate('map = testMap');
  const connectorContent = makeNode('div');
  evaluate('renderOtherInspector')('connector', { id: connectorId }, { id: connectorId }, null, connectorContent);
  assert.equal(all(connectorContent).filter(node => node.tagName === 'button').length, 1);
  assert.ok(all(connectorContent).some(node => node.textContent === 'Northern Line'));

  const stopContent = makeNode('div');
  evaluate('renderOtherInspector')('infrastructure', {
    subtype: 'transit', class: 'bus_stop', source_tags: JSON.stringify({ route_ref: 'M5;M7', operator: 'Example Transit' }),
  }, {}, null, stopContent);
  assert.ok(all(stopContent).some(node => node.textContent === 'Stop & service'));
  assert.ok(all(stopContent).some(node => node.textContent === 'M5'));
  assert.ok(all(stopContent).some(node => node.textContent === 'M7'));
  evaluate('map = undefined');
});

test('a building part opens its whole building, lists every part and flags a construction site first', () => {
  const makeNode = tagName => ({
    tagName, children: [], style: {}, attributes: {}, textContent: '',
    append(...children) { this.children.push(...children); },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener() {},
  });
  document.createElement = makeNode;
  const all = node => [node, ...node.children.flatMap(all)];
  const square = (x, y, size = 0.001) => ({ type: 'Polygon', coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]] });
  const building = { id: 'b1', sourceLayer: 'building', properties: { id: 'b1', '@name': 'Example Tower', subtype: 'commercial', class: 'office', has_parts: true }, geometry: square(0, 0) };
  const parts = [
    { id: 'p1', sourceLayer: 'building_part', properties: { id: 'p1', building_id: 'b1', height: 40, roof_shape: 'flat', facade_material: 'glass' }, geometry: square(0, 0, 0.0005) },
    { id: 'p2', sourceLayer: 'building_part', properties: { id: 'p2', building_id: 'b1', height: 120, min_height: 40, roof_shape: 'pyramidal' }, geometry: square(0.0001, 0.0001, 0.0003) },
    { id: 'p9', sourceLayer: 'building_part', properties: { id: 'p9', building_id: 'other', height: 9 } },
  ];
  const site = { id: 's1', sourceLayer: 'land_use', properties: { id: 's1', subtype: 'construction', class: 'construction' }, geometry: square(-0.01, -0.01, 0.02) };
  const cafe = { id: 'c1', sourceLayer: 'place', properties: { id: 'c1', '@name': 'Lobby Cafe', basic_category: 'cafe' }, geometry: { type: 'Point', coordinates: [0.0002, 0.0002] } };
  context.testMap = { querySourceFeatures: (source, { sourceLayer }) => ({ building: [building, building], building_part: [...parts, parts[0]], land_use: [site], place: [cafe] })[sourceLayer] || [] };
  evaluate('map = testMap');

  const info = evaluate('inspectorBuilding')(parts[1], 'building_part', [0.0002, 0.0002]);
  assert.equal(info.type, 'building');
  assert.equal(info.title, 'Example Tower');
  assert.deepEqual(info.parts.map(part => part.id), ['p2', 'p1'], 'one entry per part of this building, tallest first');
  assert.equal(info.clickedPartId, 'p2');
  assert.equal(info.places.length, 1);
  assert.ok(info.site, 'the building stands on a construction site');

  const content = makeNode('div');
  content.replaceChildren = () => { content.children = []; };
  document.getElementById('inspector-content').replaceChildren = content.replaceChildren;
  Object.assign(document.getElementById('inspector-content'), { children: [], append: content.append, replaceChildren() { this.children = []; } });
  document.getElementById('inspector').classList = { add() {}, remove() {} };
  evaluate('showInspector')(parts[1], [0.0002, 0.0002]);
  const panel = document.getElementById('inspector-content');
  assert.equal(document.getElementById('inspector-title').textContent, 'Example Tower');
  assert.equal(document.getElementById('inspector-type').textContent, 'OVERTURE / BUILDING');
  assert.equal(panel.children[0].className, 'feature-status-banner is-construction', 'construction comes first');
  const nodes = all(panel);
  assert.ok(nodes.some(node => node.textContent === 'Parts (2)'));
  assert.ok(nodes.some(node => node.textContent === 'Lobby Cafe'));
  const opened = nodes.filter(node => node.tagName === 'details' && node.open);
  assert.equal(opened.length, 1);
  assert.match(opened[0].className, /is-selected/);
  evaluate('map = undefined');
});

test('construction is read from Overture flags, land use and OpenStreetMap tags, never from build style', () => {
  const status = evaluate('featureStatus');
  assert.equal(status('segment', { subtype: 'rail', rail_flags: JSON.stringify([{ values: ['is_under_construction'] }]) }).title, 'Under construction');
  assert.match(status('segment', { subtype: 'road', road_flags: JSON.stringify([{ values: ['is_under_construction'], between: [0.5, 1] }]) }).detail, /Part of this road.*50%–100%/);
  assert.equal(status('land_use', { subtype: 'construction', class: 'construction' }).title, 'Construction site');
  assert.match(status('infrastructure', { source_tags: JSON.stringify({ railway: 'construction', 'construction:railway': 'subway' }) }).detail, /Subway/);
  assert.equal(status('infrastructure', { source_tags: JSON.stringify({ man_made: 'mast', 'tower:construction': 'freestanding' }) }), null);
  assert.equal(status('segment', { subtype: 'rail', rail_flags: JSON.stringify([{ values: ['is_tunnel'] }]) }), null);
  assert.equal(status('segment', { subtype: 'rail', rail_flags: JSON.stringify([{ values: ['is_abandoned'] }]) }).kind, 'abandoned');
});

test('place tile records become filterable map points', () => {
  const state = evaluate('state');
  state.options.places = true;
  state.placeCategories.add('restaurant');
  evaluate('taxonomyLoaded = true');
  let result;
  context.testMap = {
    getSource: () => ({ setData: data => { result = data; } }),
    getZoom: () => 15,
    getCanvas: () => ({ clientWidth: 1000, clientHeight: 800 }),
    project: () => ({ x: 500, y: 400 }),
    isSourceLoaded: () => true,
    querySourceFeatures: () => [
      { id: 1, sourceLayer: 'place', properties: { id: 'a', '@name': 'Cafe A', basic_category: 'restaurant', taxonomy: JSON.stringify({ primary: 'cafe', hierarchy: ['food_and_drink', 'restaurant', 'cafe'] }) }, geometry: { type: 'Point', coordinates: [-73.9, 40.7] } },
      { id: 2, sourceLayer: 'place', properties: { id: 'b', '@name': 'Shop B', basic_category: 'shop', taxonomy: JSON.stringify({ primary: 'shop', hierarchy: ['shopping', 'shop'] }) }, geometry: { type: 'Point', coordinates: [-73.91, 40.71] } },
    ],
  };
  evaluate('map = testMap; updatePlaces()');
  assert.equal(result.features.length, 1);
  assert.equal(result.features[0].properties.__name, 'Cafe A');
  assert.equal(document.getElementById('place-results-count').textContent, '1 / 2 in view');
});

test('new tile categories remain browsable beyond the bundled taxonomy', () => {
  const rows = evaluate('rowsFromTaxonomyCsv')(fs.readFileSync(path.join(root, 'taxonomy.csv'), 'utf8'));
  context.publishedRows = rows;
  evaluate('taxonomyRows = publishedRows; taxonomyLoaded = true');
  context.newPlace = { hierarchy: ['food_and_drink', 'new_local_category'] };
  evaluate('allPlaces = [newPlace]; state.placeCategoryQuery = "new_local_category"; renderTaxonomy()');
  assert.match(document.getElementById('taxonomy-browser').innerHTML, /new_local_category/);
  assert.equal(document.getElementById('taxonomy-count').textContent, '2,303 categories');
});

test('roof meshes cover every Overture roof shape and never lose height', () => {
  const mesh = evaluate('meshRoofFeature');
  const spec = evaluate('roofSpec');
  const square = (w, l, holes) => ({ type: 'Polygon', coordinates: [[[0, 0], [w / 111320, 0], [w / 111320, l / 110574], [0, l / 110574], [0, 0]], ...(holes || [])] });
  for (const shape of ['pyramidal', 'skillion', 'gabled', 'hipped', 'half_hipped', 'gambrel', 'mansard', 'saltbox', 'dome', 'spherical', 'round', 'onion']) {
    const p = { height: 20, roof_height: 5, roof_shape: shape, roof_direction: 90 };
    const s = spec(p);
    assert.ok(s, shape);
    assert.equal(s.eave, 15);
    const m = mesh(square(12, 20), s, p);
    assert.ok(m && m.roof.length > 0, `${shape} should mesh`);
    const zs = m.roof.flat().map(point => point[2]);
    assert.ok(Math.max(...zs) <= 5 + 1e-6 && Math.min(...zs) >= -1e-6, `${shape} stays within roof_height`);
    assert.ok(Math.max(...zs) > 4.5, `${shape} reaches the recorded roof height`);
  }
  const gable = mesh(square(10, 20), spec({ height: 10, roof_height: 4, roof_shape: 'gabled' }), { height: 10, roof_height: 4, roof_shape: 'gabled' });
  assert.ok(gable.wall.length >= 2, 'gable ends get walls');
  // Shapes that cannot be modelled faithfully stay unmeshed (so the building keeps its full height).
  assert.equal(spec({ height: 10, roof_height: 3, roof_shape: 'flat' }), null);
  assert.equal(spec({ height: 10, roof_height: 3, roof_shape: 'sawtooth' }), null);
  assert.equal(spec({ height: 10, roof_height: 3, roof_shape: 'skillion' }), null);
  const lShape = { type: 'Polygon', coordinates: [[[0, 0], [20 / 111320, 0], [20 / 111320, 10 / 110574], [10 / 111320, 10 / 110574], [10 / 111320, 20 / 110574], [0, 20 / 110574], [0, 0]]] };
  const hippedL = { height: 10, roof_height: 3, roof_shape: 'hipped' };
  assert.equal(mesh(lShape, spec(hippedL), hippedL), null);
  const skillionL = { height: 10, roof_height: 3, roof_shape: 'skillion', roof_direction: 0 };
  assert.ok(mesh(lShape, spec(skillionL), skillionL), 'skillion handles concave footprints');
  assert.equal(spec({ height: 10, roof_height: 3, roof_shape: 'gabled', is_underground: true }), null);
});

test('heights follow Overture fields and are flagged when estimated', () => {
  const top = evaluate('featureTop'), estimated = evaluate('heightIsEstimated');
  assert.equal(top({ height: 33 }), 33);
  assert.equal(estimated({ height: 33 }), false);
  assert.equal(estimated({ num_floors: 4 }), true);
  assert.ok(Math.abs(top({ num_floors: 4 }) - 14.64) < 1e-9);
  assert.equal(top({}), 8);
});

test('roofs with no recorded height are estimated within limits', () => {
  const rise = evaluate('roofRise');
  assert.equal(rise({ height: 10 }), 2.2);
  assert.equal(rise({ height: 100 }), 4);
  assert.equal(rise({ height: 4 }), 1.2);
  assert.equal(rise({ height: 1 }), 0.6);
  assert.equal(rise({ height: 100, roof_height: 40 }), 40, 'recorded roof heights are kept');
});

test('a building is drawn below parts that start above the ground, and whole when it has none', () => {
  const find = (buildings, parts) => JSON.parse(JSON.stringify(evaluate('findBuildingBases')(buildings.map(properties => ({ properties })), parts.map(properties => ({ properties })))));
  const parent = (id, more) => ({ id, has_parts: true, ...more });
  assert.deepEqual(find(
    [parent('floating'), parent('grounded'), parent('none'), parent('canopy', { class: 'roof' }), parent('raised', { min_height: 25 }), parent('under', { is_underground: true }), { id: 'plain', has_parts: false }],
    [{ building_id: 'floating', min_height: 30 }, { building_id: 'floating', min_height: 20 }, { building_id: 'floating', is_underground: true }, { building_id: 'grounded', min_height: 9 }, { building_id: 'grounded' }, { building_id: 'canopy', min_height: 4 }, { building_id: 'raised', min_height: 25 }],
  ), [['floating', 20], ['none', null]]);
  assert.equal(JSON.stringify(evaluate('buildingBaseFilter()')), '["literal",false]');
  evaluate("buildingBases = [['a', 20], ['b', null]]");
  assert.equal(JSON.stringify(evaluate('buildingBaseFilter()')), '["match",["get","id"],["a","b"],true,false]');
  assert.equal(JSON.stringify(evaluate('buildingBaseHeight()').slice(2)), '[["match",["get","id"],"a",20,10000]]');
  evaluate('buildingBases = []');
});

test('recorded roof colours show only in the facade modes', () => {
  const state = evaluate('state'), color = evaluate('roofColorHex');
  const p = { roof_color: '#123456', roof_material: 'slate', height: 10, roof_shape: 'gabled' };
  for (const mode of ['function', 'height', 'roof_shape', 'facade_color', 'facade_material']) {
    state.buildingColor = mode;
    const facade = mode.startsWith('facade'), shown = evaluate('layerVisibility()');
    assert.equal(color(p, {}), facade ? '#123456' : evaluate('wallPaintHex')(p, {}), mode);
    if (facade) assert.equal(color({ roof_material: 'slate' }, {}), '#404d5c');
    assert.equal(shown['building-roof-caps'], facade && shown['building-extrusions']);
    assert.equal(shown['building-part-roof-caps'], facade && shown['building-extrusions']);
  }
  state.buildingColor = 'function';
});

test('underground buildings are excluded from 3D layers', () => {
  const filters = evaluate('buildingLayerFilters')();
  assert.ok(JSON.stringify(filters['building-extrusions']).includes('is_underground'));
  assert.ok(JSON.stringify(filters['building-part-extrusions']).includes('is_underground'));
});

test('curved and sloped roofs follow concave footprints instead of becoming boxes', () => {
  const mesh = evaluate('meshRoofFeature'), spec = evaluate('roofSpec');
  const L = { type: 'Polygon', coordinates: [[[0, 0], [30 / 111320, 0], [30 / 111320, 10 / 110574], [10 / 111320, 10 / 110574], [10 / 111320, 30 / 110574], [0, 30 / 110574], [0, 0]]] };
  for (const shape of ['dome', 'spherical', 'onion', 'round', 'pyramidal', 'hipped', 'gabled', 'mansard', 'gambrel', 'saltbox', 'half_hipped']) {
    const p = { height: 30, roof_height: 6, roof_shape: shape };
    const m = mesh(L, spec(p), p);
    assert.ok(m && m.roof.length > 20, `${shape} on an L-shaped footprint should mesh`);
    const zs = m.roof.flat().map(pt => pt[2]);
    assert.ok(Math.max(...zs) <= 6 + 1e-6 && Math.max(...zs) > 5, `${shape} peaks at roof_height`);
    assert.ok(Math.min(...zs) >= -1e-9);
  }
});

test('class filters are inclusion sets shared by buildings, water and infrastructure', () => {
  const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));
  evaluate('applyOvertureSchema')({ buildingClass: ['church', 'school'], waterClass: ['lake', 'river'], infrastructureClass: ['bench', 'atm'] });
  const expr = ['get', 'class'];
  for (const kind of ['buildings', 'water', 'facilities']) assert.equal(evaluate('classFilter')(kind, expr), null, `${kind}: all selected means no class filter`);
  const sel = evaluate('state').classSel;
  sel.buildings.delete('school'); sel.buildings.delete('other');
  same(evaluate('classFilter')('buildings', expr), ['in', expr, ['literal', ['church']]]);
  sel.buildings.add('other');
  same(evaluate('classFilter')('buildings', expr), ['any', ['in', expr, ['literal', ['church']]], ['!', ['in', expr, ['literal', ['church', 'school']]]]]);
  assert.equal(evaluate('classSelected')('buildings', 'school'), false);
  assert.equal(evaluate('classSelected')('buildings', 'never_seen'), true, 'unknown values follow "other"');
  sel.water.clear();
  same(evaluate('classFilter')('water', expr), ['in', expr, ['literal', []]]); // None shows nothing
  evaluate('applyOvertureSchema')(JSON.parse(fs.readFileSync(path.join(root, 'overture-schema.json'), 'utf8')));
});

test('land use resolves to a family by class, then subtype, then falls back to other', () => {
  const family = evaluate('landUseFamilyOf');
  assert.equal(family({ subtype: 'developed', class: 'retail' }), 'commercial');
  assert.equal(family({ subtype: 'developed', class: 'residential' }), 'residential');
  // a class Overture adds later still lands in the right family through its subtype
  assert.equal(family({ subtype: 'education', class: 'brand_new_class' }), 'education');
  assert.equal(family({ subtype: 'park' }), 'park');
  assert.equal(family({ subtype: 'brand_new_subtype', class: 'brand_new_class' }), 'other');
  assert.equal(family({}), 'other');
});

test('land use family table lists each class and subtype once, and the schema lists resolve', () => {
  const families = evaluate('landUseFamilies');
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'overture-schema.json'), 'utf8'));
  for (const key of ['classes', 'subtypes']) {
    const all = families.flatMap(item => item[key].split(' ').filter(Boolean));
    assert.equal(new Set(all).size, all.length, `a ${key} value appears in two families`);
  }
  // the MapLibre match expressions reject duplicate labels, so building the style proves they are valid
  const style = evaluate("buildStyle('2026-12-16.0')");
  assert.ok(style.layers.find(layer => layer.id === 'land-use').paint['fill-color'].length > 4);
  // every value Overture currently publishes is accounted for (a new one only needs adding to the table)
  const known = new Set(families.flatMap(item => [...item.classes.split(' '), ...item.subtypes.split(' ')]));
  const missing = [...schema.landUseClass, ...schema.landUseSubtype].filter(value => !known.has(value));
  assert.deepEqual(missing, []);
});

test('land use filters follow the ticked families and classes', () => {
  const state = evaluate('state');
  assert.equal(evaluate('landUseFilter')(), null);
  state.landUse.delete('residential');
  assert.equal(JSON.stringify(evaluate('landUseFilter')()).includes('"residential"'), true);
  assert.equal(JSON.stringify(evaluate('landUseFilter')()).includes('"park"'), true);
  state.landUse.add('residential');
  assert.equal(evaluate('landUseFilter')(), null);
});

test('road details are read from the JSON text Overture stores on each segment', () => {
  const speed = evaluate('roadSpeedKmh');
  assert.equal(Math.round(speed({ speed_limits: '[{"max_speed":{"unit":"mph","value":25}}]' })), 40);
  assert.equal(speed({ speed_limits: '[{"max_speed":{"unit":"km/h","value":50}}]' }), 50);
  assert.equal(speed({}), -1);
  assert.equal(speed({ speed_limits: 'not json' }), -1);
  const band = evaluate('roadSpeedBand');
  const bands = evaluate('roadSpeedBands');
  assert.equal(bands[band({ speed_limits: '[{"max_speed":{"unit":"mph","value":25}}]' })][0], 40);
  assert.equal(bands[band({ speed_limits: '[{"max_speed":{"unit":"km/h","value":130}}]' })][0], Infinity);
  assert.equal(band({}), -1);
  const surface = evaluate('roadSurfaceId');
  assert.equal(surface({ road_surface: '[{"value":"paved"}]' }), 'paved');
  assert.equal(surface({ road_surface: '[{"value":"paving_stones"}]' }), 'stones');
  assert.equal(surface({ road_surface: '[{"value":"gravel"}]' }), 'unpaved');
  assert.equal(surface({ road_surface: '[{"value":"metal"}]' }), 'other');
  assert.equal(surface({ road_surface: '[{"value":"never_seen"}]' }), 'other');
  assert.equal(surface({ road_surface: '[{"value":"unknown"}]' }), 'unknown', 'Overture\'s own "unknown" is not a recorded surface');
  assert.equal(surface({}), 'unknown');
  const structure = evaluate('roadStructureId');
  assert.equal(structure({ road_flags: '[{"values":["is_bridge"]}]' }), 'bridge');
  assert.equal(structure({ road_flags: '[{"values":["is_indoor","is_tunnel"]}]' }), 'tunnel');
  assert.equal(structure({ subclass: 'link' }), 'ramp');
  assert.equal(structure({ road_flags: '[{"values":["is_bridge","is_link"]}]' }), 'bridge', 'table order decides');
  assert.equal(structure({ road_flags: '[{"values":["is_abandoned"]}]' }), 'ground');
  assert.equal(structure({}), 'ground');
});

test('every road colour mode builds a valid style expression', () => {
  const state = evaluate('state');
  for (const [mode] of evaluate('roadModes')) {
    state.roadColor = mode;
    const style = evaluate("buildStyle('2026-12-16.0')");
    const paint = style.layers.find(layer => layer.id === 'roads').paint['line-color'];
    assert.ok(Array.isArray(paint), mode);
    assert.equal(JSON.stringify(paint).includes('undefined'), false, mode);
  }
  state.roadColor = 'class';
});

test('building height uses recorded height, then floors, and the minimum-height filter follows it', () => {
  const height = evaluate('recordedHeightOf');
  assert.equal(height({ height: 42 }), 42);
  assert.equal(Math.round(height({ num_floors: 10 })), 37);
  assert.equal(height({}), -1);
  const band = evaluate('heightBandOf');
  assert.equal(band({ height: 5 }), 0);
  assert.equal(band({ height: 250 }), evaluate('buildingHeightBands').length - 1);
  assert.equal(band({}), -1);
  const state = evaluate('state');
  assert.equal(evaluate('buildingHeightFilter')(), null);
  state.buildingMinHeight = 60;
  assert.equal(evaluate('heightSelected')({ height: 80 }), true);
  assert.equal(evaluate('heightSelected')({ height: 20 }), false);
  assert.equal(evaluate('heightSelected')({}), false);
  assert.ok(JSON.stringify(evaluate('buildingFilter')()).includes('60'));
  state.buildingMinHeight = 0;
  for (const mode of ['height', 'roof_shape']) {
    state.buildingColor = mode;
    assert.ok(Array.isArray(evaluate('buildingColor')()));
  }
  state.buildingColor = 'function';
});

test('land cover, regions and land use are one layer with their own filters', () => {
  const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));
  const state = evaluate('state');
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'overture-schema.json'), 'utf8'));
  // every value Overture publishes has a presentation entry (new ones are generated, so this only guards the fallback)
  same(evaluate('landCoverItems').map(item => item[0]).sort(), [...schema.landCoverSubtype].sort());
  same(evaluate('divisionLevels').map(item => item[0]), schema.divisionSubtype);
  same(evaluate('roofShapes').map(item => item[0]).sort(), [...schema.roofShape].sort());
  assert.equal(evaluate('landCoverFilter')().length, 3);
  state.landCover.delete('forest');
  assert.equal(JSON.stringify(evaluate('landCoverFilter')()).includes('"forest"'), false);
  assert.equal(JSON.stringify(evaluate('landCoverFilter')()).includes('"grass"'), true);
  state.landCover.add('forest');
  assert.equal(evaluate('divisionLevelFilter')(), null);
  state.divisionLevels.delete('microhood');
  assert.equal(JSON.stringify(evaluate('divisionLevelFilter')()).includes('microhood'), false);
  state.divisionLevels.add('microhood');
  const ids = evaluate("buildStyle('2026-12-16.0')").layers.map(layer => layer.id);
  assert.ok(ids.includes('division-focus') && ids.includes('land-cover') && ids.includes('land-use'));
  // a vocabulary update adds new values without code changes
  evaluate('applyOvertureSchema')({ landCoverSubtype: ['forest', 'lava'], divisionSubtype: ['country', 'galaxy'], roofShape: ['flat', 'zigzag'] });
  assert.ok(evaluate('landCoverItems').some(item => item[0] === 'lava'));
  assert.ok(evaluate('divisionLevels').some(item => item[0] === 'galaxy'));
  assert.ok(evaluate('roofShapes').some(item => item[0] === 'zigzag'));
  evaluate('applyOvertureSchema')(schema);
});

test('point-in-region and area helpers behave', () => {
  const square = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]];
  const hole = [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]];
  assert.equal(evaluate('insidePolygons')([5, 5], [square]), true);
  assert.equal(evaluate('insidePolygons')([11, 5], [square]), false);
  assert.equal(evaluate('insidePolygons')([3, 3], [[square[0], hole]]), false);
  assert.ok(evaluate('groundFeatureArea')({ type: 'Polygon', coordinates: square }) > 0);
});

test('a region scope is dropped once the view has left the region, and keeps its own shape until then', () => {
  const state = evaluate('state');
  document.querySelectorAll = () => [];
  const square = [[[0, 0], [1, 0], [1, 0.5], [0, 1], [0, 0]]];
  context.viewStub = { getBounds: () => ({ getWest: () => 10, getEast: () => 11, getSouth: () => 10, getNorth: () => 11 }), getSource: () => undefined };
  vm.runInContext('map = viewStub', context);
  state.regionFocus = { id: 'a', name: 'Far away', subtype: 'locality', polygons: [square] };
  evaluate('validateRegionFocus')();
  assert.equal(state.regionFocus, null);
  context.viewStub.getBounds = () => ({ getWest: () => 0.5, getEast: () => 2, getSouth: () => 0.5, getNorth: () => 2 });
  state.regionFocus = { id: 'a', name: 'Here', subtype: 'locality', polygons: [square] };
  evaluate('validateRegionFocus')();
  assert.equal(state.regionFocus.name, 'Here');
  state.regionFocus = null;
  vm.runInContext('map = undefined', context);
  delete document.querySelectorAll;
});
