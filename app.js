import * as maplibregl from './vendor/maplibre-gl.mjs';
import { geocoder, normalizeQuery } from './geocoder.mjs';

const FALLBACK_RELEASE = '2026-12-16.0';
const RELEASE_CACHE_KEY = 'groundwork-overture-release';
const TILE_ROOT = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles';
const GLYPHS = 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf';
const FONT = ['Noto Sans Regular'];
const TAXONOMY_CSV = './taxonomy.csv';
const OVERTURE_SCHEMA_JSON = './overture-schema.json';
const EMPTY_FEATURES = { type: 'FeatureCollection', features: [] };
const MAP_THEME_KEY = 'ctos-map-theme';
const mapThemes = {
  original: { name: 'Original', note: 'The current Overture look', preview: ['#172b2c', '#243936', '#f8e398'] },
  black: { name: 'Jet black', note: 'Near black with luminous detail', preview: ['#030507', '#101820', '#a5e4ff'], background: '#030507', land: '#101820', cover: '#1b302d', water: '#073951', roadEdge: '#010203', railEdge: '#010203', outline: '#34434b', label: '#f2f8fc', halo: '#030507', accent: '#9ee5ff', light: false },
  graphite: { name: 'Graphite', note: 'Soft black and steel', preview: ['#11161b', '#29343a', '#b8d6e1'], background: '#11161b', land: '#29343a', cover: '#344942', water: '#24566a', roadEdge: '#0b1014', railEdge: '#0b1014', outline: '#52626a', label: '#eff5f5', halo: '#141c21', accent: '#a8deef', light: false },
  slate: { name: 'Slate', note: 'Cool midtone contrast', preview: ['#263843', '#40515b', '#d4e9ef'], background: '#263843', land: '#40515b', cover: '#4b655b', water: '#27677e', roadEdge: '#172730', railEdge: '#172730', outline: '#20333b', label: '#f9fcfb', halo: '#20343d', accent: '#c6eafa', light: false },
  midnight: { name: 'Midnight blue', note: 'Deep navy and cyan', preview: ['#05101e', '#132d48', '#5adcf5'], background: '#05101e', land: '#132d48', cover: '#184745', water: '#075279', roadEdge: '#030c18', railEdge: '#030c18', outline: '#365773', label: '#f0faff', halo: '#071626', accent: '#6ee8ff', light: false },
  blueprint: { name: 'Blueprint', note: 'Rich blue city grid', preview: ['#073055', '#195477', '#a6f0ff'], background: '#073055', land: '#195477', cover: '#216b69', water: '#0a76a2', roadEdge: '#052643', railEdge: '#052643', outline: '#0a3d5e', label: '#f3fbff', halo: '#083757', accent: '#b3f5ff', light: false },
  ice: { name: 'Ice', note: 'Pale blue and ink', preview: ['#dcebf1', '#f0f7f8', '#256586'], background: '#dcebf1', land: '#f0f7f8', cover: '#d1e7dc', water: '#a3d3e8', roadEdge: '#b9cbd2', railEdge: '#b9cbd2', outline: '#819aa4', label: '#173444', halo: '#f7fcfd', accent: '#075d87', light: true },
  paper: { name: 'Paper', note: 'Warm grey and white', preview: ['#e7e8e3', '#f9f9f4', '#4d6877'], background: '#e7e8e3', land: '#f9f9f4', cover: '#dce9da', water: '#add9e5', roadEdge: '#c4c9c6', railEdge: '#c4c9c6', outline: '#899a98', label: '#253438', halo: '#ffffff', accent: '#16617b', light: true },
  white: { name: 'Jet white', note: 'Bright white and crisp lines', preview: ['#ffffff', '#f4f7f8', '#164e6e'], background: '#ffffff', land: '#f4f7f8', cover: '#e3eee8', water: '#b5e0ef', roadEdge: '#b9c7cb', railEdge: '#b9c7cb', outline: '#81949d', label: '#172d37', halo: '#ffffff', accent: '#07567d', light: true },
};
function savedMapTheme() {
  try { const value = localStorage.getItem(MAP_THEME_KEY); return Object.hasOwn(mapThemes, value) ? value : 'original'; }
  catch { return 'original'; }
}
const placeGroups = [
  ['arts_and_entertainment', 'Arts & entertainment', '#dcb4f3'],
  ['community_and_government', 'Community & government', '#a9bdf3'],
  ['cultural_and_historic', 'Culture & history', '#e6b7d2'],
  ['education', 'Education', '#f4cc80'],
  ['food_and_drink', 'Food & drink', '#f7aa81'],
  ['geographic_entities', 'Geographic places', '#a5d7ae'],
  ['health_care', 'Health care', '#f18f99'],
  ['lifestyle_services', 'Lifestyle services', '#d8c1f1'],
  ['lodging', 'Lodging', '#b5c7ec'],
  ['services_and_business', 'Services & business', '#93cbd4'],
  ['shopping', 'Shopping', '#e7abc8'],
  ['sports_and_recreation', 'Sports & recreation', '#b8db82'],
  ['travel_and_transportation', 'Travel & transport', '#87c7f1'],
  ['uncategorized', 'Uncategorized', '#9baea6'],
];
const waterClasses = ['basin', 'bay', 'blowhole', 'canal', 'cape', 'ditch', 'dock', 'drain', 'fairway', 'fish_pass', 'fishpond', 'geyser', 'hot_spring', 'lagoon', 'lake', 'moat', 'ocean', 'oxbow', 'pond', 'reflecting_pool', 'reservoir', 'river', 'salt_pond', 'sea', 'sewage', 'shoal', 'spring', 'strait', 'stream', 'swimming_pool', 'tidal_channel', 'wastewater', 'water', 'water_storage', 'waterfall'];

const cities = {
  'new-york': { name: 'New York', center: [-73.9857, 40.7484], zoom: 14.4 },
  'lower-manhattan': { name: 'Lower Manhattan', center: [-74.0134, 40.7127], zoom: 15.2 },
  london: { name: 'London', center: [-0.1276, 51.5072], zoom: 13.5 },
  delhi: { name: 'Delhi', center: [77.2133, 28.6139], zoom: 13.4 },
  tokyo: { name: 'Tokyo', center: [139.7671, 35.6812], zoom: 13.6 },
  singapore: { name: 'Singapore', center: [103.8519, 1.2903], zoom: 13.7 },
};

const groups = {
  buildings: {
    icon: '▥', title: 'Buildings', subtitle: 'Colour by current function',
    items: [
      ['residential', 'Residential', '#f6a889'], ['commercial', 'Commercial', '#74b9f4'],
      ['industrial', 'Industrial', '#dba98a'], ['education', 'Education', '#f1cf65'],
      ['medical', 'Medical', '#f07d91'], ['civic', 'Civic', '#9bb7f0'],
      ['religious', 'Religious', '#c7a1ed'], ['entertainment', 'Entertainment', '#9dc779'],
      ['agricultural', 'Agricultural', '#b1c96c'], ['transportation', 'Transport', '#a5c5d6'],
      ['military', 'Military', '#a5a87a'], ['service', 'Service', '#b5aede'],
      ['outbuilding', 'Outbuilding', '#a1aaa6'], ['unknown', 'No use recorded', '#718481'],
    ],
  },
  roads: {
    icon: '≋', title: 'Roadways', subtitle: 'Colour by road class',
    items: [
      ['motorway', 'Motorway', '#ffc46d'], ['trunk', 'Trunk', '#f4d285'],
      ['primary', 'Primary', '#f8e398'], ['secondary', 'Secondary', '#e5d9a3'],
      ['tertiary', 'Tertiary', '#becda4'], ['residential', 'Residential', '#aebfba'],
      ['living_street', 'Living street', '#9cc6b1'], ['service', 'Service', '#879d99'],
      ['footway', 'Footway', '#a9c8cf'], ['cycleway', 'Cycleway', '#83ccaa'],
      ['path', 'Path / track', '#b0ac9d'], ['unknown', 'Other / unknown', '#7b8b87'],
    ],
  },
  rail: {
    icon: '╫', title: 'Rail & transit lines', subtitle: 'Colour by rail class',
    items: [
      ['standard_gauge', 'Standard gauge', '#55bced'], ['narrow_gauge', 'Narrow gauge', '#7fd5ea'],
      ['subway', 'Subway', '#df80b4'], ['light_rail', 'Light rail', '#e2a4a5'],
      ['tram', 'Tram', '#f1a96f'], ['monorail', 'Monorail', '#c9a5ed'],
      ['funicular', 'Funicular', '#b7a9d9'], ['unknown', 'Other / unknown', '#778d9a'],
    ],
  },
  facilities: {
    icon: '⌑', title: 'Facilities & structures', subtitle: 'Infrastructure by subtype',
    items: [
      ['aerialway', 'Aerialways', '#d08ed9'], ['airport', 'Airports & runways', '#b6a1ea'],
      ['barrier', 'Barriers', '#a9aba1'], ['bridge', 'Bridges', '#f2b87e'],
      ['communication', 'Communications', '#85d9e8'], ['emergency', 'Emergency', '#f27887'],
      ['manhole', 'Manholes', '#97a7b5'], ['pedestrian', 'Pedestrian', '#9fe1ae'],
      ['pier', 'Piers', '#8acbd2'], ['power', 'Power', '#e9d87f'],
      ['quay', 'Quays', '#8ec8e4'], ['recreation', 'Recreation', '#9dd885'],
      ['tower', 'Towers', '#c6a1e7'], ['transit', 'Transit stops', '#f0a76d'],
      ['transportation', 'Transport structures', '#b9d2b6'], ['utility', 'Utilities', '#b9c0c0'],
      ['waste_management', 'Waste management', '#aaa987'], ['water', 'Water infrastructure', '#7cb9e4'],
      ['unknown', 'Other infrastructure', '#a5b6af'],
    ],
  },
  water: {
    icon: '≈', title: 'Water & waterways', subtitle: 'Rivers, streams, canals and water bodies',
    items: [
      ['ocean', 'Ocean', '#244e6a'], ['river', 'River', '#59bad7'],
      ['stream', 'Stream', '#68cbe3'], ['canal', 'Canal', '#83cce0'],
      ['lake', 'Lake', '#387c9d'], ['reservoir', 'Reservoir', '#4b93aa'],
      ['pond', 'Pond', '#65a7b2'], ['spring', 'Spring', '#91d8e2'],
      ['human_made', 'Human made', '#72aec6'], ['wastewater', 'Wastewater', '#7895a1'],
      ['physical', 'Named sea / cape', '#7bc5d9'], ['water', 'Other water', '#5ba3ba'],
      ['unknown', 'Unclassified', '#5d8794'],
    ],
  },
};

// Overture documents `class` as one flat list. Subtype is only a presentation grouping here: the
// map filter matches on class alone, and classes seen in loaded tiles override this guess.
const facilityClassGroups = {
  pedestrian: 'artwork atm bench bicycle_parking bicycle_rental boardwalk crossing drinking_water fountain information lighting parking_space pedestrian_crossing picnic_table planter post_box street_lamp toilets vending_machine viewpoint waste_basket',
  transit: 'bus_route bus_station bus_stop platform railway_halt railway_station stop stop_position subway_station',
  transportation: 'charging_station motorcycle_parking motorway_junction parking parking_entrance toll_booth traffic_signals give_way',
  airport: 'airport airport_gate airstrip apron helipad heliport international_airport launchpad military_airport municipal_airport private_airport regional_airport runway seaplane_airport stopway taxilane taxiway terminal',
  aerialway: 'aerialway_station cable_car chair_lift drag_lift gondola goods j-bar magic_carpet mixed_lift platter pylon rope_tow t-bar zip_line',
  barrier: 'barrier block bollard border_control bump_gate bus_trap cable_barrier cattle_grid chain city_wall cycle_barrier defensive entrance fence full-height_turnstile gate guard_rail hampshire_gate hedge height_restrictor jersey_barrier kerb kissing_gate lift_gate retaining_wall sally_port stile swing_gate wall',
  bridge: 'bridge bridge_support cantilever covered movable trestle viaduct',
  communication: 'cable_distribution communication_line communication_pole communication_tower mobile_phone_tower monitoring radar',
  emergency: 'fire_hydrant siren',
  manhole: 'manhole',
  pier: 'pier breakwater',
  quay: 'quay',
  power: 'catenary_mast generator heliostat insulator lightning_protection minor_line power_line power_pole power_tower substation switch transformer utility_pole',
  recreation: 'camp_site roller_coaster diving',
  tower: 'bell_tower minaret observation silo storage_tank watchtower water_tower gasometer',
  utility: 'cable cooling hose pipeline plant street_cabinet connection',
  waste_management: 'recycling waste_disposal sewer',
  water: 'aqueduct dam ditch drain reservoir_covered weir',
};
const facilityClassSubtype = new Map(Object.entries(facilityClassGroups).flatMap(([subtype, list]) => list.split(' ').map(value => [value, subtype])));
const facilityClassList = [...facilityClassSubtype.keys()];

const buildingClasses = `agricultural allotment_house apartments barn beach_hut boathouse bridge_structure bungalow bunker cabin carport cathedral chapel church civic college commercial cowshed detached digester dormitory dwelling_house factory farm farm_auxiliary fire_station garage garages ger glasshouse government grandstand greenhouse guardhouse hangar hospital hotel house houseboat hut industrial kindergarten kiosk library manufacture military monastery mosque office outbuilding parking pavilion post_office presbytery public religious residential retail roof school semi semidetached_house service shed shelter shrine silo slurry_tank sports_centre sports_hall stable stadium static_caravan stilt_house storage_tank sty supermarket synagogue temple terrace toilets train_station transformer_tower transportation trullo university warehouse wayside_shrine`.split(' ').map(value => [value, humanize(value)]);
buildingClasses.push(['other', 'Other or unrecorded']);

const state = {
  mapTheme: savedMapTheme(),
  selected: Object.fromEntries(Object.entries(groups).map(([key, group]) => [key, new Set(key === 'facilities' ? [] : group.items.map(item => item[0]))])),
  selectedBuildingClasses: new Set(buildingClasses.map(item => item[0])),
  options: { water: true, waterLabels: true, waterIntermittent: true, landCover: true, landUse: false, bathymetry: false, landPoints: false, divisionAreas: false, divisionBoundaries: true, divisionLabels: true, places: false, placeLabels: false, addresses: false, connectors: false, ferries: true, buildingParts: false, roofDetails: true },
  waterClasses: new Set(),
  facilityClasses: new Set(),
  observedFacilities: new Map(),
  facilityViewOnly: true,
  placeCategories: new Set(),
  placeGroup: '',
  placeQuery: '',
  placeCategoryQuery: '',
  placeStatus: '',
  placeConfidence: 0,
  buildingColor: 'function',
  threeD: false,
};

let map;
let activeRelease;
let searchMarker;
let shapedRoofLayer;
let roofTimer;
let hadTileError = false;
let styleLoaded = false;
let stateChangedBeforeStyleLoad = false;
const assignedPartCategories = new Map();
let placeTimer;
let visiblePlaces = [];
let allPlaces = [];
let taxonomyRows = [];
let taxonomyLoaded = false;
let taxonomyError = false;
let taxonomyRequested = false;
let taxonomyPath = [];
let taxonomyCount = 2302;

// ---- Vocabulary derived from Overture ---------------------------------------------------------
// Which values exist (classes, subtypes, materials, taxonomy groups) comes from overture-schema.json, which
// scripts/update.mjs regenerates from Overture's published schema and taxonomy. The labels, colours and groupings
// written above are presentation only: a value the file adds appears automatically with a generated label and colour,
// and a value Overture removes disappears. The lists above are the offline fallback.
const SCHEMA_VALUE = /^[a-z0-9][a-z0-9_.\-]{0,63}$/;

function generatedColor(name) {
  let hash = 2166136261;
  for (const character of name) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  const hue = hash % 360, saturation = 0.42, lightness = 0.7;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const channel = offset => {
    const k = (offset + hue / 30) % 12;
    return Math.round(255 * (lightness - (chroma / 2) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return `#${[0, 8, 4].map(offset => channel(offset).toString(16).padStart(2, '0')).join('')}`;
}

// Rewrites `list` in place (other code holds references) so it holds exactly `values`, keeping existing entries'
// presentation, appending new ones, and leaving any `pinned` entries (like "unknown") last.
function syncList(list, values, make, pinned = () => false) {
  const wanted = new Set(values);
  const kept = list.filter(entry => wanted.has(entry[0]) && !pinned(entry));
  const have = new Set(kept.map(entry => entry[0]));
  const added = values.filter(value => !have.has(value) && !pinned([value])).map(make);
  const tail = list.filter(pinned);
  list.splice(0, list.length, ...kept, ...added, ...tail);
}

function validValues(value) {
  return Array.isArray(value) && value.length > 0 && value.length < 1000 && value.every(item => typeof item === 'string' && SCHEMA_VALUE.test(item)) ? value : null;
}

function applyOvertureSchema(schema) {
  if (!schema || typeof schema !== 'object') return;
  const colorPair = value => [value, generatedColor(value)];
  const item = value => [value, humanize(value), generatedColor(value)];
  const isUnknown = entry => entry[0] === 'unknown';
  const sync = (key, group) => { const values = validValues(schema[key]); if (values) syncList(groups[group].items, values, item, isUnknown); };
  sync('roadClass', 'roads'); sync('railClass', 'rail'); sync('buildingSubtype', 'buildings');
  sync('infrastructureSubtype', 'facilities'); sync('waterSubtype', 'water');

  const water = validValues(schema.waterClass);
  if (water) waterClasses.splice(0, waterClasses.length, ...water);
  const buildings = validValues(schema.buildingClass);
  if (buildings) syncList(buildingClasses, buildings, value => [value, humanize(value)], entry => entry[0] === 'other');
  const facade = validValues(schema.facadeMaterial);
  if (facade) syncList(facadeMaterials, facade, colorPair);
  const infrastructure = validValues(schema.infrastructureClass);
  if (infrastructure) {
    const subtypes = new Set(groups.facilities.items.map(entry => entry[0]));
    const hinted = new Map(facilityClassSubtype);
    facilityClassSubtype.clear();
    for (const value of infrastructure) facilityClassSubtype.set(value, hinted.get(value) || (subtypes.has(value) ? value : 'unknown'));
    facilityClassList.splice(0, facilityClassList.length, ...facilityClassSubtype.keys());
  }
  if (Array.isArray(schema.placeGroups)) {
    const rows = schema.placeGroups.filter(row => row && SCHEMA_VALUE.test(row.id) && typeof row.label === 'string');
    if (rows.length) syncList(placeGroups, rows.map(row => row.id), id => [id, rows.find(row => row.id === id).label.slice(0, 60), generatedColor(id)], entry => entry[0] === 'uncategorized');
  }
  if (Number.isInteger(schema.taxonomyCount) && schema.taxonomyCount > 0) taxonomyCount = schema.taxonomyCount;

  for (const [key, group] of Object.entries(groups)) state.selected[key] = new Set(key === 'facilities' ? [] : group.items.map(entry => entry[0]));
  state.selectedBuildingClasses = new Set(buildingClasses.map(entry => entry[0]));
}

async function loadOvertureSchema() {
  try {
    const response = await fetch(OVERTURE_SCHEMA_JSON, { credentials: 'omit', signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    applyOvertureSchema(await response.json());
  } catch (error) { console.warn('Using built-in Overture vocabulary:', error); }
}

function mixHex(a, b, amount) {
  const channels = [1, 3, 5].map(index => Math.round(parseInt(a.slice(index, index + 2), 16) * (1 - amount) + parseInt(b.slice(index, index + 2), 16) * amount));
  return `#${channels.map(value => value.toString(16).padStart(2, '0')).join('')}`;
}

function featureColor(hex) {
  const theme = mapThemes[state.mapTheme];
  if (!theme.background) return hex;
  if (/^#[0-9a-f]{3}$/i.test(hex)) hex = `#${[1, 2, 3].map(index => hex[index].repeat(2)).join('')}`;
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const tint = { black: .45, graphite: .45, slate: .70, midnight: .45, blueprint: .70 }[state.mapTheme];
  return theme.light ? mixHex('#000000', hex, .43) : mixHex(hex, '#ffffff', tint);
}

function recordedTint() {
  return mapThemes[state.mapTheme].light ? .43 : { black: .52, graphite: .62, slate: .77, midnight: .59, blueprint: .77 }[state.mapTheme];
}

function recordedHexColor(hex) {
  if (!mapThemes[state.mapTheme].background) return hex;
  if (/^#[0-9a-f]{3}$/i.test(hex)) hex = `#${[1, 2, 3].map(index => hex[index].repeat(2)).join('')}`;
  return mapThemes[state.mapTheme].light ? mixHex('#000000', hex, recordedTint()) : mixHex(hex, '#ffffff', recordedTint());
}

function recordedFeatureColor(value, fallback) {
  const theme = mapThemes[state.mapTheme];
  if (!theme.background) return ['to-color', value];
  const amount = theme.light ? recordedTint() : 1 - recordedTint();
  const offset = theme.light ? 0 : 255 * (1 - amount);
  return ['let', 'channels', ['to-rgba', ['to-color', value, fallback]],
    ['rgba', ...[0, 1, 2].map(index => ['+', ['*', ['at', index, ['var', 'channels']], amount], offset]), 1]];
}

function colorExpression(groupKey, property = 'class') {
  const entries = groups[groupKey].items.filter(item => item[0] !== 'unknown');
  return ['match', ['coalesce', ['get', property], 'unknown'], ...entries.flatMap(item => [item[0], featureColor(item[2])]), featureColor(groups[groupKey].items.at(-1)[2])];
}

function selectionExpression(groupKey, value) {
  const selected = [...state.selected[groupKey]];
  const known = groups[groupKey].items.filter(item => item[0] !== 'unknown').map(item => item[0]);
  if (!selected.includes('unknown')) return ['in', value, ['literal', selected]];
  return ['any', ['in', value, ['literal', selected]], ['!', ['in', value, ['literal', known]]]];
}

function selectionFilter(groupKey, property) {
  return selectionExpression(groupKey, ['coalesce', ['get', property], 'unknown']);
}

function isSelectedCategory(groupKey, category) {
  return state.selected[groupKey].has(category) || (state.selected[groupKey].has('unknown') && !groups[groupKey].items.some(item => item[0] === category));
}

function roadFilter() {
  return ['all', ['==', ['get', 'subtype'], 'road'], selectionFilter('roads', 'class')];
}

function railFilter() {
  return ['all', ['==', ['get', 'subtype'], 'rail'], selectionFilter('rail', 'class')];
}

function waterFilter() {
  const filters = [selectionFilter('water', 'subtype')];
  if (state.waterClasses.size) filters.push(['in', ['coalesce', ['get', 'class'], 'unknown'], ['literal', [...state.waterClasses]]]);
  if (!state.options.waterIntermittent) filters.push(['!=', ['get', 'is_intermittent'], true]);
  return filters.length === 1 ? filters[0] : ['all', ...filters];
}

// MapLibre cannot parse JSON, so pull the "en" entry out of the names string by position.
function englishNameExpression() {
  const key = '"en":"';
  return ['let', 'names', ['coalesce', ['get', 'names'], ''],
    ['let', 'start', ['index-of', key, ['var', 'names']],
      ['let', 'rest', ['slice', ['var', 'names'], ['+', ['var', 'start'], key.length]],
        ['let', 'end', ['index-of', '"', ['var', 'rest']],
          ['case', ['all', ['>=', ['var', 'start'], 0], ['>', ['var', 'end'], 0]],
            ['slice', ['var', 'rest'], 0, ['var', 'end']],
            ['coalesce', ['get', '@name'], '']]]]]];
}

function facilityFilter() {
  const subtypes = selectionFilter('facilities', 'subtype');
  if (!state.facilityClasses.size) return subtypes;
  return ['all', subtypes, ['in', ['coalesce', ['get', 'class'], 'unknown'], ['literal', [...state.facilityClasses]]]];
}

function placeColor() {
  return ['match', ['get', '__group'], ...placeGroups.flatMap(group => [group[0], featureColor(group[2])]), featureColor('#c9ea77')];
}

function buildingFilter() {
  const functionFilter = selectionFilter('buildings', 'subtype');
  if (state.selectedBuildingClasses.size === buildingClasses.length) return functionFilter;
  return ['all', functionFilter, buildingClassFilter(['coalesce', ['get', 'class'], 'unknown'])];
}

function buildingClassFilter(valueExpression) {
  const selected = [...state.selectedBuildingClasses].filter(value => value !== 'other');
  const known = buildingClasses.filter(item => item[0] !== 'other').map(item => item[0]);
  const checks = [];
  if (selected.length) checks.push(['in', valueExpression, ['literal', selected]]);
  if (state.selectedBuildingClasses.has('other')) checks.push(['!', ['in', valueExpression, ['literal', known]]]);
  if (!checks.length) return ['in', valueExpression, ['literal', []]];
  return checks.length === 1 ? checks[0] : ['any', ...checks];
}

function partCategory() {
  return ['coalesce', ['feature-state', 'category'], 'unknown'];
}

function partOpacity() {
  const functionSelected = selectionExpression('buildings', partCategory());
  const isClassSelected = state.selectedBuildingClasses.size === buildingClasses.length
    ? functionSelected
    : ['all', functionSelected, buildingClassFilter(['coalesce', ['feature-state', 'buildingClass'], 'unknown'])];
  return ['case', isClassSelected, 1, 0];
}

const buildingBase = ['coalesce', ['get', 'min_height'], ['case', ['has', 'min_floor'], ['*', ['get', 'min_floor'], 3.2], 0]];
// Published OSM-derived heights are ground-relative tops; min_height is the bottom.
const floorSpan = ['max', 1, ['-', ['get', 'num_floors'], ['coalesce', ['get', 'min_floor'], 0]]];
const buildingHeight = ['coalesce', ['get', 'height'], ['+', buildingBase, ['case', ['has', 'num_floors'], ['*', floorSpan, 3.2], 8]]];
// Walls are only trimmed to the eave for features whose roof mesh was really built
// (meshedRoofIds, set by ShapedRoofs.rebuild), so no building is ever drawn too short.
function activeShapedRoofFilter() {
  if (!state.options.roofDetails || !meshedRoofIds.length) return ['==', 1, 0];
  return ['in', ['to-string', ['get', 'id']], ['literal', meshedRoofIds]];
}
const shapedWallHeight = ['max', buildingBase, ['-', buildingHeight, ['coalesce', ['get', 'roof_height'], 0]]];
// Overture: entirely-underground features "can be styled differently or omitted".
const aboveGround = ['!=', ['get', 'is_underground'], true];
function buildingLayerFilters() {
  const building = buildingFilter();
  const roofs = activeShapedRoofFilter();
  const solid = ['!=', ['get', 'has_parts'], true];
  const shaped = ['all', building, aboveGround, solid, roofs];
  const shapedPart = ['all', aboveGround, roofs];
  return {
    'building-extrusions': ['all', building, aboveGround, solid, ['!', roofs]],
    'building-part-extrusions': ['all', aboveGround, ['!', roofs]],
    'building-shaped-walls': shaped, 'building-shaped-pick': shaped,
    'building-part-shaped-walls': shapedPart, 'building-part-shaped-pick': shapedPart,
  };
}
const facadeMaterials = [
  ['brick', '#bf7562'], ['cement_block', '#a4aba4'], ['clay', '#c99472'],
  ['concrete', '#a8b4b3'], ['glass', '#75bfce'], ['metal', '#879caa'],
  ['plaster', '#d7cbbb'], ['plastic', '#b6b8a6'], ['stone', '#a7a39a'],
  ['timber_framing', '#b79068'], ['wood', '#a47d5d'],
];
function buildingFunctionColor(part = false) {
  return part
    ? ['match', partCategory(), ...groups.buildings.items.filter(item => item[0] !== 'unknown').flatMap(item => [item[0], featureColor(item[2])]), featureColor('#718481')]
    : colorExpression('buildings', 'subtype');
}

function buildingColor(part = false) {
  const functionColor = buildingFunctionColor(part);
  if (state.buildingColor === 'facade_color') return ['case', ['has', 'facade_color'], recordedFeatureColor(['get', 'facade_color'], functionColor), functionColor];
  if (state.buildingColor === 'facade_material') return ['match', ['get', 'facade_material'], ...facadeMaterials.flatMap(([name, color]) => [name, featureColor(color)]), functionColor];
  return functionColor;
}

function source(theme, release) {
  return {
    type: 'vector',
    url: `pmtiles://${TILE_ROOT}/${release}/${theme}.pmtiles`,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · <a href="https://overturemaps.org">Overture Maps Foundation</a>',
  };
}

function buildStyle(release) {
  const water = '#234c5b';
  const lf = buildingLayerFilters();
  return {
    version: 8,
    glyphs: GLYPHS,
    sources: { ...Object.fromEntries(['base', 'buildings', 'transportation', 'divisions', 'places', 'addresses'].map(theme => [theme, source(theme, release)])), 'place-results': { type: 'geojson', data: EMPTY_FEATURES } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#172b2c' } },
      { id: 'land', type: 'fill', source: 'base', 'source-layer': 'land', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#243936' } },
      { id: 'land-points', type: 'circle', source: 'base', 'source-layer': 'land', filter: ['==', ['geometry-type'], 'Point'], layout: { visibility: 'none' }, paint: { 'circle-color': '#9bbd91', 'circle-radius': 3, 'circle-stroke-color': '#172b2c', 'circle-stroke-width': 1 } },
      { id: 'land-lines', type: 'line', source: 'base', 'source-layer': 'land', filter: ['==', ['geometry-type'], 'LineString'], layout: { visibility: 'none' }, paint: { 'line-color': '#b7c7a6', 'line-width': 1.5 } },
      { id: 'land-detail-labels', type: 'symbol', source: 'base', 'source-layer': 'land', minzoom: 11, filter: ['!=', ['geometry-type'], 'Polygon'], layout: { visibility: 'none', 'text-field': englishNameExpression(), 'text-font': FONT, 'text-size': 10, 'text-padding': 8 }, paint: { 'text-color': '#c3d6bc', 'text-halo-color': '#263b32', 'text-halo-width': 1.4 } },
      { id: 'land-cover', type: 'fill', source: 'base', 'source-layer': 'land_cover', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['match', ['get', 'subtype'], 'tree', '#385740', 'shrub', '#405044', 'grass', '#3c513c', 'cropland', '#474c36', '#34493e'], 'fill-opacity': 0.43 } },
      { id: 'land-use', type: 'fill', source: 'base', 'source-layer': 'land_use', filter: ['==', ['geometry-type'], 'Polygon'], layout: { visibility: 'none' }, paint: { 'fill-color': '#9aaf70', 'fill-opacity': 0.25 } },
      { id: 'land-use-points', type: 'circle', source: 'base', 'source-layer': 'land_use', filter: ['==', ['geometry-type'], 'Point'], layout: { visibility: 'none' }, paint: { 'circle-color': '#b1c779', 'circle-radius': 3 } },
      { id: 'land-use-lines', type: 'line', source: 'base', 'source-layer': 'land_use', filter: ['==', ['geometry-type'], 'LineString'], layout: { visibility: 'none' }, paint: { 'line-color': '#b1c779', 'line-width': 1.5 } },
      { id: 'division-areas', type: 'fill', source: 'divisions', 'source-layer': 'division_area', layout: { visibility: 'none' }, paint: { 'fill-color': '#b3bee7', 'fill-opacity': 0.09 } },
      { id: 'bathymetry', type: 'fill', source: 'base', 'source-layer': 'bathymetry', layout: { visibility: 'none' }, paint: { 'fill-color': ['interpolate', ['linear'], ['to-number', ['get', 'depth'], 0], 0, '#41748e', 500, '#315f80', 2000, '#234a70', 6000, '#173458'], 'fill-opacity': 0.5 } },
      { id: 'water-fill', type: 'fill', source: 'base', 'source-layer': 'water', filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'subtype'], 'physical'], waterFilter()], paint: { 'fill-color': ['match', ['get', 'subtype'], 'ocean', water, 'river', '#276079', 'stream', '#32728a', 'canal', '#35738b', 'lake', '#2e647c', 'reservoir', '#376d83', '#30647a'], 'fill-opacity': 0.94 } },
      { id: 'water-lines', type: 'line', source: 'base', 'source-layer': 'water', filter: ['all', ['==', ['geometry-type'], 'LineString'], waterFilter()], paint: { 'line-color': colorExpression('water', 'subtype'), 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 11, 1.6, 16, 3.2], 'line-opacity': 0.95 } },
      { id: 'water-points', type: 'circle', source: 'base', 'source-layer': 'water', filter: ['all', ['==', ['geometry-type'], 'Point'], waterFilter()], paint: { 'circle-color': '#74c9df', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 2, 16, 4], 'circle-stroke-color': '#143347', 'circle-stroke-width': 1 } },
      { id: 'water-body-labels', type: 'symbol', source: 'base', 'source-layer': 'water', minzoom: 9, filter: ['all', ['!=', ['geometry-type'], 'LineString'], waterFilter()], layout: { 'text-field': englishNameExpression(), 'text-font': FONT, 'text-size': 11, 'text-max-width': 12 }, paint: { 'text-color': '#a8d9e4', 'text-halo-color': '#183747', 'text-halo-width': 1.5 } },
      { id: 'waterway-labels', type: 'symbol', source: 'base', 'source-layer': 'water', minzoom: 11, filter: ['all', ['==', ['geometry-type'], 'LineString'], waterFilter()], layout: { 'symbol-placement': 'line', 'text-field': englishNameExpression(), 'text-font': FONT, 'text-size': 10, 'text-padding': 12 }, paint: { 'text-color': '#a8d9e4', 'text-halo-color': '#183747', 'text-halo-width': 1.5 } },
      { id: 'division-boundaries', type: 'line', source: 'divisions', 'source-layer': 'division_boundary', paint: { 'line-color': '#71847a', 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 12, 1.3] } },
      { id: 'road-casing', type: 'line', source: 'transportation', 'source-layer': 'segment', filter: roadFilter(), paint: { 'line-color': '#172729', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 12, 4, 17, 10], 'line-opacity': 0.86 } },
      { id: 'roads', type: 'line', source: 'transportation', 'source-layer': 'segment', filter: roadFilter(), paint: { 'line-color': colorExpression('roads'), 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.7, 12, 2, 17, 6], 'line-opacity': 0.94 } },
      { id: 'ferries', type: 'line', source: 'transportation', 'source-layer': 'segment', filter: ['==', ['get', 'subtype'], 'water'], paint: { 'line-color': '#9bcde0', 'line-width': 1.6, 'line-dasharray': [3, 3] } },
      { id: 'rail-casing', type: 'line', source: 'transportation', 'source-layer': 'segment', filter: railFilter(), paint: { 'line-color': '#102125', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 17, 6] } },
      { id: 'rail', type: 'line', source: 'transportation', 'source-layer': 'segment', filter: railFilter(), paint: { 'line-color': colorExpression('rail'), 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 17, 3], 'line-opacity': 0.96 } },
      { id: 'connectors', type: 'circle', source: 'transportation', 'source-layer': 'connector', minzoom: 15, layout: { visibility: 'none' }, paint: { 'circle-color': '#d9f09c', 'circle-radius': 2.2, 'circle-stroke-color': '#182b2d', 'circle-stroke-width': 1 } },
      { id: 'road-labels', type: 'symbol', source: 'transportation', 'source-layer': 'segment', filter: roadFilter(), minzoom: 12, layout: { 'symbol-placement': 'line', 'text-field': englishNameExpression(), 'text-font': FONT, 'text-size': 10, 'text-padding': 7 }, paint: { 'text-color': '#dce7d7', 'text-halo-color': '#203233', 'text-halo-width': 1.6 } },
      { id: 'building-footprints', type: 'fill', source: 'buildings', 'source-layer': 'building', filter: buildingFilter(), paint: { 'fill-color': buildingColor(), 'fill-opacity': ['case', ['==', ['get', 'is_underground'], true], 0.3, 0.84], 'fill-outline-color': '#263535' } },
      { id: 'building-part-footprints', type: 'fill', source: 'buildings', 'source-layer': 'building_part', layout: { visibility: 'none' }, paint: { 'fill-color': '#b9d7c9', 'fill-opacity': 0.42, 'fill-outline-color': '#d8efdf' } },
      { id: 'building-extrusions', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building', filter: lf['building-extrusions'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': buildingColor(), 'fill-extrusion-height': buildingHeight, 'fill-extrusion-base': buildingBase, 'fill-extrusion-opacity': 1 } },
      { id: 'building-part-extrusions', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building_part', filter: lf['building-part-extrusions'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': buildingColor(true), 'fill-extrusion-height': buildingHeight, 'fill-extrusion-base': buildingBase, 'fill-extrusion-opacity': partOpacity() } },
      { id: 'building-shaped-walls', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building', filter: lf['building-shaped-walls'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': buildingColor(), 'fill-extrusion-height': shapedWallHeight, 'fill-extrusion-base': buildingBase, 'fill-extrusion-opacity': 1 } },
      { id: 'building-part-shaped-walls', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building_part', filter: lf['building-part-shaped-walls'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': buildingColor(true), 'fill-extrusion-height': shapedWallHeight, 'fill-extrusion-base': buildingBase, 'fill-extrusion-opacity': partOpacity() } },
      { id: 'building-shaped-pick', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building', filter: lf['building-shaped-pick'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': '#000000', 'fill-extrusion-height': buildingHeight, 'fill-extrusion-base': buildingBase, 'fill-extrusion-opacity': 0 } },
      { id: 'building-part-shaped-pick', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building_part', filter: lf['building-part-shaped-pick'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': '#000000', 'fill-extrusion-height': buildingHeight, 'fill-extrusion-base': buildingBase, 'fill-extrusion-opacity': 0 } },
      { id: 'facility-areas', type: 'fill', source: 'base', 'source-layer': 'infrastructure', filter: ['all', ['==', ['geometry-type'], 'Polygon'], facilityFilter()], paint: { 'fill-color': colorExpression('facilities', 'subtype'), 'fill-opacity': 0.42, 'fill-outline-color': '#9bc6b5' } },
      { id: 'facility-lines', type: 'line', source: 'base', 'source-layer': 'infrastructure', filter: ['all', ['==', ['geometry-type'], 'LineString'], facilityFilter()], paint: { 'line-color': colorExpression('facilities', 'subtype'), 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1, 17, 2.8] } },
      { id: 'facility-points', type: 'circle', source: 'base', 'source-layer': 'infrastructure', filter: ['all', ['==', ['geometry-type'], 'Point'], facilityFilter()], paint: { 'circle-color': colorExpression('facilities', 'subtype'), 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 4.8], 'circle-stroke-color': '#142527', 'circle-stroke-width': 1.2 } },
      { id: 'places-fetch', type: 'circle', source: 'places', 'source-layer': 'place', layout: { visibility: 'none' }, paint: { 'circle-radius': 0, 'circle-opacity': 0 } },
      { id: 'places', type: 'circle', source: 'place-results', layout: { visibility: 'none' }, paint: { 'circle-color': placeColor(), 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 4, 18, 6], 'circle-stroke-color': '#112326', 'circle-stroke-width': 1.5 } },
      { id: 'addresses', type: 'circle', source: 'addresses', 'source-layer': 'address', minzoom: 15, layout: { visibility: 'none' }, paint: { 'circle-color': '#edb5bd', 'circle-radius': 2.6, 'circle-opacity': 0.78, 'circle-stroke-color': '#112326', 'circle-stroke-width': 0 } },
      { id: 'division-labels', type: 'symbol', source: 'divisions', 'source-layer': 'division', layout: { 'text-field': englishNameExpression(), 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 3, 11, 12, 13], 'text-letter-spacing': 0.06 }, paint: { 'text-color': '#c4d5c9', 'text-halo-color': '#1b3030', 'text-halo-width': 1.7 } },
      { id: 'place-labels', type: 'symbol', source: 'place-results', minzoom: 15, layout: { visibility: 'none', 'text-field': ['get', '__name'], 'text-font': FONT, 'text-size': 10, 'text-offset': [0, 1.1], 'text-max-width': 10 }, paint: { 'text-color': '#e8e7cf', 'text-halo-color': '#203030', 'text-halo-width': 1.4 } },
    ],
  };
}

function themedStyle(release) {
  const style = buildStyle(release);
  const p = mapThemes[state.mapTheme];
  if (!p.background) return style;
  const layers = Object.fromEntries(style.layers.map(layer => [layer.id, layer.paint]));
  const paint = (id, values) => Object.assign(layers[id], values);
  const category = (key, property = 'class') => colorExpression(key, property);
  const waterColor = mixHex(p.water, p.accent, p.light ? .12 : .32);
  const landHighlight = mixHex(p.cover, p.label, p.light ? .08 : .13);
  paint('background', { 'background-color': p.background });
  paint('land', { 'fill-color': p.land });
  paint('land-cover', { 'fill-color': ['match', ['get', 'subtype'], 'tree', p.cover, 'shrub', mixHex(p.cover, p.land, .18), 'grass', landHighlight, 'cropland', mixHex(p.cover, p.land, .36), p.cover], 'fill-opacity': p.light ? .74 : .55 });
  paint('land-use', { 'fill-color': p.cover, 'fill-opacity': p.light ? .48 : .34 });
  paint('land-points', { 'circle-color': p.accent, 'circle-stroke-color': p.land });
  paint('land-lines', { 'line-color': p.accent });
  paint('land-detail-labels', { 'text-color': p.label, 'text-halo-color': p.halo });
  paint('land-use-points', { 'circle-color': landHighlight });
  paint('land-use-lines', { 'line-color': landHighlight });
  paint('division-areas', { 'fill-color': p.accent, 'fill-opacity': p.light ? .12 : .10 });
  paint('bathymetry', { 'fill-color': ['interpolate', ['linear'], ['to-number', ['get', 'depth'], 0], 0, p.water, 500, mixHex(p.water, p.background, .15), 2000, mixHex(p.water, p.background, .32), 6000, mixHex(p.water, p.background, .52)] });
  paint('water-fill', { 'fill-color': ['match', ['get', 'subtype'], 'ocean', p.water, 'river', waterColor, 'stream', waterColor, 'canal', waterColor, 'lake', p.water, 'reservoir', p.water, p.water] });
  paint('water-lines', { 'line-color': category('water', 'subtype') });
  paint('water-points', { 'circle-color': p.accent, 'circle-stroke-color': p.roadEdge });
  for (const id of ['water-body-labels', 'waterway-labels']) paint(id, { 'text-color': p.label, 'text-halo-color': p.halo });
  paint('division-boundaries', { 'line-color': p.outline, 'line-opacity': p.light ? .8 : .7 });
  paint('road-casing', { 'line-color': p.roadEdge });
  paint('roads', { 'line-color': category('roads') });
  paint('ferries', { 'line-color': p.accent });
  paint('rail-casing', { 'line-color': p.railEdge });
  paint('rail', { 'line-color': category('rail') });
  paint('connectors', { 'circle-color': p.accent, 'circle-stroke-color': p.roadEdge });
  paint('road-labels', { 'text-color': p.label, 'text-halo-color': p.halo });
  paint('building-footprints', { 'fill-color': buildingColor(), 'fill-outline-color': p.outline });
  paint('building-part-footprints', { 'fill-color': mixHex(p.land, p.label, p.light ? .24 : .5), 'fill-outline-color': p.outline });
  for (const id of ['building-extrusions', 'building-shaped-walls']) paint(id, { 'fill-extrusion-color': buildingColor() });
  for (const id of ['building-part-extrusions', 'building-part-shaped-walls']) paint(id, { 'fill-extrusion-color': buildingColor(true) });
  paint('facility-areas', { 'fill-color': category('facilities', 'subtype'), 'fill-outline-color': p.outline, 'fill-opacity': p.light ? .65 : .54 });
  paint('facility-lines', { 'line-color': category('facilities', 'subtype') });
  paint('facility-points', { 'circle-color': category('facilities', 'subtype'), 'circle-stroke-color': p.roadEdge, 'circle-stroke-width': 1.5 });
  paint('places', { 'circle-color': placeColor(), 'circle-stroke-color': p.roadEdge, 'circle-stroke-width': 1.8 });
  paint('addresses', { 'circle-color': featureColor('#edb5bd'), 'circle-opacity': 1, 'circle-stroke-color': p.roadEdge, 'circle-stroke-width': 1 });
  for (const id of ['division-labels', 'place-labels']) paint(id, { 'text-color': p.label, 'text-halo-color': p.halo });
  return style;
}

function applyMapTheme() {
  if (!styleLoaded || !activeRelease) return;
  for (const layer of themedStyle(activeRelease).layers) {
    if (!map.getLayer(layer.id)) continue;
    for (const [property, value] of Object.entries(layer.paint || {})) {
      if (property.endsWith('-color') || ['land-cover', 'land-use', 'division-areas', 'division-boundaries', 'facility-areas', 'addresses'].includes(layer.id) && property.endsWith('-opacity') || property === 'circle-stroke-width') map.setPaintProperty(layer.id, property, value);
    }
  }
  if (shapedRoofLayer) scheduleRoofUpdate();
}

function setVisibility(ids, visible) {
  for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

function applyBuildingFilters() {
  const filters = buildingLayerFilters();
  map.setFilter('building-footprints', buildingFilter());
  for (const [id, filter] of Object.entries(filters)) map.setFilter(id, filter);
}

function applyState() {
  if (!styleLoaded) { stateChangedBeforeStyleLoad = true; return; }
  const building = buildingFilter();
  applyBuildingFilters();
  map.setPaintProperty('building-part-extrusions', 'fill-extrusion-opacity', partOpacity());
  map.setPaintProperty('building-part-shaped-walls', 'fill-extrusion-opacity', partOpacity());
  map.setPaintProperty('building-footprints', 'fill-color', buildingColor());
  map.setPaintProperty('building-extrusions', 'fill-extrusion-color', buildingColor());
  map.setPaintProperty('building-part-extrusions', 'fill-extrusion-color', buildingColor(true));
  map.setPaintProperty('building-shaped-walls', 'fill-extrusion-color', buildingColor());
  map.setPaintProperty('building-part-shaped-walls', 'fill-extrusion-color', buildingColor(true));
  for (const id of ['road-casing', 'roads', 'road-labels']) map.setFilter(id, roadFilter());
  for (const id of ['rail-casing', 'rail']) map.setFilter(id, railFilter());
  const facilities = facilityFilter();
  for (const [id, geometry] of [['facility-areas', 'Polygon'], ['facility-lines', 'LineString'], ['facility-points', 'Point']]) {
    map.setFilter(id, ['all', ['==', ['geometry-type'], geometry], facilities]);
  }
  const water = waterFilter();
  map.setFilter('water-fill', ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'subtype'], 'physical'], water]);
  map.setFilter('water-lines', ['all', ['==', ['geometry-type'], 'LineString'], water]);
  map.setFilter('water-points', ['all', ['==', ['geometry-type'], 'Point'], water]);
  map.setFilter('water-body-labels', ['all', ['!=', ['geometry-type'], 'LineString'], water]);
  map.setFilter('waterway-labels', ['all', ['==', ['geometry-type'], 'LineString'], water]);
  setVisibility(['land-cover'], state.options.landCover);
  setVisibility(['land-use', 'land-use-points', 'land-use-lines'], state.options.landUse);
  setVisibility(['bathymetry'], state.options.bathymetry);
  setVisibility(['land-points', 'land-lines', 'land-detail-labels'], state.options.landPoints);
  setVisibility(['water-fill', 'water-lines', 'water-points'], state.options.water);
  setVisibility(['water-body-labels', 'waterway-labels'], state.options.water && state.options.waterLabels);
  setVisibility(['division-areas'], state.options.divisionAreas);
  setVisibility(['division-boundaries'], state.options.divisionBoundaries);
  setVisibility(['division-labels', 'road-labels'], state.options.divisionLabels);
  setVisibility(['places-fetch', 'places'], state.options.places);
  setVisibility(['place-labels'], state.options.places && state.options.placeLabels);
  setVisibility(['addresses'], state.options.addresses);
  setVisibility(['connectors'], state.options.connectors);
  setVisibility(['ferries'], state.options.ferries);
  setVisibility(['building-footprints'], !state.threeD);
  setVisibility(['building-part-footprints'], !state.threeD && state.options.buildingParts);
  setVisibility(['building-extrusions', 'building-part-extrusions', 'building-shaped-walls', 'building-part-shaped-walls', 'building-shaped-pick', 'building-part-shaped-pick'], state.threeD);
  if (shapedRoofLayer) shapedRoofLayer.enabled = state.threeD && state.options.roofDetails;
  scheduleRoofUpdate();
  schedulePlaceUpdate();
  updateCounts();
}

function optionMarkup(key, label, full = false) {
  return `<label class="option-row${full ? ' full' : ''}"><input type="checkbox" data-option="${key}" ${state.options[key] ? 'checked' : ''}><span>${label}</span></label>`;
}

function humanize(value) {
  return String(value || 'Unknown').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function placeControlsMarkup() {
  return `<section class="detail-section places-panel" id="places-panel" data-detail="places" data-title="Places discovery" aria-label="Places discovery" hidden>
    <div class="places-panel-head">
      <p>Find places in this view or choose a category to display.</p>
    </div>
    <div class="places-panel-scroll">
      <div class="places-section"><h3>MAP DISPLAY</h3>
        ${optionMarkup('places', 'Show places on map', true)}
        ${optionMarkup('placeLabels', 'Show place names', true)}
      </div>
      <div class="places-section"><h3>FIND IN CURRENT VIEW</h3>
        <div class="place-search-wrap"><label for="place-search">NAME, CATEGORY OR BRAND</label><input id="place-search" type="search" placeholder="Search visible places…" autocomplete="off"></div>
        <div class="place-filter-row"><label for="place-status">Operating status</label><select id="place-status"><option value="">Any status</option><option value="open">Operating</option><option value="temporarily_closed">Temporarily closed</option><option value="permanently_closed">Permanently closed</option></select></div>
        <div class="place-filter-row"><label for="place-confidence">Existence confidence <output id="place-confidence-value">Any</output></label><input id="place-confidence" type="range" min="0" max="1" step="0.1" value="0"></div>
      </div>
      <div class="places-section"><h3>CATEGORY FILTERS</h3>
        <p class="control-explainer compact">Select a group or browse specific categories. These filters work together.</p>
        <div id="place-groups" class="place-groups">${placeGroups.map(([id, label, color]) => `<button type="button" data-place-group="${id}" style="--group-color:${featureColor(color)}">${label}</button>`).join('')}</div>
        <div class="taxonomy-head"><strong>Browse categories</strong><span id="taxonomy-count">Loading…</span></div>
        <input id="place-taxonomy-search" type="search" placeholder="Search all ${taxonomyCount.toLocaleString()} categories…" autocomplete="off" aria-label="Search place categories">
        <div id="taxonomy-selected" class="selected-categories"></div>
        <div id="taxonomy-breadcrumb" class="taxonomy-breadcrumb"></div>
        <div id="taxonomy-browser" class="taxonomy-browser" aria-live="polite">Loading category directory…</div>
        <p class="control-explainer compact">Categories come from <a href="https://docs.overturemaps.org/guides/places/taxonomy-explorer/" target="_blank" rel="noopener noreferrer">Overture Maps ↗</a>.</p>
      </div>
      <div class="places-section"><h3>RESULTS IN VIEW <span id="place-results-count">Turn on places</span></h3>
        <div id="place-results" class="place-results"></div>
      </div>
    </div>
  </section>`;
}

function detailSectionsMarkup() {
  const allNone = (name) => `<div class="class-details-actions"><button type="button" data-${name}-all>All</button><button type="button" data-${name}-none>None</button></div>`;
  const buildings = `<section class="detail-section" data-detail="buildings" data-title="Buildings" hidden>
    <div class="detail-block"><h3>COLOUR</h3>
      <select id="building-color" aria-label="Building colour"><option value="function">By function</option><option value="facade_color">Recorded facade colour</option><option value="facade_material">Facade material</option></select>
      <p class="control-explainer compact">Function swatches in the left panel are also filters. Recorded colours and materials appear where the tile has them.</p></div>
    <div class="detail-block"><h3>BUILDING TYPE <span data-detail-count="buildings"></span></h3>
      ${allNone('class')}
      <input id="building-class-search" class="class-search" type="search" placeholder="Find a building type…" autocomplete="off" aria-label="Search building types">
      <div class="item-grid">${buildingClasses.map(([value, label]) => `<label class="layer-item"><input type="checkbox" data-building-class value="${value}" checked><span>${label}</span></label>`).join('')}</div></div>
  </section>`;
  const water = `<section class="detail-section" data-detail="water" data-title="Water" hidden>
    <div class="detail-block"><h3>WATER CLASS <span data-detail-count="water"></span></h3>
      <p class="control-explainer compact">No class selected means every class is shown.</p>
      <button type="button" class="clear-filter" data-water-clear>Clear class filter</button>
      <div class="item-grid">${waterClasses.map(value => `<label class="layer-item"><input type="checkbox" data-water-class value="${value}"><span>${humanize(value)}</span></label>`).join('')}</div></div>
  </section>`;
  const facilities = `<section class="detail-section" data-detail="facilities" data-title="Facilities & structures" hidden>
    <div class="detail-block"><h3>INFRASTRUCTURE TYPE <span data-detail-count="facilities"></span></h3>
      <p class="control-explainer compact">Pick specific things such as benches or ATMs. Choosing one switches its group on in the left panel. No type selected means every type in the chosen groups is shown.</p>
      <div class="class-details-actions"><button type="button" class="clear-filter" data-facility-clear>Clear type filter</button></div>
      <label class="option-row facility-view-toggle"><input type="checkbox" id="facility-view-only" checked><span>Only types in this map view</span></label>
      <input id="facility-class-search" class="class-search" type="search" placeholder="Find a type, e.g. bench…" autocomplete="off" aria-label="Search infrastructure types">
      <div id="facility-class-list" class="facility-class-list"></div></div>
  </section>`;
  return buildings + water + facilities + placeControlsMarkup();
}

function buildControls() {
  const detailLink = (key, label) => `<button type="button" class="detail-link" data-open-detail="${key}" aria-controls="detail-sidebar"><span>${label}</span><span class="detail-link-count" data-detail-count="${key}"></span><span aria-hidden="true">→</span></button>`;
  const extras = {
    buildings: `<div class="card-options">${optionMarkup('buildingParts', 'Show detailed parts in 2D', true)}${optionMarkup('roofDetails', 'Show shaped roofs in 3D', true)}</div>${detailLink('buildings', 'Colour & building types')}`,
    facilities: detailLink('facilities', 'Filter by type (benches, ATMs…)'),
    water: `<div class="card-options">${optionMarkup('water', 'Show water', true)}${optionMarkup('waterLabels', 'Waterway names', true)}${optionMarkup('waterIntermittent', 'Intermittent waterways', true)}</div>${detailLink('water', 'Filter by water class')}`,
  };
  const layerItems = (key, items) => `<div class="item-grid">${items.map(([value, label, color]) => `<label class="layer-item"><span class="swatch" style="background:${featureColor(color)}"></span><input type="checkbox" data-group="${key}" value="${value}" ${state.selected[key].has(value) ? 'checked' : ''}><span>${label}</span></label>`).join('')}</div>`;
  const html = Object.fromEntries(['buildings', 'water', 'facilities'].map(key => {
    const group = groups[key];
    return [key, `
    <section class="layer-card collapsed" data-card="${key}">
      <button class="layer-card-head" type="button" data-collapse="${key}" aria-expanded="false">
        <span class="layer-icon">${group.icon}</span>
        <span class="layer-card-title">${group.title}<span class="layer-card-sub" style="display:block">${group.subtitle}</span></span>
        <span class="card-count" data-count="${key}"></span><span class="card-chevron">⌄</span>
      </button>
      <div class="layer-card-body">
        <div class="card-summary"><span>Select classes to display</span><span class="mini-actions"><button type="button" data-all="${key}">All</button><button type="button" data-none="${key}">None</button></span></div>
        ${layerItems(key, group.items)}
        ${extras[key]}
      </div>
    </section>`];
  }));
  const railways = groups.rail.items.filter(([value]) => ['standard_gauge', 'narrow_gauge', 'unknown'].includes(value));
  const transit = groups.rail.items.filter(([value]) => !['standard_gauge', 'narrow_gauge', 'unknown'].includes(value));
  const transportation = `<section class="layer-card collapsed" data-card="transportation">
    <button class="layer-card-head" type="button" data-collapse="transportation" aria-expanded="false">
      <span class="layer-icon">≋</span><span class="layer-card-title">Transportation<span class="layer-card-sub">Roads, railway, transit and ferry</span></span>
      <span class="card-count" data-count="transportation"></span><span class="card-chevron">⌄</span>
    </button>
    <div class="layer-card-body">
      <div class="transport-section"><div class="transport-heading"><strong>ROADWAYS</strong><span class="mini-actions"><button type="button" data-all="roads">All</button><button type="button" data-none="roads">None</button></span></div>${layerItems('roads', groups.roads.items)}</div>
      <div class="transport-section"><div class="transport-heading"><strong>RAILWAYS</strong><span class="mini-actions"><button type="button" data-subset-all="railway">All</button><button type="button" data-subset-none="railway">None</button></span></div>${layerItems('rail', railways)}</div>
      <div class="transport-section"><div class="transport-heading"><strong>TRANSIT LINES</strong><span class="mini-actions"><button type="button" data-subset-all="transit">All</button><button type="button" data-subset-none="transit">None</button></span></div>${layerItems('rail', transit)}</div>
      <div class="transport-section"><div class="transport-heading"><strong>OTHER NETWORKS</strong></div><div class="card-options">${optionMarkup('ferries', 'Ferry routes', true)}${optionMarkup('connectors', 'Road connectors (zoom 15+)', true)}</div></div>
    </div>
  </section>`;
  const appearance = `<div class="appearance-tile-head"><span>MAP APPEARANCE</span><strong id="appearance-name">${mapThemes[state.mapTheme].name}</strong></div>
    <div class="appearance-row" role="radiogroup" aria-label="Map colour palette">
      ${Object.entries(mapThemes).map(([id, theme]) => `<label class="appearance-chip" title="${theme.name} · ${theme.note}"><input type="radio" name="map-theme" value="${id}" data-map-theme data-theme-name="${theme.name}" aria-label="${theme.name}" ${state.mapTheme === id ? 'checked' : ''}><span class="appearance-preview" style="--preview-bg:${theme.preview[0]};--preview-land:${theme.preview[1]};--preview-accent:${theme.preview[2]}"><i></i><b></b><em></em></span></label>`).join('')}
    </div>`;
  document.getElementById('appearance-tile').innerHTML = appearance;
  document.getElementById('layer-controls').innerHTML = `${html.buildings}${transportation}${html.water}${html.facilities}
    <section class="layer-card places-entry" data-card="places">
      <button class="layer-card-head" type="button" data-open-places aria-controls="places-panel" aria-expanded="false">
        <span class="layer-icon">◉</span><span class="layer-card-title">Places discovery<span class="layer-card-sub">Find places and browse categories</span></span>
        <span class="card-count" id="place-category-count">${taxonomyCount.toLocaleString()}</span><span class="card-chevron" aria-hidden="true">→</span>
      </button>
    </section>
    <section class="layer-card collapsed" data-card="context">
      <button class="layer-card-head" type="button" data-collapse="context" aria-expanded="false">
        <span class="layer-icon">◧</span><span class="layer-card-title">Context layers<span class="layer-card-sub" style="display:block">Land, bathymetry, divisions & addresses</span></span><span class="card-chevron">⌄</span>
      </button>
      <div class="layer-card-body"><div class="card-options" style="margin-top:0;padding-top:0;border-top:0">
        ${optionMarkup('landCover', 'Land cover')}${optionMarkup('landUse', 'Land use')}${optionMarkup('landPoints', 'Land details')}${optionMarkup('bathymetry', 'Bathymetry')}${optionMarkup('divisionAreas', 'Division areas')}${optionMarkup('divisionBoundaries', 'Boundaries')}${optionMarkup('divisionLabels', 'Map labels')}${optionMarkup('addresses', 'Addresses')}
      </div></div>
    </section>`;
  document.getElementById('detail-body').innerHTML = detailSectionsMarkup();
  renderFacilityClasses();
  updateCounts();
}

function updateDetailCounts() {
  const text = {
    buildings: state.selectedBuildingClasses.size === buildingClasses.length ? 'All types' : `${state.selectedBuildingClasses.size}/${buildingClasses.length}`,
    water: state.waterClasses.size ? `${state.waterClasses.size} selected` : 'All classes',
    facilities: state.facilityClasses.size ? `${state.facilityClasses.size} selected` : 'All types',
  };
  document.querySelectorAll('[data-detail-count]').forEach(node => { node.textContent = text[node.dataset.detailCount] ?? ''; });
}

function updateCounts() {
  updateDetailCounts();
  for (const key of Object.keys(groups)) {
    const count = document.querySelector(`[data-count="${key}"]`);
    if (count) count.textContent = `${state.selected[key].size}/${groups[key].items.length}`;
  }
  const transportationCount = document.querySelector('[data-count="transportation"]');
  if (transportationCount) transportationCount.textContent = `${state.selected.roads.size + state.selected.rail.size}/${groups.roads.items.length + groups.rail.items.length}`;
}

function facilityClassEntries() {
  const entries = new Map(facilityClassList.map(value => [value, { value, subtype: facilityClassSubtype.get(value), count: 0 }]));
  for (const [value, seen] of state.observedFacilities) entries.set(value, { value, subtype: seen.subtype || entries.get(value)?.subtype || 'unknown', count: seen.count });
  for (const value of state.facilityClasses) if (!entries.has(value)) entries.set(value, { value, subtype: 'unknown', count: 0 });
  return [...entries.values()];
}

function renderFacilityClasses() {
  const host = document.getElementById('facility-class-list');
  if (!host) return;
  const query = (document.getElementById('facility-class-search')?.value || '').trim().toLowerCase().replaceAll(' ', '_');
  const bySubtype = new Map();
  for (const entry of facilityClassEntries()) {
    if (query && !entry.value.includes(query) && !entry.subtype.includes(query)) continue;
    if (state.facilityViewOnly && state.observedFacilities.size && !entry.count && !state.facilityClasses.has(entry.value)) continue;
    if (!bySubtype.has(entry.subtype)) bySubtype.set(entry.subtype, []);
    bySubtype.get(entry.subtype).push(entry);
  }
  const order = groups.facilities.items.map(item => item[0]);
  const sections = [...bySubtype].sort((a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99));
  host.innerHTML = sections.length ? sections.map(([subtype, entries]) => {
    const item = groups.facilities.items.find(row => row[0] === subtype);
    const color = featureColor(item?.[2] || '#a5b6af');
    return `<fieldset class="facility-group"><legend><span class="swatch" style="background:${color}"></span>${escapeHtml(item?.[1] || 'Other infrastructure')}</legend>
      <div class="item-grid">${entries.sort((a, b) => a.value.localeCompare(b.value)).map(entry => `<label class="layer-item"><input type="checkbox" data-facility-class data-subtype="${escapeHtml(entry.subtype)}" value="${escapeHtml(entry.value)}" ${state.facilityClasses.has(entry.value) ? 'checked' : ''}><span>${escapeHtml(humanize(entry.value))}${entry.count ? `<small>${entry.count}</small>` : ''}</span></label>`).join('')}</div></fieldset>`;
  }).join('') : `<p class="directory-empty">${state.facilityViewOnly && state.observedFacilities.size ? 'No matching types in this view. Zoom in, pan, or untick “Only types in this map view”.' : 'No infrastructure types match.'}</p>`;
}

// Reads what the loaded tiles really contain, so groups and in-view counts follow the data.
function observeFacilities() {
  if (!map || !styleLoaded) return;
  const seen = new Map(), ids = new Set();
  for (const feature of map.querySourceFeatures('base', { sourceLayer: 'infrastructure' })) {
    const { id, class: value, subtype } = feature.properties || {};
    if (!value || (id && ids.has(id))) continue;
    if (id) ids.add(id);
    const entry = seen.get(value) || { subtype, count: 0 };
    entry.count++;
    seen.set(value, entry);
  }
  const changed = seen.size !== state.observedFacilities.size || [...seen].some(([value, entry]) => {
    const before = state.observedFacilities.get(value);
    return !before || before.count !== entry.count || before.subtype !== entry.subtype;
  });
  if (!changed) return;
  state.observedFacilities = seen;
  renderFacilityClasses();
}

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index++; }
      else quoted = !quoted;
    } else if (character === ',' && !quoted) { row.push(field); field = ''; }
    else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && text[index + 1] === '\n') index++;
      row.push(field); if (row.some(value => value.trim())) rows.push(row);
      row = []; field = '';
    } else field += character;
  }
  row.push(field); if (row.some(value => value.trim())) rows.push(row);
  return rows;
}

function rowsFromTaxonomyCsv(csv) {
  const [header, ...records] = parseCsv(csv);
  if (!header) return [];
  const keys = header.map(key => key.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  const column = (...names) => keys.findIndex(key => names.includes(key));
  const idColumn = column('primary', 'category', 'categoryid', 'code', 'slug', 'term', 'id');
  const parentColumn = column('parent', 'parentcategory', 'parentid', 'broader', 'broadercategory');
  const labelColumn = column('label', 'name', 'displayname', 'categoryname');
  const pathColumn = column('taxonomy', 'hierarchy', 'path', 'categorypath');
  if (idColumn < 0) return [];
  const seen = new Set();
  return records.map(record => {
    const id = (record[idColumn] || '').trim();
    const path = pathColumn >= 0 ? (record[pathColumn] || '').split(/\s*>\s*/).filter(Boolean) : [];
    return { id, parent: parentColumn >= 0 ? (record[parentColumn] || '').trim() : path.at(-2) || '', label: labelColumn >= 0 ? (record[labelColumn] || '').trim() : humanize(id) };
  }).filter(row => {
    if (!/^[a-z0-9_]+$/.test(row.id) || seen.has(row.id)) return false;
    seen.add(row.id); return true;
  });
}

async function loadTaxonomy() {
  if (taxonomyRequested) return;
  taxonomyRequested = true;
  renderTaxonomy();
  try {
    const response = await fetch(TAXONOMY_CSV, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`Taxonomy request failed: ${response.status}`);
    const rows = rowsFromTaxonomyCsv(await response.text());
    if (rows.length < 2000) throw new Error('Taxonomy file was incomplete or changed format');
    taxonomyRows = rows;
    taxonomyLoaded = true;
  } catch (error) {
    taxonomyError = true;
    console.warn('Could not load the full place taxonomy:', error);
  }
  renderTaxonomy();
}

function observedTaxonomyRows() {
  const rows = new Map();
  for (const place of allPlaces) {
    place.hierarchy.forEach((id, index) => {
      if (!rows.has(id)) rows.set(id, { id, parent: place.hierarchy[index - 1] || '', label: humanize(id) });
    });
    for (const id of place.alternates || []) if (!rows.has(id)) rows.set(id, { id, parent: '', label: humanize(id) });
  }
  for (const [id, label] of placeGroups) if (id !== 'uncategorized' && !rows.has(id)) rows.set(id, { id, parent: '', label });
  return [...rows.values()];
}

function renderTaxonomy() {
  const browser = document.getElementById('taxonomy-browser');
  if (!browser) return;
  const scrollTop = browser.scrollTop;
  const observed = observedTaxonomyRows();
  const published = new Set(taxonomyRows.map(row => row.id));
  const rows = taxonomyLoaded ? [...taxonomyRows, ...observed.filter(row => !published.has(row.id))] : observed;
  const search = state.placeCategoryQuery.trim().toLowerCase();
  const current = taxonomyPath.at(-1) || '';
  const parentMap = new Map(rows.map(row => [row.id, row.parent]));
  const children = search
    ? rows.filter(row => `${row.id} ${row.label}`.toLowerCase().includes(search))
    : rows.filter(row => row.parent === current);
  const sorted = children.sort((a, b) => a.label.localeCompare(b.label));
  const shown = sorted.slice(0, 100);
  const count = document.getElementById('taxonomy-count');
  count.textContent = taxonomyLoaded ? `${rows.length.toLocaleString()} categories` : taxonomyError ? 'Showing categories in view' : 'Loading directory…';
  document.getElementById('place-category-count').textContent = taxonomyLoaded ? rows.length.toLocaleString() : taxonomyCount.toLocaleString();
  const breadcrumb = document.getElementById('taxonomy-breadcrumb');
  breadcrumb.innerHTML = `<button type="button" data-taxonomy-level="0">All categories</button>${taxonomyPath.map((id, index) => ` <span>›</span> <button type="button" data-taxonomy-level="${index + 1}">${escapeHtml(humanize(id))}</button>`).join('')}`;
  const selected = document.getElementById('taxonomy-selected');
  selected.innerHTML = state.placeCategories.size ? `<div class="selected-heading">SELECTED · ${state.placeCategories.size} <button type="button" data-taxonomy-clear>Clear all</button></div>${[...state.placeCategories].map(id => `<button type="button" data-taxonomy-remove="${escapeHtml(id)}">${escapeHtml(humanize(id))} ×</button>`).join('')}` : '';
  browser.innerHTML = shown.map(row => {
    const hasChildren = rows.some(candidate => candidate.parent === row.id);
    let parent = parentMap.get(row.id), trail = [];
    for (let depth = 0; parent && depth < 6; depth++) { trail.unshift(humanize(parent)); parent = parentMap.get(parent); }
    return `<div class="taxonomy-row"><label><input type="checkbox" data-place-category="${escapeHtml(row.id)}" ${state.placeCategories.has(row.id) ? 'checked' : ''}><span><strong>${escapeHtml(row.label)}</strong>${search && trail.length ? `<small>${escapeHtml(trail.join(' › '))}</small>` : ''}</span></label>${hasChildren ? `<button type="button" data-taxonomy-open="${escapeHtml(row.id)}" aria-label="Browse ${escapeHtml(row.label)}">›</button>` : ''}</div>`;
  }).join('') || `<p class="directory-empty">${taxonomyRequested && !taxonomyLoaded && !taxonomyError ? 'Loading the full taxonomy…' : 'No categories here. Try another search.'}</p>`;
  browser.scrollTop = scrollTop;
  if (sorted.length > shown.length) browser.insertAdjacentHTML('beforeend', `<p class="directory-empty">Showing 100 of ${sorted.length.toLocaleString()}. Search to narrow the list.</p>`);
  if (taxonomyError) browser.insertAdjacentHTML('beforeend', '<p class="directory-empty">Full directory unavailable. Categories found in the current view still work. <a href="https://docs.overturemaps.org/guides/places/taxonomy-explorer/" target="_blank" rel="noopener noreferrer">Open Overture taxonomy ↗</a></p>');
}

function placeMatches(place) {
  if (state.placeGroup && place.group !== state.placeGroup) return false;
  if (state.placeCategories.size && !place.hierarchy.some(category => state.placeCategories.has(category)) && !place.alternates?.some(category => state.placeCategories.has(category)) && !state.placeCategories.has(place.basic)) return false;
  if (state.placeStatus && place.status !== state.placeStatus) return false;
  if (state.placeConfidence && !(place.confidence >= state.placeConfidence)) return false;
  const query = state.placeQuery.trim().toLowerCase();
  if (!query) return true;
  const names = `${place.name} ${place.brand}`.toLowerCase();
  const categories = `${place.primary} ${place.basic} ${place.hierarchy.join(' ')} ${(place.alternates || []).join(' ')}`.toLowerCase();
  return names.includes(query) || categories.includes(query.replace(/\s+/g, '_'));
}

function schedulePlaceUpdate() {
  if (!styleLoaded || !map?.getSource('place-results')) return;
  if (!state.options.places && !allPlaces.length) return;
  if (placeTimer) clearTimeout(placeTimer);
  placeTimer = setTimeout(() => { placeTimer = null; updatePlaces(); }, 80);
}

function updatePlaces() {
  const source = map.getSource('place-results');
  if (!source) return;
  const hadPlaces = allPlaces.length || visiblePlaces.length;
  allPlaces = []; visiblePlaces = [];
  if (!state.options.places) {
    if (hadPlaces) source.setData(EMPTY_FEATURES);
    document.getElementById('place-results-count').textContent = 'Turn on places';
    document.getElementById('place-results').innerHTML = '';
    return;
  }
  if (map.getZoom() < 14) {
    if (hadPlaces) source.setData(EMPTY_FEATURES);
    document.getElementById('place-results-count').textContent = 'Zoom to 14+';
    document.getElementById('place-results').innerHTML = '<button type="button" class="place-zoom" data-place-zoom>Zoom in to see places →</button>';
    return;
  }
  const canvas = map.getCanvas();
  const seen = new Set();
  for (const feature of map.querySourceFeatures('places', { sourceLayer: 'place' })) {
    const coordinates = feature.geometry?.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length !== 2) continue;
    const pixel = map.project(coordinates);
    if (pixel.x < -20 || pixel.y < -20 || pixel.x > canvas.clientWidth + 20 || pixel.y > canvas.clientHeight + 20) continue;
    const p = feature.properties || {};
    const id = p.id || feature.id || coordinates.join(',');
    if (seen.has(id)) continue;
    seen.add(id);
    const taxonomy = parseProperty(p.taxonomy) || {};
    const hierarchy = Array.isArray(taxonomy.hierarchy) && taxonomy.hierarchy.length ? taxonomy.hierarchy : taxonomy.primary ? [taxonomy.primary] : [];
    const alternates = Array.isArray(taxonomy.alternates) ? taxonomy.alternates : [];
    const name = englishName(p) || 'Unnamed place';
    const brand = parseProperty(p.brand)?.names?.primary || '';
    const group = placeGroups.some(entry => entry[0] === hierarchy[0]) ? hierarchy[0] : 'uncategorized';
    allPlaces.push({ feature, coordinates, name, brand, primary: taxonomy.primary || '', basic: p.basic_category || '', hierarchy, alternates, group, status: p.operating_status || '', confidence: p.confidence === undefined ? NaN : Number(p.confidence) });
  }
  if (!allPlaces.length && !map.isSourceLoaded('places')) {
    if (hadPlaces) source.setData(EMPTY_FEATURES);
    document.getElementById('place-results-count').textContent = 'Loading place tiles…';
    document.getElementById('place-results').innerHTML = '<p class="directory-empty">Loading nearby places from Overture…</p>';
    return;
  }
  visiblePlaces = allPlaces.filter(placeMatches);
  source.setData({ type: 'FeatureCollection', features: visiblePlaces.map(place => ({ type: 'Feature', geometry: { type: 'Point', coordinates: place.coordinates }, properties: { ...place.feature.properties, __name: place.name, __group: place.group, __overture_type: 'place' } })) });
  document.getElementById('place-results-count').textContent = `${visiblePlaces.length.toLocaleString()} / ${allPlaces.length.toLocaleString()} in view`;
  document.getElementById('place-results').innerHTML = visiblePlaces.slice(0, 40).map((place, index) => `<button type="button" data-place-result="${index}"><strong>${escapeHtml(place.name)}</strong><span>${escapeHtml(humanize(place.primary || place.basic))}${place.status && place.status !== 'open' ? ` · ${escapeHtml(humanize(place.status))}` : ''}</span></button>`).join('') || '<p class="directory-empty">No matching places in this view.</p>';
  if (visiblePlaces.length > 40) document.getElementById('place-results').insertAdjacentHTML('beforeend', '<p class="directory-empty">Showing the first 40 matches. Zoom in to narrow the view.</p>');
  renderTaxonomy();
}

function showPlacesForFilter() {
  if (state.options.places) { schedulePlaceUpdate(); return; }
  state.options.places = true;
  document.querySelector('input[data-option="places"]').checked = true;
  applyState();
}

function bindMapSearch() {
  const form = document.getElementById('map-search');
  const input = document.getElementById('map-search-input');
  const panel = document.getElementById('map-search-results');
  const message = document.getElementById('map-search-message');
  const results = document.getElementById('map-search-hits');
  let hits = [];
  let timer;
  let sequence = 0;
  let controller;

  const show = visible => {
    panel.hidden = !visible;
    input.setAttribute('aria-expanded', String(visible));
  };
  const cancel = () => {
    ++sequence;
    clearTimeout(timer);
    controller?.abort();
  };
  const active = (request, signal) => request === sequence && !signal.aborted;
  const render = (found, source) => {
    hits = found;
    results.replaceChildren();
    message.textContent = source === 'EXPLORE A CITY' ? source : found.length ? `${source} results` : 'No matching location found. Try a more specific name or latitude, longitude.';
    found.forEach((hit, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.searchResult = String(index);
      const title = document.createElement('strong');
      title.textContent = hit.title;
      const detail = document.createElement('span');
      detail.textContent = [hit.subtitle, hit.attribution || hit.provider].filter(Boolean).join(' · ');
      button.append(title, detail);
      results.append(button);
    });
    show(true);
  };
  const showCities = () => render(Object.entries(cities).map(([id, city]) => ({
    title: id === 'lower-manhattan' ? 'Lower Manhattan / WTC' : city.name,
    subtitle: 'Explore city',
    lng: city.center[0], lat: city.center[1], zoom: city.zoom,
    kind: 'featured-city',
  })), 'EXPLORE A CITY');
  const runNominatim = async (query, request, signal) => {
    message.textContent = 'Searching OpenStreetMap…';
    results.replaceChildren();
    try {
      const found = await geocoder.searchStage('nominatim', query, { signal });
      if (active(request, signal)) render(found, 'OpenStreetMap');
    } catch (error) {
      if (!active(request, signal)) return;
      console.error('OpenStreetMap search failed:', error);
      message.textContent = 'OpenStreetMap search is unavailable. Try again or enter coordinates.';
    }
  };
  const runWikidata = async (query, request, signal) => {
    if (!active(request, signal)) return;
    message.textContent = 'Searching Wikidata…';
    try {
      const found = await geocoder.searchStage('wikidata', query, { signal });
      if (!active(request, signal)) return;
      if (found.length) { render(found, 'Wikidata'); return; }
    } catch (error) {
      if (!active(request, signal)) return;
      console.error('Wikidata search failed:', error);
    }
    await runNominatim(query, request, signal);
  };
  const start = async query => {
    cancel();
    const request = sequence;
    if (!query.trim()) { showCities(); return; }
    controller = new AbortController();
    const signal = controller.signal;
    const idleAt = Date.now() + 300;
    hits = [];
    results.replaceChildren();
    message.textContent = 'Searching bundled cities…';
    show(true);
    try {
      const found = await geocoder.search(query, { signal });
      if (!active(request, signal)) return;
      if (found.length) { render(found, found[0].kind === 'coordinates' ? 'Coordinates' : 'Bundled cities'); return; }
    } catch (error) {
      if (!active(request, signal)) return;
      console.error('Bundled city search failed:', error);
    }
    if (normalizeQuery(query).length < 3) {
      message.textContent = 'Type at least 3 characters to search beyond bundled cities.';
      return;
    }
    message.textContent = 'No bundled city match. Waiting to search Wikidata…';
    timer = setTimeout(() => { void runWikidata(query, request, signal); }, Math.max(0, idleAt - Date.now()));
  };
  const navigate = hit => {
    if (!hit || !map) return;
    cancel();
    const center = [hit.lng, hit.lat];
    map.flyTo({ center, zoom: hit.zoom || (hit.kind === 'coordinates' ? 15 : 13.5), pitch: state.threeD ? 52 : 0, essential: true });
    searchMarker?.remove();
    const removeButton = document.createElement('button');
    removeButton.type = 'button';
    removeButton.className = 'search-marker-remove';
    removeButton.setAttribute('aria-label', 'Remove map marker');
    removeButton.title = 'Remove marker';
    removeButton.innerHTML = '<svg viewBox="0 0 27 41" aria-hidden="true"><path fill="#c9ea77" d="M13.5 0C6.04 0 0 6.04 0 13.5 0 23.4 13.5 41 13.5 41S27 23.4 27 13.5C27 6.04 20.96 0 13.5 0Z"/><path d="m9.5 9.5 8 8m0-8-8 8" fill="none" stroke="#111" stroke-width="3" stroke-linecap="round"/></svg>';
    removeButton.addEventListener('pointerdown', event => event.stopPropagation());
    removeButton.addEventListener('mousedown', event => event.stopPropagation());
    removeButton.addEventListener('touchstart', event => event.stopPropagation(), { passive: true });
    removeButton.addEventListener('click', event => {
      event.stopPropagation();
      searchMarker?.remove();
      searchMarker = undefined;
    });
    searchMarker = new maplibregl.Marker({ element: removeButton, anchor: 'bottom' }).setLngLat(center).addTo(map);
    input.value = '';
    show(false);
    const sidebar = document.getElementById('sidebar');
    sidebar.classList.remove('open');
    if (window.matchMedia('(max-width:760px)').matches) {
      sidebar.inert = true;
      document.getElementById('open-sidebar').setAttribute('aria-expanded', 'false');
    }
  };

  input.addEventListener('input', () => { void start(input.value); });
  input.addEventListener('focus', () => {
    if (input.value.trim() && panel.hidden) void start(input.value);
    else if (!input.value.trim()) showCities();
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' && !panel.hidden && hits.length) {
      event.preventDefault();
      results.querySelector('button')?.focus();
    }
    if (event.key === 'Escape') { cancel(); show(false); }
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    void start(input.value);
  });
  results.addEventListener('click', event => {
    const button = event.target.closest('[data-search-result]');
    if (button) navigate(hits[Number(button.dataset.searchResult)]);
  });
  results.addEventListener('keydown', event => {
    if (event.key === 'Escape') { cancel(); show(false); input.focus(); return; }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const buttons = [...results.querySelectorAll('button')];
    const current = buttons.indexOf(document.activeElement);
    const next = buttons[current + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) { event.preventDefault(); next.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); input.focus(); }
  });
  document.addEventListener('pointerdown', event => { if (!form.contains(event.target)) { cancel(); show(false); } });
}

function bindControls() {
  bindMapSearch();
  // Both sidebars and the map share one delegated listener set.
  const controls = document.querySelector('.app-shell');
  const shell = controls;
  const detail = document.getElementById('detail-sidebar');
  const detailTitle = document.getElementById('detail-title');
  const placesEntry = controls.querySelector('[data-open-places]');
  const isMobile = () => window.matchMedia('(max-width:760px)').matches;
  let activeDetail = '';
  const setDetail = (key, { focus = true } = {}) => {
    activeDetail = key;
    shell.classList.toggle('detail-open', Boolean(key));
    detail.inert = !key;
    detail.querySelectorAll('[data-detail]').forEach(section => {
      const show = section.dataset.detail === key;
      section.hidden = !show;
      if (show) detailTitle.textContent = section.dataset.title;
    });
    placesEntry.setAttribute('aria-expanded', String(key === 'places'));
    controls.querySelectorAll('[data-open-detail]').forEach(button => button.setAttribute('aria-expanded', String(button.dataset.openDetail === key)));
    if (key === 'places') void loadTaxonomy();
    if (key === 'facilities') { observeFacilities(); }
    if (key && focus) document.getElementById('close-detail').focus();
    setTimeout(() => map?.resize(), 260);
  };
  const closeDetailPanel = () => {
    const was = activeDetail;
    setDetail('');
    if (was) (was === 'places' ? placesEntry : controls.querySelector(`[data-open-detail="${was}"]`))?.focus();
  };
  setDetail('', { focus: false });
  document.getElementById('close-detail').addEventListener('click', closeDetailPanel);
  detail.addEventListener('keydown', event => { if (event.key === 'Escape') closeDetailPanel(); });
  document.addEventListener('ctos:idle', () => { if (activeDetail === 'facilities') observeFacilities(); });
  controls.addEventListener('change', event => {
    const input = event.target;
    if (input.dataset.mapTheme !== undefined) {
      state.mapTheme = input.value;
      document.getElementById('appearance-name').textContent = input.dataset.themeName;
      try { localStorage.setItem(MAP_THEME_KEY, state.mapTheme); } catch { /* private browsing */ }
      applyMapTheme();
      controls.querySelectorAll('.layer-item .swatch').forEach(swatch => {
        const color = swatch.closest('.layer-item').querySelector('input[data-group]');
        const entry = groups[color.dataset.group].items.find(item => item[0] === color.value);
        swatch.style.background = featureColor(entry[2]);
      });
      controls.querySelectorAll('[data-place-group]').forEach(button => {
        const entry = placeGroups.find(group => group[0] === button.dataset.placeGroup);
        button.style.setProperty('--group-color', featureColor(entry[2]));
      });
      return;
    }
    if (input.dataset.placeCategory !== undefined) {
      input.checked ? state.placeCategories.add(input.dataset.placeCategory) : state.placeCategories.delete(input.dataset.placeCategory);
      renderTaxonomy(); showPlacesForFilter(); return;
    }
    if (input.id === 'facility-view-only') return;
    if (input.dataset.facilityClass !== undefined) {
      if (input.checked) {
        state.facilityClasses.add(input.value);
        const subtype = input.dataset.subtype;
        if (subtype && !state.selected.facilities.has(subtype)) {
          state.selected.facilities.add(subtype);
          controls.querySelectorAll('input[data-group="facilities"]').forEach(box => { if (box.value === subtype) box.checked = true; });
        }
      } else state.facilityClasses.delete(input.value);
      applyState(); return;
    }
    if (input.dataset.waterClass !== undefined) {
      input.checked ? state.waterClasses.add(input.value) : state.waterClasses.delete(input.value);
      applyState(); return;
    }
    if (input.id === 'place-status') { state.placeStatus = input.value; input.value ? showPlacesForFilter() : schedulePlaceUpdate(); return; }
    if (input.id === 'building-color') {
      state.buildingColor = input.value;
      applyState();
      return;
    }
    if (input.dataset.group) {
      const set = state.selected[input.dataset.group];
      input.checked ? set.add(input.value) : set.delete(input.value);
    } else if (input.dataset.buildingClass !== undefined) {
      input.checked ? state.selectedBuildingClasses.add(input.value) : state.selectedBuildingClasses.delete(input.value);
    } else if (input.dataset.option) state.options[input.dataset.option] = input.checked;
    applyState();
  });
  controls.addEventListener('click', event => {
    if (event.target.closest('[data-open-places]')) { activeDetail === 'places' ? closeDetailPanel() : setDetail('places'); return; }
    const openDetail = event.target.closest('[data-open-detail]');
    if (openDetail) { setDetail(openDetail.dataset.openDetail); return; }
    if (event.target.closest('[data-facility-clear]')) {
      state.facilityClasses.clear();
      renderFacilityClasses(); applyState(); return;
    }
    const group = event.target.closest('[data-place-group]');
    if (group) {
      state.placeGroup = state.placeGroup === group.dataset.placeGroup ? '' : group.dataset.placeGroup;
      controls.querySelectorAll('[data-place-group]').forEach(button => button.classList.toggle('active', button.dataset.placeGroup === state.placeGroup));
      showPlacesForFilter(); return;
    }
    const openCategory = event.target.closest('[data-taxonomy-open]');
    if (openCategory) { taxonomyPath.push(openCategory.dataset.taxonomyOpen); renderTaxonomy(); document.getElementById('taxonomy-browser').scrollTop = 0; return; }
    const level = event.target.closest('[data-taxonomy-level]');
    if (level) { taxonomyPath.length = Number(level.dataset.taxonomyLevel); renderTaxonomy(); document.getElementById('taxonomy-browser').scrollTop = 0; return; }
    const removeCategory = event.target.closest('[data-taxonomy-remove]');
    if (removeCategory) { state.placeCategories.delete(removeCategory.dataset.taxonomyRemove); renderTaxonomy(); schedulePlaceUpdate(); return; }
    if (event.target.closest('[data-taxonomy-clear]')) { state.placeCategories.clear(); renderTaxonomy(); schedulePlaceUpdate(); return; }
    if (event.target.closest('[data-water-clear]')) {
      state.waterClasses.clear();
      controls.querySelectorAll('[data-water-class]').forEach(input => { input.checked = false; });
      applyState(); return;
    }
    const result = event.target.closest('[data-place-result]');
    if (result) {
      const place = visiblePlaces[Number(result.dataset.placeResult)];
      if (place) { map.flyTo({ center: place.coordinates, zoom: Math.max(map.getZoom(), 16), essential: true }); showInspector(place.feature); }
      return;
    }
    if (event.target.closest('[data-place-zoom]')) { map.easeTo({ zoom: 14.5, duration: 600 }); return; }
    const classAction = event.target.closest('[data-class-all],[data-class-none]');
    if (classAction) {
      state.selectedBuildingClasses = new Set(classAction.dataset.classAll !== undefined ? buildingClasses.map(item => item[0]) : []);
      controls.querySelectorAll('input[data-building-class]').forEach(input => { input.checked = state.selectedBuildingClasses.has(input.value); });
      applyState();
      return;
    }
    const collapse = event.target.closest('[data-collapse]');
    if (collapse) {
      const card = collapse.closest('.layer-card');
      const collapsed = card.classList.toggle('collapsed');
      collapse.setAttribute('aria-expanded', String(!collapsed));
      if (!collapsed) controls.querySelectorAll('.layer-card:not(.places-entry)').forEach(other => {
        if (other === card) return;
        other.classList.add('collapsed');
        other.querySelector('[data-collapse]').setAttribute('aria-expanded', 'false');
      });
      const key = card.dataset.card;
      if (!collapsed && !isMobile() && detail.querySelector(`[data-detail="${key}"]`)) setDetail(key, { focus: false });
      else if (activeDetail && activeDetail !== 'places') setDetail('', { focus: false });
      return;
    }
    const action = event.target.closest('[data-all],[data-none]');
    const subsetAction = event.target.closest('[data-subset-all],[data-subset-none]');
    if (subsetAction) {
      const subset = subsetAction.dataset.subsetAll || subsetAction.dataset.subsetNone;
      const values = subset === 'railway' ? ['standard_gauge', 'narrow_gauge', 'unknown'] : ['subway', 'light_rail', 'tram', 'monorail', 'funicular'];
      values.forEach(value => subsetAction.dataset.subsetAll ? state.selected.rail.add(value) : state.selected.rail.delete(value));
      controls.querySelectorAll('input[data-group="rail"]').forEach(input => { input.checked = state.selected.rail.has(input.value); });
      applyState();
      return;
    }
    if (!action) return;
    const key = action.dataset.all || action.dataset.none;
    const values = action.dataset.all ? groups[key].items.map(item => item[0]) : [];
    state.selected[key] = new Set(values);
    controls.querySelectorAll(`input[data-group="${key}"]`).forEach(input => { input.checked = state.selected[key].has(input.value); });
    applyState();
  });
  document.getElementById('place-search').addEventListener('input', event => {
    state.placeQuery = event.target.value;
    state.placeQuery ? showPlacesForFilter() : schedulePlaceUpdate();
  });
  document.getElementById('place-taxonomy-search').addEventListener('input', event => {
    state.placeCategoryQuery = event.target.value;
    renderTaxonomy();
    document.getElementById('taxonomy-browser').scrollTop = 0;
  });
  document.getElementById('place-confidence').addEventListener('input', event => {
    state.placeConfidence = Number(event.target.value);
    document.getElementById('place-confidence-value').textContent = state.placeConfidence ? `≥ ${state.placeConfidence.toFixed(1)}` : 'Any';
    state.placeConfidence ? showPlacesForFilter() : schedulePlaceUpdate();
  });
  document.getElementById('facility-class-search').addEventListener('input', renderFacilityClasses);
  document.getElementById('facility-view-only').addEventListener('change', event => { state.facilityViewOnly = event.target.checked; renderFacilityClasses(); });
  document.getElementById('building-class-search').addEventListener('input', event => {
    const query = event.target.value.trim().toLowerCase();
    controls.querySelectorAll('[data-building-class]').forEach(input => {
      input.closest('.layer-item').hidden = !input.value.replaceAll('_', ' ').includes(query);
    });
  });
  const sidebar = document.getElementById('sidebar');
  const openSidebar = document.getElementById('open-sidebar');
  const closeSidebar = document.getElementById('close-sidebar');
  const sidebarOpen = () => isMobile() ? sidebar.classList.contains('open') : !shell.classList.contains('sidebar-collapsed');
  const syncSidebar = () => {
    sidebar.inert = !sidebarOpen();
    openSidebar.setAttribute('aria-expanded', String(sidebarOpen()));
    map?.resize();
  };
  const setSidebarOpen = open => {
    if (isMobile()) sidebar.classList.toggle('open', open);
    else shell.classList.toggle('sidebar-collapsed', !open);
    syncSidebar();
    if (open) closeSidebar.focus();
    else openSidebar.focus();
    setTimeout(() => map?.resize(), 260);
  };
  openSidebar.addEventListener('click', () => setSidebarOpen(true));
  closeSidebar.addEventListener('click', () => setSidebarOpen(false));
  window.addEventListener('resize', syncSidebar);
  syncSidebar();
  document.getElementById('close-inspector').addEventListener('click', () => document.getElementById('inspector').classList.add('hidden'));
  document.getElementById('mode-2d').addEventListener('click', () => setMode(false));
  document.getElementById('mode-3d').addEventListener('click', () => setMode(true));
}

function setMode(threeD) {
  state.threeD = threeD;
  for (const [id, active] of [['mode-2d', !threeD], ['mode-3d', threeD]]) {
    const button = document.getElementById(id);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  if (map) map.easeTo({ pitch: threeD ? 54 : 0, duration: 600 });
  if (threeD) ensure3DLayers();
  applyState();
}

function ensure3DLayers() {
  if (!styleLoaded || shapedRoofLayer) return;
  shapedRoofLayer = new ShapedRoofs();
  map.addLayer(shapedRoofLayer, 'division-labels');
}

// Overture keeps translations in names.common. Prefer English, then the local primary name.
function englishName(properties = {}) {
  const names = parseProperty(properties.names);
  const english = names && typeof names === 'object' ? names.common?.en : '';
  return (typeof english === 'string' && english.trim()) || properties['@name'] || names?.primary || '';
}

function parseProperty(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed); } catch { /* Keep original text. */ }
  }
  return value;
}

function placeList(value) {
  const parsed = parseProperty(value);
  return Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
}

function placeAddressLines(address) {
  if (typeof address === 'string') return [address];
  if (!address || typeof address !== 'object') return [];
  const street = address.freeform || '';
  const region = address.region?.replace(/^([A-Z]{2})-/, '') || '';
  const locality = [address.locality, region].filter(Boolean).join(', ');
  const cityLine = [locality, address.postcode].filter(Boolean).join(' ');
  return [street, cityLine, address.country].filter(Boolean);
}

function placePercent(value) {
  const score = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(score) || score < 0 || score > 1
    ? null : Math.round(score * 1000) / 10;
}

function renderPlaceInspector(properties, content) {
  const element = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  };
  const section = title => {
    const node = element('section', 'place-detail-section');
    node.append(element('h3', 'place-detail-heading', title));
    content.append(node);
    return node;
  };
  const empty = (target, message) => target.append(element('p', 'place-detail-empty', message));
  const taxonomy = parseProperty(properties.taxonomy) || {};
  const primary = taxonomy.primary || properties.basic_category;
  const summary = element('div', 'place-summary');
  summary.append(element('span', 'place-summary-label', 'PLACE'));
  if (primary) summary.append(element('strong', 'place-summary-category', humanize(primary)));
  if (properties.operating_status) summary.append(element('span', 'place-status', humanize(properties.operating_status)));
  content.append(summary);

  const categories = section('Taxonomy');
  if (Array.isArray(taxonomy.hierarchy) && taxonomy.hierarchy.length) {
    const path = element('div', 'place-taxonomy-path');
    taxonomy.hierarchy.forEach((category, index) => {
      if (index) path.append(element('span', 'place-taxonomy-chevron', '›'));
      path.append(element('span', index === taxonomy.hierarchy.length - 1 ? 'place-taxonomy-current' : '', humanize(category)));
    });
    categories.append(path);
  } else if (primary) {
    categories.append(element('div', 'place-taxonomy-path', humanize(primary)));
  } else empty(categories, 'No category is listed for this place.');
  const alternates = placeList(taxonomy.alternates).filter(value => typeof value === 'string');
  if (alternates.length) {
    categories.append(element('div', 'place-detail-label', 'Also classified as'));
    const chips = element('div', 'place-chip-list');
    alternates.forEach(category => chips.append(element('span', 'place-chip', humanize(category))));
    categories.append(chips);
  }

  const addressSection = section('Address');
  const addresses = placeList(properties.addresses).map(placeAddressLines).filter(lines => lines.length);
  if (addresses.length) addresses.forEach(lines => {
    const address = element('address', 'place-address');
    lines.forEach(line => address.append(element('span', '', line)));
    addressSection.append(address);
  });
  else empty(addressSection, 'No address is listed for this place.');

  const socialsSection = section('Socials');
  let linkCount = 0;
  for (const [label, value] of [['Website', properties.websites], ['Social', properties.socials]]) {
    for (const raw of placeList(value)) {
      if (typeof raw !== 'string') continue;
      let url;
      try { url = new URL(raw); } catch { continue; }
      if (!['http:', 'https:'].includes(url.protocol)) continue;
      const link = element('a', 'place-social-link');
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.append(element('span', 'place-social-type', label));
      link.append(element('span', 'place-social-url', `${url.hostname.replace(/^www\./, '')}${url.pathname === '/' ? '' : url.pathname}`));
      link.append(element('span', 'place-social-arrow', '↗'));
      socialsSection.append(link);
      linkCount++;
    }
  }
  if (!linkCount) empty(socialsSection, 'No social links or website are listed.');

  const confidenceSection = section('Confidence');
  const percent = placePercent(properties.confidence);
  if (percent === null) empty(confidenceSection, 'No existence confidence is available.');
  else {
    const score = element('div', 'place-confidence-score');
    score.append(element('strong', '', `${percent.toFixed(1)}%`));
    score.append(element('span', '', 'Existence confidence'));
    confidenceSection.append(score);
    const meter = element('div', 'place-confidence-meter');
    meter.setAttribute('role', 'meter');
    meter.setAttribute('aria-label', 'Existence confidence');
    meter.setAttribute('aria-valuemin', '0');
    meter.setAttribute('aria-valuemax', '100');
    meter.setAttribute('aria-valuenow', String(percent));
    const fill = element('span');
    fill.style.width = `${percent}%`;
    meter.append(fill);
    confidenceSection.append(meter);
  }

  inspectorSources(properties, content);
}

function inspectorElement(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = String(value);
  return node;
}

function inspectorSection(content, title) {
  const node = inspectorElement('section', 'place-detail-section');
  node.append(inspectorElement('h3', 'place-detail-heading', title));
  content.append(node);
  return node;
}

function inspectorFact(target, label, value) {
  if (value === null || value === undefined || value === '') return false;
  const row = inspectorElement('div', 'feature-fact');
  row.append(inspectorElement('span', 'feature-fact-label', label));
  row.append(inspectorElement('strong', 'feature-fact-value', value));
  target.append(row);
  return true;
}

function inspectorSources(properties, content) {
  const section = inspectorSection(content, 'Sources');
  const sources = placeList(properties.sources).filter(source => source && typeof source === 'object');
  if (!sources.length) section.append(inspectorElement('p', 'place-detail-empty', 'No source details are available in this tile.'));
  sources.forEach(source => {
    const card = inspectorElement('div', 'place-source-card');
    const provider = source.provider || source.dataset || source.resource || 'Unspecified source';
    card.append(inspectorElement('strong', 'place-source-name', humanize(provider)));
    const meta = [source.resource && source.resource !== provider ? humanize(source.resource) : '',
      source.property ? `Field: ${humanize(source.property)}` : '',
      source.update_time ? `Updated ${String(source.update_time).slice(0, 10)}` : '',
      source.license ? `License: ${source.license}` : ''].filter(Boolean);
    if (meta.length) card.append(inspectorElement('span', 'place-source-meta', meta.join(' · ')));
    section.append(card);
  });
}

function inspectorStructuredValue(target, raw, depth = 0) {
  const value = parseProperty(raw);
  if (depth > 5) { target.append(inspectorElement('span', 'feature-data-value', 'More nested data')); return; }
  if (Array.isArray(value)) {
    if (!value.length) { target.append(inspectorElement('span', 'feature-data-value', 'None')); return; }
    const list = inspectorElement('ol', 'feature-data-list');
    value.forEach(item => {
      const entry = inspectorElement('li');
      inspectorStructuredValue(entry, item, depth + 1);
      list.append(entry);
    });
    target.append(list);
  } else if (value && typeof value === 'object') {
    const group = inspectorElement('div', 'feature-data-group');
    Object.entries(value).forEach(([key, item]) => {
      if (item === null || item === undefined || item === '') return;
      const row = inspectorElement('div', 'feature-data-row');
      row.append(inspectorElement('span', 'feature-data-key', humanize(key)));
      const detail = inspectorElement('div', 'feature-data-detail');
      inspectorStructuredValue(detail, item, depth + 1);
      row.append(detail);
      group.append(row);
    });
    target.append(group);
  } else target.append(inspectorElement('span', 'feature-data-value', typeof value === 'boolean' ? value ? 'Yes' : 'No' : value));
}

function inspectorAllFields(properties, feature, content) {
  const details = inspectorElement('details', 'feature-all-fields');
  details.append(inspectorElement('summary', '', 'All tile attributes'));
  const fields = { ...properties };
  if (fields.id === undefined && feature.id !== undefined) fields.id = feature.id;
  Object.entries(fields).forEach(([key, value]) => {
    if (key.startsWith('__') || key === '@name' || value === null || value === undefined || value === '') return;
    const row = inspectorElement('div', 'feature-data-row');
    row.append(inspectorElement('span', 'feature-data-key', humanize(key)));
    const detail = inspectorElement('div', 'feature-data-detail');
    inspectorStructuredValue(detail, value);
    row.append(detail);
    details.append(row);
  });
  content.append(details);
}

function inspectorRelatedSegments(connectorId) {
  if (!map?.querySourceFeatures || !connectorId) return [];
  let features;
  try { features = map.querySourceFeatures('transportation', { sourceLayer: 'segment' }); }
  catch { return []; }
  const seen = new Set();
  return features.filter(feature => {
    const id = feature.properties?.id || feature.id;
    if (seen.has(id)) return false;
    if (!placeList(feature.properties?.connectors).some(item => item?.connector_id === connectorId)) return false;
    seen.add(id);
    return true;
  });
}

function renderSegmentInspector(properties, content) {
  const kind = properties.subtype || 'transportation';
  const summary = inspectorElement('div', 'place-summary');
  summary.append(inspectorElement('span', 'place-summary-label', humanize(kind).toUpperCase()));
  if (properties.class) summary.append(inspectorElement('strong', 'place-summary-category', humanize(properties.class)));
  if (properties.subclass) summary.append(inspectorElement('span', 'place-status', humanize(properties.subclass)));
  content.append(summary);

  const line = inspectorSection(content, kind === 'rail' ? 'Rail line & route' : kind === 'road' ? 'Road & route' : 'Line & route');
  const names = parseProperty(properties.names) || {};
  inspectorFact(line, 'Line name', englishName(properties) || names.primary);
  inspectorFact(line, 'Mode', humanize(kind));
  inspectorFact(line, 'Class', properties.class && humanize(properties.class));
  const routes = placeList(properties.routes).filter(route => route && typeof route === 'object');
  routes.forEach(route => {
    const card = inspectorElement('div', 'feature-route-card');
    card.append(inspectorElement('strong', '', route.name || route.ref || 'Route'));
    const meta = [route.ref && route.name ? route.ref : '', route.network && humanize(route.network), route.symbol].filter(Boolean);
    if (meta.length) card.append(inspectorElement('span', '', meta.join(' · ')));
    line.append(card);
  });
  if (!names.primary && !properties['@name'] && !routes.length) line.append(inspectorElement('p', 'place-detail-empty', 'No line or route name is included in this tile.'));

  const connections = inspectorSection(content, 'Connections');
  const connectors = placeList(properties.connectors).filter(item => item && typeof item === 'object');
  let connectorFeatures = [];
  try { if (map?.querySourceFeatures) connectorFeatures = map.querySourceFeatures('transportation', { sourceLayer: 'connector' }); }
  catch { /* Connector tiles may not be loaded yet. */ }
  if (!connectors.length) connections.append(inspectorElement('p', 'place-detail-empty', 'No connector references are included in this tile.'));
  else {
    connections.append(inspectorElement('p', 'feature-section-intro', `${connectors.length} connection point${connectors.length === 1 ? '' : 's'} along this segment`));
    connectors.forEach((connector, index) => {
      const at = numberOrNull(connector.at);
      const position = at === 0 ? 'Start' : at === 1 ? 'End' : at === null ? `Point ${index + 1}` : `${Math.round(at * 1000) / 10}% along line`;
      const card = inspectorElement('div', 'feature-connector-card');
      card.append(inspectorElement('strong', '', position));
      if (connector.connector_id) card.append(inspectorElement('span', 'feature-ref', connector.connector_id));
      const linked = connectorFeatures.find(feature => (feature.properties?.id || feature.id) === connector.connector_id);
      if (linked) {
        const button = inspectorElement('button', 'feature-connector-open', 'View connector ↗');
        button.type = 'button';
        button.addEventListener('click', () => showInspector(linked));
        card.append(button);
      }
      connections.append(card);
    });
  }

  const flags = [...placeList(properties.rail_flags), ...placeList(properties.road_flags)];
  const surfaces = placeList(properties.road_surface);
  const speedLimits = placeList(properties.speed_limits);
  if (flags.length || surfaces.length || speedLimits.length || properties.subclass) {
    const conditions = inspectorSection(content, 'Travel conditions');
    inspectorFact(conditions, 'Subclass', properties.subclass && humanize(properties.subclass));
    flags.forEach(rule => {
      const values = typeof rule === 'string' ? [rule] : Array.isArray(rule?.values) ? rule.values : Array.isArray(rule) ? rule : [];
      values.filter(value => typeof value === 'string').forEach(value => inspectorFact(conditions, 'Flag', humanize(value.replace(/^is_/, ''))));
    });
    surfaces.forEach(rule => inspectorFact(conditions, 'Surface', typeof rule === 'string' ? humanize(rule) : rule?.value && humanize(rule.value)));
    speedLimits.forEach(rule => {
      const speed = rule?.max_speed;
      if (speed?.value !== undefined) inspectorFact(conditions, 'Maximum speed', `${speed.value} ${speed.unit || ''}`.trim());
    });
  }
}

function renderConnectorInspector(properties, feature, content) {
  const summary = inspectorElement('div', 'place-summary');
  summary.append(inspectorElement('span', 'place-summary-label', 'NETWORK CONNECTOR'));
  summary.append(inspectorElement('strong', 'place-summary-category', 'Physical connection point'));
  content.append(summary);
  const section = inspectorSection(content, 'Connected lines');
  const coordinates = feature.geometry?.type === 'Point' ? feature.geometry.coordinates : null;
  if (Array.isArray(coordinates) && coordinates.length >= 2) inspectorFact(section, 'Location', `${Number(coordinates[1]).toFixed(5)}°, ${Number(coordinates[0]).toFixed(5)}°`);
  const related = inspectorRelatedSegments(properties.id || feature.id);
  if (!related.length) section.append(inspectorElement('p', 'place-detail-empty', 'No connected segments are loaded in the current map tiles.'));
  related.forEach(segment => {
    const name = englishName(segment.properties) || humanize(segment.properties?.class || segment.properties?.subtype || 'segment');
    const button = inspectorElement('button', 'feature-related-link');
    button.type = 'button';
    button.append(inspectorElement('strong', '', name));
    button.append(inspectorElement('span', '', [segment.properties?.subtype, segment.properties?.class].filter(Boolean).map(humanize).join(' · ')));
    button.addEventListener('click', () => showInspector(segment));
    section.append(button);
  });
}

function renderOtherInspector(type, properties, feature, parent, content) {
  if (type === 'segment') { renderSegmentInspector(properties, content); return; }
  if (type === 'connector') { renderConnectorInspector(properties, feature, content); return; }
  const summary = inspectorElement('div', 'place-summary');
  summary.append(inspectorElement('span', 'place-summary-label', humanize(type).toUpperCase()));
  const classification = properties.class || properties.subtype;
  if (classification) summary.append(inspectorElement('strong', 'place-summary-category', humanize(classification)));
  content.append(summary);

  if (type === 'building' || type === 'building_part') {
    const form = inspectorSection(content, type === 'building_part' ? 'Parent & structure' : 'Function & structure');
    if (type === 'building_part') {
      inspectorFact(form, 'Parent building', parseProperty(parent?.names)?.primary || properties.building_id);
      inspectorFact(form, 'Parent function', parent?.subtype && humanize(parent.subtype));
    } else {
      inspectorFact(form, 'Function', properties.subtype && humanize(properties.subtype));
      inspectorFact(form, 'Specific type', properties.class && humanize(properties.class));
      inspectorFact(form, 'Detailed parts', properties.has_parts === undefined ? null : properties.has_parts === true || properties.has_parts === 'true' ? 'Yes' : 'No');
    }
    for (const [label, key, unit] of [['Height', 'height', 'm'], ['Above-ground floors', 'num_floors', ''], ['Underground floors', 'num_floors_underground', ''], ['Base height', 'min_height', 'm'], ['Start floor', 'min_floor', '']]) {
      if (properties[key] !== undefined && properties[key] !== null) inspectorFact(form, label, `${properties[key]}${unit ? ` ${unit}` : ''}`);
    }
    if (properties.is_underground === true || properties.is_underground === 'true') inspectorFact(form, 'Placement', 'Entirely underground');
    if (heightIsEstimated(properties)) inspectorFact(form, 'Drawn height', `${featureTop(properties).toFixed(1)} m · estimated`);
    const roof = inspectorSection(content, 'Roof & facade');
    let count = 0;
    for (const [label, key, unit] of [['Roof shape', 'roof_shape', ''], ['Roof height', 'roof_height', ' m'], ['Roof direction', 'roof_direction', '°'], ['Roof orientation', 'roof_orientation', ''], ['Roof colour', 'roof_color', ''], ['Roof material', 'roof_material', ''], ['Facade colour', 'facade_color', ''], ['Facade material', 'facade_material', '']]) {
      if (properties[key] !== undefined && properties[key] !== null && properties[key] !== '') count += Number(inspectorFact(roof, label, `${properties[key]}${unit}`));
    }
    if (!count) roof.append(inspectorElement('p', 'place-detail-empty', 'No roof or facade details are included in this tile.'));
  } else if (type === 'infrastructure') {
    const isTransit = properties.subtype === 'transit';
    const section = inspectorSection(content, isTransit ? 'Stop & service' : 'Infrastructure');
    inspectorFact(section, 'Type', properties.class && humanize(properties.class));
    inspectorFact(section, 'Group', properties.subtype && humanize(properties.subtype));
    inspectorFact(section, 'Height', properties.height !== undefined ? `${properties.height} m` : null);
    inspectorFact(section, 'Surface', properties.surface && humanize(properties.surface));
    const tags = parseProperty(properties.source_tags) || {};
    if (isTransit) {
      for (const [label, key] of [['Line or route', 'route_ref'], ['Stop reference', 'ref'], ['Operator', 'operator'], ['Network', 'network'], ['Local reference', 'local_ref']]) inspectorFact(section, label, tags[key]);
      if (!tags.route_ref) section.append(inspectorElement('p', 'place-detail-empty', 'This stop has no direct line reference in the Overture infrastructure schema.'));
    }
  } else if (type === 'address') {
    const section = inspectorSection(content, 'Postal address');
    const street = [properties.number, properties.street].filter(Boolean).join(' ');
    inspectorFact(section, 'Street address', street);
    inspectorFact(section, 'Unit', properties.unit);
    const levels = placeList(properties.address_levels).map(level => level?.value).filter(Boolean);
    inspectorFact(section, 'Area', properties.postal_city || levels.reverse().join(', '));
    inspectorFact(section, 'Postcode', properties.postcode);
    inspectorFact(section, 'Country', properties.country);
  } else if (type === 'division' || type === 'division_area' || type === 'division_boundary') {
    const section = inspectorSection(content, type === 'division_boundary' ? 'Border & divisions' : 'Administrative area');
    inspectorFact(section, 'Type', properties.subtype && humanize(properties.subtype));
    inspectorFact(section, 'Class', properties.class && humanize(properties.class));
    inspectorFact(section, 'Country', properties.country);
    inspectorFact(section, 'Region', properties.region);
    inspectorFact(section, 'Administrative level', properties.admin_level);
    inspectorFact(section, 'Population', properties.population === undefined ? null : Number(properties.population).toLocaleString());
    inspectorFact(section, 'Parent division', properties.parent_division_id || properties.division_id);
    const sides = placeList(properties.division_ids);
    if (sides.length) { inspectorFact(section, 'Left division', sides[0]); inspectorFact(section, 'Right division', sides[1]); }
    if (properties.is_disputed === true || properties.is_disputed === 'true') inspectorFact(section, 'Boundary', 'Disputed or approximate');
    if (properties.is_land === true || properties.is_land === 'true') inspectorFact(section, 'Extent', 'Land area');
    if (properties.is_territorial === true || properties.is_territorial === 'true') inspectorFact(section, 'Extent', 'Territorial area');
  } else {
    const section = inspectorSection(content, type === 'bathymetry' ? 'Underwater terrain' : type === 'water' ? 'Water feature' : type === 'land_cover' ? 'Surface cover' : type === 'land_use' ? 'Land use' : 'Land & terrain');
    inspectorFact(section, 'Type', properties.subtype && humanize(properties.subtype));
    inspectorFact(section, 'Class', properties.class && humanize(properties.class));
    inspectorFact(section, 'Depth', properties.depth !== undefined ? `${properties.depth} m` : null);
    inspectorFact(section, 'Elevation', properties.elevation !== undefined ? `${properties.elevation} m` : null);
    inspectorFact(section, 'Surface', properties.surface && humanize(properties.surface));
    if (properties.is_intermittent !== undefined) inspectorFact(section, 'Intermittent', properties.is_intermittent === true || properties.is_intermittent === 'true' ? 'Yes' : 'No');
    if (properties.is_salt !== undefined) inspectorFact(section, 'Salt water', properties.is_salt === true || properties.is_salt === 'true' ? 'Yes' : 'No');
  }
}

function showInspector(feature) {
  const properties = feature.properties || {};
  const type = properties.__overture_type || feature.sourceLayer || feature.layer?.['source-layer'] || 'feature';
  const parent = type === 'building_part' && properties.building_id && map
    ? map.querySourceFeatures('buildings', { sourceLayer: 'building' }).find(item => item.properties?.id === properties.building_id)?.properties
    : null;
  const rawName = parseProperty(properties.names);
  const parentName = parseProperty(parent?.names)?.primary;
  const addressName = type === 'address' ? [properties.number, properties.street].filter(Boolean).join(' ') : '';
  const routeName = type === 'segment' ? placeList(properties.routes).find(route => route?.name)?.name : '';
  const fallbackName = humanize(properties.class || properties.subtype || type);
  const name = englishName(properties) || routeName || addressName || parentName || properties.name || parent?.class || parent?.subtype || fallbackName;
  document.getElementById('inspector-type').textContent = `${feature.source === 'place-results' ? 'places' : feature.source || 'OVERTURE'} / ${type}`.toUpperCase();
  document.getElementById('inspector-title').textContent = name;
  const content = document.getElementById('inspector-content');
  content.replaceChildren();
  content.scrollTop = 0;
  document.getElementById('inspector').classList.add('place-inspector');
  if (type === 'place') renderPlaceInspector(properties, content);
  else renderOtherInspector(type, properties, feature, parent, content);
  if (type !== 'place') inspectorSources(properties, content);
  inspectorAllFields(properties, feature, content);
  const note = document.createElement('p'); note.className = 'detail-note';
  note.textContent = 'Tile geometry and fields can be simplified at lower zooms. Zoom closer to inspect more detail.';
  content.append(note);
  document.getElementById('inspector').classList.remove('hidden');
}

function rgbFromHex(value, fallback = '#899a9c') {
  const hex = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value || '') ? value.slice(1) : fallback.slice(1);
  const full = hex.length === 3 ? [...hex].map(char => char + char).join('') : hex;
  return [0, 2, 4].map(offset => parseInt(full.slice(offset, offset + 2), 16) / 255);
}

function categorySelected(category, buildingClass) {
  const known = buildingClasses.filter(item => item[0] !== 'other').map(item => item[0]);
  return isSelectedCategory('buildings', category) &&
    (state.selectedBuildingClasses.has(buildingClass) || (!known.includes(buildingClass) && state.selectedBuildingClasses.has('other')));
}

function roofPaintHex(properties, parent) {
  const category = parent?.subtype || properties.subtype || 'unknown';
  return featureColor(groups.buildings.items.find(item => item[0] === category)?.[2] || '#718481');
}

// ---------------------------------------------------------------------------
// Roof geometry. Overture gives roof_shape, roof_height, roof_direction and
// roof_orientation; everything below turns those fields into real triangles.
// A building only has its walls trimmed to the eave when its roof mesh was
// actually built (see meshedRoofIds), so a building is never drawn shorter
// than its recorded height.
// ---------------------------------------------------------------------------
const FLOOR_HEIGHT = 3.2;
const DEFAULT_BUILDING_HEIGHT = 8;
const ROOF_SHAPES = new Set(['pyramidal', 'skillion', 'gabled', 'hipped', 'half_hipped', 'gambrel', 'mansard', 'saltbox', 'dome', 'spherical', 'round', 'onion']);
const ROOF_MIN_ZOOM = 15;
const ROOF_VERTEX_BUDGET = 600000;
const ROOF_MAX_RING_POINTS = 200;
const ROOF_LIGHT = (() => { const v = [-0.35, 0.45, 0.82]; const n = Math.hypot(...v); return v.map(c => c / n); })();
const ONION_CONTROL = [[1, 0], [0.97, 0.12], [0.88, 0.3], [0.7, 0.5], [0.45, 0.7], [0.2, 0.88], [0, 1]];
const ONION_PROFILE = ONION_CONTROL.flatMap((point, i) => i + 1 < ONION_CONTROL.length ? [0, 0.25, 0.5, 0.75].map(t => [point[0] + (ONION_CONTROL[i + 1][0] - point[0]) * t, point[1] + (ONION_CONTROL[i + 1][1] - point[1]) * t]) : [point]);
const DOME_PROFILE = Array.from({ length: 31 }, (_, k) => [Math.cos(Math.PI / 2 * k / 30), Math.sin(Math.PI / 2 * k / 30)]);
let meshedRoofIds = [];

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// These three mirror the buildingBase / buildingHeight style expressions.
function featureBase(p) {
  const minHeight = numberOrNull(p.min_height);
  if (minHeight !== null) return minHeight;
  const minFloor = numberOrNull(p.min_floor);
  return minFloor === null ? 0 : minFloor * FLOOR_HEIGHT;
}

function featureTop(p) {
  const height = numberOrNull(p.height);
  if (height !== null) return height;
  const floors = numberOrNull(p.num_floors);
  const span = floors === null ? null : Math.max(1, floors - (numberOrNull(p.min_floor) ?? 0));
  return featureBase(p) + (span === null ? DEFAULT_BUILDING_HEIGHT : span * FLOOR_HEIGHT);
}

function heightIsEstimated(p) { return numberOrNull(p.height) === null; }

function roofSpec(p) {
  if (!ROOF_SHAPES.has(p.roof_shape) || p.is_underground === true || p.has_parts === true) return null;
  const height = numberOrNull(p.height);
  const roofHeight = numberOrNull(p.roof_height);
  if (height === null || roofHeight === null || roofHeight <= 0) return null;
  const rise = Math.min(roofHeight, height - featureBase(p));
  if (!(rise > 0.05)) return null;
  if (p.roof_shape === 'skillion' && numberOrNull(p.roof_direction) === null) return null;
  return { shape: p.roof_shape, rise, eave: height - rise };
}

const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
function ringArea(ring) {
  let area = 0;
  for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; area += a[0] * b[1] - b[0] * a[1]; }
  return area / 2;
}

// Convex within ~3 degrees, so surveyor noise on straight walls does not disqualify a roof.
function isNearlyConvex(ring) {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], c = ring[(i + 2) % ring.length];
    const lengths = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (lengths > 0 && cross2(a, b, c) < -0.05 * lengths) return false;
  }
  return true;
}

function clipRing(ring, f) {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

function earClip(ring) {
  const index = ring.map((_, i) => i), triangles = [];
  let guard = ring.length * ring.length;
  const inside = (p, a, b, c) => cross2(a, b, p) >= 0 && cross2(b, c, p) >= 0 && cross2(c, a, p) >= 0;
  while (index.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let k = 0; k < index.length && !clipped; k++) {
      const ia = index[(k + index.length - 1) % index.length], ib = index[k], ic = index[(k + 1) % index.length];
      const a = ring[ia], b = ring[ib], c = ring[ic];
      if (cross2(a, b, c) <= 1e-12 || index.some(j => j !== ia && j !== ib && j !== ic && inside(ring[j], a, b, c))) continue;
      triangles.push(ia, ib, ic); index.splice(k, 1); clipped = true;
    }
    if (!clipped) return null;
  }
  if (index.length === 3) triangles.push(...index);
  return triangles;
}

function triangulateRings(rings) {
  if (rings.length === 1 && isNearlyConvex(rings[0])) {
    const fan = [];
    for (let i = 1; i + 1 < rings[0].length; i++) fan.push(0, i, i + 1);
    return { points: rings[0], triangles: fan };
  }
  const points = rings.flat();
  if (globalThis.earcut) {
    const flat = [], holes = [];
    let offset = 0;
    rings.forEach((ring, i) => { if (i) holes.push(offset); for (const point of ring) flat.push(point[0], point[1]); offset += ring.length; });
    return { points, triangles: globalThis.earcut(flat, holes.length ? holes : undefined) };
  }
  if (rings.length > 1) return null;
  const triangles = earClip(rings[0]);
  return triangles && { points, triangles };
}

function addRegion(out, polygon, plane, holes = []) {
  const mesh = triangulateRings([polygon, ...holes]);
  if (!mesh || !mesh.triangles.length) return false;
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    out.roof.push([0, 1, 2].map(k => { const point = mesh.points[mesh.triangles[i + k]]; return [point[0], point[1], plane[0] * point[0] + plane[1] * point[1] + plane[2]]; }));
  }
  return true;
}

function segmentDistance(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSquared)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

// Vertical wall between the eave and the roof surface wherever a roof region
// touches the footprint outline (gable ends, dormer-like steps, barrel ends).
function addWalls(out, regions, rings) {
  const segments = [];
  for (const ring of rings) for (let i = 0; i < ring.length; i++) segments.push([ring[i], ring[(i + 1) % ring.length]]);
  for (const { poly, plane } of regions) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (!segments.some(([s, e]) => segmentDistance(a, s, e) < 0.03 && segmentDistance(b, s, e) < 0.03)) continue;
      const za = Math.max(0, plane[0] * a[0] + plane[1] * a[1] + plane[2]), zb = Math.max(0, plane[0] * b[0] + plane[1] * b[1] + plane[2]);
      if (za < 0.02 && zb < 0.02) continue;
      out.wall.push([[a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], zb]], [[a[0], a[1], 0], [b[0], b[1], zb], [a[0], a[1], za]]);
    }
  }
}

function regionsFromPlanes(outer, planes) {
  const regions = [];
  planes.forEach((pi, i) => {
    let poly = outer;
    for (let j = 0; j < planes.length && poly.length >= 3; j++) {
      if (j === i) continue;
      const pj = planes[j], bias = j < i ? 1e-9 : 0;
      poly = clipRing(poly, point => (pj[0] - pi[0]) * point[0] + (pj[1] - pi[1]) * point[1] + (pj[2] - pi[2]) - bias);
    }
    if (poly.length >= 3 && Math.abs(ringArea(poly)) > 1e-4) regions.push({ poly, plane: pi });
  });
  return regions;
}

// Ridge axis u and across axis v. roof_direction follows OSM: the bearing the
// roof slope faces, so the ridge runs perpendicular to it. Otherwise the ridge
// follows the minimum-area bounding rectangle, along its long side unless
// roof_orientation says "across".
function roofFrame(outer, p) {
  let u;
  const direction = numberOrNull(p.roof_direction);
  if (direction !== null) {
    const r = direction * Math.PI / 180;
    u = [Math.cos(r), -Math.sin(r)];
  } else {
    let best = null;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 1e-6) continue;
      const e = [(b[0] - a[0]) / length, (b[1] - a[1]) / length], n = [-e[1], e[0]];
      const es = outer.map(pt => pt[0] * e[0] + pt[1] * e[1]), ns = outer.map(pt => pt[0] * n[0] + pt[1] * n[1]);
      const lenE = Math.max(...es) - Math.min(...es), lenN = Math.max(...ns) - Math.min(...ns);
      if (!best || lenE * lenN < best.area) best = { area: lenE * lenN, long: lenE >= lenN ? e : n, short: lenE >= lenN ? n : e };
    }
    if (!best) return null;
    u = p.roof_orientation === 'across' ? best.short : best.long;
  }
  const v = [-u[1], u[0]];
  const us = outer.map(pt => pt[0] * u[0] + pt[1] * u[1]), vs = outer.map(pt => pt[0] * v[0] + pt[1] * v[1]);
  return { u, v, u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
}

// h = intercept + slope * d, where d is the distance from one side of the frame.
function framePlane(frame, axis, sign, slope, intercept) {
  const [ax, ay] = axis === 'u' ? frame.u : frame.v;
  const q0 = axis === 'u' ? frame.u0 : frame.v0, q1 = axis === 'u' ? frame.u1 : frame.v1;
  const coefficient = sign > 0 ? slope : -slope;
  return [coefficient * ax, coefficient * ay, sign > 0 ? intercept - slope * q0 : intercept + slope * q1];
}


const CURVED_ROOFS = new Set(['dome', 'spherical', 'onion', 'round']);
const roofMeshCache = new Map();

// Height (as a fraction of roof_height) at t = distance-to-wall / deepest-distance, for any footprint.
function roofProfile(shape) {
  if (CURVED_ROOFS.has(shape) && shape !== 'onion') return t => Math.sqrt(Math.max(0, 1 - (1 - t) ** 2));
  if (shape === 'onion') {
    return t => {
      const scale = 1 - t;
      for (let i = 0; i + 1 < ONION_CONTROL.length; i++) {
        const [s0, h0] = ONION_CONTROL[i], [s1, h1] = ONION_CONTROL[i + 1];
        if (scale <= s0 && scale >= s1) return h0 + (h1 - h0) * (s0 === s1 ? 0 : (s0 - scale) / (s0 - s1));
      }
      return 1;
    };
  }
  if (shape === 'mansard' || shape === 'gambrel') {
    const knee = shape === 'mansard' ? 0.25 : 0.35, reach = shape === 'mansard' ? 0.5 : 0.65;
    return t => t < knee ? 0.8 * t / knee : 0.8 + 0.2 * Math.min(1, (t - knee) / reach);
  }
  return t => t;
}

// Works for any outline (concave, L-shaped, winged): the roof height depends only on the
// distance from each point to the nearest wall, so the roof always follows the footprint.
function meshDistanceField(outer, spec) {
  const xs = outer.map(pt => pt[0]), ys = outer.map(pt => pt[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const cell = Math.max(Math.max(maxX - minX, maxY - minY) / 24, 0.75);
  const nx = Math.ceil((maxX - minX) / cell), ny = Math.ceil((maxY - minY) / cell);
  if (nx * ny > 2500) return null;
  const segments = outer.map((a, i) => [a, outer[(i + 1) % outer.length]]);
  const distances = new Map();
  const distance = pt => {
    const key = `${pt[0].toFixed(4)},${pt[1].toFixed(4)}`;
    let d = distances.get(key);
    if (d === undefined) { d = Infinity; for (const [a, b] of segments) d = Math.min(d, segmentDistance(pt, a, b)); distances.set(key, d); }
    return d;
  };
  const pieces = [];
  let deepest = 0;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const x0 = minX + i * cell, x1 = x0 + cell, y0 = minY + j * cell, y1 = y0 + cell;
      let poly = clipRing(outer, pt => pt[0] - x0);
      poly = clipRing(poly, pt => x1 - pt[0]);
      poly = clipRing(poly, pt => pt[1] - y0);
      poly = clipRing(poly, pt => y1 - pt[1]);
      if (poly.length < 3 || Math.abs(ringArea(poly)) < 1e-4) continue;
      const mesh = triangulateRings([poly]);
      if (!mesh) return null;
      pieces.push(mesh);
      for (const pt of mesh.points) deepest = Math.max(deepest, distance(pt));
    }
  }
  if (deepest < 0.5 || !pieces.length) return null;
  const profile = roofProfile(spec.shape);
  const out = { roof: [], wall: [], smooth: CURVED_ROOFS.has(spec.shape) };
  for (const mesh of pieces) {
    for (let i = 0; i < mesh.triangles.length; i += 3) {
      out.roof.push([0, 1, 2].map(k => { const pt = mesh.points[mesh.triangles[i + k]]; return [pt[0], pt[1], spec.rise * profile(Math.min(1, distance(pt) / deepest))]; }));
    }
  }
  return out;
}

function roofRawNormal(triangle) {
  const [a, b, c] = triangle;
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  if (Math.hypot(...n) < 1e-9) return null;
  return n[2] < 0 ? n.map(value => -value) : n;
}

function roofLight(normal) {
  const length = Math.hypot(...normal) || 1;
  return 0.72 + 0.28 * Math.max(0, (normal[0] * ROOF_LIGHT[0] + normal[1] * ROOF_LIGHT[1] + normal[2] * ROOF_LIGHT[2]) / length);
}

// Per-vertex brightness: flat facets for planar roofs, blended normals for curved ones.
function roofShades(roof, smooth) {
  const raw = roof.map(roofRawNormal);
  if (!smooth) return raw.map(n => n && [roofLight(n), roofLight(n), roofLight(n)]);
  const key = v => `${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)},${Math.round(v[2] * 1000)}`;
  const sums = new Map();
  roof.forEach((triangle, i) => {
    if (!raw[i]) return;
    for (const vertex of triangle) {
      const k = key(vertex), sum = sums.get(k) || [0, 0, 0];
      sum[0] += raw[i][0]; sum[1] += raw[i][1]; sum[2] += raw[i][2]; sums.set(k, sum);
    }
  });
  return roof.map((triangle, i) => raw[i] && triangle.map(vertex => roofLight(sums.get(key(vertex)))));
}

function meshRoofPolygon(rings, spec, p) {
  const [outer, ...holes] = rings;
  const { shape, rise } = spec;
  const out = { roof: [], wall: [] };
  if (shape === 'skillion') {
    const r = numberOrNull(p.roof_direction) * Math.PI / 180, s = [Math.sin(r), Math.cos(r)];
    const projected = outer.map(pt => pt[0] * s[0] + pt[1] * s[1]);
    const low = Math.min(...projected), high = Math.max(...projected);
    if (high - low < 0.5) return null;
    const k = rise / (high - low), plane = [-k * s[0], -k * s[1], k * high];
    if (!addRegion(out, outer, plane, holes)) return null;
    addWalls(out, rings.map(ring => ({ poly: ring, plane })), rings);
    return out;
  }
  if (holes.length) return null;
  if (!isNearlyConvex(outer)) return meshDistanceField(outer, spec);
  const constant = [0, 0, rise];
  let regions;
  if (shape === 'pyramidal') {
    const cx = outer.reduce((sum, pt) => sum + pt[0], 0) / outer.length, cy = outer.reduce((sum, pt) => sum + pt[1], 0) / outer.length;
    const planes = [];
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 1e-6) continue;
      const nx = -(b[1] - a[1]) / length, ny = (b[0] - a[0]) / length;
      const apexDistance = nx * (cx - a[0]) + ny * (cy - a[1]);
      if (apexDistance < 1e-3) return null;
      const k = rise / apexDistance;
      planes.push([k * nx, k * ny, -k * (nx * a[0] + ny * a[1])]);
    }
    regions = regionsFromPlanes(outer, planes);
  } else if (shape === 'dome' || shape === 'spherical' || shape === 'onion') {
    const cx = outer.reduce((sum, pt) => sum + pt[0], 0) / outer.length, cy = outer.reduce((sum, pt) => sum + pt[1], 0) / outer.length;
    const levels = (shape === 'onion' ? ONION_PROFILE : DOME_PROFILE).map(([scale, fraction]) => outer.map(pt => [cx + (pt[0] - cx) * scale, cy + (pt[1] - cy) * scale, rise * fraction]));
    for (let k = 0; k + 1 < levels.length; k++) {
      for (let i = 0; i < outer.length; i++) {
        const j = (i + 1) % outer.length;
        out.roof.push([levels[k][i], levels[k][j], levels[k + 1][j]], [levels[k][i], levels[k + 1][j], levels[k + 1][i]]);
      }
    }
    out.smooth = true;
    return out;
  } else {
    const frame = roofFrame(outer, p);
    if (!frame) return null;
    const W = (frame.v1 - frame.v0) / 2, halfLength = (frame.u1 - frame.u0) / 2;
    if (W < 0.05 || halfLength < 0.05) return null;
    const Wm = Math.min(W, halfLength);
    const plane = (axis, sign, slope, intercept = 0) => framePlane(frame, axis, sign, slope, intercept);
    if (shape === 'gabled') regions = regionsFromPlanes(outer, [plane('v', 1, rise / W), plane('v', -1, rise / W)]);
    else if (shape === 'saltbox') regions = regionsFromPlanes(outer, [plane('v', 1, rise / (0.7 * W)), plane('v', -1, rise / (1.3 * W))]);
    else if (shape === 'hipped') regions = regionsFromPlanes(outer, [plane('v', 1, rise / Wm), plane('v', -1, rise / Wm), plane('u', 1, rise / Wm), plane('u', -1, rise / Wm), constant]);
    else if (shape === 'half_hipped') {
      const s = rise / W;
      regions = regionsFromPlanes(outer, [plane('v', 1, s), plane('v', -1, s), plane('u', 1, s, rise / 2), plane('u', -1, s, rise / 2), constant]);
    } else if (shape === 'gambrel' || shape === 'mansard') {
      const span = shape === 'gambrel' ? W : Wm, knee = (shape === 'gambrel' ? 0.35 : 0.25) * span;
      const steep = 0.8 * rise / knee, shallow = 0.2 * rise / ((shape === 'gambrel' ? 0.65 : 0.5) * span);
      const planes = [];
      for (const axis of shape === 'gambrel' ? ['v'] : ['v', 'u']) for (const sign of [1, -1]) planes.push(plane(axis, sign, steep), plane(axis, sign, shallow, 0.8 * rise - shallow * knee));
      if (shape === 'mansard') planes.push(constant);
      regions = regionsFromPlanes(outer, planes);
    } else if (shape === 'round') {
      const steps = 10, centre = (frame.v0 + frame.v1) / 2;
      regions = [];
      const heightAt = q => rise * Math.sqrt(Math.max(0, 1 - ((q - centre) / W) ** 2));
      for (let k = 0; k < steps; k++) {
        const q0 = frame.v0 + 2 * W * k / steps, q1 = frame.v0 + 2 * W * (k + 1) / steps, h0 = heightAt(q0), h1 = heightAt(q1);
        let poly = clipRing(outer, pt => pt[0] * frame.v[0] + pt[1] * frame.v[1] - q0);
        poly = clipRing(poly, pt => q1 - (pt[0] * frame.v[0] + pt[1] * frame.v[1]));
        const slope = (h1 - h0) / (q1 - q0);
        if (poly.length >= 3 && Math.abs(ringArea(poly)) > 1e-4) regions.push({ poly, plane: [slope * frame.v[0], slope * frame.v[1], h0 - slope * q0] });
      }
    } else return null;
  }
  if (!regions || !regions.length) return null;
  for (const region of regions) if (!addRegion(out, region.poly, region.plane)) return null;
  addWalls(out, regions, [outer]);
  out.smooth = shape === 'round';
  return out;
}

// Local metre rings around the first vertex; returns null when the roof cannot be built faithfully.
function meshRoofFeature(geometry, spec, p) {
  const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  const first = polygons[0]?.[0]?.[0];
  if (!first) return null;
  const [lng0, lat0] = first;
  const kx = Math.cos(lat0 * Math.PI / 180) * 111320, ky = 110574;
  const result = { origin: [lng0, lat0], roof: [], wall: [] };
  for (const polygon of polygons) {
    const rings = [];
    for (const [index, coordinates] of polygon.entries()) {
      let ring = coordinates.slice(0, -1).map(c => [(c[0] - lng0) * kx, (c[1] - lat0) * ky]);
      ring = ring.filter((pt, i) => { const prev = ring[(i + ring.length - 1) % ring.length]; return Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.01; });
      if (ring.length < 3 || ring.length > ROOF_MAX_RING_POINTS) { if (index === 0) return null; continue; }
      if ((ringArea(ring) < 0) === (index === 0)) ring.reverse();
      rings.push(ring);
    }
    const mesh = meshRoofPolygon(rings, spec, p);
    if (!mesh) return null;
    result.roof.push(...mesh.roof); result.wall.push(...mesh.wall);
    result.smooth = result.smooth !== false && !!mesh.smooth;
  }
  return result.roof.length ? result : null;
}

function geometryBounds(geometry) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const polygon of polygons) for (const [x, y] of polygon[0] || []) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  return [minX, minY, maxX, maxY];
}

// The same building can come back several times from querySourceFeatures: whole from the source
// tile plus clipped fragments from over-zoomed tiles. The largest piece is the building when every
// other piece lies inside it; otherwise it really is cut by a tile edge and no piece is complete.
function mergeRoofPieces(entry, geometry) {
  const bounds = geometryBounds(geometry);
  const area = (bounds[2] - bounds[0]) * (bounds[3] - bounds[1]);
  entry.pieces.push(bounds);
  if (area > entry.area) { entry.area = area; entry.bounds = bounds; entry.geometry = geometry; }
}

function roofPiecesAreComplete(entry) {
  const tolerance = 3e-6;
  return entry.pieces.every(b => b[0] >= entry.bounds[0] - tolerance && b[1] >= entry.bounds[1] - tolerance && b[2] <= entry.bounds[2] + tolerance && b[3] <= entry.bounds[3] + tolerance);
}


// ---------------------------------------------------------------------------
// Whole-building geometry from the source tiles.
// Over-zoomed render tiles cut buildings at their own (ever smaller) tile edges, so past the data's
// native zoom many roofed buildings only exist as fragments. The roof needs the whole footprint,
// so it is read from the native tile, whose geometry does not change with zoom.
// ---------------------------------------------------------------------------
const NATIVE_ROOF_ZOOM = 14;
const nativeRoofGeometry = new Map(); // feature id -> GeoJSON geometry from the native tile
const nativeRoofTiles = new Map();    // "z/x/y" -> 'loading' | 'done' | 'failed'
const NATIVE_ROOF_TILE_LIMIT = 24;

function decodeVectorTile(bytes, tileX, tileY, zoom, layerNames) {
  const result = new Map();
  const readVarint = state => { let value = 0, shift = 0, byte; do { byte = bytes[state.pos++]; value += (byte & 0x7f) * 2 ** shift; shift += 7; } while (byte & 0x80); return value; };
  const readFields = (start, end, visit) => {
    const state = { pos: start };
    while (state.pos < end) {
      const tag = readVarint(state), field = Math.floor(tag / 8), wire = tag & 7;
      if (wire === 0) visit(field, wire, readVarint(state), state);
      else if (wire === 2) { const length = readVarint(state); visit(field, wire, [state.pos, state.pos + length], state); state.pos += length; }
      else if (wire === 1) state.pos += 8;
      else if (wire === 5) state.pos += 4;
      else throw new Error('Unsupported protobuf wire type');
    }
  };
  const text = ([a, b]) => new TextDecoder().decode(bytes.subarray(a, b));
  const packed = ([a, b]) => { const state = { pos: a }, out = []; while (state.pos < b) out.push(readVarint(state)); return out; };
  readFields(0, bytes.length, (field, wire, range) => {
    if (field !== 3 || wire !== 2) return;
    let name = '', extent = 4096;
    const keys = [], values = [], featureRanges = [];
    readFields(range[0], range[1], (f, w, v) => {
      if (f === 1) name = text(v); else if (f === 2) featureRanges.push(v); else if (f === 3) keys.push(text(v)); else if (f === 4) values.push(v); else if (f === 5) extent = v;
    });
    if (!layerNames.includes(name)) return;
    const idKey = keys.indexOf('id');
    const features = new Map();
    for (const featureRange of featureRanges) {
      let tags = [], type = 0, geometry = [];
      readFields(featureRange[0], featureRange[1], (f, w, v) => { if (f === 2) tags = packed(v); else if (f === 3) type = v; else if (f === 4) geometry = packed(v); });
      if (type !== 3 || idKey < 0) continue;
      let id = null;
      for (let i = 0; i + 1 < tags.length; i += 2) {
        if (tags[i] !== idKey) continue;
        readFields(values[tags[i + 1]][0], values[tags[i + 1]][1], (f, w, v) => { if (f === 1) id = text(v); });
      }
      if (!id) continue;
      const rings = [];
      let ring = null, x = 0, y = 0;
      for (let i = 0; i < geometry.length;) {
        const command = geometry[i++], id2 = command & 7, count = Math.floor(command / 8);
        if (id2 === 7) { if (ring) { ring.push(ring[0]); rings.push(ring); ring = null; } continue; }
        for (let k = 0; k < count; k++) {
          const dx = geometry[i++], dy = geometry[i++];
          x += (dx >> 1) ^ -(dx & 1); y += (dy >> 1) ^ -(dy & 1);
          if (id2 === 1) { if (ring) rings.push(ring); ring = []; }
          ring.push([x, y]);
        }
      }
      if (ring) rings.push(ring);
      const world = 2 ** zoom;
      const lngLat = ([px, py]) => [(tileX + px / extent) / world * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (tileY + py / extent) / world))) * 180 / Math.PI];
      const polygons = [];
      for (const r of rings) {
        let area = 0;
        for (let i = 0; i + 1 < r.length; i++) area += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
        const converted = r.map(lngLat);
        if (area > 0 || !polygons.length) polygons.push([converted]); else polygons[polygons.length - 1].push(converted);
      }
      if (polygons.length) features.set(id, polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0] } : { type: 'MultiPolygon', coordinates: polygons });
    }
    result.set(name, features);
  });
  return result;
}

function nativeTileCovering(lng, lat) {
  const world = 2 ** NATIVE_ROOF_ZOOM;
  const x = Math.floor((lng + 180) / 360 * world);
  const y = Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * world);
  return [Math.max(0, Math.min(world - 1, x)), Math.max(0, Math.min(world - 1, y))];
}

// Starts loading the native tiles under a bounding box; returns true when something new was requested.
function requestNativeRoofTiles(bounds) {
  const archive = archives.get('buildings');
  if (!archive || !bounds) return false;
  const [x0, y0] = nativeTileCovering(bounds[0], bounds[3]), [x1, y1] = nativeTileCovering(bounds[2], bounds[1]);
  let requested = false;
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      const key = `${NATIVE_ROOF_ZOOM}/${x}/${y}`;
      if (nativeRoofTiles.has(key)) continue;
      if (nativeRoofTiles.size >= NATIVE_ROOF_TILE_LIMIT) { for (const old of [...nativeRoofTiles.keys()].slice(0, 8)) nativeRoofTiles.delete(old); nativeRoofGeometry.clear(); }
      nativeRoofTiles.set(key, 'loading');
      requested = true;
      archive.getZxy(NATIVE_ROOF_ZOOM, x, y).then(async tile => {
        if (!tile) { nativeRoofTiles.set(key, 'done'); return; }
        let bytes = new Uint8Array(tile.data);
        if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
        const layers = decodeVectorTile(bytes, x, y, NATIVE_ROOF_ZOOM, ['building', 'building_part']);
        for (const features of layers.values()) for (const [id, geometry] of features) {
          const previous = nativeRoofGeometry.get(id);
          if (!previous || geometryArea(geometry) > geometryArea(previous)) nativeRoofGeometry.set(id, geometry);
        }
        nativeRoofTiles.set(key, 'done');
        scheduleRoofUpdate();
      }).catch(error => { console.warn('Native roof tile failed:', error); nativeRoofTiles.set(key, 'failed'); });
    }
  }
  return requested;
}

function geometryArea(geometry) {
  const b = geometryBounds(geometry);
  return (b[2] - b[0]) * (b[3] - b[1]);
}

function roofSignature(geometry) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const first = polygons[0]?.[0]?.[0];
  let count = 0;
  for (const polygon of polygons) for (const ring of polygon) count += ring.length;
  return first ? `${geometry.type}|${count}|${first[0].toFixed(5)},${first[1].toFixed(5)}` : '';
}

function wallPaintHex(p, parent) {
  if (state.buildingColor === 'facade_color' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(p.facade_color || '')) return recordedHexColor(p.facade_color);
  if (state.buildingColor === 'facade_material') { const found = facadeMaterials.find(item => item[0] === p.facade_material); if (found) return featureColor(found[1]); }
  return roofPaintHex(p, parent);
}

function roofColorHex(p, parent) {
  if (state.buildingColor !== 'function' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(p.roof_color || '')) return recordedHexColor(p.roof_color);
  return wallPaintHex(p, parent);
}

function setMeshedRoofIds(ids) {
  const same = ids.length === meshedRoofIds.length && ids.every((id, i) => id === meshedRoofIds[i]);
  if (same) return;
  meshedRoofIds = ids;
  if (map && styleLoaded) applyBuildingFilters();
}

function translatedMatrix(matrix, x, y) {
  const out = Float32Array.from(matrix);
  for (let row = 0; row < 4; row++) out[12 + row] = matrix[row] * x + matrix[4 + row] * y + matrix[12 + row];
  return out;
}

class ShapedRoofs {
  constructor() { this.id = 'shaped-roofs'; this.type = 'custom'; this.renderingMode = '3d'; this.enabled = false; this.vertexCount = 0; }
  onAdd(mapInstance, gl) {
    this.map = mapInstance;
    const vertex = `#version 300 es\nprecision highp float;\nin vec3 a_position;\nin vec3 a_color;\nuniform mat4 u_matrix;\nout vec3 v_color;\nvoid main(){gl_Position=u_matrix*vec4(a_position,1.0);v_color=a_color;}`;
    const fragment = `#version 300 es\nprecision mediump float;\nin vec3 v_color;\nout vec4 out_color;\nvoid main(){out_color=vec4(v_color,1.0);}`;
    const compile = (kind, code) => { const shader = gl.createShader(kind); gl.shaderSource(shader, code); gl.compileShader(shader); if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader)); return shader; };
    this.program = gl.createProgram();
    gl.attachShader(this.program, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(this.program, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(this.program));
    this.position = gl.getAttribLocation(this.program, 'a_position');
    this.color = gl.getAttribLocation(this.program, 'a_color');
    this.matrix = gl.getUniformLocation(this.program, 'u_matrix');
    this.buffer = gl.createBuffer(); this.gl = gl;
  }
  onRemove() { if (this.buffer) this.gl.deleteBuffer(this.buffer); if (this.program) this.gl.deleteProgram(this.program); }
  rebuild(features, parents) {
    const candidates = new Map();
    if (features.length && this.map.getZoom() >= ROOF_MIN_ZOOM) {
      for (const feature of features) {
        const p = feature.properties || {};
        const geometry = feature.geometry;
        if (typeof p.id !== 'string' || !geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) continue;
        const spec = roofSpec(p);
        if (!spec) continue;
        const entry = candidates.get(p.id);
        if (entry) mergeRoofPieces(entry, geometry);
        else { const created = { feature, p, spec, pieces: [], area: -1, bounds: null, geometry: null }; mergeRoofPieces(created, geometry); candidates.set(p.id, created); }
      }
    }
    const center = this.map.getCenter();
    const origin = maplibregl.MercatorCoordinate.fromLngLat(center);
    for (const entry of candidates.values()) {
      if (roofPiecesAreComplete(entry)) continue;
      const whole = nativeRoofGeometry.get(entry.p.id);
      if (whole) mergeRoofPieces(entry, whole);
      if (!roofPiecesAreComplete(entry)) requestNativeRoofTiles(entry.bounds);
    }
    const entries = [...candidates.values()].filter(roofPiecesAreComplete).map(entry => {
      const first = (entry.geometry.type === 'Polygon' ? entry.geometry.coordinates : entry.geometry.coordinates[0])[0][0];
      const m = maplibregl.MercatorCoordinate.fromLngLat(first);
      entry.distance = Math.hypot(m.x - origin.x, m.y - origin.y);
      return entry;
    }).sort((a, b) => a.distance - b.distance);
    const vertices = [];
    const meshed = [];
    for (const { p, spec, geometry: pieceGeometry } of entries) {
      // A building id that appears as several different pieces was cut by a tile edge; leave it flat rather than mis-shape it.
      const parent = p.building_id ? parents.get(p.building_id) : p;
      if (!categorySelected(parent?.subtype || 'unknown', parent?.class || 'unknown')) continue;
      const cacheKey = `${p.id}|${roofSignature(pieceGeometry)}|${spec.shape}|${spec.rise}|${p.roof_direction}|${p.roof_orientation}`;
      let mesh = roofMeshCache.get(cacheKey);
      if (mesh === undefined) {
        mesh = meshRoofFeature(pieceGeometry, spec, p) || false;
        if (roofMeshCache.size > 4000) roofMeshCache.clear();
        roofMeshCache.set(cacheKey, mesh);
      }
      if (!mesh) continue;
      if (vertices.length / 6 + (mesh.roof.length + mesh.wall.length) * 3 > ROOF_VERTEX_BUDGET) break;
      const anchor = maplibregl.MercatorCoordinate.fromLngLat(mesh.origin);
      const unit = anchor.meterInMercatorCoordinateUnits();
      const roofRgb = rgbFromHex(roofColorHex(p, parent)), wallRgb = rgbFromHex(wallPaintHex(p, parent));
      const emit = (triangle, rgb, shades) => {
        triangle.forEach(([x, y, z], k) => vertices.push(anchor.x - origin.x + x * unit, anchor.y - origin.y - y * unit, (spec.eave + z) * unit, rgb[0] * shades[k], rgb[1] * shades[k], rgb[2] * shades[k]));
      };
      const shades = roofShades(mesh.roof, mesh.smooth);
      mesh.roof.forEach((triangle, index) => { if (shades[index]) emit(triangle, roofRgb, shades[index]); });
      for (const triangle of mesh.wall) emit(triangle, wallRgb, [0.8, 0.8, 0.8]);
      meshed.push(p.id);
    }
    this.origin = origin;
    this.vertexCount = vertices.length / 6;
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array(vertices), this.gl.STATIC_DRAW);
    setMeshedRoofIds(meshed.sort());
    this.map.triggerRepaint();
  }
  render(gl, options) {
    if (!this.enabled || this.vertexCount === 0) return;
    const matrix = options?.defaultProjectionData?.mainMatrix;
    if (!matrix || !this.origin) return;
    const cull = gl.isEnabled(gl.CULL_FACE);
    gl.useProgram(this.program); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.enableVertexAttribArray(this.position); gl.enableVertexAttribArray(this.color);
    gl.vertexAttribPointer(this.position, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(this.color, 3, gl.FLOAT, false, 24, 12);
    gl.uniformMatrix4fv(this.matrix, false, translatedMatrix(matrix, this.origin.x, this.origin.y));
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.CULL_FACE);
    gl.drawArrays(gl.TRIANGLES, 0, this.vertexCount);
    if (cull) gl.enable(gl.CULL_FACE);
    gl.disableVertexAttribArray(this.position); gl.disableVertexAttribArray(this.color);
  }
}

function scheduleRoofUpdate() {
  if (!map || !shapedRoofLayer) return;
  if (roofTimer) return;
  roofTimer = setTimeout(() => { roofTimer = null; updateRoofs(); }, 100);
}

function updateRoofs() {
  if (!map || !shapedRoofLayer || !state.threeD) {
    if (shapedRoofLayer?.vertexCount) shapedRoofLayer.rebuild([], new Map());
    return;
  }
  const buildings = map.querySourceFeatures('buildings', { sourceLayer: 'building' });
  const parts = map.querySourceFeatures('buildings', { sourceLayer: 'building_part' });
  const parents = new Map();
  for (const feature of buildings) if (feature.properties?.id) parents.set(feature.properties.id, feature.properties);
  for (const feature of parts) {
    const parent = parents.get(feature.properties?.building_id);
    const category = parent?.subtype || 'unknown';
    const buildingClass = parent?.class || 'unknown';
    const signature = `${category}:${buildingClass}`;
    if (feature.id !== undefined && assignedPartCategories.get(feature.id) !== signature) {
      map.setFeatureState({ source: 'buildings', sourceLayer: 'building_part', id: feature.id }, { category, buildingClass });
      assignedPartCategories.set(feature.id, signature);
    }
  }
  if (shapedRoofLayer) shapedRoofLayer.rebuild([...buildings, ...parts], parents);
}

function cachedRelease() {
  try {
    const release = localStorage.getItem(RELEASE_CACHE_KEY);
    if (/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release || '')) return release;
  } catch (error) { console.warn('Release cache unavailable:', error); }
  return FALLBACK_RELEASE;
}

async function fetchLatestRelease(timeout = 5500) {
  const response = await fetch('https://stac.overturemaps.org/catalog.json', { credentials: 'omit', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error('STAC unavailable');
  const catalog = await response.json();
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(catalog?.latest || '')) throw new Error('Unexpected STAC release');
  try { localStorage.setItem(RELEASE_CACHE_KEY, catalog.latest); }
  catch (error) { console.warn('Release cache unavailable:', error); }
  return catalog.latest;
}

async function refreshRelease() {
  try { await fetchLatestRelease(); }
  catch (error) { console.warn('Could not check the latest Overture release:', error); }
}

// Startup never waits on the network for the release: the app starts on the remembered one (kept current weekly by
// scripts/update.mjs and refreshed in the background after each load). Only if a map error happens does it check
// whether Overture retired that release, and if so reloads once on the current one.
const RELEASE_RECOVERY_KEY = 'ctos-release-recovery';
async function recoverRelease() {
  try {
    if (sessionStorage.getItem(RELEASE_RECOVERY_KEY)) return;
    sessionStorage.setItem(RELEASE_RECOVERY_KEY, '1');
    const latest = await fetchLatestRelease(4000);
    if (latest !== activeRelease) location.reload();
  } catch (error) { console.warn('Release recovery unavailable:', error); }
}

function setStatus(text, visible = true) {
  const element = document.getElementById('map-status');
  element.textContent = text;
  element.classList.toggle('hidden', !visible);
}

// ---- Persistent tile cache -------------------------------------------------
// Overture's S3 bucket sends no Cache-Control header, so browsers rarely reuse its byte-range responses.
// This PMTiles source keeps every range it downloads (headers, directories, tile bytes) in the Cache API.
const TILE_CACHE_NAME = 'groundwork-pmtiles-v1';
const TILE_CACHE_MAX_ENTRIES = 5000;
const TILE_CACHE_TRIM_TO = 4000;

class CachingSource {
  constructor(url) {
    this.url = url;
    this.network = new globalThis.pmtiles.FetchSource(url);
    this.inflight = new Map();
    this.cachePromise = globalThis.caches ? globalThis.caches.open(TILE_CACHE_NAME).catch(() => null) : Promise.resolve(null);
  }
  getKey() { return this.url; }
  cacheRequest(offset, length) { return new Request(`https://tile-cache.invalid/${encodeURIComponent(this.url)}/${offset}-${length}`); }
  async getBytes(offset, length, signal, etag) {
    const cache = await this.cachePromise;
    if (!cache) return this.network.getBytes(offset, length, signal, etag);
    const request = this.cacheRequest(offset, length);
    try {
      const hit = await cache.match(request);
      if (hit) {
        const cachedEtag = hit.headers.get('x-etag') || undefined;
        if (!etag || !cachedEtag || etag === cachedEtag) return { data: await hit.arrayBuffer(), etag: cachedEtag };
      }
    } catch (error) { console.warn('Tile cache read failed:', error); }
    signal?.throwIfAborted();
    return this.sharedFetch(cache, request, offset, length, signal, etag);
  }
  // Concurrent callers (map tiles and prefetch) share one download; it is cancelled only when every caller has aborted.
  sharedFetch(cache, request, offset, length, signal, etag) {
    const key = request.url;
    let entry = this.inflight.get(key);
    if (!entry) {
      const controller = new AbortController();
      entry = { controller, refs: 0 };
      entry.promise = this.network.getBytes(offset, length, controller.signal, etag).then(result => {
        this.store(cache, request, result);
        return result;
      }).finally(() => { if (this.inflight.get(key) === entry) this.inflight.delete(key); });
      entry.promise.catch(() => {});
      this.inflight.set(key, entry);
    }
    entry.refs++;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (--entry.refs <= 0) { entry.controller.abort(); if (this.inflight.get(key) === entry) this.inflight.delete(key); }
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      entry.promise.then(
        result => { signal?.removeEventListener('abort', onAbort); resolve({ ...result, data: result.data.slice(0) }); },
        error => { signal?.removeEventListener('abort', onAbort); reject(error); },
      );
    });
  }
  async store(cache, request, result) {
    try {
      const headers = { 'content-type': 'application/octet-stream' };
      if (result.etag) headers['x-etag'] = result.etag;
      await cache.put(request, new Response(result.data.slice(0), { headers }));
      void trimTileCache();
    } catch (error) { console.warn('Tile cache write failed:', error); }
  }
}

let tileCacheWrites = 0;
let trimRunning = false;
async function trimTileCache(force = false) {
  if (!globalThis.caches || trimRunning) return;
  if (!force && ++tileCacheWrites % 50 !== 0) return;
  trimRunning = true;
  try {
    const cache = await globalThis.caches.open(TILE_CACHE_NAME);
    const keys = await cache.keys(); // oldest first
    if (keys.length > TILE_CACHE_MAX_ENTRIES) await Promise.all(keys.slice(0, keys.length - TILE_CACHE_TRIM_TO).map(key => cache.delete(key)));
  } catch (error) { console.warn('Tile cache trim failed:', error); }
  finally { trimRunning = false; }
}

// ---- Prefetch --------------------------------------------------------------
// After the map settles, quietly warm the cache for tiles just outside the view so panning finds them stored.
const PREFETCH_MAX_TILES_PER_THEME = 36;
const PREFETCH_CONCURRENCY = 3;
const archives = new Map(); // theme -> PMTiles
let prefetchController = null;
let prefetchTimer = null;

function lngLatToTile(lng, lat, z) {
  const n = 2 ** z;
  const x = (lng + 180) / 360 * n;
  const rad = lat * Math.PI / 180;
  const y = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n;
  return [x, y];
}

function prefetchTileList(center, zoom, width, height, minZoom, maxZoom) {
  const z = Math.min(Math.max(Math.floor(zoom), minZoom), maxZoom);
  if (zoom < minZoom) return [];
  const n = 2 ** z;
  const [cx, cy] = lngLatToTile(center.lng, center.lat, z);
  const scale = 2 ** (zoom - z); // 512px tiles, drawn at this scale
  const rx = Math.min(width / (1024 * scale) + 1, 5);
  const ry = Math.min(height / (1024 * scale) + 1, 5);
  const tiles = [];
  for (let x = Math.floor(cx - rx); x <= Math.floor(cx + rx); x++) {
    for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(n - 1, Math.floor(cy + ry)); y++) {
      tiles.push({ z, x: ((x % n) + n) % n, y, d: (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 });
    }
  }
  return tiles.sort((a, b) => a.d - b.d).slice(0, PREFETCH_MAX_TILES_PER_THEME);
}

function visibleThemes() {
  const themes = new Set();
  for (const layer of map.getStyle().layers || []) {
    if (layer.source && archives.has(layer.source) && layer.layout?.visibility !== 'none') themes.add(layer.source);
  }
  return [...themes];
}

async function runPrefetch() {
  if (!map || !archives.size || navigator.connection?.saveData) return;
  prefetchController?.abort();
  const controller = prefetchController = new AbortController();
  const center = map.getCenter();
  const zoom = map.getZoom();
  const canvas = map.getCanvas();
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const jobs = [];
  try {
    for (const theme of visibleThemes()) {
      const archive = archives.get(theme);
      const header = await archive.getHeader();
      if (controller.signal.aborted) return;
      for (const tile of prefetchTileList(center, zoom, width, height, header.minZoom, header.maxZoom)) jobs.push({ archive, tile });
    }
    let next = 0;
    const worker = async () => {
      while (!controller.signal.aborted && next < jobs.length) {
        const { archive, tile } = jobs[next++];
        try { await archive.getZxy(tile.z, tile.x, tile.y, controller.signal); }
        catch (error) { if (error?.name === 'AbortError' || controller.signal.aborted) return; }
      }
    };
    await Promise.all(Array.from({ length: PREFETCH_CONCURRENCY }, worker));
  } catch (error) {
    if (!controller.signal.aborted) console.warn('Prefetch stopped:', error);
  }
}

function schedulePrefetch() {
  clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => { prefetchTimer = null; void runPrefetch(); }, 400);
}

function cancelPrefetch() {
  clearTimeout(prefetchTimer);
  prefetchTimer = null;
  prefetchController?.abort();
}

function registerPmtilesArchives(protocol, release) {
  for (const theme of ['base', 'buildings', 'transportation', 'divisions', 'places', 'addresses']) {
    const archive = new globalThis.pmtiles.PMTiles(new CachingSource(`${TILE_ROOT}/${release}/${theme}.pmtiles`), new globalThis.pmtiles.SharedPromiseCache(500));
    protocol.add(archive);
    archives.set(theme, archive);
  }
}

async function main() {
  await loadOvertureSchema();
  buildControls(); bindControls(); renderTaxonomy();
  if (!globalThis.pmtiles?.Protocol) { setStatus('PMTiles library could not load. Check your connection.'); return; }
  const release = cachedRelease();
  activeRelease = release;
  const releaseDate = document.getElementById('release-date');
  const releaseDay = release.slice(0, 10);
  releaseDate.dateTime = releaseDay;
  releaseDate.title = release;
  releaseDate.textContent = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${releaseDay}T00:00:00Z`));
  const protocol = new globalThis.pmtiles.Protocol();
  registerPmtilesArchives(protocol, release);
  maplibregl.addProtocol('pmtiles', protocol.tile);
  map = new maplibregl.Map({
    container: 'map',
    style: themedStyle(release),
    center: cities['new-york'].center,
    zoom: cities['new-york'].zoom,
    pitch: 0,
    projection: { type: 'mercator' },
    canvasContextAttributes: { antialias: true },
    attributionControl: false,
    maxPitch: 70,
    fadeDuration: 0,
    maxTileCacheSize: 2000,
    cancelPendingTileRequestsWhileZooming: true,
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'bottom-right');
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
  map.on('style.load', () => {
    styleLoaded = true;
    if (state.threeD) ensure3DLayers();
    if (stateChangedBeforeStyleLoad) {
      stateChangedBeforeStyleLoad = false;
      applyState();
    }
    schedulePlaceUpdate();
  });
  map.once('render', () => setStatus('', false));
  map.once('load', () => { setStatus('', false); void refreshRelease(); });
  setTimeout(() => { if (!hadTileError && map?.getLayer('roads')) setStatus('', false); }, 12000);
  map.on('error', event => {
    console.error('Map error:', event.error);
    if (!hadTileError) { hadTileError = true; void recoverRelease(); setStatus(`Some map data did not load. Check your connection or try another city. (${String(event.error?.message || event.error || 'unknown error').slice(0, 160)})`); }
  });
  map.on('movestart', cancelPrefetch);
  map.on('idle', schedulePrefetch);
  map.on('idle', () => document.dispatchEvent(new Event('ctos:idle')));
  const updateCoordinates = () => {
    const { lat, lng } = map.getCenter();
    document.getElementById('view-latitude').textContent = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}`;
    document.getElementById('view-longitude').textContent = `${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? 'E' : 'W'}`;
  };
  updateCoordinates();
  map.on('move', updateCoordinates);
  map.on('moveend', () => { scheduleRoofUpdate(); schedulePlaceUpdate(); });
  map.on('zoomend', schedulePlaceUpdate);
  map.on('sourcedata', event => {
    if (event.sourceId === 'buildings') scheduleRoofUpdate();
    if (event.sourceId === 'places') schedulePlaceUpdate();
  });
  map.on('click', event => {
    const layerIds = ['places', 'facility-points', 'facility-lines', 'facility-areas', 'building-part-shaped-pick', 'building-shaped-pick', 'building-part-shaped-walls', 'building-shaped-walls', 'building-part-extrusions', 'building-extrusions', 'building-part-footprints', 'building-footprints', 'connectors', 'rail', 'roads', 'ferries', 'addresses', 'division-areas', 'division-boundaries', 'water-points', 'waterway-labels', 'water-body-labels', 'water-lines', 'water-fill', 'bathymetry', 'land-points', 'land-lines', 'land-detail-labels', 'land-use-points', 'land-use-lines', 'land-use', 'land-cover'].filter(id => map.getLayer(id));
    const hits = map.queryRenderedFeatures(event.point, { layers: layerIds });
    if (hits.length) showInspector(hits[0]);
  });
  map.on('mousemove', event => {
    const hits = map.queryRenderedFeatures(event.point, { layers: ['places', 'building-footprints', 'building-part-footprints', 'building-extrusions', 'building-part-extrusions', 'building-shaped-walls', 'building-part-shaped-walls', 'building-shaped-pick', 'building-part-shaped-pick', 'roads', 'rail', 'water-points', 'water-lines', 'connectors', 'facility-points'].filter(id => map.getLayer(id)) });
    map.getCanvas().style.cursor = hits.length ? 'pointer' : '';
  });
}

main().catch(error => { console.error(error); setStatus('Map could not start. Check your connection and reload.'); });
