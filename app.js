import * as maplibregl from './vendor/maplibre-gl.mjs';
import { geocoder, normalizeQuery } from './geocoder.mjs';

// Moved forward by scripts/update.mjs, and only after the Overture refresh gates pass. See startRelease().
const VETTED_RELEASE = '2026-12-16.0';
const LEGACY_RELEASE_CACHE_KEY = 'groundwork-overture-release';
const S3_TILE_ROOT = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles';
// On the live site, tiles go through this site's own /tiles path (functions/tiles/[[path]].js), which forwards each
// request to the same S3 files: visitors connect only to Cloudflare, over HTTP/2, and Cloudflare's network reaches S3.
// `localhost` is for `npx wrangler pages dev`, which runs the function locally. Anywhere else (127.0.0.1, CI) there
// is no function, so tiles come straight from S3.
const TILE_ROOT = /(^|\.)ctos2k\.pages\.dev$|^localhost$/.test(globalThis.location?.hostname || '') ? `${globalThis.location.origin}/tiles` : S3_TILE_ROOT;
// TILE_ROOT names each archive (map source URLs, cache keys) and never changes. tileRoot() is where requests go now:
// the proxy, or S3 once the proxy has shown that Cloudflare's daily Functions quota is used up (see tileProxyExhausted).
const TILE_PROXY = TILE_ROOT !== S3_TILE_ROOT;
const TILE_DIRECT_UNTIL_KEY = 'ctos-tile-direct-until';
let tileDirectUntil = 0;
try { tileDirectUntil = Number(globalThis.localStorage?.getItem(TILE_DIRECT_UNTIL_KEY)) || 0; } catch {}
function usingTileProxy() { return TILE_PROXY && Date.now() >= tileDirectUntil; }
function tileRoot() { return usingTileProxy() ? TILE_ROOT : S3_TILE_ROOT; }
const GLYPHS = 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf';
const FONT = ['Noto Sans Regular'];
const TAXONOMY_CSV = './taxonomy.csv';
// Fewer rows than this means a truncated or reshaped file; scripts/update.mjs refuses to ship one this small.
const TAXONOMY_MIN_ROWS = 2000;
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
// Overture's place operating_status values, in the order the status filter lists them.
const placeStatuses = [['open', 'Operating'], ['temporarily_closed', 'Temporarily closed'], ['permanently_closed', 'Permanently closed']];
const waterClasses = `basin bay blowhole canal cape ditch dock drain fairway fish_pass fishpond geyser hot_spring lagoon lake moat ocean oxbow pond reflecting_pool reservoir river salt_pond sea sewage shoal spring strait stream swimming_pool tidal_channel wastewater water water_storage waterfall`.split(' ');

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
      ['living_street', 'Living street', '#9cc6b1'], ['unclassified', 'Unclassified', '#a3b5a2'],
      ['service', 'Service', '#879d99'], ['pedestrian', 'Pedestrian street', '#b9c9d8'],
      ['footway', 'Footway', '#a9c8cf'], ['steps', 'Steps', '#c2b6cf'],
      ['cycleway', 'Cycleway', '#83ccaa'], ['bridleway', 'Bridleway', '#bfb08a'],
      ['path', 'Path', '#b0ac9d'], ['track', 'Track', '#a8987c'],
      ['unknown', 'Other / unknown', '#7b8b87'],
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
    icon: '⌑', title: 'Infrastructure', subtitle: 'Benches, bridges, towers, utilities and more',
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

// Overture documents `class` as one flat list per layer, with no defined link to `subtype`. overture-schema.json
// replaces these at startup; the copies here are the offline fallback, and scripts/update.mjs rewrites them (one
// line each, keep that shape) whenever Overture's lists change. waterClasses and landUseClasses work the same way.
const facilityClassList = `aerialway_station airport airport_gate airstrip apron aqueduct artwork atm barrier bell_tower bench bicycle_parking bicycle_rental block boardwalk bollard border_control breakwater bridge bridge_support bump_gate bus_route bus_station bus_stop bus_trap cable cable_barrier cable_car cable_distribution camp_site cantilever catenary_mast cattle_grid chain chair_lift charging_station city_wall communication_line communication_pole communication_tower connection cooling covered crossing cutline cycle_barrier dam defensive ditch diving drag_lift drain drinking_water entrance fence ferry_terminal fire_hydrant fountain full-height_turnstile gasometer gate generator give_way gondola goods guard_rail hampshire_gate handrail hedge height_restrictor heliostat helipad heliport hose information insulator international_airport j-bar jersey_barrier kerb kissing_gate launchpad lift_gate lighting lightning_protection magic_carpet manhole milestone military_airport minaret minor_line mixed_lift mobile_phone_tower monitoring motorcycle_parking motorway_junction movable municipal_airport observation parking parking_entrance parking_space pedestrian_crossing picnic_table pier pipeline plant planter platform platter portal post_box power_line power_pole power_tower private_airport pylon quay radar railway_halt railway_station recycling regional_airport reservoir_covered retaining_wall roller_coaster rope_tow runway sally_port seaplane_airport sewer silo siren stile stop stop_position stopway storage_tank street_cabinet street_lamp substation subway_station swing_gate switch t-bar taxilane taxiway terminal toilets toll_booth traffic_signals transformer trestle utility_pole vending_machine viaduct viewpoint wall waste_basket waste_disposal watchtower water_tower weir zip_line`.split(' ');

const buildingClasses = `agricultural allotment_house apartments barn beach_hut boathouse bridge_structure bungalow bunker cabin carport cathedral chapel church civic college commercial cowshed detached digester dormitory dwelling_house factory farm farm_auxiliary fire_station garage garages ger glasshouse government grandstand greenhouse guardhouse hangar hospital hotel house houseboat hut industrial kindergarten kiosk library manufacture military monastery mosque office outbuilding parking pavilion post_office presbytery public religious residential retail roof school semi semidetached_house service shed shelter shrine silo slurry_tank sports_centre sports_hall stable stadium static_caravan stilt_house storage_tank sty supermarket synagogue temple terrace toilets train_station transformer_tower transportation trullo university warehouse wayside_shrine`.split(' ');

// ---- Land use -----------------------------------------------------------------------------
// The ground is coloured by what it is used for. Overture's land_use `class` is detailed (about 110 values and
// growing) and `subtype` is its coarse parent, so each feature is resolved to a "use family" by class first and by
// subtype second. A class Overture adds later therefore still lands in the right family through its subtype, and
// anything neither list knows shows as "Other developed land". The class and subtype lists themselves come from
// overture-schema.json (scripts/update.mjs); only the family table below is hand-written presentation.
// Colours echo the building function colours so a school's ground and its roof agree.
const landUseFamilies = [
  { id: 'residential', label: 'Residential', color: '#f6a889', subtypes: 'residential', classes: 'residential static_caravan' },
  { id: 'commercial', label: 'Commercial & retail', color: '#74b9f4', subtypes: '', classes: 'commercial retail' },
  { id: 'industrial', label: 'Industrial', color: '#dba98a', subtypes: '', classes: 'industrial works garages' },
  { id: 'civic', label: 'Civic & institutional', color: '#9bb7f0', subtypes: '', classes: 'institutional' },
  { id: 'education', label: 'Education', color: '#f1cf65', subtypes: 'education', classes: 'education school college university kindergarten music_school driving_school schoolyard' },
  { id: 'medical', label: 'Medical', color: '#f07d91', subtypes: 'medical', classes: 'hospital clinic doctors' },
  { id: 'religious', label: 'Religious', color: '#c7a1ed', subtypes: 'religious', classes: 'religious' },
  { id: 'cemetery', label: 'Cemeteries', color: '#a99bbd', subtypes: 'cemetery', classes: 'cemetery grave_yard' },
  { id: 'park', label: 'Parks & gardens', color: '#7fcf8c', subtypes: 'park grass', classes: 'park garden green grass village_green playground flowerbed dog_park' },
  { id: 'nature', label: 'Nature & protected', color: '#4fa46a', subtypes: 'protected managed', classes: 'aboriginal_land environmental forest national_park natural_monument nature_reserve protected protected_landscape_seascape species_management_area state_park strict_nature_reserve wilderness_area' },
  { id: 'agriculture', label: 'Farming & growing', color: '#b1c96c', subtypes: 'agriculture horticulture aquaculture', classes: 'allotments animal_keeping aquaculture farmland farmyard greenhouse_horticulture meadow orchard plant_nursery vineyard' },
  { id: 'recreation', label: 'Sport & recreation', color: '#9dc779', subtypes: 'recreation entertainment golf campground winter_sports', classes: 'beach_resort camp_site downhill driving_range fairway fatbike hike ice_skate lateral_water_hazard marina nordic obstacle_course pitch range recreation_ground resort rough ski_jump skitour sled sleigh snow_park stadium tee theme_park track water_hazard water_park winter_sports zoo golf_course' },
  { id: 'transport', label: 'Transport & public space', color: '#a5c5d6', subtypes: 'transportation pedestrian', classes: 'airfield connection highway pedestrian plaza railway traffic_island' },
  { id: 'military', label: 'Military', color: '#a5a87a', subtypes: 'military', classes: 'barracks base bunker danger_area military military_hospital military_school naval_base nuclear_explosion_site training_area trench' },
  { id: 'extraction', label: 'Construction & extraction', color: '#c9a46e', subtypes: 'construction resource_extraction landfill', classes: 'brownfield construction greenfield landfill logging peat_cutting quarry salt_pond' },
  { id: 'other', label: 'Other developed land', color: '#8b9a94', subtypes: 'developed', classes: '' },
];
// Fallback for offline use; overture-schema.json replaces it at startup.
const landUseClasses = `aboriginal_land airfield allotments animal_keeping aquaculture barracks base beach_resort brownfield bunker camp_site cemetery clinic college commercial connection construction danger_area doctors dog_park downhill driving_range driving_school education environmental fairway farmland farmyard fatbike flowerbed forest garages garden golf_course grass grave_yard green greenfield greenhouse_horticulture highway hike hospital ice_skate industrial institutional kindergarten landfill lateral_water_hazard logging marina meadow military military_hospital military_school music_school national_park natural_monument nature_reserve naval_base nordic nuclear_explosion_site obstacle_course orchard park peat_cutting pedestrian pitch plant_nursery playground plaza protected protected_landscape_seascape quarry railway range recreation_ground religious residential resort retail rough salt_pond school schoolyard ski_jump skitour sled sleigh snow_park species_management_area stadium state_park static_caravan strict_nature_reserve tee theme_park track traffic_island training_area trench university village_green vineyard water_hazard water_park wilderness_area winter_sports works zoo`.split(' ');
const landUseFamilyById = Object.fromEntries(landUseFamilies.map(family => [family.id, family]));
const words = text => text.split(' ').filter(Boolean);
const landUseOther = 'other';
// Which family a land_use feature belongs to; the JS twin of landUseFamilyExpression().
function landUseFamilyOf(properties = {}) {
  const hit = key => landUseFamilies.find(family => words(family[key]).includes(properties[key === 'classes' ? 'class' : 'subtype']));
  return (hit('classes') || hit('subtypes') || landUseFamilyById[landUseOther]).id;
}
// Class decides first, subtype is the fallback, and `other` catches the rest.
function landUseFamilyExpression() {
  const pairs = key => landUseFamilies.flatMap(family => words(family[key]).length ? [words(family[key]), family.id] : []);
  const bySubtype = ['match', ['coalesce', ['get', 'subtype'], ''], ...pairs('subtypes'), landUseOther];
  return ['match', ['coalesce', ['get', 'class'], ''], ...pairs('classes'), bySubtype];
}
function landUseColor() {
  return ['match', landUseFamilyExpression(), ...landUseFamilies.flatMap(family => [family.id, featureColor(family.color)]), featureColor(landUseFamilyById[landUseOther].color)];
}
function landUseOpacity() {
  const light = mapThemes[state.mapTheme].light;
  return Math.min(.95, state.landUseOpacity * (light ? 1.15 : 1));
}
// null while every family and class is shown, so the layers keep a plain filter.
function landUseFilter() {
  const checks = [];
  if (state.landUse.size < landUseFamilies.length) checks.push(['in', landUseFamilyExpression(), ['literal', [...state.landUse]]]);
  const classes = classFilter('landuse', ['coalesce', ['get', 'class'], 'unknown']);
  if (classes) checks.push(classes);
  return checks.length ? ['all', ...checks] : null;
}
function landUseLayerFilter(geometry) {
  const filter = landUseFilter();
  const type = ['==', ['geometry-type'], geometry];
  return filter ? ['all', type, filter] : type;
}

// ---- Land cover, regions, road details and building form -----------------------------------------
// Presentation tables for the rest of the "ground" and for the new colour modes. Which values exist comes from
// overture-schema.json; a value added there gets a generated label and colour, so these lists only choose looks.
// Land cover is what the surface is made of, so its palette is earthy and kept apart from the use palette above.
const landCoverItems = [
  ['forest', 'Forest', '#2f8a56'], ['shrub', 'Shrub', '#7a9a4a'], ['grass', 'Grass', '#93c05c'],
  ['crop', 'Cropland', '#cdb858'], ['wetland', 'Wetland', '#4f9a96'], ['mangrove', 'Mangrove', '#2b8a6e'],
  ['moss', 'Moss & lichen', '#86a67a'], ['barren', 'Bare ground', '#b3a38a'], ['snow', 'Snow & ice', '#dbe8f0'],
  ['urban', 'Built-up', '#8d949a'],
];
// Coarse to fine, as Overture orders them. Boundaries, labels and the region list all follow this order.
const divisionLevels = [
  ['country', 'Country'], ['dependency', 'Dependency'], ['macroregion', 'Macro-region'], ['region', 'Region / state'],
  ['macrocounty', 'Macro-county'], ['county', 'County'], ['localadmin', 'Local authority'], ['locality', 'City or town'],
  ['borough', 'Borough'], ['macrohood', 'Large district'], ['neighborhood', 'Neighbourhood'], ['microhood', 'Micro-neighbourhood'],
];
// Each level gets its own outline colour so the outlines read as a map of what is nested in what.
const divisionLevelColors = { country: '#ffffff', dependency: '#e4e4e4', macroregion: '#f5b653', region: '#f58f4f', macrocounty: '#ee6a54', county: '#d94a7a', localadmin: '#b79ad8', locality: '#7fd1c0', borough: '#6fd3c8', macrohood: '#8fd9a0', neighborhood: '#c1e07c', microhood: '#ecd85f' };
const divisionLevelColor = id => divisionLevelColors[id] || generatedColor(id);
function divisionOutlineColor() {
  return ['match', ['get', 'subtype'], ...divisionLevels.flatMap(([id]) => [id, featureColor(divisionLevelColor(id))]), featureColor(NO_DATA_COLOR)];
}
const roofShapes = [
  ['flat', '#8fa3a0'], ['gabled', '#e3b97a'], ['hipped', '#d98a5e'], ['gambrel', '#c47a7a'], ['half_hipped', '#e0a0b0'],
  ['mansard', '#b79ad8'], ['pyramidal', '#8cc1e8'], ['skillion', '#7fd1c0'], ['dome', '#f2d65f'], ['onion', '#f0a24f'],
  ['round', '#9fd884'], ['spherical', '#b8e07a'], ['saltbox', '#d6a2e8'], ['sawtooth', '#a0b0e8'],
];
const NO_DATA_COLOR = '#667571';

// Roads: Overture stores speed limits, surfaces and flags as JSON text on each segment, so both the map (as style
// expressions) and the legend (as plain JS) read the first rule. They are written as twins and tested against each other.
const roadSpeedBands = [
  [20, '#6fd3c8'], [30, '#8fd9a0'], [40, '#c1e07c'], [50, '#ecd85f'], [60, '#f5b653'], [80, '#f58f4f'], [100, '#ee6a54'], [Infinity, '#d94a7a'],
];
const kmhToMph = kmh => Math.round(kmh / 1.609344);
const roadSpeedLabel = band => Number.isFinite(band[0]) ? `Up to ${band[0]} km/h · ${kmhToMph(band[0])} mph` : `Over ${roadSpeedBands.at(-2)[0]} km/h · ${kmhToMph(roadSpeedBands.at(-2)[0])} mph`;
// Every value in Overture's RoadSurface, RoadFlag, RoadSubclass, RoadClass and RailClass enums is placed in exactly one
// of the lists below, or in the matching "ignored" list. tests/vocabulary.test.cjs fails, and the Overture refresh with
// it, when Overture adds a value nobody has placed yet. A value the tables do not know still renders as "Other".
const roadSurfaceFamilies = [
  { id: 'paved', label: 'Paved', color: '#8cc1e8', values: 'paved' },
  { id: 'stones', label: 'Paving stones', color: '#e3b97a', values: 'paving_stones' },
  { id: 'unpaved', label: 'Unpaved', color: '#d98a5e', values: 'unpaved gravel dirt' },
  { id: 'other', label: 'Other surface', color: '#b79ad8', values: 'metal' },
];
// Overture writes `unknown` when the source names no surface: that counts as "not recorded", not as a surface.
const roadSurfaceNotRecorded = ['unknown'];
const roadStructures = [
  { id: 'bridge', label: 'Bridge', color: '#f2b87e', flags: ['is_bridge'] },
  { id: 'tunnel', label: 'Tunnel or covered', color: '#b79ad8', flags: ['is_tunnel', 'is_indoor', 'is_covered'] },
  { id: 'ramp', label: 'Ramp or link', color: '#8cc1e8', flags: ['is_link'], subclasses: ['link'] },
  { id: 'ground', label: 'At ground level', color: '#8a9a96' },
];
// Flags and subclasses that say nothing about whether a road is raised, sunken or a link.
const roadFlagsIgnored = ['is_under_construction', 'is_abandoned'];
const roadSubclassesIgnored = ['sidewalk', 'crosswalk', 'parking_aisle', 'driveway', 'alley', 'cycle_crossing'];
const roadModes = [['class', 'Road class'], ['speed', 'Speed limit'], ['surface', 'Surface'], ['structure', 'Bridges & tunnels']];
// The speed-limit legend measures only roads that cars use.
const drivableClasses = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'living_street', 'unclassified', 'service'];
const nonDrivableClasses = ['pedestrian', 'footway', 'steps', 'path', 'track', 'cycleway', 'bridleway', 'unknown'];
// The Transportation card lists heavy rail under RAILWAYS and the rest under TRANSIT LINES. A rail class neither list
// names yet goes to TRANSIT LINES.
const railwayClasses = ['standard_gauge', 'narrow_gauge', 'unknown'];
const transitRailClasses = ['subway', 'light_rail', 'tram', 'monorail', 'funicular'];
// Overture segment subtypes and the map layers that draw them.
const segmentSubtypeLayers = { road: ['roads', 'road-casing', 'road-labels'], rail: ['rail', 'rail-casing'], water: ['ferries'] };

function jsonRules(value) {
  try { const rules = JSON.parse(value); return Array.isArray(rules) ? rules : []; } catch { return []; }
}
// -1 when the segment records no speed limit
function roadSpeedKmh(properties) {
  const limit = jsonRules(properties.speed_limits)[0]?.max_speed;
  const value = Number(limit?.value);
  if (!limit || !Number.isFinite(value)) return -1;
  return limit.unit === 'mph' ? value * 1.609344 : value;
}
function roadSpeedBand(properties) {
  const kmh = roadSpeedKmh(properties);
  return kmh < 0 ? -1 : roadSpeedBands.findIndex(band => Math.round(kmh) <= band[0]);
}
function roadSurfaceId(properties) {
  const value = jsonRules(properties.road_surface)[0]?.value;
  if (typeof value !== 'string' || !value || roadSurfaceNotRecorded.includes(value)) return 'unknown';
  return (roadSurfaceFamilies.find(family => words(family.values).includes(value)) || roadSurfaceFamilies.at(-1)).id;
}
// First match wins, in table order, so a bridge that is also a link counts as a bridge.
function roadStructureId(properties) {
  const flags = String(properties.road_flags || '');
  const hit = roadStructures.find(item => item.flags?.some(flag => flags.includes(flag)) || item.subclasses?.includes(properties.subclass));
  return (hit || roadStructures.at(-1)).id;
}
// The text of the first `"value":` in a JSON-string property, or '' when there is none.
function jsonFirstValue(property, quoted) {
  const key = quoted ? '"value":"' : '"value":';
  const end = quoted ? '"' : '}';
  return ['let', 'doc', ['coalesce', ['get', property], ''],
    ['let', 'at', ['index-of', key, ['var', 'doc']],
      ['case', ['<', ['var', 'at'], 0], '',
        ['let', 'rest', ['slice', ['var', 'doc'], ['+', ['var', 'at'], key.length]],
          ['slice', ['var', 'rest'], 0, ['max', 0, ['index-of', end, ['var', 'rest']]]]]]]];
}
function roadSpeedExpression() {
  const text = ['coalesce', ['get', 'speed_limits'], ''];
  const number = ['to-number', jsonFirstValue('speed_limits', false), -1];
  return ['case', ['<', ['index-of', '"value":', text], 0], -1, ['>=', ['index-of', '"mph"', text], 0], ['*', number, 1.609344], number];
}
function roadColor() {
  const unknown = featureColor(NO_DATA_COLOR);
  if (state.roadColor === 'speed') {
    return ['step', ['round', roadSpeedExpression()], unknown, 0, featureColor(roadSpeedBands[0][1]),
      ...roadSpeedBands.slice(1).flatMap((band, index) => [roadSpeedBands[index][0] + 1, featureColor(band[1])])];
  }
  if (state.roadColor === 'surface') {
    return ['match', jsonFirstValue('road_surface', true), ['', ...roadSurfaceNotRecorded], unknown,
      ...roadSurfaceFamilies.filter(family => family.values).flatMap(family => [words(family.values), featureColor(family.color)]),
      featureColor(roadSurfaceFamilies.at(-1).color)];
  }
  if (state.roadColor === 'structure') {
    const flags = ['coalesce', ['get', 'road_flags'], ''];
    const tests = item => [...(item.flags || []).map(flag => ['in', flag, flags]), ...(item.subclasses || []).map(value => ['==', ['get', 'subclass'], value])];
    return ['case', ...roadStructures.slice(0, -1).flatMap(item => [['any', ...tests(item)], featureColor(item.color)]), featureColor(roadStructures.at(-1).color)];
  }
  return colorExpression('roads');
}

// Metres per floor where only floors are recorded. Of the buildings that record both height and floors (5,345 in 28
// cities), 3.66 fits better than 3.2 (mean error 4.3 m against 5.1 m).
const FLOOR_HEIGHT = 3.66;
const DEFAULT_BUILDING_HEIGHT = 8;
// Buildings: height is the recorded height, or floors at FLOOR_HEIGHT, and -1 when the tile has neither.
const buildingHeightBands = [
  [0, '#5c7fa8', 'Under 6 m'], [6, '#4d9fb8', '6–12 m'], [12, '#56bfa2', '12–20 m'], [20, '#a6d46b', '20–35 m'],
  [35, '#f0d85a', '35–60 m'], [60, '#f4a74f', '60–100 m'], [100, '#ee6a54', '100–200 m'], [200, '#d6407c', '200 m and taller'],
];
const heightFilterSteps = [0, 5, 10, 15, 20, 30, 40, 60, 80, 100, 150, 200, 300];
function buildingRecordedHeight() {
  return ['case', ['has', 'height'], ['to-number', ['get', 'height'], -1], ['has', 'num_floors'], ['*', ['to-number', ['get', 'num_floors'], 0], FLOOR_HEIGHT], -1];
}
function recordedHeightOf(properties) {
  const height = Number(properties.height), floors = Number(properties.num_floors);
  if (properties.height !== undefined && Number.isFinite(height)) return height;
  return properties.num_floors !== undefined && Number.isFinite(floors) ? floors * FLOOR_HEIGHT : -1;
}
function heightBandOf(properties) {
  const height = recordedHeightOf(properties);
  return height < 0 ? -1 : buildingHeightBands.findLastIndex(band => height >= band[0]);
}
function heightSelected(properties) {
  return !state.buildingMinHeight || recordedHeightOf(properties) >= state.buildingMinHeight;
}
function buildingHeightFilter() {
  return state.buildingMinHeight ? ['>=', buildingRecordedHeight(), state.buildingMinHeight] : null;
}
function roofShapeColor() {
  return ['match', ['get', 'roof_shape'], ...roofShapes.flatMap(([name, color]) => [name, featureColor(color)]), featureColor(NO_DATA_COLOR)];
}
function formColor(properties) {
  if (state.buildingColor === 'height') { const band = heightBandOf(properties); return featureColor(band < 0 ? NO_DATA_COLOR : buildingHeightBands[band][1]); }
  const shape = roofShapes.find(item => item[0] === properties.roof_shape);
  return featureColor(shape ? shape[1] : NO_DATA_COLOR);
}
function buildingFormColor() {
  if (state.buildingColor === 'height') {
    return ['step', buildingRecordedHeight(), featureColor(NO_DATA_COLOR), ...buildingHeightBands.flatMap(([min, color]) => [min, featureColor(color)])];
  }
  return roofShapeColor();
}

// Regions: the divisions in the tiles, filtered by level, named and clickable as a scope for the ground breakdowns.
function divisionLevelFilter() {
  return state.divisionLevels.size === divisionLevels.length ? null : ['in', ['get', 'subtype'], ['literal', [...state.divisionLevels]]];
}
function divisionLayerFilter(...extra) {
  const filters = [divisionLevelFilter(), ...extra].filter(Boolean);
  return filters.length ? ['all', ...filters] : ['literal', true];
}
function landCoverColor() {
  return ['match', ['get', 'subtype'], ...landCoverItems.flatMap(([name, , color]) => [name, featureColor(color)]), featureColor(NO_DATA_COLOR)];
}
function landCoverFilter() {
  const base = ['==', ['geometry-type'], 'Polygon'];
  return state.landCover.size === landCoverItems.length ? base : ['all', base, ['in', ['get', 'subtype'], ['literal', [...state.landCover]]]];
}
function landCoverOpacity() {
  return Math.min(.95, state.landCoverOpacity * (mapThemes[state.mapTheme].light ? 1.2 : 1));
}

// Buildings, water, infrastructure and land use each have a flat Overture `class` list that refines the layer's `subtype`
// (the group checkboxes in the left panel). Overture defines no link between the two, so they stay independent
// filters. Every class list works the same way: an inclusion set where checked means shown, plus one "other"
// entry for values the list does not know.
const OTHER_CLASS = 'other';
const classKinds = {
  buildings: { values: () => buildingClasses, source: 'buildings', layer: 'building', noun: 'building types', placeholder: 'Find a building type…' },
  water: { values: () => waterClasses, source: 'base', layer: 'water', noun: 'water classes', placeholder: 'Find a water class…' },
  facilities: { values: () => facilityClassList, source: 'base', layer: 'infrastructure', noun: 'infrastructure types', placeholder: 'Find a type, e.g. bench…' },
  landuse: { values: () => landUseClasses, source: 'base', layer: 'land_use', noun: 'land use classes', placeholder: 'Find a use, e.g. retail…' },
};
const allClassSelection = kind => new Set([...classKinds[kind].values(), OTHER_CLASS]);
const classTotal = kind => classKinds[kind].values().length + 1;
const classesAllSelected = kind => state.classSel[kind].size === classTotal(kind);
const classLabel = value => value === OTHER_CLASS ? 'Other or unrecorded' : humanize(value);
// Whether a feature's class value passes the filter; values the list does not know count as "other".
function classSelected(kind, value) {
  return state.classSel[kind].has(value) || (!classKinds[kind].values().includes(value) && state.classSel[kind].has(OTHER_CLASS));
}

// Infrastructure covers everything from runways to manholes, and all of it at once buries a city in dots. The card
// starts on the transport types that mark places rather than street furniture. The dense ones are left off: Lower
// Manhattan alone holds 3,438 kerbs and 2,929 crossings (pedestrian), and bollards and bike parking by the thousand
// (transportation). They stay one tick away. Every other group starts with all of its types.
const DEFAULT_FACILITIES = ['aerialway', 'airport', 'bridge', 'pier', 'quay', 'transit'];
function defaultSelection(key, group) {
  const values = group.items.map(item => item[0]);
  return new Set(key === 'facilities' ? values.filter(value => DEFAULT_FACILITIES.includes(value)) : values);
}

const state = {
  mapTheme: savedMapTheme(),
  selected: Object.fromEntries(Object.entries(groups).map(([key, group]) => [key, defaultSelection(key, group)])),
  classSel: Object.fromEntries(Object.keys(classKinds).map(kind => [kind, allClassSelection(kind)])),
  classObserved: { buildings: new Map(), water: new Map(), facilities: new Map(), landuse: new Map() },
  classViewOnly: { buildings: true, water: true, facilities: true, landuse: true },
  landUse: new Set(landUseFamilies.map(family => family.id)),
  landUseOpacity: 0.6,
  landUseShare: new Map(),
  landCover: new Set(landCoverItems.map(item => item[0])),
  landCoverOpacity: 0.5,
  landCoverShare: new Map(),
  divisionLevels: new Set(divisionLevels.map(level => level[0])),
  regionFocus: null,
  regionQuery: '',
  topoTab: 'cover',
  roadColor: 'class',
  buildingMinHeight: 0,
  options: { water: true, waterLabels: true, waterIntermittent: true, landCover: true, landUse: true, roadLabels: true, divisionOutlines: true, bathymetry: false, landPoints: true, divisionAreas: false, divisionBoundaries: true, divisionLabels: true, places: false, placeLabels: false, addresses: false, connectors: false, roadArrows: true, turnRestrictions: true, ferries: true, buildingParts: true, roofDetails: true },
  placeCategories: new Set(),
  placeGroup: '',
  placeQuery: '',
  placeCategoryQuery: '',
  placeStatus: '',
  placeConfidence: 0,
  buildingColor: 'function',
  threeD: true, // the app opens in 3D over Manhattan (see main)
  // The switch beside each sidebar card. Off hides every map layer of that card and leaves its filters as they were.
  cards: { buildings: true, landuse: true, regions: true, transportation: true, facilities: true, places: true, context: true, transit: true },
  // The transit view: on while its panel is open. `line` and `busRoute` are what is picked in it.
  transit: { on: false, line: '', busRoute: '', options: { busStops: true, ferries: true, roads: true, water: true, track: true, lineLabels: true, stationLabels: true } },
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
  if (buildings) buildingClasses.splice(0, buildingClasses.length, ...buildings);
  const facade = validValues(schema.facadeMaterial);
  if (facade) syncList(facadeMaterials, facade, colorPair);
  const landCover = validValues(schema.landCoverSubtype);
  if (landCover) syncList(landCoverItems, landCover, item);
  const divisions = validValues(schema.divisionSubtype);
  if (divisions) syncList(divisionLevels, divisions, value => [value, humanize(value)]);
  const roofs = validValues(schema.roofShape);
  if (roofs) syncList(roofShapes, roofs, colorPair);
  const roofMaterialValues = validValues(schema.roofMaterial);
  if (roofMaterialValues) syncList(roofMaterials, roofMaterialValues, colorPair);
  const landUse = validValues(schema.landUseClass);
  if (landUse) landUseClasses.splice(0, landUseClasses.length, ...landUse);
  const infrastructure = validValues(schema.infrastructureClass);
  if (infrastructure) facilityClassList.splice(0, facilityClassList.length, ...infrastructure);
  const statuses = validValues(schema.placeOperatingStatus);
  if (statuses) syncList(placeStatuses, statuses, value => [value, humanize(value)]);
  if (Array.isArray(schema.placeGroups)) {
    const rows = schema.placeGroups.filter(row => row && SCHEMA_VALUE.test(row.id) && typeof row.label === 'string');
    if (rows.length) syncList(placeGroups, rows.map(row => row.id), id => [id, rows.find(row => row.id === id).label.slice(0, 60), generatedColor(id)], entry => entry[0] === 'uncategorized');
  }
  if (Number.isInteger(schema.taxonomyCount) && schema.taxonomyCount > 0) taxonomyCount = schema.taxonomyCount;

  for (const [key, group] of Object.entries(groups)) state.selected[key] = defaultSelection(key, group);
  for (const kind of Object.keys(classKinds)) state.classSel[kind] = allClassSelection(kind);
  state.landCover = new Set(landCoverItems.map(entry => entry[0]));
  state.divisionLevels = new Set(divisionLevels.map(level => level[0]));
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

// One-way roads. A rule that denies one heading for everyone along the whole road is serialised exactly like this in
// the tiles, so a substring test finds it; partial or mode-specific rules carry more keys and do not match.
// scripts/update.mjs reads this line and checks it against real tiles of each new Overture release before adopting it.
const ONE_WAY_RULE_JSON = '{"access_type":"denied","when":{"heading":"HEADING"}}';
const oneWayRule = heading => ['in', ONE_WAY_RULE_JSON.replace('HEADING', heading), ['to-string', ['coalesce', ['get', 'access_restrictions'], '']]];
function oneWayFilter() {
  return ['all', roadFilter(), ['any', oneWayRule('backward'), oneWayRule('forward')]];
}

function railFilter() {
  return ['all', ['==', ['get', 'subtype'], 'rail'], selectionFilter('rail', 'class')];
}

function waterFilter() {
  const filters = [selectionFilter('water', 'subtype')];
  const classes = classFilter('water', ['coalesce', ['get', 'class'], 'unknown']);
  if (classes) filters.push(classes);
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
  const classes = classFilter('facilities', ['coalesce', ['get', 'class'], 'unknown']);
  return classes ? ['all', subtypes, classes] : subtypes;
}

function placeColor() {
  return ['match', ['get', '__group'], ...placeGroups.flatMap(group => [group[0], featureColor(group[2])]), featureColor('#c9ea77')];
}

function buildingFilter() {
  const functionFilter = selectionFilter('buildings', 'subtype');
  const classes = classFilter('buildings', ['coalesce', ['get', 'class'], 'unknown']);
  const tall = buildingHeightFilter();
  const filters = [functionFilter, classes, tall].filter(Boolean);
  return filters.length === 1 ? functionFilter : ['all', ...filters];
}

// null when every class is selected, so the layer keeps its plain filter.
function classFilter(kind, valueExpression) {
  if (classesAllSelected(kind)) return null;
  const known = classKinds[kind].values();
  const selected = known.filter(value => state.classSel[kind].has(value));
  const checks = [];
  if (selected.length) checks.push(['in', valueExpression, ['literal', selected]]);
  if (state.classSel[kind].has(OTHER_CLASS)) checks.push(['!', ['in', valueExpression, ['literal', known]]]);
  if (!checks.length) return ['in', valueExpression, ['literal', []]];
  return checks.length === 1 ? checks[0] : ['any', ...checks];
}

function partCategory() {
  return ['coalesce', ['feature-state', 'category'], 'unknown'];
}

function partOpacity() {
  const functionSelected = selectionExpression('buildings', partCategory());
  const classes = classFilter('buildings', ['coalesce', ['feature-state', 'buildingClass'], 'unknown']);
  const isClassSelected = classes ? ['all', functionSelected, classes] : functionSelected;
  return ['case', isClassSelected, 1, 0];
}

const buildingBase = ['coalesce', ['get', 'min_height'], ['case', ['has', 'min_floor'], ['*', ['get', 'min_floor'], FLOOR_HEIGHT], 0]];
// Published OSM-derived heights are ground-relative tops; min_height is the bottom.
const floorSpan = ['max', 1, ['-', ['get', 'num_floors'], ['coalesce', ['get', 'min_floor'], 0]]];
// A recorded height includes the roof; a height worked out from floors does not, so a recorded roof goes on top.
const buildingHeight = ['coalesce', ['get', 'height'], ['+', buildingBase, ['case', ['has', 'num_floors'], ['+', ['*', floorSpan, FLOOR_HEIGHT], ['coalesce', ['get', 'roof_height'], 0]], DEFAULT_BUILDING_HEIGHT]]];
// Walls are only trimmed to the eave for features whose roof mesh was really built
// (meshedRoofIds, set by ShapedRoofs.rebuild), so no building is ever drawn too short.
function activeShapedRoofFilter() {
  if (!state.options.roofDetails || !meshedRoofIds.length) return ['literal', false];
  return ['match', ['get', 'id'], meshedRoofIds, true, false]; // a hash lookup; 'in' would scan the list for every building
}
// Height of a sloped roof: as recorded, or 22% of the building within 1.2-4 m (at most 60% of it). roofRise() mirrors this.
const buildingSpan = ['-', buildingHeight, buildingBase];
const shapedRoofRise = ['case', ['>', ['coalesce', ['get', 'roof_height'], 0], 0], ['min', ['get', 'roof_height'], buildingSpan],
  ['min', ['*', buildingSpan, 0.6], ['max', 1.2, ['min', 4, ['*', buildingSpan, 0.22]]]]];
const shapedWallHeight = ['max', buildingBase, ['-', buildingHeight, shapedRoofRise]];
// Buildings with has_parts are drawn as their parts. Where the loaded parts leave the ground floors out, the building
// itself is drawn below them: [id, height of the lowest part], or [id, null] for a building with no parts at all.
let buildingBases = [];
function findBuildingBases(buildings, parts) {
  const lowest = new Map(), bases = new Map();
  for (const { properties: p } of parts) {
    if (!p?.building_id || p.is_underground === true) continue;
    lowest.set(p.building_id, Math.min(lowest.get(p.building_id) ?? Infinity, featureBase(p)));
  }
  for (const { properties: p } of buildings) {
    // A canopy (class roof) really is open underneath.
    if (!p?.id || p.has_parts !== true || p.is_underground === true || p.class === 'roof') continue;
    const bottom = lowest.get(p.id);
    if (bottom === undefined) bases.set(p.id, null);
    else if (bottom > featureBase(p)) bases.set(p.id, bottom);
  }
  return [...bases].sort(([a], [b]) => (a < b ? -1 : 1));
}
function buildingBaseFilter() {
  return buildingBases.length ? ['match', ['get', 'id'], buildingBases.map(([id]) => id), true, false] : ['literal', false];
}
function buildingBaseHeight() {
  const capped = buildingBases.filter(([, height]) => height !== null);
  return capped.length ? ['min', buildingHeight, ['match', ['get', 'id'], ...capped.flat(), 10000]] : buildingHeight;
}
function setBuildingBases(bases) {
  if (JSON.stringify(bases) === JSON.stringify(buildingBases)) return;
  buildingBases = bases;
  if (!map || !styleLoaded) return;
  map.setPaintProperty('building-bases', 'fill-extrusion-height', buildingBaseHeight());
  map.setFilter('building-bases', buildingLayerFilters()['building-bases']);
}
// Overture: entirely-underground features "can be styled differently or omitted".
const aboveGround = ['!=', ['get', 'is_underground'], true];
function buildingLayerFilters() {
  const building = buildingFilter();
  const roofs = activeShapedRoofFilter();
  const solid = ['!=', ['get', 'has_parts'], true];
  const shaped = ['all', building, aboveGround, solid, roofs];
  const tall = buildingHeightFilter() || ['literal', true];
  const shapedPart = ['all', aboveGround, roofs, tall];
  const coloured = ['any', ['has', 'roof_color'], ['match', ['get', 'roof_material'], roofMaterials.map(([name]) => name), true, false]];
  return {
    'building-bases': ['all', building, aboveGround, buildingBaseFilter()],
    'building-roof-caps': ['all', building, aboveGround, solid, ['!', roofs], coloured],
    'building-part-roof-caps': ['all', aboveGround, ['!', roofs], tall, coloured],
    'building-part-footprints': tall,
    'building-extrusions': ['all', building, aboveGround, solid, ['!', roofs]],
    'building-part-extrusions': ['all', aboveGround, ['!', roofs], tall],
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
const roofMaterials = [
  ['concrete', '#9e9e96'], ['copper', '#599e87'], ['eternit', '#7a8585'], ['glass', '#7aadc2'], ['grass', '#598c47'],
  ['gravel', '#807a70'], ['metal', '#949ea6'], ['plastic', '#adada8'], ['roof_tiles', '#a84d33'], ['slate', '#404d5c'],
  ['solar_panels', '#142945'], ['tar_paper', '#30302e'], ['thatch', '#ab8a4d'], ['wood', '#734d30'],
];
const ROOF_CAP_HEIGHT = 0.3;
// Recorded roof colours belong to the two facade modes; in the others colour means function, height or roof shape.
const roofColorsShown = () => state.buildingColor === 'facade_color' || state.buildingColor === 'facade_material';
function roofCapColor(part = false) {
  const plain = buildingColor(part);
  return ['case', ['has', 'roof_color'], recordedFeatureColor(['get', 'roof_color'], plain),
    ['match', ['get', 'roof_material'], ...roofMaterials.flatMap(([name, color]) => [name, featureColor(color)]), plain]];
}
function buildingFunctionColor(part = false) {
  return part
    ? ['match', partCategory(), ...groups.buildings.items.filter(item => item[0] !== 'unknown').flatMap(item => [item[0], featureColor(item[2])]), featureColor('#718481')]
    : colorExpression('buildings', 'subtype');
}

function buildingColor(part = false) {
  const functionColor = buildingFunctionColor(part);
  if (state.buildingColor === 'height' || state.buildingColor === 'roof_shape') return buildingFormColor();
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
    sources: { ...Object.fromEntries(['base', 'buildings', 'transportation', 'divisions', 'places', 'addresses'].map(theme => [theme, source(theme, release)])), 'place-results': { type: 'geojson', data: EMPTY_FEATURES }, 'region-focus': { type: 'geojson', data: EMPTY_FEATURES }, 'turn-highlight': { type: 'geojson', data: EMPTY_FEATURES }, 'turn-restrictions': { type: 'geojson', data: EMPTY_FEATURES }, ...Object.fromEntries(['transit-lines', 'transit-stations', 'transit-stops'].map(id => [id, { type: 'geojson', data: EMPTY_FEATURES }])) },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#172b2c' } },
      { id: 'land', type: 'fill', source: 'base', 'source-layer': 'land', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#243936' } },
      { id: 'land-points', type: 'circle', source: 'base', 'source-layer': 'land', filter: ['==', ['geometry-type'], 'Point'], layout: { visibility: 'none' }, paint: { 'circle-color': '#9bbd91', 'circle-radius': 3, 'circle-stroke-color': '#172b2c', 'circle-stroke-width': 1 } },
      { id: 'land-lines', type: 'line', source: 'base', 'source-layer': 'land', filter: ['==', ['geometry-type'], 'LineString'], layout: { visibility: 'none' }, paint: { 'line-color': '#b7c7a6', 'line-width': 1.5 } },
      { id: 'land-detail-labels', type: 'symbol', source: 'base', 'source-layer': 'land', minzoom: 11, filter: ['!=', ['geometry-type'], 'Polygon'], layout: { visibility: 'none', 'text-field': englishNameExpression(), 'text-font': FONT, 'text-size': 10, 'text-padding': 8 }, paint: { 'text-color': '#c3d6bc', 'text-halo-color': '#263b32', 'text-halo-width': 1.4 } },
      { id: 'land-cover', type: 'fill', source: 'base', 'source-layer': 'land_cover', filter: landCoverFilter(), paint: { 'fill-color': landCoverColor(), 'fill-opacity': landCoverOpacity() } },
      { id: 'land-use', type: 'fill', source: 'base', 'source-layer': 'land_use', filter: landUseLayerFilter('Polygon'), paint: { 'fill-color': landUseColor(), 'fill-opacity': landUseOpacity() } },
      { id: 'land-use-points', type: 'circle', source: 'base', 'source-layer': 'land_use', filter: landUseLayerFilter('Point'), paint: { 'circle-color': landUseColor(), 'circle-radius': 3 } },
      { id: 'land-use-lines', type: 'line', source: 'base', 'source-layer': 'land_use', filter: landUseLayerFilter('LineString'), paint: { 'line-color': landUseColor(), 'line-width': 1.5 } },
      { id: 'division-areas', type: 'fill', source: 'divisions', 'source-layer': 'division_area', filter: divisionLayerFilter(), layout: { visibility: 'none' }, paint: { 'fill-color': '#b3bee7', 'fill-opacity': 0.09 } },
      { id: 'division-focus', type: 'line', source: 'divisions', 'source-layer': 'division_area', filter: ['==', ['get', 'division_id'], ''], layout: { 'line-join': 'round' }, paint: { 'line-color': '#e7ef1d', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1.5, 14, 3], 'line-opacity': 0.95 } },
      { id: 'bathymetry', type: 'fill', source: 'base', 'source-layer': 'bathymetry', layout: { visibility: 'none' }, paint: { 'fill-color': ['interpolate', ['linear'], ['to-number', ['get', 'depth'], 0], 0, '#41748e', 500, '#315f80', 2000, '#234a70', 6000, '#173458'], 'fill-opacity': 0.5 } },
      { id: 'water-fill', type: 'fill', source: 'base', 'source-layer': 'water', filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'subtype'], 'physical'], waterFilter()], paint: { 'fill-color': ['match', ['get', 'subtype'], 'ocean', water, 'river', '#276079', 'stream', '#32728a', 'canal', '#35738b', 'lake', '#2e647c', 'reservoir', '#376d83', '#30647a'], 'fill-opacity': 0.94 } },
      { id: 'water-lines', type: 'line', source: 'base', 'source-layer': 'water', filter: ['all', ['==', ['geometry-type'], 'LineString'], waterFilter()], paint: { 'line-color': colorExpression('water', 'subtype'), 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 11, 1.6, 16, 3.2], 'line-opacity': 0.95 } },
      { id: 'water-points', type: 'circle', source: 'base', 'source-layer': 'water', filter: ['all', ['==', ['geometry-type'], 'Point'], waterFilter()], paint: { 'circle-color': '#74c9df', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 2, 16, 4], 'circle-stroke-color': '#143347', 'circle-stroke-width': 1 } },
      { id: 'water-body-labels', type: 'symbol', source: 'base', 'source-layer': 'water', minzoom: 9, filter: ['all', ['!=', ['geometry-type'], 'LineString'], waterFilter()], layout: { 'text-field': englishNameExpression(), 'text-font': FONT, 'text-size': 11, 'text-max-width': 12 }, paint: { 'text-color': '#a8d9e4', 'text-halo-color': '#183747', 'text-halo-width': 1.5 } },
      { id: 'waterway-labels', type: 'symbol', source: 'base', 'source-layer': 'water', minzoom: 11, filter: ['all', ['==', ['geometry-type'], 'LineString'], waterFilter()], layout: { 'symbol-placement': 'line', 'text-field': englishNameExpression(), 'text-font': FONT, 'text-size': 10, 'text-padding': 12 }, paint: { 'text-color': '#a8d9e4', 'text-halo-color': '#183747', 'text-halo-width': 1.5 } },
      { id: 'division-boundaries', type: 'line', source: 'divisions', 'source-layer': 'division_boundary', filter: divisionLayerFilter(), paint: { 'line-color': '#71847a', 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 12, 1.3] } },
      { id: 'road-casing', type: 'line', source: 'transportation', 'source-layer': 'segment', minzoom: 10, filter: roadFilter(), paint: { 'line-color': '#172729', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 12, 4, 17, 10], 'line-opacity': 0.86 } },
      { id: 'roads', type: 'line', source: 'transportation', 'source-layer': 'segment', minzoom: 10, filter: roadFilter(), paint: { 'line-color': roadColor(), 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.7, 12, 2, 17, 6], 'line-opacity': 0.94 } },
      { id: 'ferries', type: 'line', source: 'transportation', 'source-layer': 'segment', minzoom: 10, filter: ['==', ['get', 'subtype'], 'water'], paint: { 'line-color': '#9bcde0', 'line-width': 1.6, 'line-dasharray': [3, 3] } },
      { id: 'rail-casing', type: 'line', source: 'transportation', 'source-layer': 'segment', minzoom: 10, filter: railFilter(), paint: { 'line-color': '#102125', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 17, 6] } },
      { id: 'rail', type: 'line', source: 'transportation', 'source-layer': 'segment', minzoom: 10, filter: railFilter(), paint: { 'line-color': colorExpression('rail'), 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 17, 3], 'line-opacity': 0.96 } },
      { id: 'connectors', type: 'circle', source: 'transportation', 'source-layer': 'connector', minzoom: 15, layout: { visibility: 'none' }, paint: { 'circle-color': '#d9f09c', 'circle-radius': 2.2, 'circle-stroke-color': '#182b2d', 'circle-stroke-width': 1 } },
      { id: 'turn-highlight', type: 'line', source: 'turn-highlight', layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'role'], 'to', '#ff5a4f', '#e7ef1d'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 17, 9], 'line-opacity': 0.8 } },
      { id: 'road-arrows', type: 'symbol', source: 'transportation', 'source-layer': 'segment', filter: oneWayFilter(), minzoom: 15, layout: { visibility: 'none', 'symbol-placement': 'line', 'symbol-spacing': 80, 'icon-image': 'oneway-arrow', 'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.8, 18, 1.3], 'icon-rotate': ['case', oneWayRule('forward'), 180, 0], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-color': '#172729', 'icon-opacity': 0.85 } },
      { id: 'turn-restrictions', type: 'symbol', source: 'turn-restrictions', minzoom: 15, layout: { visibility: 'none', 'icon-image': 'no-turn', 'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.7, 18, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: {} },
      { id: 'road-labels', type: 'symbol', source: 'transportation', 'source-layer': 'segment', filter: roadFilter(), minzoom: 12, layout: { 'symbol-placement': 'line', 'text-field': englishNameExpression(), 'text-font': FONT, 'text-size': 10, 'text-padding': 7 }, paint: { 'text-color': '#dce7d7', 'text-halo-color': '#203233', 'text-halo-width': 1.6 } },
      { id: 'building-footprints', type: 'fill', source: 'buildings', 'source-layer': 'building', filter: buildingFilter(), paint: { 'fill-color': buildingColor(), 'fill-opacity': ['case', ['==', ['get', 'is_underground'], true], 0.3, 0.84], 'fill-outline-color': '#263535' } },
      { id: 'building-part-footprints', type: 'fill', source: 'buildings', 'source-layer': 'building_part', filter: lf['building-part-footprints'], layout: { visibility: 'none' }, paint: { 'fill-color': '#b9d7c9', 'fill-opacity': 0.42, 'fill-outline-color': '#d8efdf' } },
      { id: 'building-extrusions', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building', filter: lf['building-extrusions'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': buildingColor(), 'fill-extrusion-height': buildingHeight, 'fill-extrusion-base': buildingBase, 'fill-extrusion-opacity': 1 } },
      { id: 'building-part-extrusions', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building_part', filter: lf['building-part-extrusions'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': buildingColor(true), 'fill-extrusion-height': buildingHeight, 'fill-extrusion-base': buildingBase, 'fill-extrusion-opacity': partOpacity() } },
      { id: 'building-bases', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building', filter: lf['building-bases'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': buildingColor(), 'fill-extrusion-height': buildingBaseHeight(), 'fill-extrusion-base': buildingBase, 'fill-extrusion-opacity': 1 } },
      { id: 'building-roof-caps', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building', filter: lf['building-roof-caps'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': roofCapColor(), 'fill-extrusion-height': ['+', buildingHeight, ROOF_CAP_HEIGHT], 'fill-extrusion-base': buildingHeight, 'fill-extrusion-opacity': 1 } },
      { id: 'building-part-roof-caps', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building_part', filter: lf['building-part-roof-caps'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': roofCapColor(true), 'fill-extrusion-height': ['+', buildingHeight, ROOF_CAP_HEIGHT], 'fill-extrusion-base': buildingHeight, 'fill-extrusion-opacity': partOpacity() } },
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
      ...transitLayers(),
      { id: 'division-outlines', type: 'line', source: 'divisions', 'source-layer': 'division_area', filter: divisionLayerFilter(['!=', ['get', 'class'], 'maritime']), layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': divisionOutlineColor(), 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.8, 10, 1.4, 16, 2.2], 'line-opacity': 0.9 } },
      { id: 'division-labels', type: 'symbol', source: 'divisions', 'source-layer': 'division', filter: divisionLayerFilter(), layout: { 'text-field': englishNameExpression(), 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 3, 11, 12, 13], 'text-letter-spacing': 0.06 }, paint: { 'text-color': '#c4d5c9', 'text-halo-color': '#1b3030', 'text-halo-width': 1.7 } },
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
  paint('land-cover', { 'fill-color': landCoverColor(), 'fill-opacity': landCoverOpacity() });
  paint('division-focus', { 'line-color': p.accent });
  paint('division-outlines', { 'line-color': divisionOutlineColor() });
  paint('land-use', { 'fill-color': landUseColor(), 'fill-opacity': landUseOpacity() });
  paint('land-points', { 'circle-color': p.accent, 'circle-stroke-color': p.land });
  paint('land-lines', { 'line-color': p.accent });
  paint('land-detail-labels', { 'text-color': p.label, 'text-halo-color': p.halo });
  paint('land-use-points', { 'circle-color': landUseColor() });
  paint('land-use-lines', { 'line-color': landUseColor() });
  paint('division-areas', { 'fill-color': p.accent, 'fill-opacity': p.light ? .12 : .10 });
  paint('bathymetry', { 'fill-color': ['interpolate', ['linear'], ['to-number', ['get', 'depth'], 0], 0, p.water, 500, mixHex(p.water, p.background, .15), 2000, mixHex(p.water, p.background, .32), 6000, mixHex(p.water, p.background, .52)] });
  paint('water-fill', { 'fill-color': ['match', ['get', 'subtype'], 'ocean', p.water, 'river', waterColor, 'stream', waterColor, 'canal', waterColor, 'lake', p.water, 'reservoir', p.water, p.water] });
  paint('water-lines', { 'line-color': category('water', 'subtype') });
  paint('water-points', { 'circle-color': p.accent, 'circle-stroke-color': p.roadEdge });
  for (const id of ['water-body-labels', 'waterway-labels']) paint(id, { 'text-color': p.label, 'text-halo-color': p.halo });
  paint('division-boundaries', { 'line-color': p.outline, 'line-opacity': p.light ? .8 : .7 });
  paint('road-casing', { 'line-color': p.roadEdge });
  paint('roads', { 'line-color': roadColor() });
  paint('road-arrows', { 'icon-color': p.roadEdge });
  paint('ferries', { 'line-color': p.accent });
  paint('rail-casing', { 'line-color': p.railEdge });
  paint('rail', { 'line-color': category('rail') });
  paint('connectors', { 'circle-color': p.accent, 'circle-stroke-color': p.roadEdge });
  paint('road-labels', { 'text-color': p.label, 'text-halo-color': p.halo });
  paint('building-footprints', { 'fill-color': buildingColor(), 'fill-outline-color': p.outline });
  paint('building-part-footprints', { 'fill-color': mixHex(p.land, p.label, p.light ? .24 : .5), 'fill-outline-color': p.outline });
  paint('building-roof-caps', { 'fill-extrusion-color': roofCapColor() });
  paint('building-part-roof-caps', { 'fill-extrusion-color': roofCapColor(true) });
  for (const id of ['building-extrusions', 'building-bases', 'building-shaped-walls']) paint(id, { 'fill-extrusion-color': buildingColor() });
  for (const id of ['building-part-extrusions', 'building-part-shaped-walls']) paint(id, { 'fill-extrusion-color': buildingColor(true) });
  paint('facility-areas', { 'fill-color': category('facilities', 'subtype'), 'fill-outline-color': p.outline, 'fill-opacity': p.light ? .65 : .54 });
  paint('facility-lines', { 'line-color': category('facilities', 'subtype') });
  paint('facility-points', { 'circle-color': category('facilities', 'subtype'), 'circle-stroke-color': p.roadEdge, 'circle-stroke-width': 1.5 });
  paint('places', { 'circle-color': placeColor(), 'circle-stroke-color': p.roadEdge, 'circle-stroke-width': 1.8 });
  paint('addresses', { 'circle-color': featureColor('#edb5bd'), 'circle-opacity': 1, 'circle-stroke-color': p.roadEdge, 'circle-stroke-width': 1 });
  for (const id of ['division-labels', 'place-labels']) paint(id, { 'text-color': p.label, 'text-halo-color': p.halo });
  paint('transit-roads', { 'line-color': mixHex(p.land, p.label, p.light ? .2 : .14) });
  paint('transit-track', { 'line-color': mixHex(p.land, p.label, p.light ? .36 : .3) });
  paint('transit-lines-casing', { 'line-color': p.background });
  for (const id of ['transit-line-labels', 'transit-station-labels']) paint(id, { 'text-halo-color': p.halo });
  paint('transit-station-labels', { 'text-color': p.label });
  paint('transit-stops', { 'circle-stroke-color': p.background });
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

// Which sidebar card owns each map layer. 'background' and 'land' are the base map and always drawn.
const cardLayers = {
  buildings: ['building-footprints', 'building-part-footprints', 'building-extrusions', 'building-part-extrusions', 'building-shaped-walls', 'building-part-shaped-walls', 'building-shaped-pick', 'building-part-shaped-pick', 'building-bases', 'building-roof-caps', 'building-part-roof-caps'],
  landuse: ['land-use', 'land-use-points', 'land-use-lines'],
  regions: ['division-areas', 'division-focus', 'division-boundaries', 'division-outlines', 'division-labels'],
  transportation: ['road-casing', 'roads', 'turn-highlight', 'road-arrows', 'turn-restrictions', 'road-labels', 'ferries', 'rail-casing', 'rail', 'connectors'],
  facilities: ['facility-areas', 'facility-lines', 'facility-points'],
  places: ['places-fetch', 'places', 'place-labels'],
  context: ['land-cover', 'bathymetry', 'water-fill', 'water-lines', 'water-points', 'water-body-labels', 'waterway-labels', 'land-points', 'land-lines', 'land-detail-labels', 'addresses'],
  transit: ['transit-roads', 'transit-track', 'transit-fetch-segments', 'transit-fetch-stops', 'transit-lines-casing', 'transit-lines', 'transit-ferry-lines', 'transit-line-labels', 'transit-stops', 'transit-stations', 'transit-station-labels'],
};

// Whether each map layer should be drawn. A layer is hidden when its card is switched off, its option is off, or its
// filters select nothing. Hidden matters for speed: MapLibre downloads no tiles for a source whose layers are all
// hidden, and the prefetcher skips them too, so switched-off data is not loaded at all.
function layerVisibility() {
  const o = state.options, on = card => state.cards[card], some = set => set.size > 0;
  const buildings = on('buildings') && some(state.selected.buildings) && some(state.classSel.buildings);
  const roads = on('transportation') && some(state.selected.roads);
  const rail = on('transportation') && some(state.selected.rail);
  const facilities = on('facilities') && some(state.selected.facilities) && some(state.classSel.facilities);
  const water = on('context') && o.water && some(state.selected.water) && some(state.classSel.water);
  const landUse = on('landuse') && o.landUse && some(state.landUse) && some(state.classSel.landuse);
  const regions = on('regions') && some(state.divisionLevels);
  const places = on('places') && o.places;
  const landDetails = on('context') && o.landPoints;
  const flat = buildings && !state.threeD, solid = buildings && state.threeD;
  const visible = {
    'building-footprints': flat, 'building-part-footprints': flat && o.buildingParts,
    'building-extrusions': solid, 'building-part-extrusions': solid, 'building-shaped-walls': solid,
    'building-part-shaped-walls': solid, 'building-shaped-pick': solid, 'building-part-shaped-pick': solid,
    'building-bases': solid, 'building-roof-caps': solid && roofColorsShown(), 'building-part-roof-caps': solid && roofColorsShown(),
    'land-use': landUse, 'land-use-points': landUse, 'land-use-lines': landUse,
    'division-areas': regions && o.divisionAreas, 'division-outlines': regions && o.divisionOutlines,
    'division-boundaries': regions && o.divisionBoundaries, 'division-labels': regions && o.divisionLabels,
    'division-focus': on('regions') && Boolean(state.regionFocus),
    'road-casing': roads, roads, 'road-labels': roads && o.roadLabels,
    'road-arrows': roads && o.roadArrows, 'turn-restrictions': roads && o.turnRestrictions, 'turn-highlight': on('transportation'),
    'rail-casing': rail, rail, ferries: on('transportation') && o.ferries, connectors: on('transportation') && o.connectors,
    'facility-areas': facilities, 'facility-lines': facilities, 'facility-points': facilities,
    'places-fetch': places, places, 'place-labels': places && o.placeLabels,
    'land-cover': on('context') && o.landCover && some(state.landCover), bathymetry: on('context') && o.bathymetry,
    'water-fill': water, 'water-lines': water, 'water-points': water,
    'water-body-labels': water && o.waterLabels, 'waterway-labels': water && o.waterLabels,
    'land-points': landDetails, 'land-lines': landDetails, 'land-detail-labels': landDetails,
    addresses: on('context') && o.addresses,
  };
  const t = state.transit.on ? state.transit.options : null;
  const transit = {
    'transit-roads': Boolean(t?.roads), 'transit-track': Boolean(t?.track), 'transit-fetch-segments': Boolean(t), 'transit-fetch-stops': Boolean(t),
    'transit-lines-casing': Boolean(t), 'transit-lines': Boolean(t), 'transit-ferry-lines': Boolean(t?.ferries), 'transit-line-labels': Boolean(t?.lineLabels),
    'transit-stops': Boolean(t?.busStops), 'transit-stations': Boolean(t), 'transit-station-labels': Boolean(t?.stationLabels),
  };
  if (!t) return { ...visible, ...transit };
  // The transit view draws only transit over water and place names; every other layer waits, settings intact.
  const labels = visible['division-labels'];
  for (const id of Object.keys(visible)) visible[id] = false;
  return { ...visible, 'water-fill': t.water, 'water-lines': t.water, 'division-labels': labels, ...transit };
}
// Shaped roofs read extra full-detail building tiles, so they run only when they will be drawn.
const roofsWanted = () => state.threeD && state.options.roofDetails && layerVisibility()['building-extrusions'];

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
  map.setPaintProperty('building-part-roof-caps', 'fill-extrusion-opacity', partOpacity());
  map.setPaintProperty('building-footprints', 'fill-color', buildingColor());
  map.setPaintProperty('building-extrusions', 'fill-extrusion-color', buildingColor());
  map.setPaintProperty('building-part-extrusions', 'fill-extrusion-color', buildingColor(true));
  map.setPaintProperty('building-shaped-walls', 'fill-extrusion-color', buildingColor());
  map.setPaintProperty('building-bases', 'fill-extrusion-color', buildingColor());
  map.setPaintProperty('building-roof-caps', 'fill-extrusion-color', roofCapColor());
  map.setPaintProperty('building-part-roof-caps', 'fill-extrusion-color', roofCapColor(true));
  map.setPaintProperty('building-part-shaped-walls', 'fill-extrusion-color', buildingColor(true));
  for (const id of ['road-casing', 'roads', 'road-labels']) map.setFilter(id, roadFilter());
  map.setFilter('road-arrows', oneWayFilter());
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
  map.setFilter('land-cover', landCoverFilter());
  map.setPaintProperty('land-cover', 'fill-opacity', landCoverOpacity());
  map.setPaintProperty('roads', 'line-color', roadColor());
  map.setFilter('division-areas', divisionLayerFilter());
  map.setFilter('division-outlines', divisionLayerFilter(['!=', ['get', 'class'], 'maritime']));
  map.setFilter('division-boundaries', divisionLayerFilter());
  map.setFilter('division-labels', divisionLayerFilter());
  updateFocusSource();
  for (const [id, geometry] of [['land-use', 'Polygon'], ['land-use-points', 'Point'], ['land-use-lines', 'LineString']]) map.setFilter(id, landUseLayerFilter(geometry));
  map.setPaintProperty('land-use', 'fill-opacity', landUseOpacity());
  for (const [id, visible] of Object.entries(layerVisibility())) setVisibility([id], visible);
  applyTransitPaint();
  if (shapedRoofLayer) shapedRoofLayer.enabled = roofsWanted();
  // A prefetch started for the old layer set may be warming data that is now hidden; the next idle restarts it.
  cancelPrefetch();
  scheduleRoofUpdate();
  schedulePlaceUpdate();
  updateCounts();
}

// Switches cards on or off. Only visibility changes: every filter, option and tick inside a card is kept, so switching
// a card back on shows exactly what it showed before.
function setCards(keys, on) {
  for (const key of keys) state.cards[key] = on;
  syncCardSwitches();
  applyState();
  if (map && keys.includes('buildings')) scheduleRoofUpdate();
}
function syncCardSwitches() {
  document.querySelectorAll?.('[data-card-toggle]').forEach(input => {
    const on = state.cards[input.dataset.cardToggle];
    input.checked = on;
    input.closest('.layer-card')?.classList.toggle('layer-off', !on);
  });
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
        <div class="place-filter-row"><label for="place-status">Operating status</label><select id="place-status"><option value="">Any status</option>${placeStatuses.map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join('')}</select></div>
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

function classFilterMarkup(kind, heading, explainer) {
  const { noun, placeholder } = classKinds[kind];
  return `<div class="detail-block"><h3>${heading} <span data-detail-count="${kind}"></span></h3>
      <p class="control-explainer compact">${explainer}</p>
      <div class="class-details-actions"><button type="button" data-class-all="${kind}">All</button><button type="button" data-class-none="${kind}">None</button></div>
      <label class="option-row facility-view-toggle"><input type="checkbox" data-class-view-only="${kind}" ${state.classViewOnly[kind] ? 'checked' : ''}><span>Only types in this map view</span></label>
      <input class="class-search" data-class-search="${kind}" type="search" placeholder="${placeholder}" autocomplete="off" aria-label="Search ${noun}">
      <div class="item-grid" data-class-list="${kind}"></div></div>`;
}

function detailSectionsMarkup() {
  const refine = 'Refines the groups ticked in the left panel. The two filters are independent: Overture does not link a type to a group.';
  const buildings = `<section class="detail-section" data-detail="buildings" data-title="Buildings" hidden>
    <div class="detail-block"><h3>COLOUR</h3>
      <select id="building-color" aria-label="Building colour"><option value="function">By function</option><option value="facade_color">Recorded facade colour</option><option value="facade_material">Facade material</option><option value="height">Height</option><option value="roof_shape">Roof shape</option></select>
      <p class="control-explainer compact">Function swatches in the left panel are also filters. Recorded colours, materials, heights and roof shapes appear where the tile has them.</p></div>
    <div class="detail-block" id="building-legend-block" hidden><h3>LEGEND <span id="building-scope"></span></h3>
      <div id="building-legend" class="landuse-breakdown"></div>
      <p class="control-explainer compact" id="building-coverage"></p></div>
    <div class="detail-block"><h3>MINIMUM HEIGHT <output id="building-min-value">Any</output></h3>
      <input id="building-min-height" class="range-bare" type="range" min="0" max="${heightFilterSteps.length - 1}" step="1" value="0" aria-label="Minimum building height">
      <p class="control-explainer compact">Hides lower buildings so towers stand out. Height is the recorded height, or floors at ${FLOOR_HEIGHT} m each. Buildings with neither are hidden while this is on. Detailed building parts are judged by their own height.</p></div>
    ${classFilterMarkup('buildings', 'BUILDING TYPE', refine)}
  </section>`;
  const facilities = `<section class="detail-section" data-detail="facilities" data-title="Infrastructure" hidden>
    ${classFilterMarkup('facilities', 'INFRASTRUCTURE TYPE', refine + ' Nothing shows until a group is ticked.')}
  </section>`;
  const scope = '<div class="ground-scope" data-ground-scope></div>';
  const topoTabs = [['cover', 'Land cover'], ['water', 'Water']];
  const landuse = `<section class="detail-section" data-detail="landuse" data-title="Land use" hidden>
    ${scope}
    <div class="detail-block"><h3>WHAT THE GROUND IS USED FOR <span id="landuse-scope"></span></h3>
      <p class="control-explainer compact">Share of mapped land use in and around this view. Pick a row to show or hide it.</p>
      <div id="landuse-breakdown" class="landuse-breakdown"></div></div>
    <div class="detail-block"><h3>COLOUR STRENGTH</h3>
      <label class="range-row" for="landuse-opacity"><span>Land use <output id="landuse-opacity-value">${Math.round(state.landUseOpacity * 100)}%</output></span><input id="landuse-opacity" type="range" min="0.15" max="0.95" step="0.05" value="${state.landUseOpacity}"></label>
      <p class="control-explainer compact">Colours match the building function colours, so a school's ground and roof agree. A use is placed by its class, or by its subtype when Overture adds a class this app has not seen yet.</p></div>
    ${classFilterMarkup('landuse', 'LAND USE CLASS', 'Narrows the uses ticked in the left panel. Classes are the detailed Overture values behind each use.')}
  </section>`;
  const regions = `<section class="detail-section" data-detail="regions" data-title="Regions" hidden>
    <div class="detail-block"><h3>SHOW</h3>
      <div class="card-options top">${optionMarkup('divisionBoundaries', 'Boundaries', true)}${optionMarkup('divisionLabels', 'Names', true)}${optionMarkup('divisionAreas', 'Shade regions', true)}${optionMarkup('divisionOutlines', 'Region outlines (every region of the selected levels)', true)}</div></div>
    <div class="detail-block"><h3>REGIONS IN VIEW <span id="region-count"></span></h3>
      <p class="control-explainer compact">Pick a region to outline it and measure its land use and land cover in their own panels. Pick it again to measure the whole view.</p>
      <input class="class-search" id="region-search" type="search" placeholder="Find a region…" autocomplete="off" aria-label="Search regions in view">
      <div id="region-list" class="landuse-breakdown"></div></div>
  </section>`;
  const topography = `<section class="detail-section" data-detail="context" data-title="Topography" hidden>
    <div class="ground-tabs" role="tablist" aria-label="Topography">${topoTabs.map(([id, label]) => `<button type="button" role="tab" data-topo-tab="${id}" aria-selected="${state.topoTab === id}">${label}</button>`).join('')}</div>
    <div class="ground-pane" data-topo-pane="cover" ${state.topoTab === 'cover' ? '' : 'hidden'}>
      ${scope}
      <div class="detail-block"><h3>WHAT THE GROUND IS MADE OF <span id="landcover-scope"></span></h3>
        <p class="control-explainer compact">Share of mapped surface cover in and around this view, from satellite-derived data. Pick a row to show or hide it.</p>
        <div id="landcover-breakdown" class="landuse-breakdown"></div></div>
      <div class="detail-block"><h3>COLOUR STRENGTH</h3>
        <label class="range-row" for="landcover-opacity"><span>Land cover <output id="landcover-opacity-value">${Math.round(state.landCoverOpacity * 100)}%</output></span><input id="landcover-opacity" type="range" min="0.15" max="0.95" step="0.05" value="${state.landCoverOpacity}"></label>
        <p class="control-explainer compact">Cover is drawn under land use. Cover says what the surface is (forest, grass, bare ground); use says what people do there (a park, a school, a quarry). Turn one off to read the other on its own.</p></div>
    </div>
    <div class="ground-pane" data-topo-pane="water" ${state.topoTab === 'water' ? '' : 'hidden'}>
      ${classFilterMarkup('water', 'WATER CLASS', refine)}
    </div>
  </section>`;
  const transportation = `<section class="detail-section" data-detail="transportation" data-title="Transportation" hidden>
    <div class="detail-block"><h3>COLOUR ROADS BY</h3>
      <select id="road-color" aria-label="Road colour">${roadModes.map(([id, label]) => `<option value="${id}" ${state.roadColor === id ? 'selected' : ''}>${label}</option>`).join('')}</select>
      <p class="control-explainer compact">The class swatches in the left panel stay filters in every mode. Speed limit, surface and structure appear only where the map data records them.</p></div>
    <div class="detail-block"><h3>LEGEND <span id="road-scope"></span></h3>
      <div id="road-legend" class="landuse-breakdown"></div>
      <p class="control-explainer compact" id="road-coverage"></p></div>
  </section>`;
  return buildings + landuse + regions + transportation + topography + facilities + placeControlsMarkup() + transitPanelMarkup();
}

function transitPanelMarkup() {
  const option = (key, label) => `<label class="option-row full"><input type="checkbox" data-transit-option="${key}" ${state.transit.options[key] ? 'checked' : ''}><span>${label}</span></label>`;
  return `<section class="detail-section transit-panel" data-detail="transit" data-title="Transit view" hidden>
    <div class="detail-block"><p class="control-explainer compact">Only transit is drawn while this panel is open. Close it to bring your other layers back exactly as you left them.</p>
      <div class="transit-summary" id="transit-summary" aria-live="polite"></div></div>
    <div class="detail-block"><h3>SHOW</h3>
      <div class="card-options top">${option('busStops', 'Bus stops')}${option('ferries', 'Ferry routes')}${option('roads', 'Main roads')}${option('water', 'Water')}${option('track', 'Other track (yards, sidings, closed lines)')}${option('lineLabels', 'Line names')}${option('stationLabels', 'Station names')}</div></div>
    <div class="detail-block"><h3>LINES IN VIEW <span id="transit-line-count"></span></h3>
      <p class="control-explainer compact">Pick a line to isolate it and list its stations in order. Click a line on the map to pick it there.</p>
      <div id="transit-lines" class="transit-lines"></div></div>
    <div class="detail-block"><h3>BUS ROUTES IN VIEW <span id="transit-bus-count"></span></h3>
      <p class="control-explainer compact">The map data has bus stops but no bus route paths. Pick a route to highlight the stops that list it.</p>
      <div id="transit-bus"></div></div>
    <div class="detail-block"><p class="control-explainer compact">Built from the map data loaded around this view, so pan or zoom out to bring in more of a line. Lines are grouped by the name on their track: a train service that runs over several named tracks shows as several lines, and track with no name joins a line only when it connects to that line alone.</p></div>
  </section>`;
}

function buildControls() {
  const cardSwitch = (key, label) => `<label class="layer-switch" title="Show ${label} on the map"><input type="checkbox" data-card-toggle="${key}" ${state.cards[key] ? 'checked' : ''} aria-label="Show ${label} on the map"></label>`;
  const detailLink = (key, label) => `<button type="button" class="detail-link" data-open-detail="${key}" aria-controls="detail-sidebar"><span>${label}</span><span class="detail-link-count" data-detail-count="${key}"></span><span aria-hidden="true">→</span></button>`;
  const extras = {
    buildings: `<div class="card-options">${optionMarkup('buildingParts', 'Show detailed parts in 2D', true)}${optionMarkup('roofDetails', 'Show shaped roofs in 3D', true)}</div>${detailLink('buildings', 'Colour & building types')}`,
    facilities: detailLink('facilities', 'Filter by type (benches, ATMs…)'),
  };
  const layerItems = (key, items) => `<div class="item-grid">${items.map(([value, label, color]) => `<label class="layer-item"><span class="swatch" style="background:${featureColor(color)}"></span><input type="checkbox" data-group="${key}" value="${value}" ${state.selected[key].has(value) ? 'checked' : ''}><span>${label}</span></label>`).join('')}</div>`;
  const swatchItem = (attribute, id, label, color, checked) => `<label class="layer-item"><span class="swatch" data-swatch="${attribute}:${id}" style="background:${featureColor(color)}"></span><input type="checkbox" data-${attribute}="${id}" ${checked ? 'checked' : ''}><span>${label}</span></label>`;
  const groundSection = (title, caption, body) => `<div class="ground-block"><div class="ground-head"><strong>${title}</strong><span>${caption}</span></div>${body}</div>`;
  const landUseCard = `
    <section class="layer-card collapsed" data-card="landuse">
      <div class="layer-card-top">${cardSwitch('landuse', 'land use')}
      <button class="layer-card-head" type="button" data-collapse="landuse" aria-expanded="false">
        <span class="layer-card-title">Land use<span class="layer-card-sub" style="display:block">What the ground is used for</span></span>
        <span class="card-count" data-count="landuse"></span><span class="card-chevron">⌄</span>
      </button></div>
      <div class="layer-card-body">
        <div class="card-options solo">${optionMarkup('landUse', 'Colour the ground by land use', true)}</div>
        <div class="card-summary"><span>Select uses to display</span><span class="mini-actions"><button type="button" data-landuse-all>All</button><button type="button" data-landuse-none>None</button></span></div>
        <div class="item-grid">${landUseFamilies.map(family => swatchItem('landuse', family.id, family.label, family.color, state.landUse.has(family.id))).join('')}</div>
        <button type="button" class="detail-link" data-open-detail="landuse" aria-controls="detail-sidebar"><span>Breakdown & land use classes</span><span class="detail-link-count" data-detail-count="landuse"></span><span aria-hidden="true">→</span></button></div>
    </section>`;
  const regionsCard = `
    <section class="layer-card collapsed" data-card="regions">
      <div class="layer-card-top">${cardSwitch('regions', 'regions')}
      <button class="layer-card-head" type="button" data-collapse="regions" aria-expanded="false">
        <span class="layer-card-title">Regions<span class="layer-card-sub" style="display:block">Countries down to neighbourhoods</span></span>
        <span class="card-count" data-count="regions"></span><span class="card-chevron">⌄</span>
      </button></div>
      <div class="layer-card-body">
        <div class="card-summary"><span>Levels the map outlines, shades and names</span><span class="mini-actions"><button type="button" data-division-all>All</button><button type="button" data-division-none>None</button></span></div>
        <div class="item-grid" id="division-levels"></div>
        <button type="button" class="detail-link" data-open-detail="regions" aria-controls="detail-sidebar"><span>Display & regions in view</span><span class="detail-link-count" data-detail-count="regions"></span><span aria-hidden="true">→</span></button></div>
    </section>`;
  const html = Object.fromEntries(['buildings', 'facilities'].map(key => {
    const group = groups[key];
    return [key, `
    <section class="layer-card collapsed" data-card="${key}">
      <div class="layer-card-top">${cardSwitch(key, group.title.toLowerCase())}
      <button class="layer-card-head" type="button" data-collapse="${key}" aria-expanded="false">
        <span class="layer-card-title">${group.title}<span class="layer-card-sub" style="display:block">${group.subtitle}</span></span>
        <span class="card-count" data-count="${key}"></span><span class="card-chevron">⌄</span>
      </button></div>
      <div class="layer-card-body">
        <div class="card-summary"><span>Select classes to display</span><span class="mini-actions"><button type="button" data-all="${key}">All</button><button type="button" data-none="${key}">None</button></span></div>
        ${layerItems(key, group.items)}
        ${extras[key]}
      </div>
    </section>`];
  }));
  const railways = groups.rail.items.filter(([value]) => railwayClasses.includes(value));
  const transit = groups.rail.items.filter(([value]) => !railwayClasses.includes(value));
  const transportation = `<section class="layer-card collapsed" data-card="transportation">
    <div class="layer-card-top">${cardSwitch('transportation', 'transportation')}
    <button class="layer-card-head" type="button" data-collapse="transportation" aria-expanded="false">
      <span class="layer-card-title">Transportation<span class="layer-card-sub">Roads, railway, transit and ferry</span></span>
      <span class="card-count" data-count="transportation"></span><span class="card-chevron">⌄</span>
    </button></div>
    <div class="layer-card-body">
      <div class="transport-section"><div class="transport-heading"><strong>ROADWAYS</strong><span class="mini-actions"><button type="button" data-all="roads">All</button><button type="button" data-none="roads">None</button></span></div>${layerItems('roads', groups.roads.items)}</div>
      <div class="transport-section"><div class="transport-heading"><strong>RAILWAYS</strong><span class="mini-actions"><button type="button" data-subset-all="railway">All</button><button type="button" data-subset-none="railway">None</button></span></div>${layerItems('rail', railways)}</div>
      <div class="transport-section"><div class="transport-heading"><strong>TRANSIT LINES</strong><span class="mini-actions"><button type="button" data-subset-all="transit">All</button><button type="button" data-subset-none="transit">None</button></span></div>${layerItems('rail', transit)}</div>
      <div class="transport-section"><div class="transport-heading"><strong>OTHER NETWORKS</strong></div><div class="card-options">${optionMarkup('roadLabels', 'Road names', true)}${optionMarkup('ferries', 'Ferry routes', true)}${optionMarkup('roadArrows', 'One-way arrows (zoom 15+)', true)}${optionMarkup('turnRestrictions', 'Turn restrictions (zoom 15+)', true)}${optionMarkup('connectors', 'Road connectors (zoom 15+)', true)}</div></div>
      ${detailLink('transportation', 'Colour roads by speed, surface…')}
    </div>
  </section>`;
  const appearance = `<div class="appearance-tile-head"><span>MAP APPEARANCE</span><strong id="appearance-name">${mapThemes[state.mapTheme].name}</strong></div>
    <div class="appearance-row" role="radiogroup" aria-label="Map colour palette">
      ${Object.entries(mapThemes).map(([id, theme]) => `<label class="appearance-chip" title="${theme.name} · ${theme.note}"><input type="radio" name="map-theme" value="${id}" data-map-theme data-theme-name="${theme.name}" aria-label="${theme.name}" ${state.mapTheme === id ? 'checked' : ''}><span class="appearance-preview" style="--preview-bg:${theme.preview[0]};--preview-land:${theme.preview[1]};--preview-accent:${theme.preview[2]}"><i></i><b></b><em></em></span></label>`).join('')}
    </div>`;
  document.getElementById('appearance-tile').innerHTML = appearance;
  const transitEntry = `<section class="layer-card places-entry transit-entry" data-card="transit">
      <div class="layer-card-top"><span class="layer-switch transit-glyph" aria-hidden="true"><i></i><i></i><i></i></span>
      <button class="layer-card-head" type="button" data-open-transit aria-controls="detail-sidebar" aria-expanded="false">
        <span class="layer-card-title">Transit view<span class="layer-card-sub">Lines, stations and stops on their own</span></span>
        <span class="card-count" id="transit-entry-count">Off</span><span class="card-chevron" aria-hidden="true">→</span>
      </button></div>
    </section>`;
  const transitPaused = '<div class="transit-paused" role="status"><span>Transit view is on. Other layers are paused and keep their settings.</span><button type="button" data-transit-exit>Exit</button></div>';
  document.getElementById('layer-controls').innerHTML = `${transitPaused}${html.buildings}${landUseCard}${regionsCard}${transportation}${transitEntry}${html.facilities}
    <section class="layer-card places-entry" data-card="places">
      <div class="layer-card-top">${cardSwitch('places', 'places')}
      <button class="layer-card-head" type="button" data-open-places aria-controls="places-panel" aria-expanded="false">
        <span class="layer-card-title">Places discovery<span class="layer-card-sub">Find places and browse categories</span></span>
        <span class="card-count" id="place-category-count">${taxonomyCount.toLocaleString()}</span><span class="card-chevron" aria-hidden="true">→</span>
      </button></div>
    </section>
    <section class="layer-card collapsed" data-card="context">
      <div class="layer-card-top">${cardSwitch('context', 'topography')}
      <button class="layer-card-head" type="button" data-collapse="context" aria-expanded="false">
        <span class="layer-card-title">Topography<span class="layer-card-sub" style="display:block">Land cover, water, bathymetry, land details & addresses</span></span><span class="card-count" data-count="water"></span><span class="card-chevron">⌄</span>
      </button></div>
      <div class="layer-card-body">
        <div class="transport-section"><div class="transport-heading"><strong>LAND COVER</strong><span class="mini-actions"><button type="button" data-landcover-all>All</button><button type="button" data-landcover-none>None</button></span></div>
          <div class="card-options solo" style="margin-top:6px;padding-top:0;border-top:0">${optionMarkup('landCover', 'Colour the ground by land cover', true)}</div>
          <div class="item-grid">${landCoverItems.map(([id, label, color]) => swatchItem('landcover', id, label, color, state.landCover.has(id))).join('')}</div>
          <button type="button" class="detail-link" data-open-topo="cover" aria-controls="detail-sidebar"><span>Cover breakdown</span><span aria-hidden="true">→</span></button></div>
        <div class="transport-section"><div class="transport-heading"><strong>WATER</strong></div>
        <div class="card-summary"><span>Water classes to display</span><span class="mini-actions"><button type="button" data-all="water">All</button><button type="button" data-none="water">None</button></span></div>
        ${layerItems('water', groups.water.items)}
        <div class="card-options">${optionMarkup('water', 'Show water', true)}${optionMarkup('waterLabels', 'Waterway names', true)}${optionMarkup('waterIntermittent', 'Intermittent waterways', true)}</div>
        <button type="button" class="detail-link" data-open-topo="water" aria-controls="detail-sidebar"><span>Filter by water class</span><span class="detail-link-count" data-detail-count="water"></span><span aria-hidden="true">→</span></button></div>
        <div class="card-options">${optionMarkup('landPoints', 'Land details')}${optionMarkup('bathymetry', 'Bathymetry')}${optionMarkup('addresses', 'Addresses')}</div>
      </div>
    </section>`;
  document.getElementById('detail-body').innerHTML = detailSectionsMarkup();
  syncCardSwitches();
  renderGround();
  for (const kind of Object.keys(classKinds)) renderClassList(kind);
  updateCounts();
}

function updateDetailCounts() {
  const text = Object.fromEntries(Object.keys(classKinds).map(kind => [kind, classesAllSelected(kind) ? 'All types' : `${state.classSel[kind].size}/${classTotal(kind)}`]));
  text.regions = state.divisionLevels.size === divisionLevels.length ? 'All levels' : `${state.divisionLevels.size}/${divisionLevels.length}`;
  document.querySelectorAll('[data-detail-count]').forEach(node => { node.textContent = text[node.dataset.detailCount] ?? ''; });
}

function updateCounts() {
  updateDetailCounts();
  for (const key of Object.keys(groups)) {
    const count = document.querySelector(`[data-count="${key}"]`);
    if (count) count.textContent = `${state.selected[key].size}/${groups[key].items.length}`;
  }
  const setCount = (key, value) => { const node = document.querySelector(`[data-count="${key}"]`); if (node) node.textContent = value; };
  setCount('landuse', `${state.landUse.size}/${landUseFamilies.length}`);
  setCount('regions', `${state.divisionLevels.size}/${divisionLevels.length}`);
  const transportationCount = document.querySelector('[data-count="transportation"]');
  if (transportationCount) transportationCount.textContent = `${state.selected.roads.size + state.selected.rail.size}/${groups.roads.items.length + groups.rail.items.length}`;
}

function renderClassList(kind) {
  const host = document.querySelector(`[data-class-list="${kind}"]`);
  if (!host) return;
  const query = (document.querySelector(`[data-class-search="${kind}"]`)?.value || '').trim().toLowerCase().replaceAll(' ', '_');
  const observed = state.classObserved[kind];
  const inViewOnly = state.classViewOnly[kind] && observed.size > 0;
  const rows = [...classKinds[kind].values()].sort((a, b) => a.localeCompare(b)).concat(OTHER_CLASS)
    .filter(value => (!query || value.includes(query)) && (!inViewOnly || observed.get(value)));
  host.innerHTML = rows.length ? rows.map(value => {
    const count = observed.get(value);
    return `<label class="layer-item"><input type="checkbox" data-class-item="${kind}" value="${escapeHtml(value)}" ${state.classSel[kind].has(value) ? 'checked' : ''}><span>${escapeHtml(classLabel(value))}${count ? `<small>${count}</small>` : ''}</span></label>`;
  }).join('') : `<p class="directory-empty">${inViewOnly ? 'No matching types in this view. Zoom in, pan, or untick “Only types in this map view”.' : 'No types match.'}</p>`;
}

// Counts the classes the loaded tiles really contain, so the in-view filter and counts follow the data.
// Values the schema list does not know are counted under "other".
function observeClasses(kind) {
  if (!map || !styleLoaded) return;
  const { source, layer, values } = classKinds[kind];
  const known = new Set(values());
  const seen = new Map(), ids = new Set();
  for (const feature of map.querySourceFeatures(source, { sourceLayer: layer })) {
    const { id, class: raw } = feature.properties || {};
    if (id && ids.has(id)) continue;
    if (id) ids.add(id);
    const value = raw && known.has(raw) ? raw : OTHER_CLASS;
    seen.set(value, (seen.get(value) || 0) + 1);
  }
  const before = state.classObserved[kind];
  if (seen.size === before.size && [...seen].every(([value, count]) => before.get(value) === count)) return;
  state.classObserved[kind] = seen;
  renderClassList(kind);
}

// ---- Measuring what the loaded tiles contain ------------------------------------------------------
// Everything below reads the features MapLibre already holds, so it costs no extra requests. Tiles clip a shape at
// their edges, so the pieces of one shape add up to the whole; flat-earth areas and lengths are plenty accurate for a share.
function groundRingArea(ring, scale) {
  let sum = 0;
  for (let index = 0, last = ring.length - 1; index < ring.length; last = index++) sum += (ring[last][0] + ring[index][0]) * (ring[last][1] - ring[index][1]);
  return Math.abs(sum) / 2 * scale;
}
const polygonsOf = geometry => geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
function groundFeatureArea(geometry) {
  const polygons = polygonsOf(geometry);
  const first = polygons[0]?.[0]?.[0];
  if (!first) return 0;
  const scale = Math.cos(first[1] * Math.PI / 180);
  return polygons.reduce((total, rings) => total + rings.reduce((sum, ring, index) => sum + (index ? -1 : 1) * groundRingArea(ring, scale), 0), 0);
}
function ringCentroid(geometry) {
  const ring = polygonsOf(geometry)[0]?.[0];
  if (!ring?.length) return null;
  let x = 0, y = 0;
  for (const point of ring) { x += point[0]; y += point[1]; }
  return [x / ring.length, y / ring.length];
}
function insideRing(x, y, ring) {
  let inside = false;
  for (let index = 0, last = ring.length - 1; index < ring.length; last = index++) {
    const [xi, yi] = ring[index], [xj, yj] = ring[last];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function insidePolygons(point, polygons) {
  return polygons.some(([outer, ...holes]) => insideRing(point[0], point[1], outer) && !holes.some(hole => insideRing(point[0], point[1], hole)));
}
function polygonsBounds(polygons) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [outer] of polygons) for (const [x, y] of outer) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  return [minX, minY, maxX, maxY];
}
function lineLengthKm(geometry) {
  const lines = geometry?.type === 'LineString' ? [geometry.coordinates] : geometry?.type === 'MultiLineString' ? geometry.coordinates : [];
  let total = 0;
  for (const line of lines) for (let index = 1; index < line.length; index++) {
    const dx = (line[index][0] - line[index - 1][0]) * Math.cos(line[index][1] * Math.PI / 180) * 111.32;
    const dy = (line[index][1] - line[index - 1][1]) * 110.57;
    total += Math.hypot(dx, dy);
  }
  return total;
}
const shareLabel = percent => percent >= 10 ? `${Math.round(percent)}%` : percent >= 1 ? `${percent.toFixed(1)}%` : '<1%';

// Divisions in the loaded tiles, one entry per region with all its tile pieces.
let loadedRegions = new Map();
function collectRegions() {
  const regions = new Map();
  for (const feature of map.querySourceFeatures('divisions', { sourceLayer: 'division_area' })) {
    const properties = feature.properties || {};
    const polygons = polygonsOf(feature.geometry);
    if (!properties.division_id || !polygons.length) continue;
    let region = regions.get(properties.division_id);
    if (!region) { region = { id: properties.division_id, name: properties['@name'] || '', subtype: properties.subtype, land: properties.class !== 'maritime', polygons: [] }; regions.set(region.id, region); }
    region.polygons.push(...polygons);
  }
  return regions;
}

// Adds up land use or land cover by area, optionally only inside the focused region.
function measureGround(layer, keyOf) {
  const focus = state.regionFocus;
  const totals = new Map();
  let total = 0;
  for (const feature of map.querySourceFeatures('base', { sourceLayer: layer })) {
    const area = groundFeatureArea(feature.geometry);
    if (area <= 0) continue;
    if (focus) { const centre = ringCentroid(feature.geometry); if (!centre || !insidePolygons(centre, focus.polygons)) continue; }
    const key = keyOf(feature.properties || {});
    totals.set(key, (totals.get(key) || 0) + area);
    total += area;
  }
  return { shares: new Map([...totals].map(([key, area]) => [key, area / total])) };
}

function observeGround() {
  if (!map || !styleLoaded) return;
  loadedRegions = collectRegions();
  refreshRegionFocus();
  const use = state.options.landUse ? measureGround('land_use', landUseFamilyOf) : { shares: new Map() };
  const cover = state.options.landCover ? measureGround('land_cover', properties => properties.subtype || 'unknown') : { shares: new Map() };
  state.landUseShare = use.shares; state.landCoverShare = cover.shares;
  renderGround();
}

function shareRows(items, shares, selected, attribute, empty) {
  const rows = items.filter(item => shares.has(item.id)).sort((a, b) => shares.get(b.id) - shares.get(a.id));
  return rows.length ? rows.map(item => {
    const percent = shares.get(item.id) * 100;
    const color = featureColor(item.color);
    return `<button type="button" class="landuse-row${selected.has(item.id) ? '' : ' off'}" data-${attribute}="${escapeHtml(item.id)}" aria-pressed="${selected.has(item.id)}">
      <span class="swatch" style="background:${color}"></span><span class="landuse-name">${escapeHtml(item.label)}</span><span class="landuse-pct">${shareLabel(percent)}</span>
      <span class="landuse-bar"><i style="width:${Math.max(2, percent).toFixed(1)}%;background:${color}"></i></span></button>`;
  }).join('') : `<p class="directory-empty">${empty}</p>`;
}

function renderGround() {
  const focus = state.regionFocus;
  const level = focus && divisionLevels.find(item => item[0] === focus.subtype)?.[1];
  const scopeHtml = focus
    ? `<span class="scope-label">SCOPE</span><span class="scope-name"><strong>${escapeHtml(focus.name || 'Region')}</strong>${level ? ` <small>${escapeHtml(level)}</small>` : ''}</span><button type="button" data-region-clear aria-label="Measure the whole view again">Whole view ×</button>`
    : `<span class="scope-label">SCOPE</span><span class="scope-name">Whole view</span><span class="scope-hint">Pick a region to measure inside it</span>`;
  document.querySelectorAll('[data-ground-scope]').forEach(node => { node.innerHTML = scopeHtml; });
  const scopeText = focus ? 'in region' : 'by area';
  const empty = null;
  const coverItems = landCoverItems.map(([id, label, color]) => ({ id, label, color }));
  const useItems = landUseFamilies.map(family => ({ id: family.id, label: family.label, color: family.color }));
  const useHost = document.getElementById('landuse-breakdown'), coverHost = document.getElementById('landcover-breakdown');
  if (useHost) useHost.innerHTML = shareRows(useItems, state.landUseShare, state.landUse, 'landuse-row', empty || (state.options.landUse ? 'No land use mapped here yet. Zoom in or pan to a built-up area.' : 'Turn on “Colour the ground by land use” in the left panel.'));
  if (coverHost) coverHost.innerHTML = shareRows(coverItems, state.landCoverShare, state.landCover, 'landcover-row', empty || (state.options.landCover ? 'No land cover mapped here yet. Zoom in or pan.' : 'Turn on “Colour the ground by land cover” in the left panel.'));
  for (const id of ['landuse-scope', 'landcover-scope']) { const node = document.getElementById(id); if (node) node.textContent = scopeText; }
  // levels
  const counts = new Map();
  const bounds = map?.getBounds?.();
  const inView = region => !bounds || (([minX, minY, maxX, maxY]) => maxX >= bounds.getWest() && minX <= bounds.getEast() && maxY >= bounds.getSouth() && minY <= bounds.getNorth())(polygonsBounds(region.polygons));
  const visible = [...loadedRegions.values()].filter(region => region.land && inView(region));
  for (const region of visible) counts.set(region.subtype, (counts.get(region.subtype) || 0) + 1);
  const levelHost = document.getElementById('division-levels');
  if (levelHost) levelHost.innerHTML = divisionLevels.map(([id, label]) => `<label class="layer-item"><span class="swatch" style="background:${featureColor(divisionLevelColor(id))}"></span><input type="checkbox" data-division-level="${id}" ${state.divisionLevels.has(id) ? 'checked' : ''}><span>${escapeHtml(label)}${counts.get(id) ? `<small>${counts.get(id)}</small>` : ''}</span></label>`).join('');
  // region list
  const rank = new Map(divisionLevels.map((level, index) => [level[0], index]));
  const query = state.regionQuery.trim().toLowerCase();
  const listed = visible.filter(region => region.name && state.divisionLevels.has(region.subtype) && (!query || region.name.toLowerCase().includes(query)))
    .sort((a, b) => (rank.get(a.subtype) ?? 99) - (rank.get(b.subtype) ?? 99) || a.name.localeCompare(b.name));
  const countNode = document.getElementById('region-count');
  if (countNode) countNode.textContent = listed.length ? String(listed.length) : '';
  const listHost = document.getElementById('region-list');
  if (listHost) listHost.innerHTML = listed.length ? listed.slice(0, 60).map(region => {
    const on = state.regionFocus?.id === region.id;
    return `<button type="button" class="landuse-row region-row${on ? ' active' : ''}" data-region-focus="${escapeHtml(region.id)}" aria-pressed="${on}"><span class="landuse-name">${escapeHtml(region.name)}</span><span class="region-level">${escapeHtml(divisionLevels.find(item => item[0] === region.subtype)?.[1] || humanize(region.subtype))}</span></button>`;
  }).join('') + (listed.length > 60 ? `<p class="directory-empty">Showing 60 of ${listed.length}. Search to narrow the list.</p>` : '') : `<p class="directory-empty">${query ? 'No regions match.' : 'No named regions at these levels in view. Zoom in or tick more levels.'}</p>`;
  updateDetailCounts();
}

function setTopoTab(tab) {
  state.topoTab = tab;
  document.querySelectorAll('[data-topo-tab]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.topoTab === tab)));
  document.querySelectorAll('[data-topo-pane]').forEach(pane => { pane.hidden = pane.dataset.topoPane !== tab; });
  if (tab === 'water') observeClasses('water');
}

// The focused region keeps its own copy of the shape. Tiles drop small regions as you zoom out and pick them up again
// as you zoom in, so looking the region up in the loaded tiles each time made the scope flicker or go stale.
function updateFocusSource() {
  // Outline the region straight from the vector tiles. Drawing the clipped pieces from querySourceFeatures put the tile seams on the map as straight lines.
  if (!map?.getLayer?.('division-focus')) return;
  map.setFilter('division-focus', ['==', ['get', 'division_id'], state.regionFocus?.id || '']);
  setVisibility(['division-focus'], layerVisibility()['division-focus']);
}
// Keeps the best copy of the shape: a freshly loaded one replaces the saved one when it covers at least as much.
function refreshRegionFocus() {
  const focus = state.regionFocus;
  const loaded = focus && loadedRegions.get(focus.id);
  if (loaded && loaded.polygons.length >= focus.polygons.length) { focus.polygons = loaded.polygons; updateFocusSource(); }
}
// A scope only makes sense for the place you are looking at: drop it once the view has left the region.
function validateRegionFocus() {
  const focus = state.regionFocus;
  if (!focus || !map) return;
  const [minX, minY, maxX, maxY] = polygonsBounds(focus.polygons);
  const view = map.getBounds();
  if (maxX < view.getWest() || minX > view.getEast() || maxY < view.getSouth() || minY > view.getNorth()) clearRegionFocus();
}
function clearRegionFocus() {
  if (!state.regionFocus) return;
  state.regionFocus = null;
  updateFocusSource();
  renderGround();
  observeGround();
}

function focusRegion(id) {
  const region = loadedRegions.get(id);
  if (!region || state.regionFocus?.id === id) { state.regionFocus = null; }
  else {
    state.regionFocus = { id, name: region.name, subtype: region.subtype, polygons: region.polygons };
    const [minX, minY, maxX, maxY] = polygonsBounds(region.polygons);
    if (Number.isFinite(minX) && maxX - minX > 0 && region.polygons.length) map.fitBounds([[minX, minY], [maxX, maxY]], { padding: 60, maxZoom: 15, duration: 700 });
  }
  updateFocusSource();
  observeGround();
}

// ---- Road legend -------------------------------------------------------------------------------
function roadLegendRows() {
  if (state.roadColor === 'speed') return { key: properties => { const band = roadSpeedBand(properties); return band < 0 ? 'unknown' : String(band); }, rows: [...roadSpeedBands.map((band, index) => ({ id: String(index), label: roadSpeedLabel(band), color: band[1] })), { id: 'unknown', label: 'No limit recorded', color: NO_DATA_COLOR }], drivableOnly: true, noun: 'speed limit' };
  if (state.roadColor === 'surface') return { key: roadSurfaceId, rows: [...roadSurfaceFamilies, { id: 'unknown', label: 'Not recorded', color: NO_DATA_COLOR }], noun: 'surface' };
  if (state.roadColor === 'structure') return { key: roadStructureId, rows: roadStructures, noun: 'structure' };
  return { key: properties => groups.roads.items.some(item => item[0] === properties.class) ? properties.class : 'unknown', rows: groups.roads.items.map(([id, label, color]) => ({ id, label, color })), noun: 'class' };
}
function observeRoads() {
  if (!map || !styleLoaded) return;
  const { key, rows, drivableOnly } = roadLegendRows();
  const lengths = new Map();
  let total = 0, known = 0;
  for (const feature of map.querySourceFeatures('transportation', { sourceLayer: 'segment' })) {
    const properties = feature.properties || {};
    if (properties.subtype !== 'road' || !isSelectedCategory('roads', properties.class)) continue;
    if (drivableOnly && !drivableClasses.includes(properties.class)) continue;
    const length = lineLengthKm(feature.geometry);
    if (!length) continue;
    const id = key(properties);
    lengths.set(id, (lengths.get(id) || 0) + length);
    total += length;
    if (id !== 'unknown') known += length;
  }
  roadLegendState = { mode: state.roadColor, lengths, total, known };
  renderRoadLegend();
}
let roadLegendState = null;
function renderRoadLegend() {
  const host = document.getElementById('road-legend');
  if (!host) return;
  const legend = roadLegendRows();
  const { lengths, total, known } = roadLegendState && roadLegendState.mode === state.roadColor ? roadLegendState : { lengths: new Map(), total: 0, known: 0 };
  const rows = legend.rows;
  host.innerHTML = total ? rows.filter(row => lengths.has(row.id)).sort((a, b) => lengths.get(b.id) - lengths.get(a.id)).map(row => {
    const percent = lengths.get(row.id) / total * 100, color = featureColor(row.color);
    return `<div class="landuse-row static"><span class="swatch" style="background:${color}"></span><span class="landuse-name">${escapeHtml(row.label)}</span><span class="landuse-pct">${shareLabel(percent)}</span><span class="landuse-bar"><i style="width:${Math.max(2, percent).toFixed(1)}%;background:${color}"></i></span></div>`;
  }).join('') : '<p class="directory-empty">No roads of the ticked classes in view yet.</p>';
  const scope = document.getElementById('road-scope'); if (scope) scope.textContent = total ? 'by length' : '';
  const note = document.getElementById('road-coverage');
  if (note) note.textContent = !total ? 'Move the map to measure the roads in view.' : state.roadColor === 'class' ? '' : `${legend.noun[0].toUpperCase()}${legend.noun.slice(1)} is recorded for ${Math.round(known / total * 100)}% of ${legend.drivableOnly ? 'drivable ' : ''}roads in view. Grey roads have no record, so treat them as unknown rather than slow.`;
}

// ---- Building legend ---------------------------------------------------------------------------
let buildingLegendState = null;
function observeBuildings() {
  if (!map || !styleLoaded) return;
  const mode = state.buildingColor;
  if (mode !== 'height' && mode !== 'roof_shape') { buildingLegendState = null; renderBuildingLegend(); return; }
  const counts = new Map(), seen = new Set();
  let total = 0, known = 0;
  for (const feature of map.querySourceFeatures('buildings', { sourceLayer: 'building' })) {
    const properties = feature.properties || {};
    if (properties.is_underground === true || properties.is_underground === 'true') continue;
    if (properties.id) { if (seen.has(properties.id)) continue; seen.add(properties.id); }
    if (!heightSelected(properties)) continue;
    const id = mode === 'height' ? String(heightBandOf(properties)) : (properties.roof_shape || '-1');
    counts.set(id, (counts.get(id) || 0) + 1);
    total++;
    if (id !== '-1') known++;
  }
  buildingLegendState = { mode, counts, total, known };
  renderBuildingLegend();
}
function renderBuildingLegend() {
  const block = document.getElementById('building-legend-block');
  if (!block) return;
  const mode = state.buildingColor;
  block.hidden = mode !== 'height' && mode !== 'roof_shape';
  if (block.hidden) return;
  const live = buildingLegendState?.mode === mode ? buildingLegendState : null;
  const rows = mode === 'height'
    ? [...buildingHeightBands.map(([, color, label], index) => ({ id: String(index), label, color })), { id: '-1', label: 'No height or floors recorded', color: NO_DATA_COLOR }]
    : [...roofShapes.map(([id, color]) => ({ id, label: humanize(id), color })), { id: '-1', label: 'No roof shape recorded', color: NO_DATA_COLOR }];
  const host = document.getElementById('building-legend');
  const counts = live?.counts || new Map(), total = live?.total || 0;
  host.innerHTML = rows.filter(row => !live || counts.has(row.id)).map(row => {
    const percent = total ? (counts.get(row.id) || 0) / total * 100 : 0, color = featureColor(row.color);
    return `<div class="landuse-row static"><span class="swatch" style="background:${color}"></span><span class="landuse-name">${escapeHtml(row.label)}</span><span class="landuse-pct">${live ? shareLabel(percent) : ''}</span>${live ? `<span class="landuse-bar"><i style="width:${Math.max(2, percent).toFixed(1)}%;background:${color}"></i></span>` : ''}</div>`;
  }).join('');
  const scope = document.getElementById('building-scope'); if (scope) scope.textContent = total ? `${total.toLocaleString()} buildings` : '';
  const note = document.getElementById('building-coverage');
  if (note) note.textContent = !total ? 'Move the map to measure the buildings in view.' : mode === 'height'
    ? `Height or floors are recorded for ${Math.round(live.known / total * 100)}% of buildings in view. Grey buildings have neither, so they are unknown rather than low.`
    : `A roof shape is recorded for ${Math.round(live.known / total * 100)}% of buildings in view. Most recorded roofs are flat; grey means the map data does not say.`;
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
    if (rows.length < TAXONOMY_MIN_ROWS) throw new Error('Taxonomy file was incomplete or changed format');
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
    if (!active(request, signal)) return;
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
    message.textContent = 'No bundled city match. Waiting to search OpenStreetMap…';
    timer = setTimeout(() => { void runNominatim(query, request, signal); }, Math.max(0, idleAt - Date.now()));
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
  const transitEntry = controls.querySelector('[data-open-transit]');
  const isMobile = () => window.matchMedia('(max-width:760px)').matches;
  let activeDetail = '';
  const groundPanels = new Set(['landuse', 'regions', 'context']);
  // Phones only: both sidebars are nearly full width, so the Transit panel can slide away to show the map (taking the
  // layers sidebar with it) while the view stays on. The map then offers buttons to bring the panel back or exit.
  const setTucked = on => {
    const tuck = on && Boolean(activeDetail) && isMobile();
    shell.classList.toggle('detail-tucked', tuck);
    detail.inert = !activeDetail || tuck;
    if (tuck) {
      const layers = document.getElementById('sidebar');
      layers.classList.remove('open');
      layers.inert = true;
      document.getElementById('open-sidebar').setAttribute('aria-expanded', 'false');
      setTimeout(() => map?.resize(), 260);
    }
  };
  const setDetail = (key, { focus = true } = {}) => {
    activeDetail = key;
    shell.classList.remove('detail-tucked');
    setTransitView(key === 'transit');
    transitEntry.setAttribute('aria-expanded', String(key === 'transit'));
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
    if (classKinds[key]) observeClasses(key);
    if (groundPanels.has(key)) observeGround();
    if (key === 'context' && state.topoTab === 'water') observeClasses('water');
    if (key === 'transportation') observeRoads();
    if (key === 'buildings') observeBuildings();
    if (key && focus) document.getElementById('close-detail').focus();
    setTimeout(() => map?.resize(), 260);
  };
  const closeDetailPanel = () => {
    const was = activeDetail;
    setDetail('');
    if (was) (was === 'places' ? placesEntry : was === 'transit' ? transitEntry : controls.querySelector(`[data-open-detail="${was}"]`))?.focus();
  };
  setDetail('', { focus: false });
  document.getElementById('close-detail').addEventListener('click', closeDetailPanel);
  document.getElementById('tuck-detail').addEventListener('click', () => setTucked(true));
  window.addEventListener('resize', () => { if (!isMobile() && shell.classList.contains('detail-tucked')) setTucked(false); });
  detail.addEventListener('keydown', event => { if (event.key === 'Escape') closeDetailPanel(); });
  document.addEventListener('ctos:idle', () => { scheduleTransitUpdate(); validateRegionFocus(); if (classKinds[activeDetail]) observeClasses(activeDetail); if (activeDetail === 'context' && state.topoTab === 'water') observeClasses('water'); if (groundPanels.has(activeDetail)) observeGround(); if (activeDetail === 'transportation') observeRoads(); if (activeDetail === 'buildings') observeBuildings(); });
  controls.addEventListener('change', event => {
    const input = event.target;
    if (input.dataset.cardToggle !== undefined) { setCards([input.dataset.cardToggle], input.checked); return; }
    if (input.dataset.transitOption !== undefined) {
      state.transit.options[input.dataset.transitOption] = input.checked;
      if (input.dataset.transitOption === 'busStops' && !input.checked) state.transit.busRoute = '';
      transitSignature = '';
      applyState(); renderTransitPanel(); scheduleTransitUpdate(0);
      return;
    }
    if (input.dataset.mapTheme !== undefined) {
      state.mapTheme = input.value;
      document.getElementById('appearance-name').textContent = input.dataset.themeName;
      try { localStorage.setItem(MAP_THEME_KEY, state.mapTheme); } catch { /* private browsing */ }
      applyMapTheme();
      controls.querySelectorAll('[data-swatch]').forEach(swatch => {
        const [kind, id] = swatch.dataset.swatch.split(':');
        const entry = kind === 'landuse' ? landUseFamilyById[id] : { color: landCoverItems.find(item => item[0] === id)?.[2] };
        if (entry.color) swatch.style.background = featureColor(entry.color);
      });
      renderGround(); renderRoadLegend(); renderBuildingLegend();
      controls.querySelectorAll('.layer-item .swatch:not([data-swatch])').forEach(swatch => {
        const color = swatch.closest('.layer-item').querySelector('input[data-group]');
        if (!color) return; // region level swatches have no group; renderGround recolours them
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
    if (input.dataset.classSearch !== undefined) return;
    if (input.dataset.landuse !== undefined) {
      input.checked ? state.landUse.add(input.dataset.landuse) : state.landUse.delete(input.dataset.landuse);
      applyState(); renderGround(); return;
    }
    if (input.dataset.landcover !== undefined) {
      input.checked ? state.landCover.add(input.dataset.landcover) : state.landCover.delete(input.dataset.landcover);
      applyState(); renderGround(); return;
    }
    if (input.dataset.divisionLevel !== undefined) {
      input.checked ? state.divisionLevels.add(input.dataset.divisionLevel) : state.divisionLevels.delete(input.dataset.divisionLevel);
      applyState(); renderGround(); return;
    }
    if (['landuse-opacity', 'landcover-opacity', 'building-min-height', 'region-search'].includes(input.id)) return;
    if (input.id === 'road-color') { state.roadColor = input.value; applyState(); observeRoads(); return; }
    if (input.dataset.classViewOnly !== undefined) { state.classViewOnly[input.dataset.classViewOnly] = input.checked; renderClassList(input.dataset.classViewOnly); return; }
    if (input.dataset.classItem !== undefined) {
      input.checked ? state.classSel[input.dataset.classItem].add(input.value) : state.classSel[input.dataset.classItem].delete(input.value);
      applyState(); return;
    }
    if (input.id === 'place-status') { state.placeStatus = input.value; input.value ? showPlacesForFilter() : schedulePlaceUpdate(); return; }
    if (input.id === 'building-color') {
      state.buildingColor = input.value;
      applyState();
      observeBuildings();
      return;
    }
    if (input.dataset.group) {
      const set = state.selected[input.dataset.group];
      input.checked ? set.add(input.value) : set.delete(input.value);
    } else if (input.dataset.option) {
      state.options[input.dataset.option] = input.checked;
      // An option can appear in both sidebars; keep every copy in step.
      controls.querySelectorAll(`input[data-option="${input.dataset.option}"]`).forEach(other => { other.checked = input.checked; });
    }
    applyState();
    if (['landUse', 'landCover'].includes(input.dataset.option)) observeGround();
  });
  controls.addEventListener('click', event => {
    const master = event.target.closest('[data-cards-on],[data-cards-off]');
    if (master) { setCards(Object.keys(state.cards).filter(key => key !== 'transit'), master.dataset.cardsOn !== undefined); return; }
    if (event.target.closest('[data-open-places]')) { activeDetail === 'places' ? closeDetailPanel() : setDetail('places'); return; }
    if (event.target.closest('[data-transit-show]') || event.target.closest('[data-open-transit]') && shell.classList.contains('detail-tucked')) { setTucked(false); document.getElementById('close-detail').focus(); return; }
    if (event.target.closest('[data-open-transit]')) { activeDetail === 'transit' ? closeDetailPanel() : setDetail('transit'); return; }
    if (event.target.closest('[data-transit-exit]')) { closeDetailPanel(); return; }
    const transitLine = event.target.closest('[data-transit-line]');
    if (transitLine) { selectTransitLine(transitLine.dataset.transitLine); return; }
    if (event.target.closest('[data-transit-clear]')) { selectTransitLine('', false); return; }
    const transitStation = event.target.closest('[data-transit-station]');
    if (transitStation) { openTransitStation(transitStation.dataset.transitStation); return; }
    const busRoute = event.target.closest('[data-transit-bus]');
    if (busRoute) { selectTransitBusRoute(busRoute.dataset.transitBus); return; }
    const openDetail = event.target.closest('[data-open-detail]');
    if (openDetail) { setDetail(openDetail.dataset.openDetail); return; }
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
    const result = event.target.closest('[data-place-result]');
    if (result) {
      const place = visiblePlaces[Number(result.dataset.placeResult)];
      if (place) { map.flyTo({ center: place.coordinates, zoom: Math.max(map.getZoom(), 16), essential: true }); showInspector(place.feature); }
      return;
    }
    if (event.target.closest('[data-place-zoom]')) { map.easeTo({ zoom: 14.5, duration: 600 }); return; }
    const topoTab = event.target.closest('[data-topo-tab]');
    if (topoTab) { setTopoTab(topoTab.dataset.topoTab); return; }
    const openTopo = event.target.closest('[data-open-topo]');
    if (openTopo) { setTopoTab(openTopo.dataset.openTopo); setDetail('context'); return; }
    // The three ground families share one pattern: a Set in state, checkboxes in the left card, rows in the sidebar.
    for (const [name, set, all] of [['landuse', 'landUse', landUseFamilies.map(family => family.id)], ['landcover', 'landCover', landCoverItems.map(item => item[0])], ['division', 'divisionLevels', divisionLevels.map(level => level[0])]]) {
      const bulk = event.target.closest(`[data-${name}-all],[data-${name}-none]`);
      if (bulk) {
        state[set] = bulk.matches(`[data-${name}-all]`) ? new Set(all) : new Set();
        controls.querySelectorAll(`input[data-${name === 'division' ? 'division-level' : name}]`).forEach(input => { input.checked = state[set].has(input.dataset[name === 'division' ? 'divisionLevel' : name]); });
        applyState(); renderGround(); return;
      }
      const row = name === 'division' ? null : event.target.closest(`[data-${name}-row]`);
      if (row) {
        const id = row.dataset[`${name}Row`];
        state[set].has(id) ? state[set].delete(id) : state[set].add(id);
        const input = controls.querySelector(`input[data-${name}="${id}"]`);
        if (input) input.checked = state[set].has(id);
        applyState(); renderGround(); return;
      }
    }
    const regionRow = event.target.closest('[data-region-focus]');
    if (regionRow) { focusRegion(regionRow.dataset.regionFocus); return; }
    if (event.target.closest('[data-region-clear]')) { clearRegionFocus(); return; }
    const classAction = event.target.closest('[data-class-all],[data-class-none]');
    if (classAction) {
      const kind = classAction.dataset.classAll ?? classAction.dataset.classNone;
      state.classSel[kind] = classAction.dataset.classAll !== undefined ? allClassSelection(kind) : new Set();
      controls.querySelectorAll(`input[data-class-item="${kind}"]`).forEach(input => { input.checked = state.classSel[kind].has(input.value); });
      applyState();
      return;
    }
    const collapse = event.target.closest('[data-collapse]');
    if (collapse) {
      const card = collapse.closest('.layer-card');
      const collapsed = card.classList.toggle('collapsed');
      collapse.setAttribute('aria-expanded', String(!collapsed));
      if (!collapsed) controls.querySelectorAll('.layer-card:not(.places-entry):not(.transit-entry)').forEach(other => {
        if (other === card) return;
        other.classList.add('collapsed');
        other.querySelector('[data-collapse]').setAttribute('aria-expanded', 'false');
      });
      const key = card.dataset.card;
      if (!collapsed && !isMobile() && detail.querySelector(`[data-detail="${key}"]`)) setDetail(key, { focus: false });
      else if (activeDetail && !['places', 'transit'].includes(activeDetail)) setDetail('', { focus: false });
      return;
    }
    const action = event.target.closest('[data-all],[data-none]');
    const subsetAction = event.target.closest('[data-subset-all],[data-subset-none]');
    if (subsetAction) {
      const subset = subsetAction.dataset.subsetAll || subsetAction.dataset.subsetNone;
      const values = groups.rail.items.map(item => item[0]).filter(value => railwayClasses.includes(value) === (subset === 'railway'));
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
  document.getElementById('landcover-opacity').addEventListener('input', event => {
    state.landCoverOpacity = Number(event.target.value);
    document.getElementById('landcover-opacity-value').textContent = `${Math.round(state.landCoverOpacity * 100)}%`;
    if (styleLoaded) map.setPaintProperty('land-cover', 'fill-opacity', landCoverOpacity());
  });
  document.getElementById('region-search').addEventListener('input', event => { state.regionQuery = event.target.value; renderGround(); });
  document.getElementById('building-min-height').addEventListener('input', event => {
    state.buildingMinHeight = heightFilterSteps[Number(event.target.value)] || 0;
    document.getElementById('building-min-value').textContent = state.buildingMinHeight ? `${state.buildingMinHeight} m +` : 'Any';
    applyState(); observeBuildings();
  });
  document.getElementById('landuse-opacity').addEventListener('input', event => {
    state.landUseOpacity = Number(event.target.value);
    document.getElementById('landuse-opacity-value').textContent = `${Math.round(state.landUseOpacity * 100)}%`;
    if (styleLoaded) map.setPaintProperty('land-use', 'fill-opacity', landUseOpacity());
  });
  document.querySelectorAll('[data-class-search]').forEach(input => input.addEventListener('input', () => renderClassList(input.dataset.classSearch)));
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
  document.getElementById('close-inspector').addEventListener('click', () => { document.getElementById('inspector').classList.add('hidden'); setTurnHighlight(); });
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
  if (value === null || value === undefined || value === '') return null;
  const row = inspectorElement('div', 'feature-fact');
  row.append(inspectorElement('span', 'feature-fact-label', label));
  row.append(inspectorElement('strong', 'feature-fact-value', value));
  target.append(row);
  return row;
}

// An OpenStreetMap record id in Overture sources looks like w95579501@25: element letter, number, @version.
function osmRecordUrl(recordId) {
  const match = /^([nwr])(\d+)(?:@\d+)?$/.exec(String(recordId || ''));
  return match ? `https://www.openstreetmap.org/${{ n: 'node', w: 'way', r: 'relation' }[match[1]]}/${match[2]}` : '';
}

function inspectorSources(properties, content) {
  const section = inspectorSection(content, 'Sources');
  const sources = placeList(properties.sources).filter(source => source && typeof source === 'object');
  if (!sources.length) section.append(inspectorElement('p', 'place-detail-empty', 'No source details are available in this tile.'));
  sources.forEach(source => {
    const card = inspectorElement('div', 'place-source-card');
    const provider = source.dataset || source.provider || source.resource || 'Unspecified source';
    card.append(inspectorElement('strong', 'place-source-name', provider === 'OpenStreetMap' ? provider : humanize(provider)));
    const meta = [source.property ? `Field: ${humanize(source.property.replace(/^\//, ''))}` : '',
      Array.isArray(source.between) ? `Covers ${inspectorRangeText(source.between)}` : '',
      source.update_time ? `Edited ${String(source.update_time).slice(0, 10)}` : '',
      source.license ? `License: ${source.license}` : ''].filter(Boolean);
    if (meta.length) card.append(inspectorElement('span', 'place-source-meta', meta.join(' · ')));
    const url = /osm|openstreetmap/i.test(`${source.provider} ${source.dataset}`) ? osmRecordUrl(source.record_id) : '';
    if (url) inspectorLink(card, 'feature-source-link', url, 'Open this record on OpenStreetMap ↗');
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

const inspectorTrue = value => value === true || value === 'true';

function inspectorLink(target, className, href, text) {
  const link = inspectorElement('a', className, text);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  target.append(link);
  return link;
}

function inspectorButton(target, title, detail, onClick) {
  const button = inspectorElement('button', 'feature-related-link');
  button.type = 'button';
  button.append(inspectorElement('strong', '', title));
  if (detail) button.append(inspectorElement('span', '', detail));
  button.addEventListener('click', onClick);
  target.append(button);
  return button;
}

function inspectorChips(target, values) {
  const chips = inspectorElement('div', 'place-chip-list');
  values.forEach(value => chips.append(inspectorElement('span', 'place-chip', value)));
  target.append(chips);
}

const inspectorPercent = value => `${Math.round(Math.max(0, Math.min(1, Number(value) || 0)) * 100)}%`;
function inspectorRangeText(between) { return `${inspectorPercent(between[0])}–${inspectorPercent(between[1])} of its length`; }
// A rule with no `between`, or one that spans [0, 1], covers the whole feature.
function ruleCoversAll(rule) {
  const between = rule?.between;
  return !Array.isArray(between) || (Number(between[0]) <= 0.001 && Number(between[1]) >= 0.999);
}

// Overture flag rules look like [{ values: ['is_tunnel'], between: [0.4, 1] }]. Returns flag -> the rules that set it.
function inspectorFlags(...values) {
  const flags = new Map();
  for (const rule of values.flatMap(placeList)) {
    const list = typeof rule === 'string' ? [rule] : Array.isArray(rule?.values) ? rule.values : [];
    for (const flag of list) {
      if (typeof flag !== 'string') continue;
      if (!flags.has(flag)) flags.set(flag, []);
      flags.get(flag).push(rule);
    }
  }
  return flags;
}
const flagExtent = rules => rules.some(ruleCoversAll) ? 'Whole segment' : rules.map(rule => inspectorRangeText(rule.between)).join(', ');

// Parsed once per feature: the transit view reads the tags of thousands of stops on every update. Callers only read.
const parsedTags = new WeakMap();
function inspectorTags(properties) {
  if (properties && typeof properties === 'object' && parsedTags.has(properties)) return parsedTags.get(properties);
  const raw = parseProperty(properties?.source_tags);
  const tags = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  if (properties && typeof properties === 'object') parsedTags.set(properties, tags);
  return tags;
}

// OpenStreetMap marks something being built with `construction=<what it will be>`, `construction:<key>=<value>`, or
// the value `construction` on its main key (highway=construction). `tower:construction` and other `<key>:construction`
// tags say how a thing is built, not that it is unfinished, so they do not count.
const CONSTRUCTION_KEYS = ['highway', 'railway', 'building', 'landuse', 'amenity', 'leisure', 'power', 'man_made', 'waterway', 'aeroway', 'public_transport', 'bridge', 'tunnel', 'station'];

// The status that goes at the very top of the inspector: under construction first, then abandoned or closed.
function featureStatus(type, properties, extra = {}) {
  const noun = type === 'segment' ? (properties.subtype === 'rail' ? 'line' : properties.subtype === 'water' ? 'route' : 'road') : type === 'building' || type === 'building_part' ? 'building' : 'feature';
  const flags = type === 'segment' ? inspectorFlags(properties.road_flags, properties.rail_flags) : new Map();
  const tags = inspectorTags(properties);
  const opening = tags.opening_date ? ` Expected to open: ${tags.opening_date}.` : '';
  const building = flags.get('is_under_construction');
  if (building) {
    return { kind: 'construction', title: 'Under construction', detail: building.some(ruleCoversAll)
      ? `This ${noun} is still being built and is not open yet.${opening}`
      : `Part of this ${noun} is still being built: ${flagExtent(building)}.${opening}` };
  }
  if (type === 'land_use' && (properties.subtype === 'construction' || properties.class === 'construction')) {
    return { kind: 'construction', title: 'Construction site', detail: `This land is mapped as an active building or engineering site.${opening}` };
  }
  let planned = tags.construction && tags.construction !== 'no' ? tags.construction : '';
  for (const key of CONSTRUCTION_KEYS) {
    if (!planned && tags[key] === 'construction') planned = tags[`construction:${key}`] || 'yes';
    if (!planned && tags[`construction:${key}`] && tags[`construction:${key}`] !== 'no') planned = tags[`construction:${key}`];
  }
  if (planned) {
    return { kind: 'construction', title: 'Under construction', detail: `${planned === 'yes' ? `This ${noun} is still being built.` : `Being built as: ${humanize(planned)}.`}${opening}` };
  }
  if (extra.site) {
    return { kind: 'construction', title: 'Under construction', detail: `This building stands on a site mapped as under construction${extra.site.name ? ` (${extra.site.name})` : ''}. It may not be finished or open.` };
  }
  const abandoned = flags.get('is_abandoned');
  if (abandoned) return { kind: 'abandoned', title: 'Abandoned', detail: abandoned.some(ruleCoversAll) ? `This ${noun} is no longer in use.` : `Part of this ${noun} is no longer in use: ${flagExtent(abandoned)}.` };
  if (['abandoned', 'disused'].some(value => tags.railway === value || tags.highway === value)) return { kind: 'abandoned', title: humanize(tags.railway || tags.highway), detail: `This ${noun} is no longer in use.` };
  if (type === 'place' && properties.operating_status === 'permanently_closed') return { kind: 'abandoned', title: 'Permanently closed', detail: 'This place is listed as closed for good.' };
  if (type === 'place' && properties.operating_status === 'temporarily_closed') return { kind: 'abandoned', title: 'Temporarily closed', detail: 'This place is listed as closed for now.' };
  return null;
}

function inspectorStatusBanner(content, status) {
  const banner = inspectorElement('div', `feature-status-banner is-${status.kind}`);
  banner.setAttribute('role', 'status');
  banner.append(inspectorElement('strong', 'feature-status-title', status.title));
  if (status.detail) banner.append(inspectorElement('span', 'feature-status-detail', status.detail));
  content.append(banner);
}

// ---- Reading neighbours from the loaded tiles -------------------------------------------------------------------
// MapLibre's querySourceFeatures results do not say which source layer they came from, so each is tagged here:
// showInspector needs the layer to know what a feature opened from a link in the panel is.
function inspectorLoaded(source, sourceLayer) {
  if (!map?.querySourceFeatures) return [];
  let features;
  try { features = map.querySourceFeatures(source, { sourceLayer }) || []; } catch { return []; }
  for (const feature of features) if (feature && typeof feature === 'object' && !feature.__inspectorLayer) feature.__inspectorLayer = sourceLayer;
  return features;
}

const inspectorFeatureId = feature => feature?.properties?.id ?? feature?.id;
function inspectorUnique(features) {
  const seen = new Set();
  return features.filter(feature => {
    const id = inspectorFeatureId(feature);
    if (id === undefined || id === null || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

// Every coordinate path of a geometry: a point is a one-point path, a polygon contributes its rings.
function geometryPaths(geometry) {
  const c = geometry?.coordinates;
  if (!Array.isArray(c)) return [];
  switch (geometry.type) {
    case 'Point': return [[c]];
    case 'MultiPoint': return c.map(point => [point]);
    case 'LineString': return [c];
    case 'MultiLineString': case 'Polygon': return c;
    case 'MultiPolygon': return c.flat();
    default: return [];
  }
}

function geometryAnchor(geometry) {
  const path = geometryPaths(geometry)[0];
  if (!path?.length) return null;
  const points = path.length > 1 && path[0][0] === path.at(-1)[0] && path[0][1] === path.at(-1)[1] ? path.slice(0, -1) : path;
  return [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];
}

function metersToPath(point, path) {
  const k = Math.cos(point[1] * Math.PI / 180) * 111320;
  const project = c => [(c[0] - point[0]) * k, (c[1] - point[1]) * 110540];
  if (path.length === 1) return Math.hypot(...project(path[0]));
  let best = Infinity;
  for (let i = 0; i + 1 < path.length; i++) best = Math.min(best, segmentDistance([0, 0], project(path[i]), project(path[i + 1])));
  return best;
}

function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < (xj - xi) * (point[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointInPolygonGeometry(point, geometry) {
  const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  return polygons.some(polygon => polygon?.[0] && pointInRing(point, polygon[0]) && !polygon.slice(1).some(hole => pointInRing(point, hole)));
}

// ---- Transportation ---------------------------------------------------------------------------------------------
// Plain-language notes for each rail and road class. The vocabulary test checks every published class has one.
const railClassNotes = {
  subway: 'Subway or metro: rapid-transit trains on their own tracks, kept apart from street traffic, mostly in tunnels or on viaducts.',
  light_rail: 'Light rail: lighter, frequent trains that may run partly on streets.',
  tram: 'Tram or streetcar: rail cars running on tracks laid in the street, sharing space with traffic.',
  monorail: 'Monorail: trains running on a single raised beam.',
  funicular: 'Funicular: cable-hauled cars climbing a steep slope.',
  standard_gauge: 'Mainline railway on standard-gauge track (1,435 mm): intercity, commuter or freight trains.',
  narrow_gauge: 'Railway on narrow-gauge track, narrower than the 1,435 mm standard: often mountain, industrial or heritage lines.',
  unknown: 'Railway track; the source does not say what kind.',
};
const roadClassNotes = {
  motorway: 'Motorway or freeway: a controlled-access highway with no junctions at street level.',
  trunk: 'Trunk road: a major route between cities, often divided.',
  primary: 'Primary road: a main route linking towns or large districts.',
  secondary: 'Secondary road: links smaller towns or districts.',
  tertiary: 'Tertiary road: links neighbourhoods and villages.',
  residential: 'Residential street: gives access to homes.',
  living_street: 'Living street: pedestrians have priority and traffic moves at walking pace.',
  unclassified: 'Minor public road.',
  service: 'Service road: access to a site, car park, alley or driveway.',
  pedestrian: 'Pedestrian street: closed to most motor traffic.',
  footway: 'Footway: a path meant for people on foot.',
  steps: 'Steps or a stairway.',
  path: 'Path: a general or shared-use path.',
  track: 'Track: a farm or forest road, often unpaved.',
  cycleway: 'Cycleway: a path or lane for bicycles.',
  bridleway: 'Bridleway: a path for horse riders.',
  unknown: 'Road; the source does not say what kind.',
};
const segmentFlagLabels = { is_tunnel: 'Tunnel', is_bridge: 'Bridge or viaduct', is_covered: 'Covered', is_indoor: 'Indoors', is_link: 'Ramp or link', is_passenger: 'Passenger service', is_freight: 'Freight service', is_disused: 'Disused' };
// Shown in the status banner instead.
const segmentStatusFlags = ['is_under_construction', 'is_abandoned'];

function levelText(value) {
  const level = Number(value);
  if (!Number.isFinite(level) || level === 0) return 'Street level';
  return level < 0 ? `Below ground · layer ${level}` : `Raised · layer ${level}`;
}

function segmentLabel(properties = {}) {
  const named = englishName(properties) || placeList(properties.routes).find(route => route?.name)?.name;
  if (named) return named;
  if (properties.subtype === 'rail') return `unnamed ${humanize(properties.class || 'rail').toLowerCase()} track`;
  return humanize(properties.subclass || properties.class || properties.subtype || 'segment');
}

function connectorSegments(segments) {
  const byConnector = new Map();
  for (const segment of segments) {
    for (const item of placeList(segment.properties?.connectors)) {
      if (!item?.connector_id) continue;
      if (!byConnector.has(item.connector_id)) byConnector.set(item.connector_id, []);
      byConnector.get(item.connector_id).push(segment);
    }
  }
  return byConnector;
}

const RAIL_STATION_CLASSES = ['subway_station', 'railway_station', 'railway_halt'];
const STREET_RAIL_CLASSES = ['tram', 'light_rail'];
// Stations within this distance of a line's track count as on it.
const STATION_DISTANCE_M = 120;

const MAINLINE_CLASSES = ['standard_gauge', 'narrow_gauge', 'unknown'];
// Generic stop classes: what kind of stop each is comes from its source tags.
const TRANSIT_STOP_CLASSES = ['stop', 'stop_position', 'platform'];
// The rail classes a station serves, from its mode tags, else from its own class.
function stationRailClasses(properties) {
  const tags = inspectorTags(properties);
  const classes = [];
  if (tags.subway === 'yes') classes.push('subway');
  if (tags.train === 'yes') classes.push(...MAINLINE_CLASSES);
  if (tags.light_rail === 'yes') classes.push('light_rail');
  if (tags.tram === 'yes' || tags.railway === 'tram_stop') classes.push('tram');
  if (tags.monorail === 'yes') classes.push('monorail');
  if (tags.funicular === 'yes') classes.push('funicular');
  if (classes.length) return classes;
  return properties?.class === 'subway_station' ? ['subway', 'light_rail'] : MAINLINE_CLASSES;
}

function isRailStation(properties, lineClass) {
  if (properties?.subtype !== 'transit') return false;
  const serves = !lineClass || stationRailClasses(properties).includes(lineClass);
  if (RAIL_STATION_CLASSES.includes(properties.class)) return serves;
  if (!STREET_RAIL_CLASSES.includes(lineClass) || !TRANSIT_STOP_CLASSES.includes(properties.class)) return false;
  const tags = inspectorTags(properties);
  return tags.tram === 'yes' || tags.light_rail === 'yes' || tags.railway === 'tram_stop';
}

// A station counts as on a line when the line passes within STATION_DISTANCE_M and no other line of the same kind
// passes clearly closer: parallel lines a block apart would otherwise share every station.
const STATION_TIE_M = 40;

// Stations near the loaded track of a line, ordered along the line's main direction.
function lineStations(lineSegments, lineClass, loadedSegments = [], lineName = '') {
  const paths = lineSegments.flatMap(segment => geometryPaths(segment.geometry)).filter(path => path.length);
  if (!paths.length) return { stations: [], order: '' };
  const points = paths.flat();
  const [minX, maxX] = [Math.min(...points.map(p => p[0])), Math.max(...points.map(p => p[0]))];
  const [minY, maxY] = [Math.min(...points.map(p => p[1])), Math.max(...points.map(p => p[1]))];
  const pad = 0.002;
  const best = new Map();
  for (const station of inspectorLoaded('base', 'infrastructure')) {
    if (!isRailStation(station.properties, lineClass)) continue;
    const anchor = geometryAnchor(station.geometry);
    if (!anchor || anchor[0] < minX - pad || anchor[0] > maxX + pad || anchor[1] < minY - pad || anchor[1] > maxY + pad) continue;
    const distance = Math.min(...paths.map(path => metersToPath(anchor, path)));
    if (distance > STATION_DISTANCE_M) continue;
    const served = stationRailClasses(station.properties);
    const rival = loadedSegments.filter(segment => segment.properties?.subtype === 'rail' && served.includes(segment.properties.class) && englishName(segment.properties) && englishName(segment.properties) !== lineName)
      .flatMap(segment => geometryPaths(segment.geometry)).filter(path => path.length).reduce((nearest, path) => Math.min(nearest, metersToPath(anchor, path)), Infinity);
    if (distance > rival + STATION_TIE_M) continue;
    const key = englishName(station.properties) || inspectorFeatureId(station);
    if (!best.has(key) || best.get(key).distance > distance) best.set(key, { feature: station, anchor, distance });
  }
  const tall = (maxY - minY) * 110540 > (maxX - minX) * 111320 * Math.cos((minY + maxY) / 2 * Math.PI / 180);
  const stations = [...best.values()].sort((a, b) => tall ? b.anchor[1] - a.anchor[1] : a.anchor[0] - b.anchor[0]);
  return { stations, order: tall ? 'north to south' : 'west to east' };
}

const mostCommon = values => {
  const counts = new Map();
  values.filter(Boolean).forEach(value => counts.set(value, (counts.get(value) || 0) + 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(entry => entry[0]);
};

// ---- Transit view ---------------------------------------------------------------------------------------------
// A view, not a layer: while its panel is open only transit is drawn, and every other layer keeps its settings for
// when the panel closes. Overture rail pieces carry a track name ("Western Railway (Slow)") but no route or colour,
// so lines are rebuilt here from the loaded tiles: pieces are grouped by name, track qualifiers such as "(Slow)" or
// "(Bank Branch)" fold into one line, a run of unnamed track between pieces of a single line joins it, and yards,
// sidings and closed track stay plain track. Stations join lines by their `line` tag, else by distance.
const TRANSIT_MODES = [['subway', 'Metro & subway'], ['rail', 'Rail'], ['light', 'Light rail & tram'], ['monorail', 'Monorail'], ['funicular', 'Funicular'], ['ferry', 'Ferry']];
const TRANSIT_MODE_OF_CLASS = { subway: 'subway', light_rail: 'light', tram: 'light', monorail: 'monorail', funicular: 'funicular' };
const transitModeOf = railClass => TRANSIT_MODE_OF_CLASS[railClass] || 'rail';
// Picked to read on dark and light map palettes alike; a line keeps its colour for the whole visit.
const TRANSIT_PALETTE = ['#e5484d', '#3e7bfa', '#30a46c', '#f5a524', '#a855f7', '#ec4899', '#12a594', '#f76b15', '#84cc16', '#05a2c2', '#b0794a', '#5b5bd6', '#8d8d1f', '#7cc4fa', '#c026d3', '#7ee2b8'];
const TRANSIT_FERRY_COLOR = '#5ab8e6';
const TRANSIT_BUS_COLOR = '#f0a76d';
const TRANSIT_BUS_HIGHLIGHT = '#e7ef1d';
const TRANSIT_FALLBACK_COLOR = '#9aa5a8';
const TRANSIT_MIN_LINE_KM = 0.5;    // a line shorter than this in view, with no station, is drawn as plain track
const TRANSIT_GAP_KM = 1.5;         // the longest run of unnamed track that can join a line
const TRANSIT_TAGGED_M = 300;       // a station whose `line` tag names a line counts as on it within this distance
const TRANSIT_FERRY_M = 250;        // ferry terminals sit back from where the route line ends
const TRANSIT_COMPLEX_M = 500;      // same-name stations this close are one interchange
const TRANSIT_COLOUR_M = 60;        // a stop's recorded colour belongs to the line it sits on
const TRANSIT_OUT_OF_SERVICE = ['is_abandoned', 'is_disused', 'is_under_construction'];
// "(Slow)", "(Up Fast)", "(Bank Branch)", "- Southbound": which track of a line, not a different line. "(Harbour Line)"
// and "（横須賀線）" name a line of their own, so they stay.
const TRANSIT_QUALIFIER = /\s*[(（]\s*(?:(?:up|down)\s+)?(?:(?:fast|slow|express|local|main|relief|through|suburban|up|down)(?:\s+(?:lines?|tracks?))?|(?:north|south|east|west|in|out)bound|[^()（）]*\bbranch)\s*[)）]\s*$|(?:\s+[-–])?\s+(?:(?:north|south|east|west|in|out)bound|up|down|(?:fast|slow|express|local)\s+lines?)\s*$/i;
// Tracks inside yards, depots and stations ("Grand Central Terminal") are not a line anyone rides.
const TRANSIT_SERVICE_TRACK = /\b(?:yards?|sidings?|depots?|spurs?|sheds?|headshunts?|crossovers?|turnbacks?|tail tracks?|storage tracks?|wash tracks?|pocket tracks?|test tracks?|stabling|transfer)\b|\b(?:terminal|station|terminus)$|番線|引上線|留置線|側線|入出庫線/i;
// A name that only says which track it is ("Up Slow", "Down Main") says nothing about the line.
const TRANSIT_TRACK_ONLY = /^(?:(?:up|down)\s*)?(?:fast|slow|main|relief|goods|local|express|through|loop)?(?:\s+(?:lines?|tracks?))?$/i;
// A tunnel, bridge or curve named on its own is part of whatever line it carries: treated as unnamed, it joins the one
// line it connects, and a curve between two lines stays plain track.
const TRANSIT_STRUCTURE_NAME = /\b(?:tunnels?|bridges?|viaducts?|curves?|chords?|connections?|loops?|inclines?|cut-?off)$/i;

function transitLineName(name) {
  const original = String(name || '').trim();
  let base = original, previous;
  do { previous = base; base = base.replace(TRANSIT_QUALIFIER, '').trim(); } while (base && base !== previous);
  return base || original;
}

function transitOutOfService(properties) {
  const flags = inspectorFlags(properties?.rail_flags);
  return TRANSIT_OUT_OF_SERVICE.some(flag => (flags.get(flag) || []).some(ruleCoversAll));
}

const transitKey = value => String(value).replace(/;/g, ',');

// One entry per Overture id. A segment that crosses tiles comes back once per tile, so its paths are gathered and
// exact repeats dropped.
function transitPieces(features) {
  const byId = new Map();
  for (const feature of features) {
    const properties = feature?.properties || {};
    const id = properties.id ?? feature?.id;
    if (id === undefined || id === null) continue;
    let piece = byId.get(id);
    if (!piece) byId.set(id, piece = { id: String(id), properties, feature, paths: [], seen: new Set(), km: 0, bounds: [Infinity, Infinity, -Infinity, -Infinity] });
    for (const path of geometryPaths(feature.geometry)) {
      if (path.length < 2) continue;
      const km = lineLengthKm({ type: 'LineString', coordinates: path });
      const signature = `${path[0]}|${path.at(-1)}|${km.toFixed(4)}`;
      if (piece.seen.has(signature)) continue;
      piece.seen.add(signature);
      piece.paths.push(path);
      piece.km += km;
      for (const [x, y] of path) {
        piece.bounds[0] = Math.min(piece.bounds[0], x); piece.bounds[1] = Math.min(piece.bounds[1], y);
        piece.bounds[2] = Math.max(piece.bounds[2], x); piece.bounds[3] = Math.max(piece.bounds[3], y);
      }
    }
  }
  return [...byId.values()].filter(piece => piece.paths.length);
}

function transitLine(key, name, mode) {
  return { key, name, mode, tracks: new Set(), pieces: [], paths: [], chunks: [], km: 0, bounds: [Infinity, Infinity, -Infinity, -Infinity], color: '', recordedColor: false, stations: [], order: '' };
}

// Track split into short runs, each with its own bounds, so a distance check skips almost all of a long line.
const TRANSIT_CHUNK_POINTS = 16;
function addTransitPiece(line, piece) {
  line.pieces.push(piece);
  line.paths.push(...piece.paths);
  for (const path of piece.paths) for (let start = 0; start < path.length - 1; start += TRANSIT_CHUNK_POINTS) {
    const points = path.slice(start, start + TRANSIT_CHUNK_POINTS + 1);
    const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
    line.chunks.push({ points, bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
  }
  line.km += piece.km;
  line.bounds = [Math.min(line.bounds[0], piece.bounds[0]), Math.min(line.bounds[1], piece.bounds[1]), Math.max(line.bounds[2], piece.bounds[2]), Math.max(line.bounds[3], piece.bounds[3])];
  if (piece.trackName) line.tracks.add(piece.trackName);
}

// Rail lines and ferry routes from loaded segments.
function buildTransitLines(railFeatures = [], ferryFeatures = []) {
  const pieces = transitPieces(railFeatures).filter(piece => piece.properties.subtype === 'rail' && !transitOutOfService(piece.properties));
  const named = new Map();
  for (const piece of pieces) {
    piece.connectorIds = placeList(piece.properties.connectors).map(item => item?.connector_id).filter(Boolean);
    const raw = englishName(piece.properties).trim();
    if (!raw) continue;
    if (TRANSIT_SERVICE_TRACK.test(raw)) { piece.service = true; continue; }
    const lineName = transitLineName(raw);
    if (TRANSIT_STRUCTURE_NAME.test(lineName) || TRANSIT_TRACK_ONLY.test(lineName)) continue;
    piece.trackName = raw;
    piece.lineName = lineName;
    // "Central Railways" and "Central Railway" are one line spelt two ways.
    const groupKey = piece.lineName.toLowerCase().replace(/\brailways\b/g, 'railway').replace(/\s+/g, ' ');
    if (!named.has(groupKey)) named.set(groupKey, []);
    named.get(groupKey).push(piece);
  }
  const lines = new Map();
  const lineOfPiece = new Map();
  for (const group of named.values()) {
    const name = mostCommon(group.map(piece => piece.lineName))[0];
    // A line's mode is the one most of its length is classed as. A mode with under a quarter of the length (a
    // subway line's few pieces classed as mainline gauge) joins it; unclassified pieces always do.
    const byMode = new Map();
    let total = 0;
    for (const piece of group) {
      total += piece.km;
      if (piece.properties.class && piece.properties.class !== 'unknown') byMode.set(transitModeOf(piece.properties.class), (byMode.get(transitModeOf(piece.properties.class)) || 0) + piece.km);
    }
    const ranked = [...byMode].sort((a, b) => b[1] - a[1]);
    const dominant = ranked[0]?.[0] || 'rail';
    const ownModes = new Set(ranked.filter(([, km]) => km >= total * 0.25).map(([mode]) => mode));
    for (const piece of group) {
      const own = piece.properties.class && piece.properties.class !== 'unknown' ? transitModeOf(piece.properties.class) : dominant;
      const mode = ownModes.has(own) ? own : dominant;
      const key = transitKey(`${mode}|${name}`);
      if (!lines.has(key)) lines.set(key, transitLine(key, name, mode));
      addTransitPiece(lines.get(key), piece);
      lineOfPiece.set(piece.id, key);
    }
  }
  // Unnamed track: each connected run joins the one line it touches, if it touches only one and is short.
  const byConnector = new Map();
  for (const piece of pieces) for (const id of piece.connectorIds) {
    if (!byConnector.has(id)) byConnector.set(id, []);
    byConnector.get(id).push(piece);
  }
  const visited = new Set();
  for (const start of pieces) {
    if (start.trackName || start.service || visited.has(start.id)) continue;
    const run = [], touching = new Set(), stack = [start];
    visited.add(start.id);
    while (stack.length) {
      const piece = stack.pop();
      run.push(piece);
      for (const id of piece.connectorIds) for (const other of byConnector.get(id) || []) {
        if (other.id === piece.id) continue;
        if (lineOfPiece.has(other.id)) touching.add(lineOfPiece.get(other.id));
        else if (!other.trackName && !other.service && !visited.has(other.id)) { visited.add(other.id); stack.push(other); }
      }
    }
    if (touching.size === 1 && run.reduce((sum, piece) => sum + piece.km, 0) <= TRANSIT_GAP_KM) {
      const line = lines.get([...touching][0]);
      run.forEach(piece => addTransitPiece(line, piece));
    }
  }
  const result = [...lines.values()];
  const ferries = new Map();
  for (const piece of transitPieces(ferryFeatures)) {
    if (piece.properties.subtype !== 'water') continue;
    const name = (englishName(piece.properties) || placeList(piece.properties.routes).find(route => route?.name)?.name || '').trim();
    const key = transitKey(`ferry|${name}`);
    if (!ferries.has(key)) ferries.set(key, Object.assign(transitLine(key, name || 'Unnamed ferry route', 'ferry'), { unnamed: !name }));
    addTransitPiece(ferries.get(key), piece);
  }
  return [...result, ...ferries.values()];
}

// Metres from a point to the nearest loaded track of a line; Infinity when further than `limit`.
function transitDistance(point, line, limit = TRANSIT_TAGGED_M) {
  const padY = limit / 110540, padX = limit / (111320 * Math.max(0.05, Math.cos(point[1] * Math.PI / 180)));
  let best = Infinity;
  const b = line.bounds;
  if (point[0] < b[0] - padX || point[0] > b[2] + padX || point[1] < b[1] - padY || point[1] > b[3] + padY) return Infinity;
  for (const chunk of line.chunks) {
    const c = chunk.bounds;
    if (point[0] < c[0] - padX || point[0] > c[2] + padX || point[1] < c[1] - padY || point[1] > c[3] + padY) continue;
    best = Math.min(best, metersToPath(point, chunk.points));
  }
  return best <= limit ? best : Infinity;
}

// A recorded colour the map can draw and a reader can see on any palette: black and white lines would vanish.
function transitCssColor(value) {
  const text = String(value || '').trim().toLowerCase();
  if (['black', 'white', 'none', 'transparent'].includes(text)) return '';
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(text)) {
    const hex = text.length === 4 ? text.slice(1).split('').map(c => c + c).join('') : text.slice(1);
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return luminance < 0.08 || luminance > 0.93 ? '' : text;
  }
  return /^[a-z]{3,20}$/.test(text) ? text : '';
}

// What a stop or station is, for the transit view: rail station, tram stop, ferry terminal, bus stop, or nothing.
function transitStopKind(properties) {
  if (properties?.subtype !== 'transit') return '';
  const kind = properties.class;
  if (RAIL_STATION_CLASSES.includes(kind)) return 'station';
  if (kind === 'ferry_terminal') return 'ferry';
  if (kind === 'bus_station' || kind === 'bus_stop') return 'bus';
  if (!TRANSIT_STOP_CLASSES.includes(kind)) return '';
  const tags = inspectorTags(properties);
  if (tags.tram === 'yes' || tags.light_rail === 'yes' || tags.railway === 'tram_stop') return 'tram';
  const railTags = ['train', 'subway', 'monorail', 'funicular'].some(key => tags[key] === 'yes');
  return kind !== 'stop_position' && !railTags && (tags.bus === 'yes' || tags.trolleybus === 'yes' || tags.highway === 'bus_stop') ? 'bus' : '';
}

// A stop's own colour tag, given to the line it sits on, wins over a generated colour.
function recordedTransitColors(lines, infrastructure) {
  const votes = new Map();
  const rail = lines.filter(line => line.mode !== 'ferry');
  for (const feature of infrastructure) {
    const properties = feature?.properties;
    if (properties?.subtype !== 'transit') continue;
    const tags = inspectorTags(properties);
    const color = transitCssColor(tags.colour || tags.color);
    const anchor = color && geometryAnchor(feature.geometry);
    if (!anchor) continue;
    let best = null, bestDistance = Infinity;
    for (const line of rail) {
      const distance = transitDistance(anchor, line, TRANSIT_COLOUR_M);
      if (distance < bestDistance) { best = line; bestDistance = distance; }
    }
    if (!best) continue;
    if (!votes.has(best.key)) votes.set(best.key, new Map());
    votes.get(best.key).set(color, (votes.get(best.key).get(color) || 0) + 1);
  }
  // Two stops must agree, so one mis-tagged stop does not repaint a line.
  return new Map([...votes].map(([key, counts]) => [key, [...counts].sort((a, b) => b[1] - a[1])[0]]).filter(([, [, count]]) => count >= 2).map(([key, [color]]) => [key, color]));
}

const transitColorCache = new Map();
function transitHash(text) {
  let hash = 2166136261;
  for (const character of text) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  return hash;
}
// Each line gets a palette colour no other line in view is using, if one is free, and keeps it for the visit.
function assignTransitColors(lines, recorded = new Map()) {
  const used = new Set(lines.map(line => transitColorCache.get(line.key)).filter(Boolean));
  for (const line of [...lines].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    if (line.mode === 'ferry') { line.color = TRANSIT_FERRY_COLOR; continue; }
    if (recorded.has(line.key)) { line.color = recorded.get(line.key); line.recordedColor = true; continue; }
    if (!transitColorCache.has(line.key)) {
      const start = transitHash(line.key) % TRANSIT_PALETTE.length;
      const free = TRANSIT_PALETTE.map((_, step) => TRANSIT_PALETTE[(start + step) % TRANSIT_PALETTE.length]).find(color => !used.has(color));
      transitColorCache.set(line.key, free || TRANSIT_PALETTE[start]);
      used.add(transitColorCache.get(line.key));
    }
    line.color = transitColorCache.get(line.key);
  }
}

function transitTagMatches(lineName, token) {
  const clean = value => String(value).toLowerCase().replace(/\s+(?:line|lines|railway|branch)$/u, '').replace(/線$/u, '').trim();
  const a = clean(lineName), b = clean(token);
  return a.length >= 2 && b.length >= 2 && (a === b || a.includes(b) || b.includes(a));
}

const transitNameKey = name => String(name || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s*\((?:[^)]*)\)\s*$/, '').replace(/\s+(?:railway\s+|metro\s+|subway\s+|train\s+)?station$/, '').replace(/駅$/, '').trim();

// Stations, tram stops and ferry terminals, each with the lines it serves; same-name stations close together are one
// interchange. Returns the interchanges ("complexes"), each with its member features.
function linkTransitStations(lines, infrastructure) {
  const stations = [];
  const seen = new Set();
  for (const feature of infrastructure) {
    const properties = feature?.properties || {};
    const kind = transitStopKind(properties);
    if (!['station', 'tram', 'ferry'].includes(kind)) continue;
    const id = inspectorFeatureId(feature);
    if (id !== undefined && id !== null) { if (seen.has(id)) continue; seen.add(id); }
    const anchor = geometryAnchor(feature.geometry);
    if (!anchor) continue;
    const tags = inspectorTags(properties);
    const modes = kind === 'ferry' ? ['ferry'] : kind === 'tram' ? ['light'] : stationRailClasses(properties).map(transitModeOf);
    const candidates = [];
    for (const line of lines) {
      if (!modes.includes(line.mode)) continue;
      const distance = transitDistance(anchor, line);
      if (distance < Infinity) candidates.push({ line, distance });
    }
    const tokens = String(tags.line || '').split(/[;,]/).map(token => token.trim()).filter(Boolean);
    const network = String(tags.network || '').trim().toLowerCase();
    let linked = candidates.filter(({ line }) => tokens.some(token => transitTagMatches(line.name, token)) || (network && line.name.toLowerCase() === network));
    if (!linked.length) {
      const near = candidates.filter(item => item.distance <= (kind === 'ferry' ? TRANSIT_FERRY_M : STATION_DISTANCE_M));
      const nearest = new Map();
      for (const item of near) nearest.set(item.line.mode, Math.min(nearest.get(item.line.mode) ?? Infinity, item.distance));
      linked = near.filter(item => item.distance <= nearest.get(item.line.mode) + STATION_TIE_M);
    }
    stations.push({ feature, properties, anchor, kind, name: englishName(properties).trim(), lines: new Set(linked.map(item => item.line.key)) });
  }
  const rank = { station: 0, tram: 1, ferry: 2 };
  stations.sort((a, b) => rank[a.kind] - rank[b.kind]);
  const complexes = [];
  const byName = new Map();
  for (const station of stations) {
    const nameKey = transitNameKey(station.name);
    const match = nameKey && (byName.get(nameKey) || []).find(complex => metersToPath(complex.anchor, [station.anchor]) <= TRANSIT_COMPLEX_M);
    if (match) {
      station.lines.forEach(key => match.lines.add(key));
      match.members.push(station);
      continue;
    }
    const complex = { id: String(inspectorFeatureId(station.feature) ?? `station-${complexes.length}`), name: station.name, anchor: station.anchor, kind: station.kind, lines: new Set(station.lines), members: [station] };
    complexes.push(complex);
    if (nameKey) byName.set(nameKey, [...(byName.get(nameKey) || []), complex]);
  }
  return complexes;
}

// Bus stops and stations with the route numbers their source tags list. Overture has no bus route geometry, so a
// route is shown as the stops that name it.
function collectBusStops(infrastructure) {
  const stops = [], routes = new Map(), seen = new Set();
  for (const feature of infrastructure) {
    const properties = feature?.properties || {};
    if (transitStopKind(properties) !== 'bus') continue;
    const id = inspectorFeatureId(feature);
    if (id !== undefined && id !== null) { if (seen.has(id)) continue; seen.add(id); }
    const anchor = geometryAnchor(feature.geometry);
    if (!anchor) continue;
    const refs = [...new Set(String(inspectorTags(properties).route_ref || '').split(/[;,]/).map(value => value.trim()).filter(Boolean))];
    refs.forEach(ref => routes.set(ref, (routes.get(ref) || 0) + 1));
    stops.push({ id: String(id ?? `stop-${stops.length}`), feature, anchor, name: englishName(properties), refs, station: properties.class === 'bus_station' });
  }
  return { stops, routes: [...routes].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })) };
}

// The whole transit picture from loaded features: lines with colours and their stations in order, interchanges,
// and bus stops with their routes.
function buildTransitNetwork({ rail = [], ferries = [], infrastructure = [] } = {}) {
  const all = buildTransitLines(rail, ferries);
  assignTransitColors(all, recordedTransitColors(all, infrastructure));
  const linked = linkTransitStations(all, infrastructure);
  const byKey = new Map(all.map(line => [line.key, line]));
  for (const station of linked) for (const key of station.lines) byKey.get(key)?.stations.push(station);
  // A short line with no station in view is a stub of track (a chord, a tunnel mouth): drawn as plain track.
  const lines = all.filter(line => line.mode === 'ferry' || line.km >= TRANSIT_MIN_LINE_KM || (line.stations.length && line.km >= TRANSIT_MIN_LINE_KM / 2));
  const kept = new Set(lines.map(line => line.key));
  for (const station of linked) for (const key of [...station.lines]) if (!kept.has(key)) station.lines.delete(key);
  const stations = linked;
  for (const line of lines) {
    const [minX, minY, maxX, maxY] = line.bounds;
    const tall = (maxY - minY) * 110540 > (maxX - minX) * 111320 * Math.cos((minY + maxY) / 2 * Math.PI / 180);
    line.stations.sort((a, b) => tall ? b.anchor[1] - a.anchor[1] : a.anchor[0] - b.anchor[0]);
    // One stop per name along a line: big stations are mapped as several buildings ("Otemachi" twice).
    const named = new Set();
    line.stations = line.stations.filter(station => { const key = transitNameKey(station.name); if (!key) return true; if (named.has(key)) return false; named.add(key); return true; });
    line.order = tall ? 'north to south' : 'west to east';
  }
  return { lines, stations, bus: collectBusStops(infrastructure) };
}

function transitGeojson(network) {
  const collection = features => ({ type: 'FeatureCollection', features });
  const lineColor = new Map(network.lines.map(line => [line.key, line.color]));
  return {
    lines: collection(network.lines.map(line => ({ type: 'Feature', properties: { key: line.key, name: line.unnamed ? '' : line.name, mode: line.mode, color: line.color }, geometry: { type: 'MultiLineString', coordinates: line.paths } }))),
    stations: collection(network.stations.map(station => ({ type: 'Feature', properties: { id: station.id, name: station.name, kind: station.kind, count: station.lines.size, lines: `;${[...station.lines].join(';')};`, color: station.lines.size === 1 ? lineColor.get([...station.lines][0]) : '#111111' }, geometry: { type: 'Point', coordinates: station.anchor } }))),
    stops: collection(network.bus.stops.map(stop => ({ type: 'Feature', properties: { id: stop.id, name: stop.name, routes: `;${stop.refs.join(';')};`, station: stop.station }, geometry: { type: 'Point', coordinates: stop.anchor } }))),
  };
}

// The map side of the transit view: its layers, the panel, and picking lines, stations and bus routes.
let transitNetwork = null;
let transitTimer = null;
let transitSignature = '';
const TRANSIT_EMPTY = { lines: [], stations: [], bus: { stops: [], routes: [] } };
const TRANSIT_MAJOR_ROADS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];

// Paint that follows the picked line or bus route: the rest fades back.
function transitPaint() {
  const { line, busRoute } = state.transit;
  const onLine = ['==', ['get', 'key'], line];
  const atStation = ['in', `;${line};`, ['get', 'lines']];
  const onRoute = ['in', `;${busRoute};`, ['get', 'routes']];
  const pick = (condition, on, off) => (condition === null ? on : ['case', condition, on, off]);
  const lineCondition = line ? onLine : null;
  const width = (z8, z12, z16, extra = 0) => ['interpolate', ['linear'], ['zoom'], 8, pick(lineCondition, z8 * 1.6 + extra, z8 + extra), 12, pick(lineCondition, z12 * 1.6 + extra, z12 + extra), 16, pick(lineCondition, z16 * 1.5 + extra, z16 + extra)];
  return {
    'transit-lines-casing': { 'line-width': width(1.6, 2.8, 5.5, 2.4), 'line-opacity': pick(lineCondition, 0.95, 0.35) },
    'transit-lines': { 'line-width': width(1.6, 2.8, 5.5), 'line-opacity': pick(lineCondition, 1, 0.16) },
    'transit-ferry-lines': { 'line-width': width(1.2, 1.8, 3), 'line-opacity': pick(lineCondition, 1, 0.25) },
    'transit-line-labels': { 'text-opacity': pick(lineCondition, 1, 0.15) },
    'transit-stations': { 'circle-opacity': pick(line ? atStation : null, 1, 0.2), 'circle-stroke-opacity': pick(line ? atStation : null, 1, 0.2) },
    'transit-station-labels': { 'text-opacity': pick(line ? atStation : null, 1, 0.2) },
    // With no route picked every stop is a small dot; a picked route's stops grow and light up.
    'transit-stops': {
      'circle-color': busRoute ? ['case', onRoute, TRANSIT_BUS_HIGHLIGHT, TRANSIT_BUS_COLOR] : TRANSIT_BUS_COLOR,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, busRoute ? ['case', onRoute, 4.5, 1.5] : 1.8, 17, busRoute ? ['case', onRoute, 7.5, 3] : 4],
      'circle-opacity': busRoute ? ['case', onRoute, 1, 0.3] : 0.85,
    },
  };
}

function transitLayers() {
  const paint = transitPaint();
  const halo = '#0c1617';
  return [
    { id: 'transit-roads', type: 'line', source: 'transportation', 'source-layer': 'segment', filter: ['all', ['==', ['get', 'subtype'], 'road'], ['in', ['get', 'class'], ['literal', TRANSIT_MAJOR_ROADS]]], layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#34494a', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, ['match', ['get', 'class'], ['motorway', 'trunk'], 1.2, 0.4], 16, ['match', ['get', 'class'], ['motorway', 'trunk'], 5, ['primary', 'secondary'], 3.4, 2]] } },
    { id: 'transit-track', type: 'line', source: 'transportation', 'source-layer': 'segment', filter: ['==', ['get', 'subtype'], 'rail'], layout: { visibility: 'none' }, paint: { 'line-color': '#5f7473', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 16, 1.4] } },
    // Drawn invisibly so the tiles the view reads load even with track, roads and bus stops switched off.
    { id: 'transit-fetch-segments', type: 'line', source: 'transportation', 'source-layer': 'segment', filter: ['in', ['get', 'subtype'], ['literal', ['rail', 'water']]], layout: { visibility: 'none' }, paint: { 'line-opacity': 0, 'line-width': 1 } },
    { id: 'transit-fetch-stops', type: 'circle', source: 'base', 'source-layer': 'infrastructure', filter: ['==', ['get', 'subtype'], 'transit'], layout: { visibility: 'none' }, paint: { 'circle-radius': 0, 'circle-opacity': 0 } },
    { id: 'transit-lines-casing', type: 'line', source: 'transit-lines', filter: ['!=', ['get', 'mode'], 'ferry'], layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': halo, ...paint['transit-lines-casing'] } },
    { id: 'transit-lines', type: 'line', source: 'transit-lines', filter: ['!=', ['get', 'mode'], 'ferry'], layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['to-color', ['get', 'color'], TRANSIT_FALLBACK_COLOR], ...paint['transit-lines'] } },
    { id: 'transit-ferry-lines', type: 'line', source: 'transit-lines', filter: ['==', ['get', 'mode'], 'ferry'], layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': TRANSIT_FERRY_COLOR, 'line-dasharray': [2, 1.6], ...paint['transit-ferry-lines'] } },
    { id: 'transit-line-labels', type: 'symbol', source: 'transit-lines', minzoom: 11, filter: ['!=', ['get', 'name'], ''], layout: { visibility: 'none', 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 10, 'symbol-spacing': 420, 'text-padding': 24 }, paint: { 'text-color': ['to-color', ['get', 'color'], '#ffffff'], 'text-halo-color': halo, 'text-halo-width': 1.7, ...paint['transit-line-labels'] } },
    { id: 'transit-stops', type: 'circle', source: 'transit-stops', minzoom: 13, layout: { visibility: 'none' }, paint: { 'circle-stroke-color': halo, 'circle-stroke-width': 1, ...paint['transit-stops'] } },
    { id: 'transit-stations', type: 'circle', source: 'transit-stations', layout: { visibility: 'none', 'circle-sort-key': ['get', 'count'] }, paint: { 'circle-color': '#ffffff', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['+', 1.6, ['*', 0.7, ['min', ['get', 'count'], 4]]], 16, ['+', 4.5, ['*', 1.5, ['min', ['get', 'count'], 4]]]], 'circle-stroke-color': ['case', ['>', ['get', 'count'], 1], '#111111', ['to-color', ['get', 'color'], '#111111']], 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 1.2, 16, 2.6], ...paint['transit-stations'] } },
    { id: 'transit-station-labels', type: 'symbol', source: 'transit-stations', minzoom: 12, filter: ['!=', ['get', 'name'], ''], layout: { visibility: 'none', 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 12, ['case', ['>', ['get', 'count'], 1], 11, 9.5], 16, ['case', ['>', ['get', 'count'], 1], 13, 11.5]], 'text-anchor': 'top', 'text-offset': [0, 0.9], 'text-max-width': 9, 'text-padding': 4, 'symbol-sort-key': ['-', 10, ['get', 'count']] }, paint: { 'text-color': '#eef4ef', 'text-halo-color': halo, 'text-halo-width': 1.6, ...paint['transit-station-labels'] } },
  ];
}

function applyTransitPaint() {
  if (!styleLoaded) return;
  for (const [id, props] of Object.entries(transitPaint())) {
    if (!map.getLayer(id)) continue;
    for (const [property, value] of Object.entries(props)) map.setPaintProperty(id, property, value);
  }
}

// Entering or leaving the view changes only what is drawn: every layer's settings are left as they were.
function setTransitView(on) {
  if (state.transit.on === on) return;
  state.transit.on = on;
  document.querySelector('.app-shell')?.classList.toggle('transit-view', on);
  transitSignature = '';
  applyState();
  renderTransitPanel();
  if (on) scheduleTransitUpdate(0);
}

function scheduleTransitUpdate(delay = 250) {
  clearTimeout(transitTimer);
  if (state.transit.on) transitTimer = setTimeout(updateTransit, delay);
}

// Tagged with their layer, as inspectorLoaded does, so a click opens the right inspector for them.
function transitQuery(source, sourceLayer, filter) {
  let features;
  try { features = map.querySourceFeatures(source, { sourceLayer, filter }) || []; } catch { return []; }
  for (const feature of features) if (feature && typeof feature === 'object' && !feature.__inspectorLayer) feature.__inspectorLayer = sourceLayer;
  return features;
}

function updateTransit() {
  if (!state.transit.on || !styleLoaded || !map) return;
  const rail = transitQuery('transportation', 'segment', ['==', ['get', 'subtype'], 'rail']);
  const ferries = state.transit.options.ferries ? transitQuery('transportation', 'segment', ['==', ['get', 'subtype'], 'water']) : [];
  const infrastructure = transitQuery('base', 'infrastructure', ['==', ['get', 'subtype'], 'transit']);
  // Rebuilding is skipped while the loaded features are the same ones; drawing the result fires idle again.
  let hash = 0;
  for (const list of [rail, ferries, infrastructure]) for (const feature of list) hash = (hash + transitHash(String(feature.properties?.id ?? feature.id))) >>> 0;
  const signature = `${rail.length}/${ferries.length}/${infrastructure.length}/${hash}`;
  if (signature === transitSignature && transitNetwork) return;
  transitSignature = signature;
  transitNetwork = buildTransitNetwork({ rail, ferries, infrastructure });
  const data = transitGeojson(transitNetwork);
  map.getSource('transit-lines')?.setData(data.lines);
  map.getSource('transit-stations')?.setData(data.stations);
  map.getSource('transit-stops')?.setData(data.stops);
  renderTransitPanel();
}

const plural = (count, word, many = `${word}s`) => `${count.toLocaleString()} ${count === 1 ? word : many}`;
const transitListed = network => network.lines.filter(line => !line.unnamed && (line.mode !== 'ferry' || state.transit.options.ferries));

function transitLineDetail(line, byKey) {
  const tags = line.stations.flatMap(station => station.members.map(member => inspectorTags(member.properties)));
  const facts = [];
  const tracks = [...line.tracks].filter(track => track !== line.name).sort();
  if (tracks.length) facts.push(['Tracks', tracks.join(' · ')]);
  facts.push(['Network', mostCommon(tags.map(item => item.network))[0]], ['Operator', mostCommon(tags.map(item => item.operator))[0]]);
  facts.push(['Colour', line.mode === 'ferry' ? 'All ferry routes share one colour' : line.recordedColor ? 'From its stops\u2019 colour tags' : 'Assigned by ctOS; not in the map data']);
  facts.push(['Track in view', `${line.km.toFixed(1)} km`]);
  const stationRows = line.stations.map(station => {
    const others = [...station.lines].filter(key => key !== line.key).map(key => byKey.get(key)?.name).filter(Boolean);
    return `<button type="button" class="transit-station" data-transit-station="${escapeHtml(station.id)}"><strong>${escapeHtml(station.name || 'Unnamed stop')}</strong>${others.length ? `<span>Change for ${escapeHtml(others.join(', '))}</span>` : ''}</button>`;
  }).join('');
  const noun = line.mode === 'ferry' ? ['pier', 'piers'] : ['station', 'stations'];
  return `<div class="transit-line-detail">
    ${facts.filter(([, value]) => value).map(([label, value]) => `<div class="transit-fact"><span>${label}</span><strong>${escapeHtml(value)}</strong></div>`).join('')}
    <div class="transit-stations-head">${line.stations.length ? `${plural(line.stations.length, ...noun)} in view, ${line.order}` : `No ${noun[1]} in view`}</div>
    ${stationRows || '<p class="place-detail-empty">Zoom in or pan along the line to load its stations.</p>'}
  </div>`;
}

function renderTransitPanel() {
  const entry = document.getElementById('transit-entry-count');
  const network = transitNetwork || TRANSIT_EMPTY;
  const listed = state.transit.on ? transitListed(network) : [];
  if (entry) { entry.textContent = state.transit.on ? plural(listed.length, 'line') : 'Off'; entry.classList.toggle('on', state.transit.on); }
  const host = document.getElementById('transit-lines');
  if (!host || !state.transit.on) return;
  const zoom = map?.getZoom?.() ?? 0;
  const stations = network.stations.filter(station => station.kind !== 'ferry');
  const summary = [plural(listed.length, 'line'), plural(stations.length, 'station'), plural(network.bus.stops.length, 'bus stop')];
  document.getElementById('transit-summary').innerHTML = `<strong>${summary.join(' · ')}</strong><span>${zoom < 10 ? 'Zoom in to load lines; stations and stops follow at street level.' : zoom < 14 ? 'Zoom in further to load bus stops.' : 'In and around this view.'}</span>`;
  document.getElementById('transit-line-count').textContent = listed.length ? String(listed.length) : '';
  const byKey = new Map(network.lines.map(line => [line.key, line]));
  const selected = state.transit.line;
  const missing = selected && !listed.some(line => line.key === selected);
  const groupsMarkup = TRANSIT_MODES.map(([mode, label]) => {
    const rows = listed.filter(line => line.mode === mode).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!rows.length) return '';
    return `<div class="transit-mode"><h4>${label}<span>${rows.length}</span></h4>${rows.map(line => {
      const active = line.key === selected;
      const meta = line.stations.length ? plural(line.stations.length, line.mode === 'ferry' ? 'pier' : 'station') : '';
      return `<button type="button" class="transit-line${active ? ' active' : ''}" data-transit-line="${escapeHtml(line.key)}" aria-expanded="${active}"><span class="transit-swatch${line.mode === 'ferry' ? ' ferry' : ''}" style="--line-color:${escapeHtml(line.color)}"></span><span class="transit-line-name">${escapeHtml(line.name)}</span><span class="transit-line-meta">${meta}</span></button>${active ? transitLineDetail(line, byKey) : ''}`;
    }).join('')}</div>`;
  }).join('');
  host.innerHTML = (missing ? '<div class="transit-note">The picked line is not in this view. <button type="button" data-transit-clear>Show all lines</button></div>' : '')
    + (groupsMarkup || `<p class="place-detail-empty">${zoom < 9 ? 'Zoom in to a city to load its lines.' : 'No rail, metro, tram or ferry lines are loaded in this view.'}</p>`);
  const bus = document.getElementById('transit-bus');
  const { stops, routes } = network.bus;
  document.getElementById('transit-bus-count').textContent = state.transit.options.busStops && routes.length ? String(routes.length) : '';
  if (!state.transit.options.busStops) bus.innerHTML = '<p class="place-detail-empty">Turn on bus stops to list their routes.</p>';
  else if (!routes.length) bus.innerHTML = `<p class="place-detail-empty">${stops.length ? `${plural(stops.length, 'bus stop')} in view, but none list their routes in the map data.` : 'No bus stops are loaded. They appear at street level (zoom 14 and closer).'}</p>`;
  else {
    const route = state.transit.busRoute;
    const count = route ? stops.filter(stop => stop.refs.includes(route)).length : 0;
    bus.innerHTML = `${route ? `<div class="transit-note"><strong>Route ${escapeHtml(route)}</strong>: ${plural(count, 'stop')} in view list it. <button type="button" data-transit-bus="${escapeHtml(route)}">Clear</button></div>` : ''}
      <div class="transit-bus-grid">${routes.map(([ref, total]) => `<button type="button" class="transit-bus-chip${ref === route ? ' active' : ''}" data-transit-bus="${escapeHtml(ref)}" aria-pressed="${ref === route}" title="${plural(total, 'stop')} in view">${escapeHtml(ref)}<small>${total}</small></button>`).join('')}</div>
      <p class="control-explainer compact">${plural(stops.filter(stop => stop.refs.length).length, 'stop')} of ${stops.length.toLocaleString()} in view list their routes.</p>`;
  }
}

function selectTransitLine(key, toggle = true) {
  state.transit.line = toggle && state.transit.line === key ? '' : key;
  applyTransitPaint();
  renderTransitPanel();
  if (state.transit.line) document.querySelector(`[data-transit-line="${globalThis.CSS?.escape ? CSS.escape(key) : key}"]`)?.scrollIntoView({ block: 'nearest' });
}

function selectTransitBusRoute(ref) {
  state.transit.busRoute = state.transit.busRoute === ref ? '' : ref;
  applyTransitPaint();
  renderTransitPanel();
}

function openTransitStation(id) {
  const station = transitNetwork?.stations.find(item => item.id === id);
  if (!station) return;
  map.easeTo({ center: station.anchor, zoom: Math.max(map.getZoom(), 15), duration: 700 });
  showInspector(station.members[0].feature);
}

// A click in the transit view picks a line (and opens the track under the pointer), a station or a stop.
function transitClick(event) {
  if (!state.transit.on || !transitNetwork) return false;
  const layers = ['transit-stations', 'transit-stops', 'transit-lines', 'transit-ferry-lines'].filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
  const { x, y } = event.point;
  const hit = map.queryRenderedFeatures([[x - 5, y - 5], [x + 5, y + 5]], { layers })[0];
  if (!hit) return false;
  const id = String(hit.properties?.id ?? '');
  if (hit.layer.id === 'transit-stations') { const station = transitNetwork.stations.find(item => item.id === id); if (station) showInspector(station.members[0].feature); return Boolean(station); }
  if (hit.layer.id === 'transit-stops') { const stop = transitNetwork.bus.stops.find(item => item.id === id); if (stop) showInspector(stop.feature); return Boolean(stop); }
  const line = transitNetwork.lines.find(item => item.key === hit.properties?.key);
  if (!line) return false;
  if (!line.unnamed) selectTransitLine(line.key, false);
  const point = [event.lngLat.lng, event.lngLat.lat];
  let nearest = null, distance = Infinity;
  for (const piece of line.pieces) for (const path of piece.paths) { const d = metersToPath(point, path); if (d < distance) { distance = d; nearest = piece; } }
  if (nearest) showInspector(nearest.feature);
  return true;
}

const accessWords = { hgv: 'trucks', motor_vehicle: 'motor vehicles', vehicle: 'vehicles', foot: 'people on foot', bicycle: 'bicycles', bus: 'buses', hov: 'car pools', psv: 'public transport', at_destination: 'local access only', to_deliver: 'deliveries', as_private: 'private use', as_customer: 'customers', as_employee: 'employees', as_permitted: 'permit holders' };
function describeAccessRule(rule) {
  const when = rule?.when || {};
  const who = [...placeList(when.mode), ...placeList(when.using), ...placeList(when.recognized)].filter(item => typeof item === 'string').map(item => accessWords[item] || humanize(item.replace(/^as_/, '')).toLowerCase());
  const parts = [`${humanize(rule?.access_type || 'rule')}${who.length ? ` for ${who.join(', ')}` : ''}`];
  if (when.heading) parts.push(`${when.heading} direction`);
  if (when.during) parts.push(String(when.during));
  if (!ruleCoversAll(rule)) parts.push(inspectorRangeText(rule.between));
  return parts.join(' · ');
}

function renderSegmentInspector(properties, feature, content) {
  const kind = properties.subtype || 'transportation';
  const isRail = kind === 'rail', isRoad = kind === 'road';
  const noun = isRail ? 'line' : isRoad ? 'road' : 'route';
  const summary = inspectorElement('div', 'place-summary');
  summary.append(inspectorElement('span', 'place-summary-label', humanize(kind).toUpperCase()));
  if (properties.class) summary.append(inspectorElement('strong', 'place-summary-category', humanize(properties.class)));
  if (properties.subclass) summary.append(inspectorElement('span', 'place-status', humanize(properties.subclass)));
  content.append(summary);

  const names = parseProperty(properties.names) || {};
  const name = englishName(properties) || names.primary || '';
  const line = inspectorSection(content, isRail ? 'Rail line & route' : isRoad ? 'Road & route' : 'Line & route');
  const note = (isRail ? railClassNotes : isRoad ? roadClassNotes : {})[properties.class];
  if (note) line.append(inspectorElement('p', 'feature-description', note));
  inspectorFact(line, isRail ? 'Line name' : 'Name', name);
  const otherNames = placeList(names.rules).filter(rule => rule?.value && rule.value !== name).map(rule => `${rule.value}${rule.variant && rule.variant !== 'common' ? ` (${humanize(rule.variant).toLowerCase()})` : ''}`);
  inspectorFact(line, 'Also called', [...new Set(otherNames)].join(' · '));
  inspectorFact(line, 'Mode', humanize(kind));
  inspectorFact(line, 'Class', properties.class && humanize(properties.class));
  const routes = placeList(properties.routes).filter(route => route && typeof route === 'object');
  routes.forEach(route => {
    const card = inspectorElement('div', 'feature-route-card');
    card.append(inspectorElement('strong', '', route.name || route.ref || 'Route'));
    const meta = [route.ref && route.name ? `Route ${route.ref}` : '', route.network && route.network.replace(/^([A-Z]{2}):/, '$1 · ')].filter(Boolean);
    if (meta.length) card.append(inspectorElement('span', '', meta.join(' · ')));
    if (/^Q\d+$/.test(route.wikidata || '')) inspectorLink(card, 'feature-source-link', `https://www.wikidata.org/wiki/${route.wikidata}`, 'About this route on Wikidata ↗');
    line.append(card);
  });
  if (!name && !routes.length) line.append(inspectorElement('p', 'place-detail-empty', `No ${noun} or route name is included in this tile.`));

  // Where it runs: level, tunnels and bridges, surface, width, speed and access.
  const where = inspectorSection(content, 'Where it runs');
  const levels = placeList(properties.level_rules).filter(rule => rule && rule.value !== undefined);
  if (levels.length) levels.forEach(rule => inspectorFact(where, 'Level', `${levelText(rule.value)}${ruleCoversAll(rule) ? '' : ` · ${inspectorRangeText(rule.between)}`}`));
  else inspectorFact(where, 'Level', 'Street level');
  const flags = inspectorFlags(properties.rail_flags, properties.road_flags);
  for (const [flag, rules] of flags) {
    if (segmentStatusFlags.includes(flag)) continue;
    inspectorFact(where, segmentFlagLabels[flag] || humanize(flag.replace(/^is_/, '')), flagExtent(rules));
  }
  placeList(properties.subclass_rules).filter(rule => rule?.value && !ruleCoversAll(rule)).forEach(rule => inspectorFact(where, humanize(rule.value), inspectorRangeText(rule.between)));
  placeList(properties.road_surface).forEach(rule => {
    const value = typeof rule === 'string' ? rule : rule?.value;
    if (value && value !== 'unknown') inspectorFact(where, 'Surface', `${humanize(value)}${typeof rule === 'object' && !ruleCoversAll(rule) ? ` · ${inspectorRangeText(rule.between)}` : ''}`);
  });
  placeList(properties.width_rules).forEach(rule => {
    if (numberOrNull(rule?.value) !== null) inspectorFact(where, 'Width', `${rule.value} m${ruleCoversAll(rule) ? '' : ` · ${inspectorRangeText(rule.between)}`}`);
  });
  placeList(properties.speed_limits).forEach(rule => {
    const max = rule?.max_speed, min = rule?.min_speed;
    const text = [max?.value !== undefined ? `${max.value} ${max.unit || ''}`.trim() : '', min?.value !== undefined ? `minimum ${min.value} ${min.unit || ''}`.trim() : ''].filter(Boolean).join(', ');
    const when = [rule?.when?.heading && `${rule.when.heading} direction`, rule?.when?.during, !ruleCoversAll(rule) && inspectorRangeText(rule.between)].filter(Boolean).join(' · ');
    if (text) inspectorFact(where, 'Speed limit', when ? `${text} · ${when}` : text);
  });
  const access = placeList(properties.access_restrictions).filter(rule => rule && typeof rule === 'object');
  const oneWay = access.find(rule => rule.access_type === 'denied' && rule.when?.heading && Object.keys(rule.when).length === 1 && ruleCoversAll(rule));
  if (oneWay) inspectorFact(where, 'Direction', `One-way (${oneWay.when.heading === 'backward' ? 'forward' : 'backward'} only)`);
  access.filter(rule => rule !== oneWay).forEach(rule => inspectorFact(where, 'Access', describeAccessRule(rule)));
  const destinations = [...new Set(placeList(properties.destinations).flatMap(item => placeList(item?.labels)).map(label => label?.value).filter(Boolean))];
  if (destinations.length) {
    where.append(inspectorElement('div', 'place-detail-label', 'Signposted toward'));
    inspectorChips(where, destinations.slice(0, 16));
  }

  // The network around it, read from tiles loaded in the map.
  const loadedSegments = inspectorUnique(inspectorLoaded('transportation', 'segment'));
  const selfId = inspectorFeatureId(feature) ?? properties.id;
  const lineSegments = isRail && name ? loadedSegments.filter(segment => segment.properties?.subtype === 'rail' && englishName(segment.properties) === name) : [];
  if (!lineSegments.some(segment => inspectorFeatureId(segment) === selfId) && feature?.geometry) lineSegments.push(feature);
  const byConnector = connectorSegments(loadedSegments.some(segment => inspectorFeatureId(segment) === selfId) ? loadedSegments : [...loadedSegments, { properties }]);
  if (isRail) {
    const network = inspectorSection(content, 'On the network');
    network.append(inspectorElement('p', 'feature-section-intro', 'Read from the map data loaded around this view. Pan along the line to see more of it.'));
    const { stations, order } = lineStations(lineSegments, properties.class, loadedSegments, name);
    const stationTags = stations.map(item => inspectorTags(item.feature.properties));
    inspectorFact(network, 'Network', mostCommon(stationTags.map(tags => tags.network))[0]);
    inspectorFact(network, 'Operator', mostCommon(stationTags.map(tags => tags.operator))[0]);
    const lineIds = new Set(lineSegments.map(inspectorFeatureId));
    const meeting = new Map();
    for (const segment of lineSegments) {
      for (const item of placeList(segment.properties?.connectors)) {
        for (const other of byConnector.get(item?.connector_id) || []) {
          const otherName = englishName(other.properties);
          if (lineIds.has(inspectorFeatureId(other)) || other.properties?.subtype !== 'rail' || !otherName || otherName === name) continue;
          if (!meeting.has(otherName)) meeting.set(otherName, other);
        }
      }
    }
    if (meeting.size) {
      network.append(inspectorElement('div', 'place-detail-label', 'Joins or branches to'));
      for (const [otherName, other] of meeting) inspectorButton(network, otherName, humanize(other.properties?.class || 'rail'), () => showInspector(other));
    }
    network.append(inspectorElement('div', 'place-detail-label', stations.length ? `Stations near it in view (${stations.length}, ${order})` : 'Stations'));
    if (!stations.length) network.append(inspectorElement('p', 'place-detail-empty', 'No stations are loaded near this line. Turn on the transit infrastructure layer, or zoom in, to list them.'));
    stations.forEach(({ feature: station }) => {
      const tags = inspectorTags(station.properties);
      const detail = [humanize(station.properties.class), tags['railway:ref'] && `Code ${tags['railway:ref']}`, tags.wheelchair === 'yes' ? 'Step-free' : ''].filter(Boolean).join(' · ');
      inspectorButton(network, englishName(station.properties) || 'Unnamed station', detail, () => showInspector(station));
    });
  }

  const connections = inspectorSection(content, 'Connections');
  const connectors = placeList(properties.connectors).filter(item => item && typeof item === 'object');
  const connectorFeatures = inspectorLoaded('transportation', 'connector');
  if (!connectors.length) connections.append(inspectorElement('p', 'place-detail-empty', 'No connector references are included in this tile.'));
  else {
    connections.append(inspectorElement('p', 'feature-section-intro', `${connectors.length} connection point${connectors.length === 1 ? '' : 's'} along this ${noun}, and what meets there`));
    connectors.forEach((connector, index) => {
      const at = numberOrNull(connector.at);
      const position = at === 0 ? 'Start' : at === 1 ? 'End' : at === null ? `Point ${index + 1}` : `${Math.round(at * 1000) / 10}% along`;
      const card = inspectorElement('div', 'feature-connector-card');
      card.append(inspectorElement('strong', '', position));
      const others = (byConnector.get(connector.connector_id) || []).filter(other => inspectorFeatureId(other) !== selfId && other.properties !== properties);
      const continues = name && others.some(other => englishName(other.properties) === name);
      const labels = [...new Set(others.filter(other => !name || englishName(other.properties) !== name).map(other => segmentLabel(other.properties)))];
      const text = [continues ? `${name} continues` : '', labels.length ? `meets ${labels.join(', ')}` : ''].filter(Boolean).join(' · ');
      card.append(inspectorElement('span', 'feature-meets', text ? text[0].toUpperCase() + text.slice(1) : others.length ? 'Continues' : !map ? '' : at === 0 || at === 1 ? 'Dead end: nothing loaded meets here' : 'Nothing else loaded meets here'));
      if (connector.connector_id) card.append(inspectorElement('span', 'feature-ref', connector.connector_id));
      const linked = connectorFeatures.find(item => inspectorFeatureId(item) === connector.connector_id);
      if (linked) {
        const button = inspectorElement('button', 'feature-connector-open', 'View connector ↗');
        button.type = 'button';
        button.addEventListener('click', () => showInspector(linked));
        card.append(button);
      }
      connections.append(card);
    });
  }
  if (isRoad) renderTurnRestrictions(content, properties, selfId);
}

function inspectorRelatedSegments(connectorId) {
  if (!connectorId) return [];
  return inspectorUnique(inspectorLoaded('transportation', 'segment'))
    .filter(feature => placeList(feature.properties?.connectors).some(item => item?.connector_id === connectorId));
}

function renderConnectorInspector(properties, feature, content) {
  const summary = inspectorElement('div', 'place-summary');
  summary.append(inspectorElement('span', 'place-summary-label', 'NETWORK CONNECTOR'));
  summary.append(inspectorElement('strong', 'place-summary-category', 'Physical connection point'));
  content.append(summary);
  const section = inspectorSection(content, 'Connected lines');
  section.append(inspectorElement('p', 'feature-description', 'A connector is where segments join: a junction, a switch between tracks, or a point where a road or line changes its details.'));
  const coordinates = feature.geometry?.type === 'Point' ? feature.geometry.coordinates : null;
  if (Array.isArray(coordinates) && coordinates.length >= 2) inspectorFact(section, 'Location', `${Number(coordinates[1]).toFixed(5)}°, ${Number(coordinates[0]).toFixed(5)}°`);
  const related = inspectorRelatedSegments(properties.id || feature.id);
  if (!related.length) section.append(inspectorElement('p', 'place-detail-empty', 'No connected segments are loaded in the current map tiles.'));
  else inspectorFact(section, 'Segments here', String(related.length));
  related.forEach(segment => inspectorButton(section, segmentLabel(segment.properties),
    [segment.properties?.subtype, segment.properties?.class].filter(Boolean).map(humanize).join(' · '), () => showInspector(segment)));
  renderJunctionTurnRestrictions(content, properties.id || feature.id);
}

// ---- Turn restrictions ------------------------------------------------------------------------------------------
// A road's prohibited_transitions list the moves it forbids: from this road, through a connector, onto the roads in
// `sequence`. The map marks each such junction; the inspector spells out the moves and draws them.
function turnRestrictionWho(when = {}) {
  return [...placeList(when.mode), ...placeList(when.using), ...placeList(when.recognized)].filter(item => typeof item === 'string')
    .map(item => accessWords[item] || humanize(item.replace(/^as_/, '')).toLowerCase());
}

function turnRestrictionRules(properties) {
  return placeList(properties?.prohibited_transitions).filter(rule => rule && typeof rule === 'object' && placeList(rule.sequence).length);
}

function describeTurnRestriction(rule, fromId, segmentsById) {
  const steps = placeList(rule.sequence);
  const names = steps.map(step => { const target = segmentsById.get(step?.segment_id); return target ? segmentLabel(target.properties) : 'a road outside the loaded map'; });
  const title = steps.length === 1 && steps[0]?.segment_id === fromId ? 'No U-turn' : `No turn onto ${names.join(', then ')}`;
  const when = rule.when || {};
  const who = turnRestrictionWho(when);
  const detail = [
    when.heading === 'forward' ? 'Travelling along the drawn direction' : when.heading === 'backward' ? 'Travelling against the drawn direction' : '',
    who.length ? `applies to ${who.join(', ')}` : 'applies to everyone',
    when.during ? String(when.during) : '',
    !ruleCoversAll(rule) ? inspectorRangeText(rule.between) : '',
  ].filter(Boolean).join(' · ');
  return { title, detail };
}

const turnSegmentsById = segments => { const byId = new Map(); for (const segment of segments) { const id = inspectorFeatureId(segment); if (id && !byId.has(id)) byId.set(id, segment); } return byId; };

// Draws the road a restriction starts on and the roads it forbids. Called with no ids to clear it.
function setTurnHighlight(fromIds = [], toIds = []) {
  const source = map?.getSource?.('turn-highlight');
  if (!source) return;
  if (!fromIds.length && !toIds.length) { source.setData(EMPTY_FEATURES); return; }
  const roles = new Map([...fromIds.map(id => [id, 'from']), ...toIds.map(id => [id, 'to'])]);
  const features = inspectorLoaded('transportation', 'segment').filter(segment => roles.has(inspectorFeatureId(segment)) && segment.geometry)
    .map(segment => ({ type: 'Feature', geometry: segment.geometry, properties: { role: roles.get(inspectorFeatureId(segment)) } }));
  source.setData({ type: 'FeatureCollection', features });
}

function renderTurnRestrictions(content, properties, selfId) {
  const rules = turnRestrictionRules(properties);
  if (!rules.length) return;
  const section = inspectorSection(content, 'Turn restrictions');
  section.append(inspectorElement('p', 'feature-section-intro', `${rules.length} move${rules.length === 1 ? '' : 's'} not allowed from this road. Drawn on the map: this road in yellow, where you can't go in red.`));
  const segmentsById = turnSegmentsById(inspectorLoaded('transportation', 'segment'));
  const toIds = new Set();
  for (const rule of rules) {
    const { title, detail } = describeTurnRestriction(rule, selfId, segmentsById);
    const target = segmentsById.get(placeList(rule.sequence).at(-1)?.segment_id);
    placeList(rule.sequence).forEach(step => step?.segment_id && step.segment_id !== selfId && toIds.add(step.segment_id));
    if (target && inspectorFeatureId(target) !== selfId) inspectorButton(section, title, detail, () => showInspector(target));
    else {
      const card = inspectorElement('div', 'feature-connector-card');
      card.append(inspectorElement('strong', '', title));
      card.append(inspectorElement('span', 'feature-meets', detail));
      section.append(card);
    }
  }
  setTurnHighlight(selfId ? [selfId] : [], [...toIds]);
}

function renderJunctionTurnRestrictions(content, connectorId) {
  if (!connectorId) return;
  const segments = inspectorLoaded('transportation', 'segment');
  const segmentsById = turnSegmentsById(segments);
  const moves = [];
  for (const segment of segmentsById.values()) {
    for (const rule of turnRestrictionRules(segment.properties)) if (placeList(rule.sequence)[0]?.connector_id === connectorId) moves.push({ segment, rule });
  }
  if (!moves.length) return;
  const section = inspectorSection(content, 'Turn restrictions here');
  section.append(inspectorElement('p', 'feature-section-intro', `${moves.length} move${moves.length === 1 ? '' : 's'} not allowed at this junction. Drawn on the map: the road you come from in yellow, where you can't go in red.`));
  const fromIds = new Set(), toIds = new Set();
  for (const { segment, rule } of moves) {
    const fromId = inspectorFeatureId(segment);
    fromIds.add(fromId);
    placeList(rule.sequence).forEach(step => step?.segment_id && step.segment_id !== fromId && toIds.add(step.segment_id));
    const { title, detail } = describeTurnRestriction(rule, fromId, segmentsById);
    inspectorButton(section, `From ${segmentLabel(segment.properties)}: ${title.replace(/^No/, 'no')}`, detail, () => showInspector(segment));
  }
  setTurnHighlight([...fromIds], [...toIds].filter(id => !fromIds.has(id)));
}

// The junction markers: one per connector that some loaded road forbids a move through. Rebuilt when the map settles.
let turnMarkerKey = '';
function updateTurnRestrictionMarkers() {
  const source = map?.getSource?.('turn-restrictions');
  if (!source) return;
  const clear = () => { if (turnMarkerKey) { turnMarkerKey = ''; source.setData(EMPTY_FEATURES); } };
  if (!layerVisibility()['turn-restrictions'] || map.getZoom() < 15) { clear(); return; }
  let segments, connectors;
  const vias = new Map();
  try { segments = map.querySourceFeatures('transportation', { sourceLayer: 'segment', filter: ['has', 'prohibited_transitions'] }) || []; } catch { segments = []; }
  for (const segment of segments) for (const rule of turnRestrictionRules(segment.properties)) {
    const via = placeList(rule.sequence)[0]?.connector_id;
    if (via) vias.set(via, true);
  }
  if (!vias.size) { clear(); return; }
  try { connectors = map.querySourceFeatures('transportation', { sourceLayer: 'connector', filter: ['in', ['get', 'id'], ['literal', [...vias.keys()]]] }) || []; } catch { connectors = []; }
  const points = new Map();
  for (const connector of connectors) {
    const id = inspectorFeatureId(connector);
    if (id && !points.has(id) && connector.geometry?.type === 'Point') points.set(id, connector.geometry.coordinates);
  }
  const key = [...points.keys()].sort().join();
  if (key === turnMarkerKey) return;
  turnMarkerKey = key;
  source.setData({ type: 'FeatureCollection', features: [...points].map(([id, coordinates]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties: { id } })) });
}

function openTurnJunction(marker) {
  const id = marker.properties?.id;
  const loaded = inspectorLoaded('transportation', 'connector').find(item => inspectorFeatureId(item) === id);
  showInspector(loaded || { type: 'Feature', source: 'transportation', __inspectorLayer: 'connector', geometry: marker.geometry, properties: { id } });
}

// Icons drawn on a canvas: the one-way arrow is a signed-distance image so the palette can colour it.
function addMapIcon(id) {
  if (!map || map.hasImage(id) || !['oneway-arrow', 'no-turn'].includes(id)) return;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (id === 'oneway-arrow') {
    canvas.width = 48; canvas.height = 28;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.moveTo(4, 10); ctx.lineTo(26, 10); ctx.lineTo(26, 2); ctx.lineTo(44, 14); ctx.lineTo(26, 26); ctx.lineTo(26, 18); ctx.lineTo(4, 18);
    ctx.closePath(); ctx.fill();
  } else {
    canvas.width = 36; canvas.height = 36;
    ctx.fillStyle = '#d93a32'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(18, 18, 15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.fillRect(9, 15, 18, 6);
  }
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  map.addImage(id, { width: canvas.width, height: canvas.height, data: image.data }, { pixelRatio: 2, sdf: id === 'oneway-arrow' });
}

// ---- Source tags and links --------------------------------------------------------------------------------------
const yesNo = value => value === 'yes' ? 'Yes' : value === 'no' ? 'No' : humanize(value);
const wheelchairText = value => ({ yes: 'Step-free access', no: 'Not wheelchair accessible', limited: 'Partly accessible', designated: 'Designed for wheelchairs' })[value] || humanize(value);
// OpenStreetMap tags worth reading in plain words, in the order they are shown.
const inspectorTagFacts = [
  ['official_name', 'Official name'], ['short_name', 'Short name'], ['alt_name', 'Also called'],
  ['operator', 'Operator'], ['network', 'Network'], ['brand', 'Brand'], ['owner', 'Owner'],
  ['railway:ref', 'Station code'], ['ref', 'Reference'], ['local_ref', 'Local reference'],
  ['platforms', 'Platforms'], ['opening_hours', 'Hours'], ['start_date', 'Opened or built'],
  ['wheelchair', 'Accessibility', wheelchairText], ['shelter', 'Shelter', yesNo], ['bench', 'Bench', yesNo],
  ['departures_board', 'Departure board', yesNo], ['passenger_information_display', 'Live arrivals display', yesNo],
  ['tactile_paving', 'Tactile paving', yesNo], ['lit', 'Lit at night', yesNo], ['covered', 'Covered', yesNo],
  ['capacity', 'Capacity'], ['fee', 'Fee', yesNo], ['access', 'Access', humanize], ['location', 'Location', humanize],
  ['level', 'Floor level'], ['ele', 'Elevation (m)'], ['material', 'Material', humanize], ['phone', 'Phone'], ['description', 'Description'],
];
const transitModes = [['subway', 'Subway'], ['train', 'Train'], ['light_rail', 'Light rail'], ['tram', 'Tram'], ['monorail', 'Monorail'], ['bus', 'Bus'], ['trolleybus', 'Trolleybus'], ['ferry', 'Ferry']];

function inspectorTagDetails(section, tags, skip = []) {
  let count = 0;
  for (const [key, label, format] of inspectorTagFacts) {
    if (skip.includes(key) || tags[key] === undefined || tags[key] === '') continue;
    if (inspectorFact(section, label, format ? format(String(tags[key])) : String(tags[key]))) count++;
  }
  return count;
}

function inspectorLinks(content, properties, tags) {
  const links = [];
  if (/^Q\d+$/.test(properties.wikidata || '')) links.push(['Wikidata', `https://www.wikidata.org/wiki/${properties.wikidata}`]);
  const wiki = /^([a-z-]{2,12}):(.+)$/.exec(tags.wikipedia || '');
  if (wiki) links.push(['Wikipedia', `https://${wiki[1]}.wikipedia.org/wiki/${encodeURIComponent(wiki[2].replaceAll(' ', '_'))}`]);
  for (const raw of [tags.website, tags['contact:website']]) {
    try { const url = new URL(raw); if (['http:', 'https:'].includes(url.protocol)) links.push(['Website', url.href]); } catch { /* Not a link. */ }
  }
  if (!links.length) return;
  const section = inspectorSection(content, 'Learn more');
  links.forEach(([label, href]) => {
    const link = inspectorElement('a', 'place-social-link');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.append(inspectorElement('span', 'place-social-type', label));
    link.append(inspectorElement('span', 'place-social-url', href.replace(/^https?:\/\/(www\.)?/, '')));
    link.append(inspectorElement('span', 'place-social-arrow', '↗'));
    section.append(link);
  });
}

function renderInfrastructureInspector(properties, feature, content) {
  const tags = inspectorTags(properties);
  const isTransit = properties.subtype === 'transit';
  const section = inspectorSection(content, isTransit ? 'Stop & service' : 'Infrastructure');
  inspectorFact(section, 'Type', properties.class && humanize(properties.class));
  inspectorFact(section, 'Group', properties.subtype && humanize(properties.subtype));
  inspectorFact(section, 'Height', properties.height !== undefined && properties.height !== null ? `${properties.height} m` : null);
  inspectorFact(section, 'Surface', properties.surface && humanize(properties.surface));
  if (properties.level !== undefined && properties.level !== null && Number(properties.level) !== 0) inspectorFact(section, 'Level', levelText(properties.level));
  if (isTransit) {
    const modes = transitModes.filter(([key]) => tags[key] === 'yes').map(([, label]) => label);
    inspectorFact(section, 'Serves', modes.join(', '));
    const routes = String(tags.route_ref || '').split(/[;,]/).map(value => value.trim()).filter(Boolean);
    if (routes.length) {
      section.append(inspectorElement('div', 'place-detail-label', `Routes stopping here (${routes.length})`));
      inspectorChips(section, routes);
    }
    const isStation = RAIL_STATION_CLASSES.includes(properties.class) || ['subway', 'train', 'light_rail', 'tram'].some(key => tags[key] === 'yes');
    const anchor = geometryAnchor(feature?.geometry);
    if (isStation && anchor) {
      const lines = new Map();
      for (const segment of inspectorUnique(inspectorLoaded('transportation', 'segment'))) {
        const lineName = englishName(segment.properties);
        if (segment.properties?.subtype !== 'rail' || !lineName || lines.has(lineName) || !stationRailClasses(properties).includes(segment.properties.class)) continue;
        if (geometryPaths(segment.geometry).some(path => path.length && metersToPath(anchor, path) <= STATION_DISTANCE_M)) lines.set(lineName, segment);
      }
      if (lines.size) {
        section.append(inspectorElement('div', 'place-detail-label', 'Lines at this station'));
        for (const [lineName, segment] of lines) inspectorButton(section, lineName, humanize(segment.properties.class || 'rail'), () => showInspector(segment));
      }
    }
    if (!routes.length && !isStation) section.append(inspectorElement('p', 'place-detail-empty', 'This stop lists no routes. Overture infrastructure has no direct link to transit lines, so only routes in the source tags appear.'));
  }
  const details = inspectorSection(content, 'Details');
  if (!inspectorTagDetails(details, tags, properties.height !== undefined ? ['height'] : [])) details.append(inspectorElement('p', 'place-detail-empty', 'No further details are recorded for this feature.'));
  inspectorLinks(content, properties, tags);
}

// ---- Buildings ------------------------------------------------------------------------------------------------
// A click on a building part opens the whole building. Its parts, the places and addresses inside its outline, and
// whether it stands on a construction site all come from tiles loaded in the map.
function inspectorBuilding(feature, type, lngLat = null) {
  const own = feature.properties || {};
  let properties = own, pieces = feature.geometry ? [feature.geometry] : [];
  let clickedPartId = null, parentMissing = false;
  const buildings = inspectorLoaded('buildings', 'building');
  if (type === 'building_part') {
    clickedPartId = own.id ?? feature.id ?? null;
    const parent = own.building_id ? buildings.filter(item => item.properties?.id === own.building_id) : [];
    if (parent.length) { properties = parent[0].properties; pieces = parent.map(item => item.geometry).filter(Boolean); }
    else parentMissing = true;
  } else {
    const id = own.id ?? feature.id;
    pieces.push(...buildings.filter(item => item.properties?.id === id).map(item => item.geometry).filter(Boolean));
  }
  const buildingId = parentMissing ? own.building_id : properties.id ?? feature.id;
  const parts = buildingId ? inspectorUnique(inspectorLoaded('buildings', 'building_part').filter(item => item.properties?.building_id === buildingId)).map(item => item.properties) : [];
  if (clickedPartId !== null && !parts.some(part => part.id === clickedPartId)) parts.push(own);
  parts.sort((a, b) => featureTop(b) - featureTop(a));
  const inside = item => { const point = geometryAnchor(item.geometry); return point && pieces.some(piece => pointInPolygonGeometry(point, piece)); };
  const places = pieces.length ? inspectorUnique(inspectorLoaded('places', 'place').filter(inside)) : [];
  const addresses = pieces.length ? inspectorUnique(inspectorLoaded('addresses', 'address').filter(inside)).map(item => item.properties) : [];
  const anchor = Array.isArray(lngLat) ? lngLat : geometryAnchor(pieces[0]);
  const siteFeature = anchor ? inspectorLoaded('base', 'land_use').find(item => (item.properties?.subtype === 'construction' || item.properties?.class === 'construction') && pointInPolygonGeometry(anchor, item.geometry)) : null;
  const site = siteFeature ? { name: englishName(siteFeature.properties) } : null;
  const street = address => [address.number, address.street].filter(Boolean).join(' ');
  const title = englishName(properties) || (parentMissing ? '' : parts.map(englishName).find(Boolean)) || street(addresses[0] || {})
    || (properties.class ? humanize(properties.class) : properties.subtype ? `${humanize(properties.subtype)} building` : 'Building');
  return { properties, part: type === 'building_part' ? own : null, type: parentMissing ? 'building_part' : 'building', buildingId, parts, clickedPartId, parentMissing, places, addresses, site, title };
}

function metres(value) { const n = numberOrNull(value); return n === null ? '' : `${Math.round(n * 10) / 10} m`; }

function partSpan(part) {
  if (numberOrNull(part.height) === null) return 'height not recorded';
  const base = featureBase(part);
  return base > 0 ? `${metres(base)} to ${metres(featureTop(part))} up` : `${metres(featureTop(part))} tall`;
}

function colourSwatch(target, colour) {
  if (!/^#[0-9a-f]{3,8}$/i.test(String(colour || ''))) return;
  const swatch = inspectorElement('span', 'feature-swatch');
  swatch.style.background = colour;
  swatch.setAttribute('aria-hidden', 'true');
  target.append(swatch);
}

const roofFacadeFields = [['Roof shape', 'roof_shape', humanize], ['Roof height', 'roof_height', metres], ['Roof faces', 'roof_direction', value => `${value}°`],
  ['Ridge runs', 'roof_orientation', value => value === 'across' ? 'Across the longest side' : 'Along the longest side'], ['Roof colour', 'roof_color'], ['Roof material', 'roof_material', humanize],
  ['Facade colour', 'facade_color'], ['Facade material', 'facade_material', humanize]];

function inspectorRoofFacade(target, properties) {
  let count = 0;
  for (const [label, key, format] of roofFacadeFields) {
    const value = properties[key];
    if (value === undefined || value === null || value === '') continue;
    const row = inspectorFact(target, label, format ? format(value) : String(value));
    if (!row) continue;
    count++;
    if (key.endsWith('_color')) colourSwatch(row.children[row.children.length - 1], value);
  }
  return count;
}

function renderBuildingInspector(info, content) {
  const { properties, parts, clickedPartId, parentMissing } = info;
  const summary = inspectorElement('div', 'place-summary');
  summary.append(inspectorElement('span', 'place-summary-label', parentMissing ? 'BUILDING PART' : 'BUILDING'));
  const use = properties.class || properties.subtype;
  if (use) summary.append(inspectorElement('strong', 'place-summary-category', humanize(use)));
  if (properties.subtype && properties.class && properties.subtype !== properties.class) summary.append(inspectorElement('span', 'place-status', humanize(properties.subtype)));
  if (parts.length > 1 || (parts.length && !parentMissing)) summary.append(inspectorElement('span', 'place-status', `${parts.length} part${parts.length === 1 ? '' : 's'}`));
  content.append(summary);

  const form = inspectorSection(content, 'Function & structure');
  if (parentMissing) form.append(inspectorElement('p', 'feature-section-intro', 'This is one part of a larger building whose main record has not loaded yet. Pan or zoom slightly to load it.'));
  inspectorFact(form, 'Function', properties.subtype && humanize(properties.subtype));
  if (properties.class !== properties.subtype) inspectorFact(form, 'Specific type', properties.class && humanize(properties.class));
  const heights = parts.map(part => numberOrNull(part.height)).filter(value => value !== null);
  const ownHeight = numberOrNull(properties.height);
  const source = properties['@height_source'];
  if (ownHeight !== null) inspectorFact(form, 'Height', `${metres(ownHeight)}${source ? ` · from ${source}` : ''}`);
  else if (heights.length) inspectorFact(form, 'Height', `${metres(Math.max(...heights))} · tallest part`);
  else inspectorFact(form, 'Height', `Not recorded · drawn at ${metres(featureTop(properties))}`);
  const floors = numberOrNull(properties.num_floors) ?? (parts.length ? Math.max(...parts.map(part => numberOrNull(part.num_floors) ?? -1)) : -1);
  if (floors !== null && floors >= 0) inspectorFact(form, 'Floors above ground', `${floors}${numberOrNull(properties.num_floors) === null ? ' · tallest part' : ''}`);
  inspectorFact(form, 'Floors below ground', properties.num_floors_underground ?? '');
  if (numberOrNull(properties.min_height) > 0) inspectorFact(form, 'Starts at', `${metres(properties.min_height)} above ground`);
  if (numberOrNull(properties.min_floor) > 0) inspectorFact(form, 'Starts on floor', properties.min_floor);
  if (inspectorTrue(properties.is_underground)) inspectorFact(form, 'Placement', 'Entirely underground');
  if (!parentMissing) inspectorFact(form, 'Parts', parts.length ? `${parts.length} · listed below` : inspectorTrue(properties.has_parts) ? 'Yes · not loaded in this view' : 'One solid shape');
  inspectorFact(form, 'Outline from', properties['@geometry_source']);
  if (info.addresses.length) inspectorFact(form, 'Address', [...new Set(info.addresses.map(address => [address.number, address.street].filter(Boolean).join(' ')).filter(Boolean))].join(' · '));

  const roof = inspectorSection(content, 'Roof & facade');
  let roofCount = inspectorRoofFacade(roof, properties);
  const tally = key => mostCommon(parts.map(part => part[key])).map(value => `${humanize(value)} ×${parts.filter(part => part[key] === value).length}`);
  if (parts.length > 1) {
    for (const [label, key] of [['Roofs across parts', 'roof_shape'], ['Facades across parts', 'facade_material']]) {
      const values = tally(key);
      if (!values.length) continue;
      roof.append(inspectorElement('div', 'place-detail-label', label));
      inspectorChips(roof, values);
      roofCount++;
    }
  }
  if (!roofCount) roof.append(inspectorElement('p', 'place-detail-empty', 'No roof or facade details are recorded.'));

  if (parts.length) {
    const list = inspectorSection(content, `Parts (${parts.length})`);
    list.append(inspectorElement('p', 'feature-section-intro', `Pieces that make up its 3D shape, tallest first.${clickedPartId !== null ? ' The part you clicked is open.' : ''}`));
    parts.forEach((part, index) => {
      const selected = clickedPartId !== null && part.id === clickedPartId;
      const card = inspectorElement('details', `feature-part${selected ? ' is-selected' : ''}`);
      if (selected) card.open = true;
      const head = inspectorElement('summary');
      head.append(inspectorElement('strong', '', englishName(part) || `Part ${index + 1}${selected ? ' · you clicked this' : ''}`));
      const meta = [partSpan(part), numberOrNull(part.num_floors) !== null && `${part.num_floors} floors`, part.roof_shape && `${humanize(part.roof_shape).toLowerCase()} roof`, part.facade_material && `${humanize(part.facade_material).toLowerCase()} facade`].filter(Boolean);
      head.append(inspectorElement('span', '', meta.join(' · ')));
      card.append(head);
      const body = inspectorElement('div', 'feature-part-body');
      if (numberOrNull(part.height) !== null) inspectorFact(body, 'Top', `${metres(part.height)} above ground`);
      if (featureBase(part) > 0) inspectorFact(body, 'Bottom', `${metres(featureBase(part))} above ground`);
      inspectorFact(body, 'Floors', part.num_floors ?? '');
      inspectorFact(body, 'Floors below', part.num_floors_underground ?? '');
      if (numberOrNull(part.min_floor) > 0) inspectorFact(body, 'Starts on floor', part.min_floor);
      if (inspectorTrue(part.is_underground)) inspectorFact(body, 'Placement', 'Underground');
      inspectorRoofFacade(body, part);
      inspectorFact(body, 'Height from', part['@height_source']);
      const record = placeList(part.sources).map(item => osmRecordUrl(item?.record_id)).find(Boolean);
      if (record) inspectorLink(body, 'feature-source-link', record, 'Open this part on OpenStreetMap ↗');
      card.append(body);
      list.append(card);
    });
  }

  if (info.places.length) {
    const section = inspectorSection(content, `Inside (${info.places.length})`);
    section.append(inspectorElement('p', 'feature-section-intro', 'Places whose location falls within this building’s outline.'));
    info.places.slice(0, 20).forEach(place => {
      const taxonomy = parseProperty(place.properties?.taxonomy) || {};
      inspectorButton(section, englishName(place.properties) || 'Unnamed place', humanize(taxonomy.primary || place.properties?.basic_category || 'place'), () => showInspector(place));
    });
    if (info.places.length > 20) section.append(inspectorElement('p', 'place-detail-empty', `And ${info.places.length - 20} more.`));
  }
}

function renderOtherInspector(type, properties, feature, parent, content) {
  if (type === 'segment') { renderSegmentInspector(properties, feature, content); return; }
  if (type === 'connector') { renderConnectorInspector(properties, feature, content); return; }
  if (type === 'building' || type === 'building_part') { renderBuildingInspector(inspectorBuilding({ ...feature, properties }, type), content); return; }
  const summary = inspectorElement('div', 'place-summary');
  summary.append(inspectorElement('span', 'place-summary-label', humanize(type).toUpperCase()));
  const classification = properties.class || properties.subtype;
  if (classification) summary.append(inspectorElement('strong', 'place-summary-category', humanize(classification)));
  content.append(summary);

  if (type === 'infrastructure') renderInfrastructureInspector(properties, feature, content);
  else if (type === 'address') {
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
    if (inspectorTrue(properties.is_disputed)) inspectorFact(section, 'Boundary', 'Disputed or approximate');
    if (inspectorTrue(properties.is_land)) inspectorFact(section, 'Extent', 'Land area');
    if (inspectorTrue(properties.is_territorial)) inspectorFact(section, 'Extent', 'Territorial area');
    inspectorLinks(content, properties, {});
  } else {
    const section = inspectorSection(content, type === 'bathymetry' ? 'Underwater terrain' : type === 'water' ? 'Water feature' : type === 'land_cover' ? 'Surface cover' : type === 'land_use' ? 'Land use' : 'Land & terrain');
    inspectorFact(section, 'Type', properties.subtype && humanize(properties.subtype));
    inspectorFact(section, 'Class', properties.class && humanize(properties.class));
    if (type === 'land_use') inspectorFact(section, 'Shown as', landUseFamilyById[landUseFamilyOf(properties)].label);
    if (type === 'land_cover') inspectorFact(section, 'Shown as', landCoverItems.find(item => item[0] === properties.subtype)?.[1]);
    inspectorFact(section, 'Depth', properties.depth !== undefined ? `${properties.depth} m` : null);
    inspectorFact(section, 'Elevation', properties.elevation !== undefined ? `${properties.elevation} m` : null);
    inspectorFact(section, 'Surface', properties.surface && humanize(properties.surface));
    if (properties.level !== undefined && properties.level !== null && Number(properties.level) !== 0) inspectorFact(section, 'Level', levelText(properties.level));
    if (properties.is_intermittent !== undefined) inspectorFact(section, 'Intermittent', inspectorTrue(properties.is_intermittent) ? 'Yes' : 'No');
    if (properties.is_salt !== undefined) inspectorFact(section, 'Salt water', inspectorTrue(properties.is_salt) ? 'Yes' : 'No');
    const tags = inspectorTags(properties);
    inspectorTagDetails(section, tags, ['level']);
    inspectorLinks(content, properties, tags);
  }
}

function showInspector(feature, lngLat = null) {
  setTurnHighlight();
  let properties = feature.properties || {};
  let type = properties.__overture_type || feature.sourceLayer || feature.__inspectorLayer || feature.layer?.['source-layer'] || 'feature';
  const building = type === 'building' || type === 'building_part' ? inspectorBuilding(feature, type, lngLat) : null;
  if (building) { properties = building.properties; type = building.type; }
  const addressName = type === 'address' ? [properties.number, properties.street].filter(Boolean).join(' ') : '';
  const routeName = type === 'segment' ? placeList(properties.routes).find(route => route?.name)?.name : '';
  const fallbackName = humanize(properties.class || properties.subtype || type);
  const name = building?.title || englishName(properties) || routeName || addressName || properties.name || fallbackName;
  document.getElementById('inspector-type').textContent = `${feature.source === 'place-results' ? 'places' : feature.source || 'OVERTURE'} / ${type}`.toUpperCase();
  document.getElementById('inspector-title').textContent = name;
  const content = document.getElementById('inspector-content');
  content.replaceChildren();
  content.scrollTop = 0;
  document.getElementById('inspector').classList.add('place-inspector');
  const status = featureStatus(type, properties, { site: building?.site });
  if (status) inspectorStatusBanner(content, status);
  if (type === 'place') renderPlaceInspector(properties, content);
  else if (building) renderBuildingInspector(building, content);
  else renderOtherInspector(type, properties, feature, null, content);
  if (type !== 'place') inspectorSources(properties, content);
  inspectorAllFields(properties, building && !building.parentMissing ? { id: building.buildingId } : feature, content);
  const note = document.createElement('p'); note.className = 'detail-note';
  note.textContent = 'Related features (parts, stations, connections) come from the map data loaded around this view. Zoom closer for more detail.';
  content.append(note);
  document.getElementById('inspector').classList.remove('hidden');
}

function rgbFromHex(value, fallback = '#899a9c') {
  const hex = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value || '') ? value.slice(1) : fallback.slice(1);
  const full = hex.length === 3 ? [...hex].map(char => char + char).join('') : hex;
  return [0, 2, 4].map(offset => parseInt(full.slice(offset, offset + 2), 16) / 255);
}

function categorySelected(category, buildingClass) {
  return isSelectedCategory('buildings', category) && classSelected('buildings', buildingClass);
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
// Every Overture RoofShape is in one of these two lists (tested). Unmeshed shapes keep a flat top at full height.
const ROOF_SHAPES = new Set(['pyramidal', 'skillion', 'gabled', 'hipped', 'half_hipped', 'gambrel', 'mansard', 'saltbox', 'dome', 'spherical', 'round', 'onion']);
const UNMESHED_ROOF_SHAPES = ['flat', 'sawtooth'];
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
  return featureBase(p) + (span === null ? DEFAULT_BUILDING_HEIGHT : span * FLOOR_HEIGHT + (numberOrNull(p.roof_height) ?? 0));
}

// Mirrors the shapedRoofRise style expression, so walls stop exactly where the roof mesh starts.
function roofRise(p) {
  const span = featureTop(p) - featureBase(p), recorded = numberOrNull(p.roof_height);
  return recorded > 0 ? Math.min(recorded, span) : Math.min(span * 0.6, Math.max(1.2, Math.min(4, span * 0.22)));
}

function heightIsEstimated(p) { return numberOrNull(p.height) === null; }

function roofSpec(p) {
  if (!ROOF_SHAPES.has(p.roof_shape) || p.is_underground === true || p.has_parts === true) return null;
  const height = featureTop(p), rise = roofRise(p);
  if (!(rise > 0.05)) return null;
  if (p.roof_shape === 'skillion' && numberOrNull(p.roof_direction) === null) return null;
  return { shape: p.roof_shape, rise, eave: height - rise, estimated: !(numberOrNull(p.roof_height) > 0) };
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
  // An estimated roof is low and approximate, so it gets a coarser grid.
  const cell = spec.estimated ? Math.max(Math.max(maxX - minX, maxY - minY) / 14, 1.5) : Math.max(Math.max(maxX - minX, maxY - minY) / 24, 0.75);
  const nx = Math.ceil((maxX - minX) / cell), ny = Math.ceil((maxY - minY) / cell);
  if (nx * ny > 2500) return null;
  const segments = outer.map((a, i) => [a, outer[(i + 1) % outer.length]]);
  const distance = pt => { let d = Infinity; for (const [a, b] of segments) d = Math.min(d, segmentDistance(pt, a, b)); return d; };
  const pieces = [];
  let deepest = 0;
  for (let i = 0; i < nx; i++) {
    const x0 = minX + i * cell, x1 = x0 + cell;
    const column = clipRing(clipRing(outer, pt => pt[0] - x0), pt => x1 - pt[0]);
    if (column.length < 3) continue;
    for (let j = 0; j < ny; j++) {
      const y0 = minY + j * cell, y1 = y0 + cell;
      let poly = clipRing(column, pt => pt[1] - y0);
      poly = clipRing(poly, pt => y1 - pt[1]);
      if (poly.length < 3 || Math.abs(ringArea(poly)) < 1e-4) continue;
      const mesh = triangulateRings([poly]);
      if (!mesh) return null;
      mesh.depths = mesh.points.map(distance);
      pieces.push(mesh);
      for (const depth of mesh.depths) deepest = Math.max(deepest, depth);
    }
  }
  if (deepest < 0.5 || !pieces.length) return null;
  const profile = roofProfile(spec.shape);
  const out = { roof: [], wall: [], smooth: CURVED_ROOFS.has(spec.shape) };
  for (const mesh of pieces) {
    for (let i = 0; i < mesh.triangles.length; i += 3) {
      out.roof.push([0, 1, 2].map(k => { const index = mesh.triangles[i + k], pt = mesh.points[index]; return [pt[0], pt[1], spec.rise * profile(Math.min(1, mesh.depths[index] / deepest))]; }));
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
  if (state.buildingColor === 'height' || state.buildingColor === 'roof_shape') return formColor(p);
  if (state.buildingColor === 'facade_color' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(p.facade_color || '')) return recordedHexColor(p.facade_color);
  if (state.buildingColor === 'facade_material') { const found = facadeMaterials.find(item => item[0] === p.facade_material); if (found) return featureColor(found[1]); }
  return roofPaintHex(p, parent);
}

function roofColorHex(p, parent) {
  if (roofColorsShown()) {
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(p.roof_color || '')) return recordedHexColor(p.roof_color);
    const material = roofMaterials.find(([name]) => name === p.roof_material);
    if (material) return featureColor(material[1]);
  }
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
      if (!heightSelected(p)) continue;
      const cacheKey = `${p.id}|${roofSignature(pieceGeometry)}|${spec.shape}|${spec.rise}|${spec.estimated}|${p.roof_direction}|${p.roof_orientation}`;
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
      const shades = mesh.shades ||= roofShades(mesh.roof, mesh.smooth);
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
  const roofs = map && shapedRoofLayer && roofsWanted();
  if (!roofs && shapedRoofLayer?.vertexCount) shapedRoofLayer.rebuild([], new Map());
  if (!map || !shapedRoofLayer || !layerVisibility()['building-extrusions']) return;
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
  setBuildingBases(findBuildingBases(buildings, parts));
  if (roofs) shapedRoofLayer.rebuild([...buildings, ...parts], parents);
}

// The app always starts on VETTED_RELEASE, the release this build was tested against. Visitors never follow Overture's
// newest release on their own, because that would bypass the refresh gates. The one exception is when Overture has
// deleted the vetted release's tiles (it keeps about three releases). A map error then checks for that, and only then
// switches to the current release. The switch is remembered only until a newer build ships its own vetted release.
const RELEASE_PATTERN = /^\d{4}-\d{2}-\d{2}\.\d+$/;
const RELEASE_OVERRIDE_KEY = 'ctos-release-override';
function startRelease() {
  try {
    localStorage.removeItem(LEGACY_RELEASE_CACHE_KEY);
    const saved = JSON.parse(localStorage.getItem(RELEASE_OVERRIDE_KEY) || 'null');
    if (saved?.vetted === VETTED_RELEASE && RELEASE_PATTERN.test(saved.release || '')) return saved.release;
    localStorage.removeItem(RELEASE_OVERRIDE_KEY);
  } catch (error) { console.warn('Release override unavailable:', error); }
  return VETTED_RELEASE;
}

async function fetchLatestRelease(timeout = 5500) {
  const response = await fetch('https://stac.overturemaps.org/catalog.json', { credentials: 'omit', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error('STAC unavailable');
  const catalog = await response.json();
  if (!RELEASE_PATTERN.test(catalog?.latest || '')) throw new Error('Unexpected STAC release');
  return catalog.latest;
}

// true when the release's tiles exist, false when Overture has removed them; throws when the network cannot tell.
async function releaseHasTiles(release) {
  const viaProxy = usingTileProxy();
  const response = await fetch(`${tileRoot()}/${release}/base.pmtiles`, { headers: { Range: 'bytes=0-0' }, credentials: 'omit', signal: AbortSignal.timeout(4000) });
  await response.body?.cancel();
  if (viaProxy && tileProxyExhausted(response)) return releaseHasTiles(release);
  if (response.ok) return true;
  // S3 answers 403 or 404 for a removed release; 410 Gone is accepted too, as CDNs in front of it may send that.
  if (response.status === 403 || response.status === 404 || response.status === 410) return false;
  throw new Error(`Tile probe returned HTTP ${response.status}`);
}

const RELEASE_RECOVERY_KEY = 'ctos-release-recovery';
async function recoverRelease() {
  try {
    if (sessionStorage.getItem(RELEASE_RECOVERY_KEY)) return;
    sessionStorage.setItem(RELEASE_RECOVERY_KEY, '1');
    if (await releaseHasTiles(activeRelease)) return; // the release is fine; the error was a network or tile problem
    const latest = await fetchLatestRelease(4000);
    if (latest === activeRelease || !(await releaseHasTiles(latest))) return;
    localStorage.setItem(RELEASE_OVERRIDE_KEY, JSON.stringify({ vetted: VETTED_RELEASE, release: latest }));
    location.reload();
  } catch (error) { console.warn('Release recovery unavailable:', error); }
}

function setStatus(text, visible = true) {
  const element = document.getElementById('map-status');
  element.textContent = text;
  element.classList.toggle('hidden', !visible);
}

// ---- Tile loading bar ------------------------------------------------------
// The slim bar under the header runs from the moment the map starts loading data until it is idle (fully drawn), and
// fills by the share of tiles in view that MapLibre has finished parsing. Downloads alone are not enough: tiles read
// from the cache arrive at once, and most of the wait is the worker parsing them. It appears only when loading takes
// longer than TILE_PROGRESS_SHOW_MS, so small pans over loaded tiles do not flash it.
const TILE_PROGRESS_SHOW_MS = 120;
const TILE_PROGRESS_HIDE_MS = 250;
const TILE_PROGRESS_POLL_MS = 100;
const tileProgress = { loading: false, shown: 0, showTimer: null, hideTimer: null, poll: null };

// Share of in-view tiles that are loaded, from MapLibre internals (v6 tile managers); null when they are not there.
function inViewTileFraction() {
  const managers = map?.style?.tileManagers;
  if (!managers) return null;
  let total = 0;
  let ready = 0;
  for (const manager of Object.values(managers)) {
    const tiles = manager?._inViewTiles?.getAllTiles?.();
    if (!tiles) return null;
    for (const tile of tiles) { total++; if (tile.state === 'loaded' || tile.state === 'errored') ready++; }
  }
  return total ? ready / total : null;
}

function startTileProgress() {
  const bar = document.getElementById('tile-progress');
  const p = tileProgress;
  if (!bar || p.loading) return;
  clearTimeout(p.hideTimer);
  p.loading = true;
  p.shown = 0.1;
  bar.style.setProperty('--progress', String(p.shown));
  p.showTimer = setTimeout(() => { p.showTimer = null; if (p.loading) bar.classList.add('active'); }, TILE_PROGRESS_SHOW_MS);
  p.poll = setInterval(updateTileProgress, TILE_PROGRESS_POLL_MS);
}

function updateTileProgress() {
  const bar = document.getElementById('tile-progress');
  const p = tileProgress;
  if (!bar || !p.loading) return;
  if (map?.loaded() && !map.isMoving()) { finishTileProgress(); return; } // in case idle came before this pass
  const fraction = inViewTileFraction();
  // Without a fraction, creep towards 90% the way a browser's page-load bar does.
  const target = fraction === null ? p.shown + (0.9 - p.shown) * 0.05 : 0.1 + 0.85 * fraction;
  p.shown = Math.max(p.shown, Math.min(0.95, target)); // never moves backwards while one load runs
  bar.style.setProperty('--progress', String(p.shown));
}

function finishTileProgress() {
  const bar = document.getElementById('tile-progress');
  const p = tileProgress;
  if (!bar || !p.loading) return;
  p.loading = false;
  clearInterval(p.poll);
  clearTimeout(p.showTimer);
  p.showTimer = null;
  if (!bar.classList.contains('active')) return;
  bar.style.setProperty('--progress', '1');
  p.hideTimer = setTimeout(() => bar.classList.remove('active'), TILE_PROGRESS_HIDE_MS);
}

// ---- Persistent tile cache -------------------------------------------------
// Overture's S3 bucket sends no Cache-Control header, so browsers rarely reuse its byte-range responses.
// This PMTiles source keeps every range it downloads (headers, directories, tile bytes) in the Cache API.
const TILE_CACHE_NAME = 'groundwork-pmtiles-v1';
const TILE_CACHE_MAX_ENTRIES = 5000;
const TILE_CACHE_TRIM_TO = 4000;
const TILE_FETCH_RETRIES = 3;
const TILE_RETRY_BASE_MS = 500;
// PMTiles stores neighbouring tiles side by side, so the tiles of one view are usually a few runs of bytes. Ranges
// asked for within TILE_MERGE_WINDOW_MS of each other (one map update, or one prefetch pass) that are at most
// TILE_MERGE_GAP bytes apart are fetched as one request, up to TILE_MERGE_MAX bytes. Measured on London, New York and
// Mumbai views with the prefetch ring, this needs 3-5x fewer requests (each one counts against the proxy's daily
// quota), and the gap adds under 100 KB. A larger cap saves a few more requests but holds every tile in a merged
// response back until all of it has arrived.
const TILE_MERGE_WINDOW_MS = 15;
const TILE_MERGE_GAP = 32 * 1024;
const TILE_MERGE_MAX = 4 * 1024 * 1024;
// Download queue, shared by all six archives: at most TILE_MAX_IN_FLIGHT requests run at once, and the rest wait.
// When one finishes, the waiting request with the lowest score goes next: its size in bytes, minus
// TILE_AGING_BYTES_PER_MS for every millisecond it has waited, plus TILE_PREFETCH_PENALTY if only prefetch wants it.
// So small tiles go first, but a big tile the map needs (a 1.7 MB zoom 8 base tile near Toronto) is not starved: after
// about 1.7 s it beats newly asked-for small ones. Low-zoom base tiles can be huge (17.6 MB at zoom 4 over the Great
// Lakes). Because requests wait here, the ones for views zoomed past are usually still queued when the map cancels
// them, and are dropped with no download and no proxy request. Once sent, a request runs to the end.
// A request over TILE_HOLD_FREE_BYTES also waits a short hold before it may go, even with slots free: each MB over
// waits 1 s, up to TILE_HOLD_MAX_MS. Otherwise, starting a flight or a zoom out, the map's first ask for the huge
// zoom 4-6 tiles it is only passing (65 MB of zoom 5 base tiles leaving Toronto, measured) goes out at once.
const TILE_MAX_IN_FLIGHT = 8;
const TILE_AGING_BYTES_PER_MS = 1024 * 1024 / 1000; // 1 MB per second waited
const TILE_PREFETCH_PENALTY = 4 * 1024 * 1024;
const TILE_HOLD_FREE_BYTES = 1024 * 1024;
const TILE_HOLD_MAX_MS = 2000;
const tileJobs = [];
let tileRequestsInFlight = 0;
let tileHoldTimer = null;
function tileJobReadyAt({ group, queuedAt }) {
  return queuedAt + Math.min(Math.max(0, (group.end - group.start - TILE_HOLD_FREE_BYTES) / TILE_AGING_BYTES_PER_MS), TILE_HOLD_MAX_MS);
}
function tileJobScore({ group, queuedAt }, now) {
  const prefetchOnly = group.items.every(item => item.meta.priority !== 'high');
  return (group.end - group.start) - (now - queuedAt) * TILE_AGING_BYTES_PER_MS + (prefetchOnly ? TILE_PREFETCH_PENALTY : 0);
}
// Queues a merged group. A range aborted while it waits leaves the group; a group with no ranges left is dropped.
function enqueueTileJob(source, group) {
  const job = { source, group, queuedAt: Date.now(), detach: [] };
  for (const item of group.items) {
    if (!item.signal) continue;
    const onAbort = () => {
      const index = group.items.indexOf(item);
      if (index < 0) return;
      group.items.splice(index, 1);
      item.reject(item.signal.reason ?? new DOMException('Aborted', 'AbortError'));
      if (!group.items.length) { const at = tileJobs.indexOf(job); if (at >= 0) tileJobs.splice(at, 1); }
    };
    item.signal.addEventListener('abort', onAbort, { once: true });
    job.detach.push(() => item.signal.removeEventListener('abort', onAbort));
  }
  tileJobs.push(job);
  pumpTileJobs();
}
function pumpTileJobs() {
  clearTimeout(tileHoldTimer);
  tileHoldTimer = null;
  while (tileRequestsInFlight < TILE_MAX_IN_FLIGHT && tileJobs.length) {
    const now = Date.now();
    let best = -1, nextReady = Infinity;
    for (let i = 0; i < tileJobs.length; i++) {
      const readyAt = tileJobReadyAt(tileJobs[i]);
      if (readyAt > now) { nextReady = Math.min(nextReady, readyAt); continue; }
      if (best < 0 || tileJobScore(tileJobs[i], now) < tileJobScore(tileJobs[best], now)) best = i;
    }
    if (best < 0) { tileHoldTimer = setTimeout(pumpTileJobs, nextReady - now); return; }
    const [job] = tileJobs.splice(best, 1);
    for (const detach of job.detach) detach();
    const { group } = job;
    // Ranges dropped while waiting shrink the request to the ones still wanted.
    group.start = Math.min(...group.items.map(item => item.offset));
    group.end = Math.max(...group.items.map(item => item.offset + item.length));
    tileRequestsInFlight++;
    job.source.sendGroup(group).finally(() => { tileRequestsInFlight--; pumpTileJobs(); });
  }
}

// The proxy marks every response it sends with x-tile-proxy. A /tiles/ response without it came from Cloudflare
// itself: the account's daily Functions quota (100,000 requests on Workers Free) is used up, and Cloudflare is serving
// a static page or an error page instead. Tiles then come straight from S3 until the quota resets at midnight UTC.
function tileProxyExhausted(response) {
  if (response.headers.get('x-tile-proxy') === '1') return false;
  const midnight = new Date();
  midnight.setUTCHours(24, 0, 0, 0);
  tileDirectUntil = midnight.getTime();
  try { localStorage.setItem(TILE_DIRECT_UNTIL_KEY, String(tileDirectUntil)); } catch {}
  console.warn(`Tile proxy answered without its marker (HTTP ${response.status}); loading tiles directly from S3 until ${midnight.toISOString()}`);
  return true;
}
class TileProxyExhausted extends Error {}

function isRetryableTileError(error) {
  if (error?.name === 'AbortError') return false;
  if (error instanceof TypeError) return true; // "Failed to fetch": connection dropped or reset
  const status = Number(/\b(\d{3})\b/.exec(String(error?.message || ''))?.[1]);
  return status === 429 || (status >= 500 && status < 600);
}

class CachingSource {
  constructor(url) {
    this.url = url;
    this.network = new globalThis.pmtiles.FetchSource(url.replace(TILE_ROOT, S3_TILE_ROOT));
    this.mustReload = false;
    this.inflight = new Map();
    this.queue = [];
    this.flushTimer = null;
    this.cachePromise = globalThis.caches ? globalThis.caches.open(TILE_CACHE_NAME).catch(() => null) : Promise.resolve(null);
  }
  getKey() { return this.url; }
  cacheRequest(offset, length) { return new Request(`https://tile-cache.invalid/${encodeURIComponent(this.url)}/${offset}-${length}`); }
  async getBytes(offset, length, signal, etag) {
    // Prefetch downloads ask the browser for low priority, so tiles in view (high) are served first. Directory reads
    // come through pmtiles' own signal and keep the browser's default.
    const priority = signal && signal === prefetchController?.signal ? 'low' : 'high';
    const cache = await this.cachePromise;
    const request = this.cacheRequest(offset, length);
    if (!cache) return this.sharedFetch(null, request, offset, length, signal, etag, priority);
    try {
      const hit = await cache.match(request);
      if (hit) {
        const cachedEtag = hit.headers.get('x-etag') || undefined;
        if (!etag || !cachedEtag || etag === cachedEtag) return { data: await hit.arrayBuffer(), etag: cachedEtag };
      }
    } catch (error) { console.warn('Tile cache read failed:', error); }
    signal?.throwIfAborted();
    return this.sharedFetch(cache, request, offset, length, signal, etag, priority);
  }
  // Concurrent callers (map tiles and prefetch) share one download. When every caller has aborted, a download still
  // waiting for its merge pass is dropped, but one already sent runs to the end and is cached: that request has already
  // counted against the proxy's daily quota, and the tile is usually next to where the map is going.
  // A download prefetch queued at low priority is raised to high if the map asks for it before it is sent.
  sharedFetch(cache, request, offset, length, signal, etag, priority = 'high') {
    if (signal?.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const key = request.url;
    let entry = this.inflight.get(key);
    if (!entry) {
      const controller = new AbortController();
      entry = { controller, refs: 0, sent: false, priority };
      const sentEntry = entry;
      entry.promise = this.mergedFetch(offset, length, controller.signal, etag, () => { sentEntry.sent = true; }, entry).then(result => {
        this.store(cache, request, result);
        return result;
      }).finally(() => { if (this.inflight.get(key) === entry) this.inflight.delete(key); });
      entry.promise.catch(() => {});
      this.inflight.set(key, entry);
    } else if (priority === 'high') entry.priority = 'high';
    entry.refs++;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (--entry.refs <= 0 && !entry.sent) { entry.controller.abort(); if (this.inflight.get(key) === entry) this.inflight.delete(key); }
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      entry.promise.then(
        result => { signal?.removeEventListener('abort', onAbort); resolve({ ...result, data: result.data.slice(0) }); },
        error => { signal?.removeEventListener('abort', onAbort); reject(error); },
      );
    });
  }
  // Queues a range for the next merge pass (see TILE_MERGE_GAP). Each range is still cached under its own key.
  // A range aborted before the pass is dropped; once sent (onSent), its signal is ignored and the download finishes.
  // `meta.priority` is read when the pass runs; a merged request is high priority if any range in it is.
  mergedFetch(offset, length, signal, etag, onSent, meta = { priority: 'high' }) {
    return new Promise((resolve, reject) => {
      this.queue.push({ offset, length, signal, etag, onSent, meta, resolve, reject });
      this.flushTimer ??= setTimeout(() => this.flushQueue(), TILE_MERGE_WINDOW_MS);
    });
  }
  flushQueue() {
    this.flushTimer = null;
    const groups = [];
    let group = null;
    for (const item of this.queue.splice(0).sort((a, b) => a.offset - b.offset)) {
      if (item.signal?.aborted) { item.reject(item.signal.reason ?? new DOMException('Aborted', 'AbortError')); continue; }
      const end = item.offset + item.length;
      // The header read at offset 0 stays alone: its 416 recovery in proxyGetBytes and FetchSource expects that range.
      if (group && group.start > 0 && item.etag === group.etag && item.offset - group.end <= TILE_MERGE_GAP && end - group.start <= TILE_MERGE_MAX) {
        group.items.push(item);
        group.end = Math.max(group.end, end);
      } else {
        groups.push(group = { start: item.offset, end, etag: item.etag, items: [item] });
      }
    }
    for (const group of groups) enqueueTileJob(this, group);
  }
  sendGroup({ start, end, etag, items }) {
    for (const item of items) item.onSent?.();
    const priority = items.some(item => item.meta.priority === 'high') ? 'high' : 'low';
    return this.fetchWithRetry(start, end - start, undefined, etag, priority).then(
      result => { for (const item of items) item.resolve({ ...result, data: result.data.slice(item.offset - start, item.offset - start + item.length) }); },
      error => { for (const item of items) item.reject(error); },
    );
  }
  // Retries transient failures (dropped connections, S3 5xx/429) with backoff; aborts and other errors pass straight through.
  // A request the proxy cannot serve because the daily quota is used up is sent again straight to S3 at once.
  // `priority` reaches only the proxy path: pmtiles' FetchSource, used for direct S3, takes no fetch options.
  async fetchWithRetry(offset, length, signal, etag, priority) {
    for (let attempt = 0; ; attempt++) {
      try {
        return usingTileProxy() ? await this.proxyGetBytes(offset, length, signal, etag, priority) : await this.network.getBytes(offset, length, signal, etag);
      } catch (error) {
        if (error instanceof TileProxyExhausted) { attempt--; continue; }
        if (signal?.aborted || attempt >= TILE_FETCH_RETRIES || !isRetryableTileError(error)) throw error;
        const delay = TILE_RETRY_BASE_MS * 2 ** attempt * (0.75 + Math.random() * 0.5);
        console.warn(`Tile fetch failed (${error?.message || error}); retry ${attempt + 1}/${TILE_FETCH_RETRIES} in ${Math.round(delay)} ms`);
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, delay);
          const onAbort = () => { clearTimeout(timer); reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); };
          signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
    }
  }
  // pmtiles' FetchSource.getBytes, plus the proxy marker check; FetchSource does not expose response headers.
  async proxyGetBytes(offset, length, signal, etag, priority) {
    const headers = new Headers({ range: `bytes=${offset}-${offset + length - 1}` });
    const ua = globalThis.navigator?.userAgent || '';
    const cache = this.mustReload ? 'reload' : (/Windows/.test(ua) && /Chrome|Chromium|Edg|OPR|Brave/.test(ua) ? 'no-store' : undefined);
    let response = await fetch(this.url, { signal, cache, headers, priority });
    if (tileProxyExhausted(response)) { await response.body?.cancel(); throw new TileProxyExhausted(); }
    if (offset === 0 && response.status === 416) {
      const range = response.headers.get('content-range');
      if (!range?.startsWith('bytes */')) throw new Error('Missing content-length on 416 response');
      headers.set('range', `bytes=0-${Number(range.slice(8)) - 1}`);
      response = await fetch(this.url, { signal, cache: 'reload', headers, priority });
      if (tileProxyExhausted(response)) { await response.body?.cancel(); throw new TileProxyExhausted(); }
    }
    let responseEtag = response.headers.get('etag');
    if (responseEtag?.startsWith('W/')) responseEtag = null;
    if (response.status === 416 || (etag && responseEtag && responseEtag !== etag)) {
      this.mustReload = true;
      throw new globalThis.pmtiles.EtagMismatch(`Server returned non-matching ETag ${etag}`);
    }
    if (response.status >= 300) throw new Error(`Bad response code: ${response.status}`);
    const size = response.headers.get('content-length');
    if (response.status === 200 && (!size || Number(size) > length)) {
      await response.body?.cancel();
      throw new Error('Server returned no content-length header or content-length exceeding request.');
    }
    return { data: await response.arrayBuffer(), etag: responseEtag || undefined };
  }
  async store(cache, request, result) {
    if (!cache) return;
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
// Below this zoom there is no prefetch. Low-zoom tiles cover whole regions and can be huge (Overture's zoom 4 base tile
// over the Great Lakes is 17.6 MB, zoom 5 is 7.5 MB), so a ring of them is tens of MB that slows the first zoom in.
const PREFETCH_MIN_ZOOM = 7;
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

// Themes some layer will actually draw at this zoom: hidden layers and layers outside their zoom range (addresses
// below 15, say) do not count, so the prefetcher never downloads data the map is not showing.
function visibleThemes(style = map.getStyle(), zoom = map.getZoom()) {
  const themes = new Set();
  for (const layer of style.layers || []) {
    if (!layer.source || !archives.has(layer.source) || layer.layout?.visibility === 'none') continue;
    if (zoom < (layer.minzoom ?? 0) || zoom >= (layer.maxzoom ?? 24)) continue;
    themes.add(layer.source);
  }
  return [...themes];
}

async function runPrefetch() {
  if (!map || !archives.size || navigator.connection?.saveData) return;
  prefetchController?.abort();
  if (map.getZoom() < PREFETCH_MIN_ZOOM) return;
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
    // Every tile is asked for at once, so CachingSource can merge neighbours into a few requests (TILE_MERGE_GAP);
    // tiles already cached, such as the ones in view, cost no request.
    await Promise.all(jobs.map(({ archive, tile }) => archive.getZxy(tile.z, tile.x, tile.y, controller.signal).catch(() => {})));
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

// First-visit welcome. "Don't show me this again" is remembered in localStorage; any way of closing saves the choice.
const WELCOME_HIDDEN_KEY = 'ctos-welcome-hidden';
// Shown once ever, when the first welcome is closed: the first tiles of a visit are the slow ones.
const FIRST_VISIT_NOTE_KEY = 'ctos-first-visit-note-shown';
const FIRST_VISIT_NOTE_MS = 25000;
function showFirstVisitNote() {
  const note = document.getElementById('first-visit-note');
  if (!note) return;
  try {
    if (localStorage.getItem(FIRST_VISIT_NOTE_KEY) === '1') return;
    localStorage.setItem(FIRST_VISIT_NOTE_KEY, '1');
  } catch { return; } // storage blocked: it could not be shown only once
  const hide = () => { clearTimeout(timer); note.hidden = true; };
  const timer = setTimeout(hide, FIRST_VISIT_NOTE_MS);
  note.querySelector('.first-visit-close')?.addEventListener('click', hide, { once: true });
  note.hidden = false;
}
function openWelcome() {
  const dialog = document.getElementById('welcome');
  if (!dialog?.showModal) return;
  try { if (localStorage.getItem(WELCOME_HIDDEN_KEY) === '1') return; } catch { /* storage blocked: show it */ }
  dialog.addEventListener('close', () => {
    showFirstVisitNote();
    if (!document.getElementById('welcome-hide').checked) return;
    try { localStorage.setItem(WELCOME_HIDDEN_KEY, '1'); } catch { /* private browsing */ }
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog || event.target.closest('[data-welcome-close]')) dialog.close();
  });
  dialog.showModal();
}

async function main() {
  openWelcome();
  await loadOvertureSchema();
  buildControls(); bindControls(); renderTaxonomy();
  if (!globalThis.pmtiles?.Protocol) { setStatus('PMTiles library could not load. Check your connection.'); return; }
  const release = startRelease();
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
    // Opens in 3D over Lower Manhattan, looking north at the World Trade Center and the Financial District towers.
    center: [-74.0118, 40.7112],
    zoom: 15.1,
    pitch: 52,
    bearing: 20,
    projection: { type: 'globe' },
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
    // Always apply: several layers start hidden in the style and the defaults turn them on.
    stateChangedBeforeStyleLoad = false;
    applyState();
    schedulePlaceUpdate();
  });
  map.once('render', () => setStatus('', false));
  map.once('load', () => setStatus('', false));
  setTimeout(() => { if (!hadTileError && map?.getLayer('roads')) setStatus('', false); }, 12000);
  map.on('error', event => {
    console.error('Map error:', event.error);
    if (!hadTileError) { hadTileError = true; void recoverRelease(); setStatus(`Some map data did not load. Check your connection or try another city. (${String(event.error?.message || event.error || 'unknown error').slice(0, 160)})`); }
  });
  map.on('dataloading', startTileProgress);
  map.on('idle', finishTileProgress);
  map.on('movestart', cancelPrefetch);
  map.on('idle', schedulePrefetch);
  map.on('idle', updateTurnRestrictionMarkers);
  map.on('styleimagemissing', event => addMapIcon(event.id));
  map.on('idle', () => document.dispatchEvent(new Event('ctos:idle')));
  const updateCoordinates = () => {
    const { lat, lng } = map.getCenter();
    document.getElementById('view-coordinates').textContent = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? 'E' : 'W'}`;
  };
  updateCoordinates();
  map.on('move', updateCoordinates);
  map.on('moveend', () => { scheduleRoofUpdate(); schedulePlaceUpdate(); validateRegionFocus(); });
  map.on('zoomend', schedulePlaceUpdate);
  map.on('sourcedata', event => {
    if (event.sourceId === 'buildings') scheduleRoofUpdate();
    if (event.sourceId === 'places') schedulePlaceUpdate();
  });
  map.on('click', event => {
    if (transitClick(event)) return;
    const junction = map.getLayer('turn-restrictions') && map.queryRenderedFeatures(event.point, { layers: ['turn-restrictions'] })[0];
    if (junction) { openTurnJunction(junction); return; }
    const layerIds = ['places', 'facility-points', 'facility-lines', 'facility-areas', 'building-part-roof-caps', 'building-roof-caps', 'building-bases', 'building-part-shaped-pick', 'building-shaped-pick', 'building-part-shaped-walls', 'building-shaped-walls', 'building-part-extrusions', 'building-extrusions', 'building-part-footprints', 'building-footprints', 'connectors', 'rail', 'roads', 'ferries', 'addresses', 'division-areas', 'division-boundaries', 'water-points', 'waterway-labels', 'water-body-labels', 'water-lines', 'water-fill', 'bathymetry', 'land-points', 'land-lines', 'land-detail-labels', 'land-use-points', 'land-use-lines', 'land-use', 'land-cover'].filter(id => map.getLayer(id));
    const hits = map.queryRenderedFeatures(event.point, { layers: layerIds });
    if (hits.length) showInspector(hits[0], [event.lngLat.lng, event.lngLat.lat]);
  });
  map.on('mousemove', event => {
    const hits = map.queryRenderedFeatures(event.point, { layers: ['turn-restrictions', 'transit-stations', 'transit-stops', 'transit-lines', 'transit-ferry-lines', 'places', 'building-footprints', 'building-part-footprints', 'building-extrusions', 'building-part-extrusions', 'building-shaped-walls', 'building-part-shaped-walls', 'building-shaped-pick', 'building-part-shaped-pick', 'building-bases', 'building-roof-caps', 'building-part-roof-caps', 'roads', 'rail', 'water-points', 'water-lines', 'connectors', 'facility-points'].filter(id => map.getLayer(id)) });
    map.getCanvas().style.cursor = hits.length ? 'pointer' : '';
  });
}

main().catch(error => { console.error(error); setStatus('Map could not start. Check your connection and reload.'); });
