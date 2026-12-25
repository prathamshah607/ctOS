# ctOS

ctOS is a static, browser-based explorer for [Overture Maps](https://overturemaps.org/) data. Inspect buildings, transportation, water, infrastructure, places, addresses, and other map features in 2D or 3D. MapLibre renders Overture's public PMTiles directly; there is no application server, map API key, or hosted copy of the tiles.

## Quick start

Requirements: a modern browser, Python 3 (or another static file server), and an internet connection. No package install or build step is required.

From this directory:

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000>. Serve the directory over HTTP; opening `index.html` as a local file will not load the data reliably. The page fetches Overture tiles and STAC metadata, and map glyphs from third-party hosts. The Manrope interface font is bundled locally.

Run the automated checks with:

```sh
node --test tests/*.test.cjs
```

## How it works

`index.html`, `styles.css`, and `app.js` make up the interface. `geocoder.mjs`, `geocode-providers.mjs`, and `geocode-cache.mjs` power the city and coordinate search. `overture-schema.json` lists the classes, subtypes and materials the filters offer; both it and `taxonomy.csv` are regenerated weekly from Overture's published schema and taxonomy by `scripts/update.mjs`. When Overture adds a value that one of the hand-written tables in `app.js` does not place yet (a land use family, a road surface, a roof shape that gets a mesh, and so on), the weekly refresh fails, pushes nothing and opens an issue naming the table. Add the value there, then run `node scripts/update.mjs && node --test tests/*.test.cjs` and commit. The same applies to the classes, rail flags and tile fields the transit view rebuilds lines and stations from. The refresh also refuses a taxonomy file the app would misread (a missing parent, a repeated or malformed id, fewer rows than the app accepts), and its browser check opens the transit view in central London with the new tiles. `cities.tsv` is the bundled city index; `taxonomy.csv` is the bundled Places taxonomy. The map uses public Overture PMTiles. Browser storage retains the selected appearance.

You can host the files on any static host that serves them over HTTPS. Keep the directory structure intact so relative paths to fonts, data, and modules resolve. For a production service, generate and host your own tiles: [Overture says its public PMTiles are for inspection and may change or become unavailable without notice](https://docs.overturemaps.org/getting-data/cloud-sources/).

## What is included

- A collapsible sidebar with Buildings, Land use, Regions, Transportation, Infrastructure, Places, and Topography sections. Places opens a dedicated inner sidebar for search, category filters, and results. Transportation separates roadways, railways, transit lines, and other networks while retaining controls for all published Overture feature types in the PMTiles.
- Map appearance presets from jet black through slate and blue to jet white. The original palette remains the default. A chosen preset is saved in the browser and recolors terrain, streets, water, buildings, POIs, labels, and optional layers without resetting the map view or layer filters.
- A searchable, browsable copy of Overture's 2,302-category Places taxonomy (October 2026), with group, category, operating status, confidence and name filters. These are categories within the Places theme, not 2,302 separate map layers. New categories encountered in current tiles are added to the directory. Place results and counts are limited to the current map view. Place tiles begin at zoom 14.
- A Transit view tile. While its panel is open the map shows only transit, and every other layer keeps its settings for when it closes. Rail lines are rebuilt from the loaded tiles, because Overture names each piece of track but carries no route or line colour. Pieces are grouped by name, with track qualifiers such as "(Slow)" or "(Bank Branch)" folded in. A run of unnamed track joins the one line it connects to, while yards, sidings and closed track stay plain grey. Each line gets its stops' recorded colour when two stops agree, otherwise a palette colour it keeps for the visit. Stations join lines by their `line` tag, else by distance, and same-name stations within 500 m form one interchange. The panel lists lines by mode; picking one isolates it and lists its stations in order with their interchanges. Bus routes are listed from bus stops' `route_ref` tags, and picking one highlights its stops, since Overture has no bus route geometry. Ferry routes and terminals, main roads and water are shown for context.
- Waterway and water-body layers with subtype and class filters, labels, and intermittent-water control; optional bathymetry, land details and network connectors.
- Selectable building function and specific building type, road class, rail class, and infrastructure subtype filters. Infrastructure starts on the transport subtypes that mark places (aerialway, airport, bridge, pier, quay, transit); the street-furniture ones, `pedestrian` and `transportation` included, are one tick away, because a dense view holds thousands of kerbs, crossings and bollards. Every other group starts with all of its values ticked.
- A right-hand sidebar holds the fine-grained filters for the layer open on the left: building colour and type, water class, individual infrastructure types (benches, ATMs, bollards…, with counts for the current view) and Places discovery.
- 2D footprints and 3D buildings. A parent `building` gives the outer footprint; its `building_part` features are separate pieces linked by `building_id`. When `has_parts` is true, 3D uses those parts instead of extruding the parent over them. If the parts only cover the upper floors, the parent is drawn below them; if no parts are loaded, the parent is drawn whole. Recorded `height` is used as the ground-relative top and `min_height` as the bottom. If height is missing, or `min_floor` is present without `min_height`, the renderer uses 3.66 metres per floor as a visual estimate, plus the recorded roof height if there is one.
- Land use and Regions are independent cards in the sidebar; Land cover lives in the Topography card with water, bathymetry, land details and addresses. All three share one detail panel with a tab each. Land use colours the ground by what it is used for (16 families, resolved from Overture's `class`, then its `subtype`, so a class Overture adds later still lands in the right family). Land cover shows what the surface is made of. Regions filters countries down to microhoods; picking one outlines it and measures its land use and land cover inside it. Each tab shows the share of mapped area in view.
- Roads can be coloured by class, speed limit, surface, or bridge/tunnel/ramp. The sidebar legend states how much of the road network in view records each attribute, because Overture's speed and surface data is partial.
- Buildings can also be coloured by height (recorded height, or floors at 3.66 m) or roof shape, with a legend and a minimum-height filter.
- Building walls can be coloured by function, a recorded facade colour, or facade material. In the facade colour and facade material modes, roofs use the recorded roof colour, or else a colour for the recorded roof material. In the other modes a roof matches its walls.
- Click a feature to see details arranged for its Overture type. Places show taxonomy, address, links, confidence, and sources; segments show line and route information plus connector positions; connectors show matching segments from loaded tiles; transit infrastructure shows stop classification and any source route tags. Buildings, addresses, divisions, water, land, and bathymetry have their own summaries. Every available tile attribute remains accessible in the expandable details section.
- Focus the search bar to see featured cities, or type a place and choose a result to jump to its coordinates. The browser first searches the bundled 50,000-place city directory. If it finds no match and typing pauses for 300 ms, it searches Nominatim (OpenStreetMap) and shows those results. Nominatim requests have a one-request-per-second browser gate and cached results. You can also enter decimal coordinates as `latitude, longitude` (for example, `28.6139, 77.2090`).

## Data limitations

Overture's published PMTiles are built for inspection and can change between releases. The map opens on `2026-12-16.0`, the release this copy of the app was last tested against. The automatic refresh, which checks for a new release twice a day, moves it forward only after its checks pass, so visitors never get an Overture release the app has not been tested with. Overture keeps only about three releases. If it removes this one's tiles, the app notices on the next map error and switches to Overture's newest release until a refreshed copy is deployed. Public tiles may omit attributes or simplify geometry at lower zooms. Consequently, class coloring may fall back to the “unknown” color until a detailed tile is loaded. Building parts do not carry function fields; the app uses the visible parent building's function when it can match one by `building_id`.

The app does not include legal zoning polygons or live transit schedules; those are not supplied by these Overture themes.

Bus stops and platforms are `base/infrastructure` features. Overture does not define a direct stop-to-line or stop-to-connector relationship in that type, so the inspector shows a stop's routes only when its source tags list them. For rail stations and lines it instead matches stations and tracks by distance in the loaded tiles: a station counts as on a line when the line passes within 120 m and no other line of the same kind passes clearly closer. Clicking a building part opens its parent building, with every loaded part listed. Transportation connectors are linked to segments through each segment's `connectors` array; the inspector resolves connected segments from tiles currently loaded in the map. See Overture's [infrastructure guide](https://docs.overturemaps.org/guides/base/infrastructure/) and [segments and connectors guide](https://docs.overturemaps.org/guides/transportation/segments-and-connectors/).

The browser builds roof meshes for every Overture roof shape except `flat` and `sawtooth`, from zoom 15. A roof with no recorded height is estimated at 22% of the building's height, between 1.2 and 4 metres. Skillion roofs without a direction, most sloped roofs over courtyards, and outlines too complex to mesh stay flat. Below zoom 14 the tiles carry no heights, types or roof details, so 3D buildings are plain 8 metre blocks there. The app does not model individual windows or doors.

## License and credits

The project's original source and documentation are released under the [Apache License 2.0](LICENSE). Bundled third-party assets and external data retain their own licenses; the Apache license does not relicense them.

- Overture map data: © OpenStreetMap contributors, Overture Maps Foundation. Individual Overture themes and sources can have additional conditions; see [Overture attribution and licensing](https://docs.overturemaps.org/attribution/). Keep the attribution visible when deploying a copy.
- `fonts/Manrope-*.ttf`: Copyright 2018 The Manrope Project Authors; [SIL Open Font License 1.1](fonts/OFL.txt).
- `taxonomy.csv`: © Overture Maps Foundation, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It comes from the [official taxonomy explorer](https://docs.overturemaps.org/guides/places/taxonomy-explorer/) for release `2026-10-21.0`; SHA-256: `59eecbf9e24859bcdab459e8efeea673b7fcbab06b45bd1c7067f215b3bc25d4`.
- `cities.tsv`: Data from Bamwor, according to the supplied geocoding archive. [Bamwor's public datasets](https://github.com/bamwor-dev/bamwor-open-data#license) use CC BY 4.0, but the archive does not identify the exact dataset or carry a license manifest. The city index may include GeoNames data, which also requires [GeoNames attribution](https://www.geonames.org/export/).
- MapLibre GL JS 6.23.0, PMTiles 4.5.0, and Earcut 2.2.4 are vendored in `vendor/` (BSD-3-Clause, BSD-3-Clause and ISC respectively); their own licenses apply. See [SECURITY.md](SECURITY.md). Nominatim results are fetched on demand and attributed in the search UI; Nominatim data is © OpenStreetMap contributors.

The Nominatim fallback code was adapted from `geocoding-files.zip`. That archive does not include a license notice. Confirm the archive's code and city-data rights, or replace them with sources of known license, before publishing a release.
