# Changelog

Written by `scripts/changelog.mjs` from the git history on each `npm version`.

## 0.8.0 · 2026-12-12

- **Burn parquet: GeoStriker's soft normalisation of the whole file**
  A "Burn parquet" button next to Export reads every page of the file
  (filters ignored), normalises it with GeoStriker's apply_map ported to
  core/burn.js (snake_case names, blanks and zero-as-missing to null,
  numbers-as-text cast, feature_absent flags, _key columns with aliases,
  empty columns dropped) and saves <stem>_burned.parquet with the file's
  CRS (core/projjson.js: GeoParquet PROJJSON, UTM WGS 84 / ETRS89; else
  lon/lat) and the geostriker metadata block.
  
  Rules come from GeoStriker via npm run sync-geostriker; a parity test
  compares the port with GeoStriker's own Python output. Menus now close
  on outside clicks by composedPath, so a re-rendering card stays open.

## 0.7.1 · 2026-12-11

- **BurnParquet v0.7.1**
- **Map: table peek in a strip under the map**
  Tables are usually wide, so the peek moves from the right side to the
  bottom: one header row (count, Open in Table, hide) and the rows at full
  width. The map and its bottom cards make room; toggling is unchanged.

## 0.7.0 · 2026-12-11

- **0.7.0**
- **Map: table peek beside the map**
  A toggled panel on the right of the map shows the first rows in view
  (core/view.js peekRows); a row click selects it, "Open in Table" switches
  tabs through the new ctx.showTab(id). The e2e export check now waits for
  the menu to fill.

## 0.6.0 · 2026-12-10

- **BurnParquet v0.6.0**
- **GeoPackage peek; repair a missing or wrong CRS from the map**
  - .gpkg reader: first feature layer through a small read-only SQLite page reader, CRS from gpkg_spatial_ref_sys, other layers listed; sample parcels_utm19s.gpkg
  - CRS card on the map (EPSG code, UTM zone, proj4, WKT, PROJJSON), remembered per file; setCrs use case and a 'geo' store change

## 0.5.0 · 2026-12-10

- **BurnParquet v0.5.0**
- **Columnar rows, map time slider, lighter install**
  - rows are stored by column (core/columns.js): numbers and dates in
    Float64Array, repeated text as dictionary codes, booleans as bytes;
    each row is a tiny object with shared getters, so panels read
    row[col] as before. 4.6x less memory on a 200k x 10 sensor table.
    Pages append to one table per file; CSV is typed into columns on open
    and its line strings are freed as it goes
  - map time slider for items over time (core/replay.js): each item at
    its last reading at or before the chosen time, trails for moving
    items, play / pause / latest, colours keep one range over the replay
  - new sample: buoys_drifting.parquet (4 drifting buoys, 5 days)
  - Playwright moved to test/e2e/package.json, installed only by
    npm run e2e (node_modules 115 MB -> 96 MB); Dependabot watches it

## 0.4.0 · 2026-12-10

- **BurnParquet v0.4.0**
- **Overview histograms; files without a CRS drawn in their own coordinates**
  - overview: every measure card shows its histogram (bars, mean marked,
    range and count on hover; one bar per value for small whole numbers)
  - a file with no usable CRS (no .prj, crs null, or a code that cannot be
    looked up) is drawn in its own coordinates on a blank map (core/geo.js
    localFrame) instead of not at all; cursor, bbox, paste and copy use the
    file's coordinates; GeoJSON export and the swapped lon/lat check skip it
  - the map note can be closed

## 0.3.0 · 2026-12-10

- **BurnParquet v0.3.0**
- **Filter bar, data checks, export, By period, open from URL**
  - filter bar: a small expression language (= != > >= < <= ~ !~, in,
    is [not] null, and / or / not, parentheses) with positioned errors;
    one removable chip per filter; item chips and "Only flagged readings"
    in the table
  - data checks in the overview: swapped lon/lat, empty, constant and
    duplicate columns, time steps, gaps, items that stopped early, and
    anomaly flags (rolling median +- 6 MAD) shown on charts and in the table
  - export what you see: CSV (WKT in the file CRS), GeoJSON and
    Parquet / GeoParquet 1.1 (lon/lat); hyparquet-writer is now a runtime
    dependency, loaded on first export
  - "By period" tab: hour to year, per item, mean / min / max / sum /
    count / last, copy as CSV
  - map: bbox summary of the items or rows inside; colour items by their
    trend over the last 7 days
  - open a file from a web address (sidebar box or ?url=): Parquet over
    HTTP range requests, CORS required
  - CSV is parsed as a stream and typed page by page; projected geometry
    is stored once and loadMore projects only the new rows
  - core/app.js split into core/usecases/; npm version writes CHANGELOG.md

## 0.2.0 · 2026-12-10

- **shapefiles, WKT paste bar, calmer overview, offline world**
  - shapefiles: a .shp with its .dbf/.prj/.cpg (found through the new
    Reader.open(file, { sibling }) option) or a zipped shapefile; CRS from
    the .prj WKT, reprojected by proj4
  - NDJSON / JSON Lines reader, GeoJSON features one per line
  - map: paste bar for WKT / EWKT / hex WKB, one or several shapes, in
    lon/lat or the file CRS; built-in "Simple world" basemap (Natural Earth
    110m), also the offline fallback; basemap follows the theme's
    --basemap unless picked
  - overview: key facts first (rows, column roles, items, time span,
    where), measure cards; all columns and file details folded
  - charts: LTTB thinning keeps peaks; grid and ticks follow the theme;
    item colours reordered (matte_series) so neighbours contrast
  - inline SVG icons instead of emoji; icon-only map toolbar when narrow
  - tooling: JSDoc type check (tsc) in npm test, size budget in the build,
    Dependabot; macOS launcher in npm run desktop

## 0.1.3 · 2026-12-10

- **drag and drop works in the desktop app**
  - dropped files are read synchronously with getAsFile(), like the file
    input; the entry API (refused by Chromium on some file:// pages) is now
    used only for folders, with a message when a folder cannot be listed
  - dropping several files opens the first readable one
  - e2e test for dropping files on the window

## 0.1.2 · 2026-12-10

- **no automatic grouping without time; sturdier CSV types**
  - items are grouped automatically only when the table has a time column;
    without one, a repeated value (species, common_name) is a category, so
    tree inventories (temporal_panevezys.csv, all_guimaraes.csv) no longer
    collapse to one map point per name
  - grouping by hand without time keeps every row on the map, coloured by
    group
  - CSV types come from each column's first 2,000 non-empty values anywhere
    in the file, so columns filled only further down keep their values;
    n/a, NA, NaN, null, none and - read as empty; a rare typo no longer
    turns a numeric column into text

## 0.1.1 · 2026-12-10

- **coordinates and row ids are not measures or items**
  - core/dataset.js columnRoles: numeric columns split into coordinates
    (lat/lon/latitude/longitude/x/y/easting/northing and their usual
    spellings), row ids (id-like name, unique per row) and measures
  - only measures are charted, averaged per item and offered in "colour by";
    the overview shows coordinates and row ids as a range
  - item detection never groups by coordinate columns, and labels never
    come from them; the "Items by" picker no longer offers them

## 0.1.0 · 2026-12-10

- **detect items in a table, CSV support**
  - core/shape.js: tells one item over time, many items over time and plain
    records apart by scoring candidate columns (e.g. sensor_id x timestamp),
    finds a label column (name for sensor_id), and honours an "Items by"
    override remembered per file
  - fast whole-file item check: after the first page, only the candidate
    columns are read for every row (Source.readColumns, Parquet), so item
    counts cover the file even when the first page holds a single item
  - charts: one line per item with an item bar (all/none/search), real time
    axis with round ticks
  - map: one feature per item at its latest row, coloured like its chart
    line, with a note and legend; fits leave room for toolbar and legend
  - overview: Items block with the detected shape, picker and a row per item
  - CSV/TSV reader: delimiter sniffing, type inference, geometry from
    WKT/EWKT/hex (E)WKB or a lon/lat pair; core/wkt.js parsers
  - samples: soil_sensors_multi.parquet, stations_long_multi.parquet,
    river_gauges_daily.csv

## 0.0.3 · 2026-12-10

- **copy WKT/WKB from the map, multi-hue value ramps**
  - selected feature card on the map: copy its geometry as WKT or WKB (hex),
    in WGS84 or the file's CRS; the drawn bbox also copies as WKB
  - core/wkt.js: GeoJSON to WKT and ISO little-endian WKB, tested
  - colour by value uses multi-hue matte ramps (matte_spectral, water_spectral)
    with 3-9 stops growing with the number of distinct values

## 0.0.2 · 2026-12-10

- **hexagonal architecture, embedded samples, dmsk-knife colours**
  - src/ split into core, ports, adapters, ui, features (map, table, charts,
    overview, record) and shell; main.js is the composition root
  - the single-file build embeds the samples, so "Try the sample data" works
    from the desktop icon
  - charts and map use the dmsk-knife matte palettes; themes in ui/tokens.css
  - tests moved to test/core and test/adapters, plus app, palette and
    architecture (layer import rules) tests
  - local browser tests: npm run e2e (Playwright, file://)
  - CLAUDE.md updated for the new structure

## 0.0.1 · 2026-12-10

- **GeoParquet map, themes and desktop app**
  - Rebuild the viewer as ES modules bundled with esbuild (src/)
  - Read Parquet lazily with hyparquet (10k rows at a time, all codecs)
  - GeoParquet / native GEOMETRY / GeoJSON on a MapLibre map, reprojected
    with proj4: cursor coordinates, draw or type a bbox, bbox filter,
    basemap switcher, colour by column, linked selection
  - Cosmic and Utility themes from the original styles.css / styles2.css,
    plus Ember
  - Single-file build (dist/burnparquet.html) and `npm run desktop` for a
    Windows/Linux desktop shortcut; PWA support when served
  - Sample data, unit tests and a CI build workflow
- **fixed parquet reading parsing long to wide variables inside the parquet**
- **readme updated and files reordered**
- **first version stable**
- **parquet burning ok, style needs to be adjusted**
- **seed started to create a browser parquet easy to explore**
- **Initial commit**
