// Card switches hide whole layers without losing their settings, and hidden layers are never downloaded.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load-app.cjs');

const BASE_MAP = ['background', 'land'];

test('every map layer belongs to exactly one card, and layerVisibility decides each of them', () => {
  const { plain } = loadApp();
  const style = plain("buildStyle('2026-12-16.0')");
  const owners = new Map();
  for (const [card, ids] of Object.entries(plain('cardLayers'))) {
    for (const id of ids) {
      assert.ok(!owners.has(id), `${id} is in both ${owners.get(id)} and ${card}`);
      owners.set(id, card);
    }
  }
  const drawn = style.layers.map(layer => layer.id).filter(id => !BASE_MAP.includes(id));
  assert.deepEqual(drawn.filter(id => !owners.has(id)), [], 'a map layer no card can switch off');
  assert.deepEqual([...owners.keys()].filter(id => !drawn.includes(id)), [], 'cardLayers names a missing layer');
  assert.deepEqual(Object.keys(plain('layerVisibility()')).sort(), [...owners.keys()].sort());
  assert.deepEqual(Object.keys(plain('state.cards')).sort(), Object.keys(plain('cardLayers')).sort());
});

test('switching a card off hides only its layers and keeps every filter for when it comes back', () => {
  const { evaluate, plain } = loadApp();
  const state = evaluate('state');
  state.selected.roads.delete('motorway');
  state.classSel.buildings.delete('church');
  const before = plain('layerVisibility()');
  const cards = plain('cardLayers');
  for (const card of Object.keys(cards)) {
    evaluate(`state.cards.${card} = false`);
    const off = plain('layerVisibility()');
    for (const [id, visible] of Object.entries(off)) {
      if (cards[card].includes(id)) assert.equal(visible, false, `${card} off should hide ${id}`);
      else assert.equal(visible, before[id], `${card} off should not change ${id}`);
    }
    evaluate(`state.cards.${card} = true`);
    assert.deepEqual(plain('layerVisibility()'), before, `${card} back on restores exactly what was shown`);
  }
  assert.equal(state.selected.roads.has('motorway'), false, 'road selection survived');
  assert.equal(state.classSel.buildings.has('church'), false, 'building class selection survived');
});

test('a layer whose filters select nothing is hidden, so its tiles are not fetched', () => {
  const { evaluate, plain } = loadApp();
  const state = evaluate('state');
  state.selected.facilities.clear();
  assert.equal(plain('layerVisibility()')['facility-points'], false);
  state.selected.roads.clear();
  const visible = plain('layerVisibility()');
  assert.equal(visible.roads, false);
  assert.equal(visible['road-labels'], false);
  assert.equal(visible.rail, true, 'rail keeps its own selection');
  state.divisionLevels.clear();
  assert.equal(plain('layerVisibility()')['division-boundaries'], false);
});

test('the region outline layer is drawn only while a region is picked', () => {
  const { evaluate, plain } = loadApp();
  assert.equal(plain('layerVisibility()')['division-focus'], false);
  evaluate("state.regionFocus = { id: 'x' }");
  assert.equal(plain('layerVisibility()')['division-focus'], true);
  evaluate('state.cards.regions = false');
  assert.equal(plain('layerVisibility()')['division-focus'], false);
});

test('infrastructure starts on its transport types, and a schema refresh keeps that default', () => {
  const { evaluate, plain } = loadApp();
  const ticked = () => [...evaluate('state.selected.facilities')].sort();
  assert.deepEqual(ticked(), ['aerialway', 'airport', 'bridge', 'pedestrian', 'pier', 'quay', 'transit', 'transportation']);
  for (const value of ticked()) {
    assert.ok(plain('groups.facilities.items').some(item => item[0] === value), `${value} is not an infrastructure type`);
  }
  // Every other group still starts whole.
  for (const key of Object.keys(plain('groups')).filter(key => key !== 'facilities')) {
    assert.equal(evaluate(`state.selected.${key}.size`), plain(`groups.${key}.items`).length, key);
  }
  // Infrastructure is drawn only while something is ticked, so the default must not be empty.
  assert.equal(plain('layerVisibility()')['facility-points'], true);
  // A refresh that adds and removes Overture subtypes re-applies the default instead of ticking everything.
  evaluate("applyOvertureSchema({ infrastructureSubtype: ['transit', 'manhole', 'hyperloop_pod'] })");
  assert.deepEqual(ticked(), ['transit']);
});

test('shaped roofs read extra tiles only when they will be drawn', () => {
  const { evaluate } = loadApp();
  const state = evaluate('state');
  state.threeD = true;
  assert.equal(evaluate('roofsWanted()'), true);
  state.options.roofDetails = false;
  assert.equal(evaluate('roofsWanted()'), false, 'roof details off');
  state.options.roofDetails = true;
  state.cards.buildings = false;
  assert.equal(evaluate('roofsWanted()'), false, 'buildings card off');
  state.cards.buildings = true;
  state.threeD = false;
  assert.equal(evaluate('roofsWanted()'), false, '2D');
});

test('part colours and building bases update with shaped roofs off, without reading extra tiles', () => {
  const { evaluate, context } = loadApp();
  const states = [], filters = [];
  let rebuilds = 0;
  context.mapStub = {
    querySourceFeatures: (source, { sourceLayer }) => sourceLayer === 'building'
      ? [{ properties: { id: 'b', has_parts: true, subtype: 'commercial', class: 'office' } }]
      : [{ id: 7, properties: { id: 'p', building_id: 'b', min_height: 20, height: 60, roof_shape: 'gabled' } }],
    setFeatureState: (target, value) => states.push([target.id, value.category]),
    setPaintProperty() {}, setFilter: id => filters.push(id),
  };
  context.roofStub = { vertexCount: 0, rebuild() { rebuilds++; } };
  evaluate('map = mapStub; shapedRoofLayer = roofStub; styleLoaded = true; state.threeD = true; state.options.roofDetails = false; updateRoofs()');
  assert.deepEqual(states, [[7, 'commercial']]);
  assert.deepEqual(filters, ['building-bases']);
  assert.equal(rebuilds, 0, 'roof meshes, which read extra tiles, stay off');
  evaluate('state.options.roofDetails = true; updateRoofs()');
  assert.equal(rebuilds, 1);
});

test('the prefetcher warms only themes a visible layer draws at this zoom', () => {
  const { evaluate, context } = loadApp();
  evaluate("for (const theme of ['base', 'buildings', 'transportation', 'divisions', 'places', 'addresses']) archives.set(theme, {})");
  const themes = (style, zoom) => { context.testStyle = style; return [...evaluate(`visibleThemes(testStyle, ${zoom})`)].sort(); };
  const style = { layers: [
    { id: 'land', source: 'base' },
    { id: 'addresses', source: 'addresses', minzoom: 15 },
    { id: 'roads', source: 'transportation', layout: { visibility: 'none' } },
    { id: 'buildings', source: 'buildings', layout: { visibility: 'visible' } },
    { id: 'places', source: 'place-results' },
  ] };
  assert.deepEqual(themes(style, 12), ['base', 'buildings'], 'hidden roads and addresses below zoom 15 are skipped');
  assert.deepEqual(themes(style, 15.5), ['addresses', 'base', 'buildings']);
});

test('the sidebar draws a switch on every card and the two master buttons', () => {
  const { source } = require('./load-app.cjs');
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /data-cards-off>Disable all layers<\/button><button type="button" data-cards-on>Enable all layers</);
  const { plain } = loadApp();
  // Transit is a view, not a layer card: its tile opens the view instead of switching layers on and off.
  for (const card of Object.keys(plain('cardLayers')).filter(key => key !== 'transit')) {
    const section = source.match(new RegExp(`data-card="${card === 'buildings' || card === 'facilities' ? '\\$\\{key\\}' : card}"[\\s\\S]*?</button></div>`));
    assert.ok(section, `${card} card markup`);
    assert.match(section[0], /layer-card-top">\$\{cardSwitch\(/, `${card} card has a switch`);
  }
  assert.doesNotMatch(source, /class="layer-icon"/, 'switches replace the card icons');
});
