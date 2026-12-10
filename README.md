# 🔥 BurnParquet

**Look inside Parquet, GeoParquet, CSV, JSON and shapefiles in your browser, with a map.**

BurnParquet is for people who work with technical data (mining logs, water sensor telemetry, survey layers) and want a quick look inside a file without opening a notebook, a GIS or an IDE. Everything runs in the browser tab: **files are never uploaded**.

---

### 🛠️ What it does

* **Parquet and GeoParquet.** Reads files lazily: only the footer first, then 10,000 rows at a time ("Load next rows"). Snappy, gzip, zstd, brotli and LZ4 compression are supported.
* **Map.** GeoParquet (1.0/1.1, WKB), native Parquet `GEOMETRY`/`GEOGRAPHY` columns and GeoJSON are drawn on a map. Data in a projected CRS (UTM, Web Mercator, any EPSG code or PROJJSON in the file) is reprojected on the fly.
  * **Coordinates under the cursor**, in lon/lat and in the file's own CRS. Click to copy.
  * **Bounding boxes.** Draw one on the map, or type one (in lon/lat or the file's CRS) to zoom to it. Copy it as `[minx, miny, maxx, maxy]` or WKT, and filter the table, charts and statistics to the rows inside it.
  * **Basemaps:** light, dark, streets, OpenStreetMap, topographic, satellite, a built-in **Simple world** (land and borders, works offline and is used automatically when the tiles cannot be reached), or none.
  * **Colour by** any numeric column, and click a feature to see its row.
  * **Paste WKT or WKB.** Paste one or several WKT, EWKT or hex WKB shapes into the bar under the map toolbar and press **Add to map**. They are drawn on top, in lon/lat or the file's CRS (an EWKT/EWKB `SRID` decides), and stay while the app is open.
* **Table.** Sortable, paged, linked to the map and charts: selecting a row highlights it everywhere.
* **Charts.** Line charts of numeric columns over time, one line per item. Long series are thinned with LTTB, which keeps peaks and dips.
* **Overview.** The key facts first (rows, columns by role, items, time span, where), a card per measure; every column and the file details are folded below.
* **Shapefiles.** Open a `.shp` (with its `.dbf`, `.prj` and `.cpg` next to it, so open or drop them together) or a zipped shapefile, for a quick look on the map.
* **NDJSON / JSON Lines** (`.ndjson`, `.jsonl`, `.geojsonl`), including one GeoJSON feature per line.
* **Long-format pivot.** Tables shaped `time | variable | value` become one column per variable automatically.
* **Desktop icon, works offline.** One double-click opens it in its own window. Nothing to install but the browser you already have.
* **Themes:** Cosmic, Utility and Ember.

---

### 🚀 How to use

**As a desktop app (Windows, also from WSL):**

```bash
npm install
npm run desktop
```

This builds the app and puts a **BurnParquet** icon on your Desktop and in the Start Menu. Double-click it and the app opens in its own Microsoft Edge window, with no tabs or address bar. Closing the window closes everything: no server or background process is left running. Run `npm run desktop` again after changes to update it, `npm run desktop -- --browser=chrome` to use Chrome, and `npm run desktop -- --remove` to uninstall. On Linux the same command creates a launcher in the applications menu; on macOS it creates `~/Applications/BurnParquet.app` (and a Desktop link) that opens Chrome, Edge, Brave or Chromium.

**As a single file:** `npm run build` writes `dist/burnparquet.html`, which holds the whole app. Copy it anywhere and double-click it. It also works offline; only the online basemaps need a connection, and the map switches to the built-in Simple world when they cannot be reached.

Then **Open folder**, **Open files**, or drop files or folders onto the window. Chrome and Edge can open whole folders with the button; in Firefox and Safari, drop the folder instead. Pick a colour theme (Cosmic, Utility or Ember) at the bottom of the sidebar.

**Hosted (optional):** `dist/` is a static website and an installable app (PWA). Any static host can serve it: GitHub Pages, Netlify, Cloudflare Pages, or an internal server.

---

### 🧑‍💻 Development

Requires Node.js 20 or newer.

```bash
npm install
npm run dev       # http://localhost:8000, rebuilds on save
npm test          # JSDoc type check (tsc) + unit tests (node:test)
npm run build     # dist/ (website + PWA) and dist/burnparquet.html (single file); fails past the size budget
npm run samples   # regenerate the files in samples/
```

Every push runs the tests and the build on GitHub Actions (`.github/workflows/build.yml`). The single-file app is attached to each run as a download.

Built with [hyparquet](https://github.com/hyparam/hyparquet), [MapLibre GL JS](https://maplibre.org), [Chart.js](https://www.chartjs.org) and [proj4js](https://github.com/proj4js/proj4js). Basemaps by [Natural Earth](https://www.naturalearthdata.com) (public domain, built in), [OpenFreeMap](https://openfreemap.org), [OpenStreetMap](https://www.openstreetmap.org/copyright), [OpenTopoMap](https://opentopomap.org) and Esri; their attribution is always shown on the map. Check each provider's terms before heavy or commercial use.

---

### 📄 License

This project is licensed under the **MIT License**. See the [LICENSE](LICENSE) file for details.
