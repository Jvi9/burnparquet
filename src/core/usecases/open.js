// Use cases that read a file: open it, then page through it.
//   openEntry(entry)   open a file with the first reader that accepts it
//   loadMore()         read the next page of rows
import { inferColumns, columnRoles, findTimeColumn } from '../dataset.js'
import { columnar } from '../columns.js'
import { detectLongFormat, pivotLongToWide } from '../pivot.js'
import { computeView } from '../view.js'
import { detectShape } from '../shape.js'
import { assess } from '../quality.js'
import { initialState } from '../app.js'
import { describeGeo } from './geo-layer.js'
import { checkItemsInFile, forcedItemCol, withFile } from './items.js'
import { viewOf } from './view.js'
import { forcedCrs } from './crs.js'

/** @param {import('../app.js').AppContext} ctx */
export function openUseCases(ctx) {
  const { store, readers, pageRows } = ctx

  async function openEntry(entry) {
    const my = ++ctx.token
    store.set({ status: 'loading', message: `Opening ${entry.path}…`, entry }, ['status'])
    try {
      const file = await entry.getFile()
      const reader = readers.find(r => r.accepts(file.name))
      if (!reader) throw new Error('This file type is not supported.')
      const source = await reader.open(file, { sibling: entry.sibling ?? (async () => null) })
      if (my !== ctx.token) return
      const reset = { ...initialState(), entry, file, source }
      if (source.kind === 'document') {
        store.set({ ...reset, status: 'document', document: { kind: source.documentKind, data: source.data } }, ['status', 'dataset', 'selection', 'bbox', 'view'])
        return
      }
      const rows = columnar(await source.readRows(0, Math.min(pageRows, source.numRows)))
      if (my !== ctx.token) return
      const dataset = await describe(source, rows, null, forcedItemCol(ctx, file, source), forcedCrs(ctx, file, source))
      if (my !== ctx.token) return
      store.set({ ...reset, ...dataset, status: 'ready', view: computeView(dataset.rows) }, ['status', 'dataset', 'rows', 'view', 'selection', 'bbox', 'shape', 'filter'])
      checkItemsInFile(ctx, my).catch(e => console.warn('[items] whole-file check failed', e))
    } catch (e) {
      if (my === ctx.token) store.set({ status: 'error', message: e?.message ?? String(e) }, ['status'])
    }
  }

  /** Rows plus everything derived from them: long-format pivot, roles, shape, geometry layer. */
  async function describe(source, rows, previousGeo, force, crs) {
    const geoCols = source.columns.filter(c => c.isGeo)
    const longKeys = geoCols.length ? null : detectLongFormat(source.columns.map(c => c.name))
    let out
    if (longKeys) {
      const pivot = pivotLongToWide(rows, longKeys)
      out = {
        rawRows: rows, long: { keys: longKeys, variables: pivot.variables }, rows: columnar(pivot.rows),
        columns: inferColumns(pivot.rows).map(c => ({ ...c, physical: '(pivoted)' })),
      }
    } else {
      out = { rawRows: null, long: null, rows, columns: source.columns }
    }
    const roles = columnRoles(out.rows, out.columns)
    out.numericColumns = roles.measures // what charts, item means and "colour by" use
    out.roles = { coordinates: roles.coordinates, rowIds: roles.rowIds }
    out.timeCol = findTimeColumn(out.rows, out.columns)
    out.shape = withFile(detectShape(out.rows, out.columns, { timeCol: out.timeCol, force }), null, source, out.rows)
    out.geo = await describeGeo(ctx.projection, source, out.rows, geoCols, previousGeo, out.shape, crs ?? previousGeo?.override ?? null)
    out.quality = assess(out)
    return out
  }

  async function loadMore() {
    const state = store.get()
    const src = state.source
    const loaded = (state.rawRows ?? state.rows).length
    if (state.status !== 'ready' || loaded >= src.numRows) return
    const my = ctx.token
    const next = await src.readRows(loaded, Math.min(loaded + pageRows, src.numRows))
    if (my !== ctx.token) return
    const all = state.rawRows ?? state.rows
    const dataset = await describe(src, all.concat(columnar(next, all)), state.geo)
    store.set({ ...dataset, view: viewOf(state, dataset) }, ['rows', 'view'])
  }

  return { openEntry, loadMore }
}
