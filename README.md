# ctOS

A static, browser-only Overture Maps explorer. MapLibre renders Overture's public PMTiles directly; there is no application server, map API key, or hosted copy of the tiles.

## Run locally

From this directory:

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000>. The page requires an internet connection for Overture data, MapLibre, PMTiles, and map glyphs. The Manrope interface font is bundled locally. It can be published as static files (for example, on a noncommercial GitHub Pages project).

## What is included

- A collapsible sidebar with Buildings, Transportation, Water, Infrastructure, Places, and Context sections. Places opens a dedicated inner sidebar for search, category filters, and results. Transportation separates roadways, railways, transit lines, and other networks while retaining controls for all published Overture feature types in the PMTiles.
- A searchable, browsable copy of Overture's 2,302-category Places taxonomy (October 2026), with group, category, operating status, confidence and name filters. These are categories within the Places theme, not 2,302 separate map layers. New categories encountered in current tiles are added to the directory. Place results and counts are limited to the current map view. Place tiles begin at zoom 14.
- Waterway and water-body layers with subtype and class filters, labels, and intermittent-water control; optional bathymetry, land details and network connectors.
- Selectable building function and specific building type, road class, rail class, and infrastructure subtype filters.
- 2D footprints and 3D buildings. A parent `building` gives the outer footprint; its `building_part` features are separate pieces linked by `building_id`. When `has_parts` is true, 3D uses those parts instead of extruding the parent over them. Recorded `height` is used as the ground-relative top and `min_height` as the bottom. If height is missing, or `min_floor` is present without `min_height`, the renderer uses 3.2 metres per floor as a visual estimate.
- Building walls can be coloured by function, a recorded facade colour, or facade material. Roofs use the parent building's function colour. Roof colour and material remain available in the inspector, but are not applied to the 3D model.
- Click a feature to see details arranged for its Overture type. Places show taxonomy, address, links, confidence, and sources; segments show line and route information plus connector positions; connectors show matching segments from loaded tiles; transit infrastructure shows stop classification and any source route tags. Buildings, addresses, divisions, water, land, and bathymetry have their own summaries. Every available tile attribute remains accessible in the expandable details section.
- Focus the search bar to see featured cities, or type a place and choose a result to jump to its coordinates. The browser first searches the bundled 50,000-place city directory. If it finds no match and typing pauses for 300 ms, it searches Wikidata and shows those results. If Wikidata finds nothing, it tries Nominatim and shows those results. Nominatim requests have a one-request-per-second browser gate and cached results. You can also enter decimal coordinates as `latitude, longitude` (for example, `28.6139, 77.2090`).

## Data limitations

Overture's published PMTiles are built for inspection and can change between releases. To start the map without waiting for a metadata request, this app uses the last release saved in the browser, or `2026-12-16.0` on a first visit. Once the map loads, it checks Overture STAC and saves the latest release for the next visit. Public tiles may omit attributes or simplify geometry at lower zooms. Consequently, class coloring may fall back to the “unknown” color until a detailed tile is loaded. Building parts do not carry function fields; the app uses the visible parent building's function when it can match one by `building_id`.

The app does not include legal zoning polygons or live transit schedules; those are not supplied by these Overture themes.

Bus stops and platforms are `base/infrastructure` features. Overture does not define a direct stop-to-line or stop-to-connector relationship in that type, so the inspector only shows a route reference when the underlying source tags provide one. Transportation connectors are linked to segments through each segment's `connectors` array; the inspector resolves connected segments from tiles currently loaded in the map. See Overture's [infrastructure guide](https://docs.overturemaps.org/guides/base/infrastructure/) and [segments and connectors guide](https://docs.overturemaps.org/guides/transportation/segments-and-connectors/).

The browser builds sloped meshes for simple convex `skillion` and `pyramidal` roofs when Overture supplies the needed height and direction. Roof heights over 30 metres or 75% of the part's above-base height render flat because the simple mesh produces implausible giant wedges for tower-scale values in some source records. Other roof shapes also use flat extrusions. Overture supplies roof attributes and part footprints, not a complete roof mesh; MapLibre GL JS does not yet render its style specification's roof shape properties. The app does not model individual windows or doors.

Data attribution: © OpenStreetMap contributors and Overture Maps Foundation. See [Overture licensing](https://docs.overturemaps.org/attribution/).

The bundled `taxonomy.csv` is © Overture Maps Foundation, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It comes from the [official taxonomy explorer](https://docs.overturemaps.org/guides/places/taxonomy-explorer/) for release `2026-10-21.0`. Its SHA-256 is `59eecbf9e24859bcdab459e8efeea673b7fcbab06b45bd1c7067f215b3bc25d4`.

The bundled `cities.tsv` comes from the supplied geocoding archive (attributed there to bamwor.com). Wikidata and Nominatim fallback code is adapted from the same archive. Remote results are attributed in the search results; Nominatim data is © OpenStreetMap contributors.
# ctOS
