# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

BurnParquet is a browser-only explorer for Parquet, GeoParquet and JSON/GeoJSON files, with a map. Nothing is uploaded; files are read locally. The main delivery is the self-contained `dist/burnparquet.html`, which works from `file://`. `npm run desktop` copies it to the user's Windows profile (also from WSL) and creates Desktop and Start Menu shortcuts that open it with `msedge --app=file:///…`: no server, so closing the window ends everything. `dist/` is also a static site and an installable PWA, but it is not deployed anywhere (the user's GitHub Pages is used for something else). CI (`.github/workflows/build.yml`) only tests and builds.

## Commands

```bash
npm run dev                         # esbuild watch + serve dist/ on http://localhost:8000 (no service worker in dev)
npm test                            # node:test over test/*.test.mjs
node --test test/geo.test.mjs       # one test file
node --test --test-name-pattern="UTM" "test/*.test.mjs"   # one test by name
npm run build                       # dist/ site + dist/burnparquet.html
npm run samples                     # regenerate samples/ (deterministic)
npm run desktop                     # build + install the desktop shortcut (Windows/WSL via PowerShell, Linux .desktop)
npm run desktop -- --remove         # uninstall it
```

There is no linter. Tests cover the pure modules (`reader`, `geo`, `table.formatCell`, `overview.columnStats`, `record`); DOM/map behaviour has no automated tests, so check it in a browser (`npm run build` and serve `dist/`, or `npm run dev`).

## Architecture

- `src/main.js` owns the single `state` object (rows, columns, `view` = filtered+sorted row indices, selection, bbox, geo layer) and wires the views. Views never talk to each other; they call back into `select(rid, from)` / `sortBy` / `onBboxChange`, and main pushes updates out.
- Row identity is the **index into `state.rows`** (`rid`). Table rows, map feature ids (`properties.rid`), chart points and the record panel all use it. `state.view` is a list of rids; filtering and sorting only reorder or subset it.
- Views render lazily: `recomputeView()` marks all tabs dirty and only the active tab renders (`renderActive`).
- `src/reader.js` reads Parquet with hyparquet over `cachedAsyncBuffer(asyncBufferFromBlob(file))`: only the footer on open, then `PAGE_ROWS` (10k) at a time. hyparquet itself decodes GeoParquet `geo` metadata and native `GEOMETRY`/`GEOGRAPHY` columns into GeoJSON objects. `cleanValue` turns BigInt into Number (or a string when unsafe) and bytes into a label. Long-format files (`variable` + `value` columns, no geometry) are pivoted on **all other columns** as keys. When more rows are loaded, the raw long rows are kept in `state.rawRows` and pivoted again.
- `src/geo.js` resolves the CRS: GeoParquet PROJJSON in the `geo` metadata, or the logical-type string (`srid:N`, `projjson:key`, `AUTH:CODE`). A missing CRS means OGC:CRS84 and `crs: null` means unknown. It reprojects to WGS84 with proj4: geographic CRSs pass through as lon/lat, UTM 326xx/327xx and 3857 are built in, and other EPSG codes are looked up on epsg.io (only the code is sent). Per-row WGS84 bboxes drive the bbox filter.
- `src/map.js` (MapLibre) is loaded with a dynamic `import()` only when a file has geometry. The website gets it as a split chunk; in the single-file build esbuild inlines it. The MapLibre worker comes in through the `virtual:maplibre-worker` esbuild plugin (`scripts/build.mjs`) as a string and starts from a Blob URL, which is what makes the single file work offline from `file://`. Switching basemaps calls `setStyle`, which drops custom layers, so `addDataLayers` runs again on every `style.load`. Fitting or flying to data while the map tab is hidden (zero size) is deferred through `pendingFit` and `pendingFly` until `show()`.
- `scripts/build.mjs` runs esbuild twice: the site (ESM, code splitting, `app.js`/`app.css`/`chunks/`) and the single file (no splitting, CSS and JS inlined into `src/index.html`). It also copies `public/` and `samples/` (with a generated `samples/index.json` for the "Try the sample data" button), and fills `public/sw.js` with a content-hash version and the asset list. Any change to a shipped file changes the version, and so the service worker cache.

## Conventions and gotchas

- Themes are CSS-variable sets in `src/styles.css` (`[data-theme='cosmic'|'utility'|'ember']`). Cosmic and Utility are the user's original `styles.css` and `styles2.css` palettes; keep their colours. Cosmic is the default. An inline script in `src/index.html` applies the saved theme before first paint. Charts and the map read `--chart`, `--map-data` and `--map-select` through `cssVar()` in `src/theme.js`, so new colours belong in the theme blocks, not hard-coded.

- Anything from a file that goes into `innerHTML` must pass through `escapeHtml` (`src/util.js`).
- Don't use `Math.min(...array)` on column data, because it overflows the stack on large files. Use loops, as `columnStats` does.
- Basemaps (`src/basemaps.js`) must need no API key and must keep their attribution.
- `samples/` are committed. Regenerate them with `npm run samples` instead of editing them; the tests read them.
- Dependencies are pinned to exact versions (`--save-exact`).
