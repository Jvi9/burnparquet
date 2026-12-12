// The app: the store plus every use case, written against ports so it runs (and is tested) without a
// browser. Each group of use cases lives in core/usecases/ and shares one context (AppContext):
//   open.js    openEntry(entry), loadMore()
//   view.js    select(rid, from), sortBy(col), setBbox(bbox, filterOn), setFilter(text), setItemFilter(keys),
//              setFlagFilter(on)
//   items.js   setItemCol(col), and the whole-file item check
//   crs.js     setCrs(text): repair a missing or wrong CRS, remembered per file
//   burn.js    burnFile({ onProgress }): the whole file normalised with GeoStriker's rules (core/burn.js)
//   geo-layer.js  the map layer derived from the rows (no use case of its own)
import { createStore } from './store.js'
import { openUseCases } from './usecases/open.js'
import { viewUseCases } from './usecases/view.js'
import { itemUseCases } from './usecases/items.js'
import { crsUseCases } from './usecases/crs.js'
import { burnUseCases } from './usecases/burn.js'

export const PAGE_ROWS = 10_000
export { FULL_CHECK_ROWS } from './usecases/items.js'

export function initialState() {
  return {
    status: 'welcome', // welcome | loading | error | ready | document
    message: '',
    entry: null, file: null, source: null,
    document: null, // { kind, data } for files that are not tables
    rawRows: null, long: null, // long format: raw rows and { keys, variables }
    rows: [], columns: [], numericColumns: [], timeCol: null,
    roles: { coordinates: [], rowIds: [] }, // numeric columns that are not measures (core/dataset.js columnRoles)
    shape: null, // { kind, itemCol, labelCol, items, fileItems, … } see core/shape.js
    geo: null, // { column, crs, fileCrs, override, projection, features, allFeatures, bboxes, extent, note, rowCount }; projected files keep their geometry only here (core/geo.js slimGeometry)
    quality: null, // { checks, time, anomalies } see core/quality.js; follows rows and items
    view: [], sort: null, selection: null, bbox: null, bboxFilter: false,
    filter: null, // { text, test } from setFilter (core/filter.js)
    itemFilter: null, // { col, keys: Set } only these items
    flagFilter: false, // only rows flagged as anomalies
  }
}

/**
 * What every use case shares. `token` grows on each open, so a slow read for an older file is dropped.
 * @typedef {object} AppContext
 * @property {ReturnType<typeof createStore>} store
 * @property {import('../ports/index.js').Reader[]} readers
 * @property {import('../ports/index.js').Projection} projection
 * @property {import('../ports/index.js').Prefs|null} prefs
 * @property {number} pageRows
 * @property {number} token
 */

/**
 * @param {{ readers: import('../ports/index.js').Reader[], projection: import('../ports/index.js').Projection,
 *           prefs?: import('../ports/index.js').Prefs | null, pageRows?: number }} ports
 */
export function createApp({ readers, projection, prefs = null, pageRows = PAGE_ROWS }) {
  /** @type {AppContext} */
  const ctx = { store: createStore(initialState()), readers, projection, prefs, pageRows, token: 0 }
  return {
    store: ctx.store,
    pageRows,
    ...openUseCases(ctx),
    ...viewUseCases(ctx),
    ...itemUseCases(ctx),
    ...crsUseCases(ctx),
    ...burnUseCases(ctx),
  }
}
