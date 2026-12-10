// The view: which rows are shown and in what order, as a list of row ids (indexes into rows).
import { isDate } from './format.js'
import { bboxIntersects } from './geo.js'

export function compareValues(a, b) {
  const an = a === null || a === undefined, bn = b === null || b === undefined
  if (an || bn) return an && bn ? 0 : an ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (isDate(a) && isDate(b)) return a - b
  if (typeof a === 'object' || typeof b === 'object') return 0
  return String(a).localeCompare(String(b), undefined, { numeric: true })
}

/**
 * @param {object[]} rows
 * @param {{ bbox?: number[]|null, bboxes?: (number[]|null)[], sort?: {col: string, dir: 1|-1}|null }} opts
 * @returns {number[]} row ids
 */
export function computeView(rows, { bbox = null, bboxes = null, sort = null } = {}) {
  let view = rows.map((_, i) => i)
  if (bbox && bboxes) view = view.filter(i => bboxes[i] && bboxIntersects(bboxes[i], bbox))
  if (sort) view.sort((a, b) => compareValues(rows[a][sort.col], rows[b][sort.col]) * sort.dir)
  return view
}

/** Next sort state when a column header is clicked: ascending, descending, off. */
export function nextSort(current, col) {
  if (current?.col !== col) return { col, dir: 1 }
  return current.dir === 1 ? { col, dir: -1 } : null
}
