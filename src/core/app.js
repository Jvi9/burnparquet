// Use cases: everything the app does, written against ports so it runs (and is tested) without a browser.
//   openEntry(entry)        open a file with the first reader that accepts it
//   loadMore()              read the next page of rows
//   select(rid, from)       select a row ('map' | 'table' | 'chart')
//   sortBy(col)             cycle sorting on a column
//   setBbox(bbox, filterOn) set or clear the bbox and the "only rows inside" filter
//   setItemCol(col)         group items by this column ('' = no items, null = automatic); remembered per file
import { createStore } from './store.js'
import { inferColumns, columnRoles, findTimeColumn } from './dataset.js'
import { detectLongFormat, pivotLongToWide } from './pivot.js'
import { resolveCrs } from './crs.js'
import { buildFeatures, isLonLatBbox } from './geo.js'
import { computeView, nextSort } from './view.js'
import { detectShape, summariseItems } from './shape.js'

export const PAGE_ROWS = 10_000
/** Above this many rows the whole-file item check is skipped (items are counted on loaded rows only). */
export const FULL_CHECK_ROWS = 5_000_000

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
    geo: null, // { column, crs, projection, features, bboxes, extent, note }
    view: [], sort: null, selection: null, bbox: null, bboxFilter: false,
  }
}

/**
 * @param {{ readers: import('../ports/index.js').Reader[], projection: import('../ports/index.js').Projection,
 *           prefs?: import('../ports/index.js').Prefs | null, pageRows?: number }} ports
 */
export function createApp({ readers, projection, prefs = null, pageRows = PAGE_ROWS }) {
  const store = createStore(initialState())
  let token = 0
  const prefKey = (file, source) => `items:${file.name}:${source.numRows}`
  const AUTO = '*auto*'
  /** The remembered "Items by" choice for this file: a column, '' (no items) or undefined (automatic). */
  const forcedItemCol = (file, source) => {
    const v = prefs?.get(prefKey(file, source))
    return v === null || v === undefined || v === AUTO ? undefined : v
  }

  async function openEntry(entry) {
    const my = ++token
    store.set({ status: 'loading', message: `Opening ${entry.path}…`, entry }, ['status'])
    try {
      const file = await entry.getFile()
      const reader = readers.find(r => r.accepts(file.name))
      if (!reader) throw new Error('This file type is not supported.')
      const source = await reader.open(file, { sibling: entry.sibling ?? (async () => null) })
      if (my !== token) return
      const reset = { ...initialState(), entry, file, source }
      if (source.kind === 'document') {
        store.set({ ...reset, status: 'document', document: { kind: source.documentKind, data: source.data } }, ['status', 'dataset', 'selection', 'bbox', 'view'])
        return
      }
      const rows = await source.readRows(0, Math.min(pageRows, source.numRows))
      if (my !== token) return
      const dataset = await describe(source, rows, null, forcedItemCol(file, source))
      if (my !== token) return
      store.set({ ...reset, ...dataset, status: 'ready', view: computeView(dataset.rows) }, ['status', 'dataset', 'rows', 'view', 'selection', 'bbox', 'shape'])
      checkItemsInFile(my).catch(e => console.warn('[items] whole-file check failed', e))
    } catch (e) {
      if (my === token) store.set({ status: 'error', message: e?.message ?? String(e) }, ['status'])
    }
  }

  /** Rows plus everything derived from them: long-format pivot, roles, geometry layer. */
  async function describe(source, rows, previousGeo, force, fileItems = null) {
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
    const roles = columnRoles(out.rows, out.columns)
    out.numericColumns = roles.measures // what charts, item means and "colour by" use
    out.roles = { coordinates: roles.coordinates, rowIds: roles.rowIds }
    out.timeCol = findTimeColumn(out.rows, out.columns)
    out.shape = withFile(detectShape(out.rows, out.columns, { timeCol: out.timeCol, force }), fileItems, source, out.rows)
    out.geo = await describeGeo(source, out.rows, geoCols, previousGeo, out.shape)
    return out
  }

  /** Adds the whole-file item list (when known) to a shape detected on the loaded rows. */
  function withFile(shape, file, source, rows) {
    if (!file || file.itemCol !== shape.itemCol) {
      const all = rows.length >= source.numRows
      return { ...shape, fileItems: all ? shape.items : null, scope: all ? 'file' : 'loaded' }
    }
    const kind = file.items.length > 1 ? (shape.timeCol ? 'multi-series' : 'items') : shape.kind
    return { ...shape, kind, fileItems: file.items, scope: 'file', rowsChecked: file.rows }
  }

  /**
   * The fast check: after the first page is shown, read only the candidate item columns (plus time and
   * label) over the whole file and count items there. A file sorted by sensor can show one sensor in
   * its first page and still hold hundreds; this finds them without loading every column.
   */
  async function checkItemsInFile(my) {
    const s = store.get()
    const src = s.source
    if (!s.shape || s.long || !src.readColumns || src.numRows <= s.rows.length || src.numRows > FULL_CHECK_ROWS) return
    const geo = new Set(s.columns.filter(c => c.isGeo).map(c => c.name))
    const forced = forcedItemCol(s.file, src)
    const candidates = forced !== undefined ? [forced].filter(Boolean) : s.shape.candidates.slice(0, 3).map(c => c.col)
    const labels = s.columns.filter(c => !c.isGeo && /name|label|nombre/i.test(c.name)).slice(0, 2).map(c => c.name)
    const cols = [...new Set([...candidates, s.shape.labelCol, ...labels, s.timeCol].filter(c => c && !geo.has(c)))]
    if (!cols.some(c => c !== s.timeCol)) return
    const data = await src.readColumns(cols)
    if (my !== token) return
    const columns = s.columns.filter(c => cols.includes(c.name))
    const full = detectShape(data, columns, { timeCol: s.timeCol, force: forced })
    const file = { itemCol: full.itemCol, items: full.items, rows: data.length }
    let shape
    if (full.itemCol === s.shape.itemCol) shape = withFile({ ...s.shape, candidates: full.candidates }, file, src, s.rows)
    else shape = withFile({ ...detectShape(s.rows, s.columns, { timeCol: s.timeCol, force: full.itemCol ?? '' }), forced: forced !== undefined, candidates: full.candidates }, file, src, s.rows)
    const latest = store.get()
    if (my !== token) return
    store.set({ shape, geo: regroupGeo(latest.geo, latest.rows, shape) }, ['shape'])
  }

  /**
   * Items over time show one feature per item, at its latest row. Groups without time (only by hand,
   * through "Items by") keep every row on the map, coloured by group: there is no "latest" to pick.
   */
  function regroupGeo(geo, rows, shape) {
    if (!geo?.allFeatures) return geo
    const grouped = shape && shape.kind !== 'records' && shape.kind !== 'single-series' && shape.items.length > 1
    if (!grouped) return { ...geo, features: geo.allFeatures, itemNote: null }
    if (!shape.timeCol) {
      const n = shape.items.length.toLocaleString('en-US')
      return { ...geo, features: geo.allFeatures, itemNote: `${n} groups by ${shape.itemCol} · every row shown, coloured by group` }
    }
    const latest = new Set(shape.items.map(it => it.lastRid))
    const features = geo.allFeatures.filter(f => latest.has(f.properties.rid))
    const total = shape.fileItems?.length ?? shape.items.length
    let when = ''
    if (shape.timeCol) {
      let last = null
      for (const it of shape.items) if (it.last !== null && (last === null || it.last > last)) last = it.last
      if (last !== null) when = ` (latest: ${last instanceof Date ? last.toISOString().slice(0, 10) : last})`
    }
    const loaded = total > shape.items.length ? ` · ${shape.items.length.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} items in the loaded rows` : ''
    const itemNote = `${shape.items.length.toLocaleString('en-US')} items by ${shape.itemCol} · each shown at its latest position${when}${loaded}`
    return { ...geo, features, itemNote }
  }

  async function describeGeo(source, rows, geoCols, previous, shape) {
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
    geo.allFeatures = geo.features
    if (geo.extent && !isLonLatBbox(geo.extent)) {
      geo.note = `Coordinates are outside lon/lat range after using ${crs.label}. The file's CRS is probably wrong.`
    }
    return regroupGeo(geo, rows, shape)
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

  /** col: a column name, '' for "no items", or null to go back to automatic detection. */
  async function setItemCol(col) {
    const state = store.get()
    if (state.status !== 'ready') return
    const key = prefKey(state.file, state.source)
    if (col === null) prefs?.set(key, AUTO)
    else prefs?.set(key, col)
    const force = col === null ? undefined : col
    const shape = withFile(detectShape(state.rows, state.columns, { timeCol: state.timeCol, force }), null, state.source, state.rows)
    store.set({ shape, geo: regroupGeo(state.geo, state.rows, shape) }, ['shape'])
    checkItemsInFile(token).catch(e => console.warn('[items] whole-file check failed', e))
  }

  return { store, openEntry, loadMore, select, sortBy, setBbox, setItemCol, pageRows }
}
