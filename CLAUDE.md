# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

BurnParquet is a browser-only explorer for Parquet and GeoParquet first, plus CSV, JSON/GeoJSON, NDJSON and shapefiles (a map peek), with a map. Nothing is uploaded; files are read locally. The main delivery is the self-contained `dist/burnparquet.html`, which works from `file://` and embeds the samples. `npm run desktop` copies it to the user's Windows profile (also from WSL) and creates Desktop and Start Menu shortcuts that open it with `msedge --app=file:///…` (Linux: a `.desktop` launcher; macOS: `~/Applications/BurnParquet.app`, a shell-script bundle): no server, so closing the window ends everything. Git hooks (post-commit, post-merge, post-rewrite on main, not versioned) rerun `npm run desktop` in the background and log to `.git/desktop-refresh.log`. `dist/` is also a static site and an installable PWA, but it is not deployed anywhere (the user's GitHub Pages is used for something else). CI (`.github/workflows/build.yml`) only tests and builds; Dependabot (`.github/dependabot.yml`) opens monthly update PRs that keep the exact pins.

`blueprint.md` (local, gitignored) is the design document: the architecture, the port contracts, the planned features and, in §9, the rules for making changes and where to look. Read the relevant section before a change instead of scanning the whole tree.

## Commands

```bash
npm run dev                         # esbuild watch + serve dist/ on http://localhost:8000 (no service worker in dev)
npm test                            # tsc JSDoc type check, then node:test over test/**/*.test.mjs (unit + architecture)
npm run typecheck                   # only the type check (tsconfig.json: checkJs, not strict; src/types.d.ts)
node --test test/core/geo.test.mjs  # one test file
node --test --test-name-pattern="UTM" "test/**/*.test.mjs"   # one test by name
npm run e2e                         # build, then Playwright checks of dist/burnparquet.html over file:// (local only)
npm run build                       # dist/ site + dist/burnparquet.html; fails when a file grows >10 % past size-budget.json
npm run build -- --update-budget    # accept the current sizes as the budget (commit size-budget.json)
npm run samples                     # regenerate samples/ (deterministic)
npm run desktop                     # build + install the desktop shortcut (Windows/WSL via PowerShell, Linux .desktop)
npm run desktop -- --remove         # uninstall it
node scripts/make-world.mjs         # regenerate src/features/map/world-110m.json (Natural Earth 110m, offline basemap)
```

There is no linter. `npm run e2e` needs `npx playwright install chromium` once; it is not run in CI. On WSL without root, the browser's missing libraries (libnspr4, libnss3, libasound2t64) can be fetched with `apt-get download` + `dpkg-deb -x` into a scratch folder and passed via `LD_LIBRARY_PATH`. Shapefile fixtures for tests are written by `test/helpers/shapefile-writer.mjs`.

## Architecture (hexagonal)

Layers in `src/`, and what each may import (enforced by `test/architecture.test.mjs`):

| Layer | Holds | May import |
|---|---|---|
| `core/` | pure logic and use cases (`app.js` composes `usecases/`; `store.js`, dataset, pivot, shape, crs, geo, wkt, view, filter, quality, aggregate, export, stats, format, downsample) | core, ports (JSDoc types); no packages |
| `ports/` | JSDoc contracts: Reader, Source, Projection, Prefs, Clipboard, Exporter, Panel | core |
| `adapters/` | readers (parquet, csv, ndjson, json, shapefile), writers (csv, geojson, parquet), proj4 projection, file sources (local, url), samples, localStorage prefs, clipboard | core, ports |
| `ui/` | shared DOM kit, `tokens.css` (themes), `palettes.js` (dmsk-knife), `icons.js` (inline SVG) | core, ui |
| `features/<name>/` | one panel each: map, table, charts, summary ("By period"), overview, record | core, ports, ui; **never another feature** |
| `shell/` | the frame: tabs, sidebar file tree, header, theme picker, PWA | core, ports, ui |
| `main.js` | composition root: picks the adapters and panels and hands them to the shell | anything |

- `core/app.js` (`createApp({readers, projection, prefs})`) owns the store and composes the use cases in `core/usecases/`: `openEntry`, `loadMore` (open.js), `setItemCol` (items.js), `select(rid, from)`, `sortBy`, `setBbox`, `setFilter(text)`, `setItemFilter(keys)`, `setFlagFilter(on)` (view.js). Every `store.set(patch, changes)` names what changed (`status`, `dataset`, `rows`, `view`, `selection`, `bbox`, `shape`, `filter`, `theme`). `state.view` comes from `core/view.js` `computeView` (bbox, filter-bar test, item filter, flagged rows, sort).
- `core/quality.js` `assess(state)` runs on every open, loadMore and "Items by" change: data checks (swapped lon/lat, empty / constant / duplicate columns), time steps, gaps and items that stopped early, and anomaly flags (rolling median ± 6·MAD, window 25, per item and measure). It lands in `state.quality`; the overview, charts (gap bands, flag rings) and table (flagged cells, "Only flagged readings") read it. `core/filter.js` compiles the filter bar's language; a bad filter returns `{ message, at }` and keeps the previous one.
- Export: `core/export.js` `exportTable(state)` turns the visible rows into a typed table; `adapters/writers/` (CSV with WKT in the file CRS, GeoJSON in lon/lat, Parquet/GeoParquet in lon/lat via hyparquet-writer, imported on first use) are ExporterPorts that main.js hands to the shell's "Export" menu. `adapters/sources/url.js` opens a web address (sidebar box or `?url=`) as a File-like object over HTTP Range requests; its entries carry their own `sibling`.
- `core/dataset.js` `columnRoles` splits numeric columns into coordinates (lat/lon/latitude/longitude/x/y… by name), row ids (id-like name, unique per row) and measures. `state.numericColumns` holds only the measures; coordinates and row ids are never charted, averaged or used as items.
- `core/shape.js` decides whether a table is one item over time, many items over time (e.g. `sensor_id` × `timestamp`), or plain records. It scores candidate columns on the loaded rows, and groups automatically only when there is a time column (without time, repeated values are categories, not items); then `app.checkItemsInFile` reads only those columns for the whole file (`Source.readColumns`, Parquet only) so item counts cover every row. `state.shape.items` are the items in the loaded rows (map, charts); `shape.fileItems` covers the file (overview). The map shows one feature per item at its latest row; charts draw one line per item, and items keep one colour (from `ROLES.series`) in charts, map and overview. "Items by" overrides are remembered per file.
- A feature is a Panel: `{id, title, slot: 'tab'|'drawer', supports(state), mount(el, ctx), update(state, changes), show?()}`. The shell queues the changes per panel and calls `update` only when the panel is visible, so hidden tabs cost nothing. Panels talk back only through `ctx.app`. Each feature's `index.js` starts with a header (Shows / Shapes / Listens / Sends). Adding a panel means a new folder plus one line in `main.js`.
- Row identity is the **index into `state.rows`** (`rid`). Table rows, map feature ids (`properties.rid`), chart points and the record panel all use it. `state.view` is a list of rids; filtering and sorting only reorder or subset it.
- `adapters/readers/parquet.js` reads with hyparquet over `cachedAsyncBuffer(asyncBufferFromBlob(file))`: only the footer on open, then `PAGE_ROWS` (10k) at a time. hyparquet decodes GeoParquet `geo` metadata and native `GEOMETRY`/`GEOGRAPHY` columns into GeoJSON. `core/dataset.js` `cleanValue` turns BigInt into Number (or a string when unsafe) and bytes into a label. Long-format files (`variable` + `value`, no geometry) are pivoted on **all other columns** as keys (`core/pivot.js`); the raw rows stay in `state.rawRows` and are pivoted again when more rows load. `adapters/readers/csv.js` parses CSV in memory, infers types from each column's first 2,000 non-empty values anywhere in the file (n/a, NA, NaN… count as empty), and builds geometry from a WKT/WKB column or a lon/lat pair. A reader can return a `kind: 'document'` source (non-table JSON, text), which becomes `status: 'document'`. `Reader.open(file, { sibling })`: the shell adds `sibling(ext)` to each entry from the list it came in, so `adapters/readers/shapefile.js` finds the `.dbf`/`.prj`/`.cpg` next to a `.shp` (or reads them from a `.zip` with `DecompressionStream`). A column's `crs` may also be WKT (a `.prj`; `core/crs.js` `fromWkt`, proj4 reads it) or `{ unknown: 'why' }`.
- `core/crs.js` resolves the CRS: GeoParquet PROJJSON in the `geo` metadata, or the logical-type string (`srid:N`, `projjson:key`, `AUTH:CODE`). A missing CRS means OGC:CRS84 and `crs: null` means unknown. `adapters/projection/proj4.js` builds the WGS84 transform: geographic CRSs pass through, UTM 326xx/327xx and 3857 are built in, and other EPSG codes are looked up on epsg.io (only the code is sent). When there is no usable CRS (unknown, or a code that cannot be resolved), `core/usecases/geo-layer.js` uses `core/geo.js` `localFrame`: the file's own coordinates shifted and scaled into a 2° square at 0,0, with `geo.local = true`; the map then forces the blank basemap and shows file coordinates only, and export and the swapped lon/lat check treat it as not lon/lat. Per-row WGS84 bboxes from `core/geo.js` drive the bbox filter. Projected files keep their geometry once: `slimGeometry` replaces each row's GeoJSON with a getter that projects the lon/lat feature back, and `loadMore` projects only the new rows (`geo.rowCount`).
- `features/map/map-view.js` (MapLibre) is loaded with a dynamic `import()` only when a file has geometry: a split chunk on the site, inlined in the single file. The MapLibre worker comes in through the `virtual:maplibre-worker` esbuild plugin as a string and starts from a Blob URL, which is what makes the single file work offline from `file://`. Switching basemaps calls `setStyle`, which drops custom layers, so `addDataLayers` runs again on every `style.load` (data, pasted shapes, selection, bbox). The basemap is the user's pick, else the theme's `--basemap` token, else `world` (embedded Natural Earth, `basemaps.js`) when offline. The paste bar parses WKT/EWKT/hex WKB with `core/wkt.js` `parseGeometryText`; pasted shapes live only in the map view (lon/lat), never in the store. Charts thin each line per measure with LTTB (`core/downsample.js` `thinSeries`, keeps one null per gap). Fitting or flying while the map tab is hidden (zero size) is deferred through `pendingFit` and `pendingFly` until `show()`.
- `scripts/build.mjs` runs esbuild twice: the site (ESM, code splitting, `app.js`/`app.css`/`chunks/`) and the single file (no splitting, CSS and JS inlined into `src/index.html`). The `virtual:samples` plugin embeds `samples/` as base64 in the single file only; the site fetches `samples/index.json`. It fills `public/sw.js` with a content-hash version and the asset list, so any change to a shipped file changes the service worker cache.

## Conventions and gotchas

- Themes are CSS-variable sets in `src/ui/tokens.css` (`[data-theme='cosmic'|'utility'|'ember']`). Cosmic and Utility are the user's original `styles.css` and `styles2.css` palettes; keep their colours. Cosmic is the default. An inline script in `src/index.html` applies the saved theme before first paint. Chrome colours (selection, text, grid) come from the theme through `cssVar()` in `src/ui/tokens.js`; data colours (series, categories, ramps) come from `src/ui/palettes.js` (dmsk-knife matte palettes). Never hard-code either in a feature.
- Anything from a file that goes into `innerHTML` must pass through `escapeHtml` (`src/core/format.js`).
- No emoji or rare symbols in the UI (they render as boxes without an emoji font): use `icon(name)` from `src/ui/icons.js`. Item colours come from `ROLES.series` = `matte_series`, ordered so the first colours contrast (test in `test/ui/palettes.test.mjs`).
- The overview shows the key facts first (headline tiles, items, measure cards); every column and the file details stay folded in `<details>`, and the all-columns stats are computed only while open.
- Don't use `Math.min(...array)` on column data, because it overflows the stack on large files. Use loops, as `columnStats` does.
- Basemaps (`src/features/map/basemaps.js`) must need no API key and must keep their attribution.
- `samples/` are committed. Regenerate them with `npm run samples` instead of editing them; the tests read them.
- Dependencies are pinned to exact versions (`--save-exact`).
- Versions: a fix pushed to main bumps the patch (0.0.X), a new feature or behaviour bumps the minor (0.X.0), a big release bumps the major (X.0.0). Commit the change first, then `npm version patch|minor|major` (its `version` script regenerates `CHANGELOG.md` from the tags and adds it to the version commit), then `git push && git push --tags` (push over SSH; the https remote has no credentials).
