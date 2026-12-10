// Use cases: everything the app does, written against ports so it runs (and is tested) without a browser.
//   openEntry(entry)        open a file with the first reader that accepts it
//   loadMore()              read the next page of rows
//   select(rid, from)       select a row ('map' | 'table' | 'chart')
//   sortBy(col)             cycle sorting on a column
//   setBbox(bbox, filterOn) set or clear the bbox and the "only rows inside" filter
import { createStore } from './store.js'
import { inferColumns, numericColumnNames, findTimeColumn } from './dataset.js'
import { detectLongFormat, pivotLongToWide } from './pivot.js'
import { resolveCrs } from './crs.js'
import { buildFeatures, isLonLatBbox } from './geo.js'
import { computeView, nextSort } from './view.js'

export const PAGE_ROWS = 10_000

export function initialState() {
  return {
    status: 'welcome', // welcome | loading | error | ready | document
    message: '',
    entry: null, file: null, source: null,
    document: null, // { kind, data } for files that are not tables
    rawRows: null, long: null, // long format: raw rows and { keys, variables }
    rows: [], columns: [], numericColumns: [], timeCol: null,
    geo: null, // { column, crs, projection, features, bboxes, extent, note }
    view: [], sort: null, selection: null, bbox: null, bboxFilter: false,
  }
}

/**
 * @param {{ readers: import('../ports/index.js').Reader[], projection: import('../ports/index.js').Projection, pageRows?: number }} ports
 */
export function createApp({ readers, projection, pageRows = PAGE_ROWS }) {
  const store = createStore(initialState())
  let token = 0

  async function openEntry(entry) {
    const my = ++token
    store.set({ status: 'loading', message: `Opening ${entry.path}…`, entry }, ['status'])
    try {
      const file = await entry.getFile()
      const reader = readers.find(r => r.accepts(file.name))
      if (!reader) throw new Error('This file type is not supported.')
      const source = await reader.open(file)
      if (my !== token) return
      const reset = { ...initialState(), entry, file, source }
      if (source.kind === 'document') {
        store.set({ ...reset, status: 'document', document: { kind: source.documentKind, data: source.data } }, ['status', 'dataset', 'selection', 'bbox', 'view'])
        return
      }
      const rows = await source.readRows(0, Math.min(pageRows, source.numRows))
      if (my !== token) return
      const dataset = await describe(source, rows, null)
      if (my !== token) return
      store.set({ ...reset, ...dataset, status: 'ready', view: computeView(dataset.rows) }, ['status', 'dataset', 'rows', 'view', 'selection', 'bbox'])
    } catch (e) {
      if (my === token) store.set({ status: 'error', message: e?.message ?? String(e) }, ['status'])
    }
  }

  /** Rows plus everything derived from them: long-format pivot, roles, geometry layer. */
  async function describe(source, rows, previousGeo) {
    const geoCols = source.columns.filter(c => c.isGeo)
    const longKeys = geoCols.length ? null : detectLongFormat(source.columns.map(c => c.name))
    let out
    if (longKeys) {
      const pivot = pivotLongToWide(rows, longKeys)
      out = {
        rawRows: rows, long: { keys: longKeys, variables: pivot.variables }, rows: pivot.rows,
        columns: inferColumns(pivot.rows).map(c => ({ ...c, physical: '(pivoted)' })),
      }
    } else {
      out = { rawRows: null, long: null, rows, columns: source.columns }
    }
    out.numericColumns = numericColumnNames(out.rows, out.columns)
    out.timeCol = findTimeColumn(out.rows, out.columns)
    out.geo = await describeGeo(source, out.rows, geoCols, previousGeo)
    return out
  }

  async function describeGeo(source, rows, geoCols, previous) {
    if (!geoCols.length) return null
    const primary = source.meta?.geoMeta?.primary_column
    const column = geoCols.find(c => c.name === primary) ?? geoCols[0]
    const crs = resolveCrs(column, { geoMeta: source.meta?.geoMeta, kv: source.meta?.kv })
    const proj = previous ? previous.projection : await projection.make(crs)
    const geo = { column: column.name, crs, projection: proj, features: [], bboxes: [], extent: null, note: null }
    if (!proj) {
      geo.note = crs.unknown
        ? `The file does not say which coordinate system it uses (${crs.label}), so it cannot be placed on the map.`
        : `Could not resolve ${crs.label} (offline, or not a known EPSG code), so the data cannot be placed on the map.`
      return geo
    }
    Object.assign(geo, buildFeatures(rows, column.name, proj))
    if (geo.extent && !isLonLatBbox(geo.extent)) {
      geo.note = `Coordinates are outside lon/lat range after using ${crs.label}. The file's CRS is probably wrong.`
    }
    return geo
  }

  function viewOf(state, patch = {}) {
    const s = { ...state, ...patch }
    return computeView(s.rows, {
      bbox: s.bboxFilter ? s.bbox : null,
      bboxes: s.geo?.bboxes,
      sort: s.sort,
    })
  }

  async function loadMore() {
    const state = store.get()
    const src = state.source
    const loaded = (state.rawRows ?? state.rows).length
    if (state.status !== 'ready' || loaded >= src.numRows) return
    const my = token
    const next = await src.readRows(loaded, Math.min(loaded + pageRows, src.numRows))
    if (my !== token) return
    const dataset = await describe(src, (state.rawRows ?? state.rows).concat(next), state.geo)
    store.set({ ...dataset, view: viewOf(state, dataset) }, ['rows', 'view'])
  }

  function select(rid, from) {
    store.set({ selection: rid === null ? null : { rid, from } }, ['selection'])
  }

  function sortBy(col) {
    const state = store.get()
    if (state.columns.find(c => c.name === col)?.isGeo) return
    const sort = nextSort(state.sort, col)
    store.set({ sort, view: viewOf(state, { sort }) }, ['view'])
  }

  function setBbox(bbox, filterOn = false) {
    const state = store.get()
    const bboxFilter = !!bbox && filterOn
    const changes = ['bbox']
    const patch = { bbox, bboxFilter }
    if (bboxFilter || state.bboxFilter) { patch.view = viewOf(state, patch); changes.push('view') }
    store.set(patch, changes)
  }

  return { store, openEntry, loadMore, select, sortBy, setBbox, pageRows }
}
