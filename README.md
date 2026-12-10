# 🔥 BurnParquet

**Look inside Parquet, GeoParquet, CSV, JSON, shapefiles and GeoPackages in your browser, with a map.**

BurnParquet is for people who work with technical data (mining logs, water sensor telemetry, survey layers) and want a quick look inside a file without opening a notebook, a GIS or an IDE. Everything runs in the browser tab: **files are never uploaded**. A file opened from a web address is fetched directly from its server.

---

### 🛠️ What it does

* **Parquet and GeoParquet.** Reads files lazily: only the footer first, then 10,000 rows at a time ("Load next rows"). Snappy, gzip, zstd, brotli and LZ4 compression are supported.
* **Open from a web address.** Paste an `https://` link (S3 or GCS signed URLs, Hugging Face, any static server) in the sidebar, or add `?url=…` to the page address. Parquet is read with HTTP range requests, so only the parts you look at are downloaded. The server must allow cross-origin reads (CORS).
* **Filter bar.** Type `battery > 3.6 and name = "Pulse-0004"`, `name ~ loa`, `sensor_id in ("a", "b")` or `rain_mm is not null` (and, or, not, parentheses). Each filter shows as a chip you can remove.
* **Data checks.** The overview points out what looks wrong: lon/lat swapped, empty, constant or duplicate columns, gaps in the time series, items that stopped reporting, and readings far from their neighbours (flagged on the charts and in the table).
* **By period.** Group the rows by hour, day, week, month or year, per item if you like, with the mean, min, max, sum, count or last value of each measure. Copy the result as CSV.
* **Export what you see.** Save the visible rows (after filters, bbox and item choice) as CSV, GeoJSON or Parquet / GeoParquet.
* **Map.** GeoParquet (1.0/1.1, WKB), native Parquet `GEOMETRY`/`GEOGRAPHY` columns and GeoJSON are drawn on a map. Data in a projected CRS (UTM, Web Mercator, any EPSG code or PROJJSON in the file) is reprojected on the fly.
  * **Coordinates under the cursor**, in lon/lat and in the file's own CRS. Click to copy.
  * **Bounding boxes.** Draw one on the map, or type one (in lon/lat or the file's CRS) to zoom to it. Copy it as `[minx, miny, maxx, maxy]` or WKT, and filter the table, charts and statistics to the rows inside it.
  * **Basemaps:** light, dark, streets, OpenStreetMap, topographic, satellite, a built-in **Simple world** (land and borders, works offline and is used automatically when the tiles cannot be reached), or none.
  * **Time slider** for items measured over time: replay where each item was (with the track of moving ones, such as drifting buoys or trackers), play it, or go back to the latest readings. Colours follow the value at that time.
  * **Colour by** any numeric column, and click a feature to see its row. For sensors and other items, colour by their latest value or by their trend over the last week.
  * **What is inside a bbox:** the number of items (or rows) inside and the mean and range of each measure.
  * **No coordinate system?** A shapefile without its `.prj` (or a file whose CRS is unknown) is still drawn, in its own coordinates on a blank map, so you can see what is inside.
  * **Repair the coordinate system.** The **CRS** button (or **Set coordinate system** on the map note) takes an EPSG code, a UTM zone like `UTM 19S`, a proj4 string, WKT or PROJJSON, and places the file on Earth, or fixes one whose CRS is wrong. It is remembered for that file; **Use the file's** goes back.
  * **Paste WKT or WKB.** Paste one or several WKT, EWKT or hex WKB shapes into the bar under the map toolbar and press **Add to map**. They are drawn on top, in lon/lat or the file's CRS (an EWKT/EWKB `SRID` decides), and stay while the app is open.
* **Table.** Sortable, paged, linked to the map and charts: selecting a row highlights it everywhere. Item chips keep only the items you pick.
* **Charts.** Line charts of numeric columns over time, one line per item, with gaps shaded and unusual readings ringed. Long series are thinned with LTTB, which keeps peaks and dips.
* **Overview.** The key facts first (rows, columns by role, items, time span, where), a card per measure with its histogram; every column and the file details are folded below.
* **CSV** is read as a stream, so large files don't need a second copy in memory.
* **Shapefiles.** Open a `.shp` (with its `.dbf`, `.prj` and `.cpg` next to it, so open or drop them together) or a zipped shapefile, for a quick look on the map.
* **GeoPackages.** Open a `.gpkg` for a quick look: its first feature layer, with the coordinate system from the file; the other layers are listed in the overview.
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

Then **Open folder**, **Open files**, paste a web address, or drop files or folders onto the window. Chrome and Edge can open whole folders with the button; in Firefox and Safari, drop the folder instead. Pick a colour theme (Cosmic, Utility or Ember) at the bottom of the sidebar.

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
npm run e2e       # browser checks; installs Playwright into test/e2e/ the first time
```

Loaded rows are kept by column (numbers and dates as typed arrays, repeated text as a dictionary), which takes several times less memory than one object per row.

Every push runs the tests and the build on GitHub Actions (`.github/workflows/build.yml`). The single-file app is attached to each run as a download.

Built with [hyparquet](https://github.com/hyparam/hyparquet), [MapLibre GL JS](https://maplibre.org), [Chart.js](https://www.chartjs.org) and [proj4js](https://github.com/proj4js/proj4js). Basemaps by [Natural Earth](https://www.naturalearthdata.com) (public domain, built in), [OpenFreeMap](https://openfreemap.org), [OpenStreetMap](https://www.openstreetmap.org/copyright), [OpenTopoMap](https://opentopomap.org) and Esri; their attribution is always shown on the map. Check each provider's terms before heavy or commercial use.

---

### 📄 License

This project is licensed under the **MIT License**. See the [LICENSE](LICENSE) file for details.
