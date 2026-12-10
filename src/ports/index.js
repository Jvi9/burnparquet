// The contracts between the core and the outside world. JSDoc only: nothing here runs.
// Changing a contract means updating every implementer in the same change (blueprint §9, rule 5).

/**
 * A file the app can open, wherever it came from.
 * @typedef {object} FileEntry
 * @property {string} path
 * @property {number} [size]
 * @property {() => Promise<File>} getFile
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
 * @property {(file: File) => Promise<Source>} open
 */

/**
 * What a reader returns. Tables have rows read lazily; other files are a "document".
 * @typedef {object} Source
 * @property {string} kind            'parquet' | 'csv' | 'geojson' | 'json-rows' | 'document'
 * @property {number} [numRows]
 * @property {import('../core/dataset.js').Column[]} [columns]
 * @property {(start: number, end: number) => Promise<object[]>} [readRows]
 * @property {(names: string[]) => Promise<object[]>} [readColumns]  optional: every row, only these
 *           columns. Used for the whole-file item check; offer it only when it is much cheaper than readRows.
 * @property {object} [meta]          format facts: { metadata, kv, geoMeta } for Parquet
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
 * ClipboardPort.
 * @typedef {object} Clipboard
 * @property {(text: string, label?: string) => Promise<void>} copy   copies and tells the user
 */

/**
 * PanelPort: one section of the app. Lives in src/features/<id>/index.js.
 * @typedef {object} Panel
 * @property {string} id                         'map' | 'table' | 'charts' | 'overview' | 'record'
 * @property {string} title                      tab label
 * @property {'tab'|'drawer'} slot
 * @property {(state: object) => boolean} supports  shown only when true (for example: map needs geometry)
 * @property {(el: HTMLElement, ctx: PanelContext) => void} mount   once, builds its own DOM inside el
 * @property {(state: object, changes: Set<string>) => void} update called when visible and something it may need changed
 * @property {() => void} [show]                 called when the panel becomes visible
 */

/**
 * What a panel gets: the store to read, the use cases to call, and the ports it may use.
 * @typedef {object} PanelContext
 * @property {ReturnType<import('../core/store.js').createStore>} store
 * @property {ReturnType<import('../core/app.js').createApp>} app
 * @property {Clipboard} clipboard
 * @property {Prefs} prefs
 */

export {}
