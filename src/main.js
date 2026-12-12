// Composition root: the only file that knows every part. It picks the adapters, registers the
// panels (sections) and starts the shell. Adding a section or a file format = one line here.
import './ui/tokens.css'
import { createApp } from './core/app.js'
import { parquetReader } from './adapters/readers/parquet.js'
import { jsonReader } from './adapters/readers/json.js'
import { csvReader } from './adapters/readers/csv.js'
import { shapefileReader } from './adapters/readers/shapefile.js'
import { gpkgReader } from './adapters/readers/gpkg.js'
import { ndjsonReader } from './adapters/readers/ndjson.js'
import { createProj4Projection } from './adapters/projection/proj4.js'
import { createLocalSource } from './adapters/sources/local.js'
import { listSamples } from './adapters/sources/samples.js'
import { createUrlSource } from './adapters/sources/url.js'
import { createLocalPrefs } from './adapters/prefs/local-storage.js'
import { writeClipboard } from './adapters/clipboard.js'
import { csvExporter } from './adapters/writers/csv.js'
import { geojsonExporter } from './adapters/writers/geojson.js'
import { parquetExporter, burnedParquetWriter } from './adapters/writers/parquet.js'
import { toast } from './ui/toast.js'
import { createShell } from './shell/shell.js'
import { createMapPanel } from './features/map/index.js'
import { createTablePanel } from './features/table/index.js'
import { createChartsPanel } from './features/charts/index.js'
import { createOverviewPanel } from './features/overview/index.js'
import { createSummaryPanel } from './features/summary/index.js'
import { createRecordPanel } from './features/record/index.js'

// Driven side: file formats and coordinate systems.
const readers = [parquetReader, csvReader, ndjsonReader, jsonReader, shapefileReader, gpkgReader]
const prefs = createLocalPrefs()
const app = createApp({ readers, projection: createProj4Projection(), prefs })

// Sections, in tab order. The first one that supports a file opens first.
const panels = [createMapPanel(), createTablePanel(), createChartsPanel(), createSummaryPanel(), createOverviewPanel(), createRecordPanel()]

const $ = /** @type {(id: string) => any} */ (id => document.getElementById(id))
createShell({
  app,
  panels,
  sources: [createLocalSource({ folderButton: $('pickFolder'), filesButton: $('pickFiles'), input: $('fileInput'), dropOverlay: $('dropOverlay'), onError: toast }), createUrlSource({ form: $('urlForm'), onError: toast })],
  listSamples,
  isSupported: name => readers.some(r => r.accepts(name)),
  prefs,
  exporters: [csvExporter, geojsonExporter, parquetExporter],
  burner: burnedParquetWriter,
  clipboard: {
    async copy(text, label = 'Copied') {
      toast((await writeClipboard(text)) ? `${label} to clipboard` : 'Clipboard is not available here')
    },
  },
})

// For debugging from the browser console (and the e2e tests).
window.burnparquet = { get state() { return app.store.get() }, app }
