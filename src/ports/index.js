// The contracts between the core and the outside world. JSDoc only: nothing here runs.
// Changing a contract means updating every implementer in the same change (blueprint §9, rule 5).

/**
 * A file the app can open, wherever it came from.
 * @typedef {object} FileEntry
 * @property {string} path
 * @property {number} [size]
 * @property {() => Promise<File>} getFile
 * @property {(ext: string) => Promise<File|null>} [sibling]  a file next to it with the same name and this
 *           extension (a shapefile's .dbf, .prj), or null. Added by the shell from the list the entry came in,
 *           unless the source set its own (a URL's siblings are the same URL with another extension).
 * @property {string} [url]  set when the file is read over HTTP (adapters/sources/url.js)
 */

/**
 * FileSourcePort: produces FileEntry lists (folder picker, drop, OS launch, samples).
 * @typedef {object} FileSource
 * @property {string} id
 * @property {() => boolean} available
 * @property {(onFiles: (entries: FileEntry[], folderName?: string|null, openFirst?: boolean) => void) => void} start
 */

/**
 * ReaderPort: one per file format. The app uses the first reader that accepts the file name.
 * @typedef {object} Reader
 * @property {string} id
 * @property {(name: string) => boolean} accepts
 * @property {(file: File, opts?: ReaderOptions) => Promise<Source>} open
 */

/**
 * @typedef {object} ReaderOptions
 * @property {(ext: string) => Promise<File|null>} [sibling]  see FileEntry.sibling
 */

/**
 * What a reader returns. Tables have rows read lazily; other files are a "document".
 * @typedef {object} Source
 * @property {string} kind            'parquet' | 'csv' | 'geojson' | 'json-rows' | 'ndjson' | 'shapefile' | 'document'
 * @property {number} [numRows]
 * @property {import('../core/dataset.js').Column[]} [columns]
 * @property {(start: number, end: number) => Promise<object[]>} [readRows]
 * @property {(names: string[]) => Promise<object[]>} [readColumns]  optional: every row, only these
 *           columns. Used for the whole-file item check; offer it only when it is much cheaper than readRows.
 * @property {Record<string, any>} [meta] format facts: { metadata, kv, geoMeta } for Parquet
 * @property {string} [documentKind]  'json' | 'text' for documents
 * @property {*} [data]               the document content
 */

/**
 * ProjectionPort: turns a CrsInfo into coordinate converters to and from WGS84 lon/lat.
 * @typedef {object} Projection
 * @property {(crs: import('../core/crs.js').CrsInfo) => Promise<{ identity: boolean, forward: Function, inverse: Function } | null>} make
 */

/**
 * PrefsPort: small remembered settings (theme, basemap, "Items by" per file).
 * @typedef {object} Prefs
 * @property {(key: string) => string|null} get
 * @property {(key: string, value: string) => void} set
 */

/**
 * ExporterPort: one per output format. Turns the visible rows (core/export.js exportTable) into a file.
 * @typedef {object} Exporter
 * @property {string} id
 * @property {string} label           menu text, e.g. 'CSV'
 * @property {string} ext             file extension without the dot
 * @property {string} [hint]          one line under the label: what the file keeps or drops
 * @property {(table: import('../core/export.js').ExportTable) => boolean} supports
 * @property {(table: import('../core/export.js').ExportTable) => Promise<Blob>} write
 */

/**
 * ClipboardPort.
 * @typedef {object} Clipboard
 * @property {(text: string, label?: string) => Promise<void>} copy   copies and tells the user
 */

/**
 * BurnWriterPort: turns a burned table (core/usecases/burn.js) into the bytes of <stem>_burned.parquet.
 * @typedef {object} BurnWriter
 * @property {(burned: import('../core/usecases/burn.js').BurnedTable) => Promise<Blob>} write
 */

/**
 * PanelPort: one section of the app. Lives in src/features/<id>/index.js.
 * @typedef {object} Panel
 * @property {string} id                         'map' | 'table' | 'charts' | 'summary' | 'overview' | 'record'
 * @property {string} title                      tab label
 * @property {'tab'|'drawer'} slot
 * @property {(state: AppState) => boolean} supports  shown only when true (for example: map needs geometry)
 * @property {(el: HTMLElement, ctx: PanelContext) => void} mount   once, builds its own DOM inside el
 * @property {(state: AppState, changes: Set<string>) => void|Promise<void>} update called when visible and something it may need changed
 * @property {() => void} [show]                 called when the panel becomes visible
 */

/**
 * The store's state (core/app.js initialState).
 * @typedef {ReturnType<typeof import('../core/app.js').initialState>} AppState
 */

/**
 * What a panel gets: the store to read, the use cases to call, and the ports it may use.
 * @typedef {object} PanelContext
 * @property {ReturnType<typeof import('../core/store.js').createStore>} store
 * @property {ReturnType<typeof import('../core/app.js').createApp>} app
 * @property {Clipboard} clipboard
 * @property {Prefs} prefs
 * @property {(id: string) => void} showTab      switch to another tab (if the file supports it), e.g. 'table'
 */

export {}
