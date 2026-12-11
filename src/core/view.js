// The view: which rows are shown and in what order, as a list of row ids (indexes into rows).
import { formatDate, isDate } from './format.js'
import { bboxIntersects } from './geo.js'
import { itemKey } from './shape.js'

export function compareValues(a, b) {
  const an = a === null || a === undefined, bn = b === null || b === undefined
  if (an || bn) return an && bn ? 0 : an ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (isDate(a) && isDate(b)) return a - b
  if (typeof a === 'object' || typeof b === 'object') return 0
  return String(a).localeCompare(String(b), undefined, { numeric: true })
}

/**
 * Every filter narrows the same list, so all panels see the same rows.
 * @param {object[]} rows
 * @param {{ bbox?: number[]|null, bboxes?: (number[]|null)[], sort?: {col: string, dir: 1|-1}|null,
 *           test?: ((row: object) => boolean)|null, items?: { col: string, keys: Set<any> }|null,
 *           only?: Set<number>|null }} opts
 *   test: a compiled text filter (core/filter.js) · items: keep these items · only: keep these row ids
 * @returns {number[]} row ids
 */
export function computeView(rows, { bbox = null, bboxes = null, sort = null, test = null, items = null, only = null } = {}) {
  let view = rows.map((_, i) => i)
  if (bbox && bboxes) view = view.filter(i => bboxes[i] && bboxIntersects(bboxes[i], bbox))
  if (items) view = view.filter(i => items.keys.has(itemKey(rows[i][items.col])))
  if (only) view = view.filter(i => only.has(i))
  if (test) view = view.filter(i => test(rows[i]))
  if (sort) view.sort((a, b) => compareValues(rows[a][sort.col], rows[b][sort.col]) * sort.dir)
  return view
}

/** Next sort state when a column header is clicked: ascending, descending, off. */
export function nextSort(current, col) {
  if (current?.col !== col) return { col, dir: 1 }
  return current.dir === 1 ? { col, dir: -1 } : null
}

/**
 * The first rows of the view as short text, for a quick look without opening the table (the map's peek).
 * Geometry columns are left out: the map already shows them.
 * @param {{ rows: object[], view: number[], columns: { name: string, isGeo?: boolean }[] }} state
 * @param {number} [n]
 * @returns {{ columns: string[], rows: { rid: number, cells: (string|null)[] }[], total: number }}
 */
export function peekRows(state, n = 5) {
  const columns = state.columns.filter(c => !c.isGeo).map(c => c.name)
  const rows = state.view.slice(0, n).map(rid => {
    const row = state.rows[rid]
    return { rid, cells: columns.map(c => peekText(row?.[c])) }
  })
  return { columns, rows, total: state.view.length }
}

/** @returns {string|null} null for a missing value */
function peekText(v) {
  if (v === null || v === undefined) return null
  if (isDate(v)) return formatDate(v)
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(+v.toPrecision(6))
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  return s.length > 60 ? `${s.slice(0, 60)}…` : s
}
