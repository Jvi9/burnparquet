// Use cases about items (core/shape.js): the "Items by" choice, remembered per file, and the whole-file
// item check that reads only the item columns.
//   setItemCol(col)   group items by this column ('' = no items, null = automatic)
import { detectShape } from '../shape.js'
import { regroupGeo } from './geo-layer.js'
import { assess } from '../quality.js'
import { viewOf } from './view.js'

/** Above this many rows the whole-file item check is skipped (items are counted on loaded rows only). */
export const FULL_CHECK_ROWS = 5_000_000
const AUTO = '*auto*'
const prefKey = (file, source) => `items:${file.name}:${source.numRows}`

/** The remembered "Items by" choice for this file: a column, '' (no items) or undefined (automatic). */
export function forcedItemCol(ctx, file, source) {
  const v = ctx.prefs?.get(prefKey(file, source))
  return v === null || v === undefined || v === AUTO ? undefined : v
}

/** Adds the whole-file item list (when known) to a shape detected on the loaded rows. */
export function withFile(shape, file, source, rows) {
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
 * @param {import('../app.js').AppContext} ctx
 */
export async function checkItemsInFile(ctx, my) {
  const { store } = ctx
  const s = store.get()
  const src = s.source
  if (!s.shape || s.long || !src.readColumns || src.numRows <= s.rows.length || src.numRows > FULL_CHECK_ROWS) return
  const geo = new Set(s.columns.filter(c => c.isGeo).map(c => c.name))
  const forced = forcedItemCol(ctx, s.file, src)
  const candidates = forced !== undefined ? [forced].filter(Boolean) : s.shape.candidates.slice(0, 3).map(c => c.col)
  const labels = s.columns.filter(c => !c.isGeo && /name|label|nombre/i.test(c.name)).slice(0, 2).map(c => c.name)
  const cols = [...new Set([...candidates, s.shape.labelCol, ...labels, s.timeCol].filter(c => c && !geo.has(c)))]
  if (!cols.some(c => c !== s.timeCol)) return
  const data = await src.readColumns(cols)
  if (my !== ctx.token) return
  const columns = s.columns.filter(c => cols.includes(c.name))
  const full = detectShape(data, columns, { timeCol: s.timeCol, force: forced })
  const file = { itemCol: full.itemCol, items: full.items, rows: data.length }
  let shape
  if (full.itemCol === s.shape.itemCol) shape = withFile({ ...s.shape, candidates: full.candidates }, file, src, s.rows)
  else shape = withFile({ ...detectShape(s.rows, s.columns, { timeCol: s.timeCol, force: full.itemCol ?? '' }), forced: forced !== undefined, candidates: full.candidates }, file, src, s.rows)
  const latest = store.get()
  if (my !== ctx.token) return
  store.set({ shape, geo: regroupGeo(latest.geo, latest.rows, shape), quality: assess({ ...latest, shape }) }, ['shape'])
}

/** @param {import('../app.js').AppContext} ctx */
export function itemUseCases(ctx) {
  const { store } = ctx
  /** col: a column name, '' for "no items", or null to go back to automatic detection. */
  async function setItemCol(col) {
    const state = store.get()
    if (state.status !== 'ready') return
    ctx.prefs?.set(prefKey(state.file, state.source), col === null ? AUTO : col)
    const force = col === null ? undefined : col
    const shape = withFile(detectShape(state.rows, state.columns, { timeCol: state.timeCol, force }), null, state.source, state.rows)
    const quality = assess({ ...state, shape })
    store.set({ shape, geo: regroupGeo(state.geo, state.rows, shape), quality, itemFilter: null, view: viewOf(state, { shape, quality, itemFilter: null }) }, ['shape', 'view', 'filter'])
    checkItemsInFile(ctx, ctx.token).catch(e => console.warn('[items] whole-file check failed', e))
  }
  return { setItemCol }
}
