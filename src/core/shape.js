// What kind of table this is, and which column names the items in it (a sensor, a well, a station…).
//
//   single-series  one item measured over time
//   multi-series   several items, each measured over time  (e.g. sensor_id × timestamp)
//   items          several rows per item, no time column
//   records        plain rows, no item to group by
//
// Detection is a cheap pass of distinct counts over a few candidate columns. app.js runs it on the
// first page, then again over the whole file reading only the candidate columns (Parquet is
// columnar, so that is fast), so item counts cover every row, not just the loaded ones.
import { isDate } from './format.js'
import { isCoordinateName } from './dataset.js'

const ID_NAME = /(^|[_\s.-])(id|uid|uuid|key|code|name|label|sensor|station|well|site|device|item|asset|gauge|serial|imei|mac|tag|pozo|estacion|nombre|codigo)s?($|[_\s.-])|id$/i
const LABEL_NAME = /name|label|nombre|title/i
export const MAX_ITEMS = 50_000

/** A key for grouping: strings and numbers as they are, Point geometries by their coordinates. */
export function itemKey(v) {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'object') {
    if (v.type === 'Point' && Array.isArray(v.coordinates)) return v.coordinates.slice(0, 2).join(' ')
    return null
  }
  return v
}

const timeKey = v => (isDate(v) ? v.getTime() : v)

/**
 * Columns that could name items: text, integers or point geometries; not floats, dates or nested values.
 * Coordinate columns (lat, lon, latitude, longitude, x, y, easting…) never do: they give every point
 * its own value, so grouping by them would just regroup the rows (a point geometry can, see below).
 */
export function itemCandidates(rows, columns) {
  const out = []
  for (const c of columns) {
    if (!c.isGeo && isCoordinateName(c.name)) continue
    const sample = rows.find(r => r[c.name] !== null && r[c.name] !== undefined)?.[c.name]
    if (sample === undefined) continue
    if (c.isGeo) { if (sample?.type === 'Point') out.push(c.name); continue }
    if (typeof sample === 'string' || (typeof sample === 'number' && Number.isInteger(sample) && rows.slice(0, 200).every(r => r[c.name] == null || Number.isInteger(r[c.name])))) out.push(c.name)
  }
  return out
}

/**
 * Scores each candidate (see blueprint §5): +3 when (item, time) pairs are ≥95% unique while time alone
 * repeats (≤80% distinct), +2 for an id-like name, +1 for ≥3 rows per item, −2 for integers with a non-id name.
 * @returns {{col: string, score: number, distinct: number}[]} best first
 */
export function scoreCandidates(rows, columns, timeCol) {
  const n = rows.length
  if (n < 2) return []
  const geoCols = new Set(columns.filter(c => c.isGeo).map(c => c.name))
  const timeDistinct = timeCol ? new Set(rows.map(r => timeKey(r[timeCol]))).size : 0
  const scored = []
  for (const col of itemCandidates(rows, columns)) {
    if (col === timeCol) continue
    const keys = new Set()
    const pairs = new Set()
    let nonNull = 0
    for (const r of rows) {
      const k = itemKey(r[col])
      if (k === null) continue
      nonNull++
      keys.add(k)
      if (timeCol) pairs.add(`${k}\u0000${timeKey(r[timeCol])}`)
      if (keys.size > MAX_ITEMS) break
    }
    const distinct = keys.size
    if (!distinct || nonNull < n * 0.9 || distinct > MAX_ITEMS || distinct > n / 2) continue
    let score = 0
    const idLike = ID_NAME.test(col)
    if (idLike) score += 2
    // Items measured over time share timestamps (hourly readings of every sensor): time repeats a lot,
    // while (item, time) pairs stay unique. Event dates (a grant date per row) rarely repeat, so they don't count.
    if (timeCol && distinct > 1 && pairs.size >= nonNull * 0.95 && timeDistinct <= n * 0.8) score += 3
    if (n / distinct >= 3) score += 1
    if (!idLike && typeof rows.find(r => r[col] != null)[col] === 'number') score -= 2
    if (geoCols.has(col)) score -= 1 // a named id is clearer than coordinates
    if (/(^|_)id$|_id_|^id_/i.test(col)) score += 0.5 // sensor_id over name when both split the same way
    if (score > 0) scored.push({ col, score, distinct })
  }
  return scored.sort((a, b) => b.score - a.score || b.distinct - a.distinct || 0)
}

/** A text column that maps 1:1 to the item column, to show as the item's label (e.g. name for sensor_id). */
export function findLabelColumn(rows, columns, itemCol) {
  const options = columns.filter(c => c.name !== itemCol && !c.isGeo && !isCoordinateName(c.name) && rows.some(r => typeof r[c.name] === 'string'))
  options.sort((a, b) => Number(LABEL_NAME.test(b.name)) - Number(LABEL_NAME.test(a.name)))
  for (const c of options) {
    const map = new Map()
    let ok = true
    for (const r of rows) {
      const k = itemKey(r[itemCol])
      if (k === null) continue
      const v = r[c.name]
      if (v === null || v === undefined) continue
      if (!map.has(k)) map.set(k, v)
      else if (map.get(k) !== v) { ok = false; break }
    }
    if (ok && map.size && new Set(map.values()).size === map.size && [...map.entries()].some(([k, v]) => String(k) !== v)) return c.name
  }
  return null
}

/** Item list: key, label, rows, first and last time, and the row id of its latest row. */
export function summariseItems(rows, itemCol, labelCol, timeCol) {
  const items = new Map()
  for (let rid = 0; rid < rows.length; rid++) {
    const r = rows[rid]
    const key = itemKey(r[itemCol])
    if (key === null) continue
    let it = items.get(key)
    if (!it) items.set(key, (it = { key, label: labelCol ? r[labelCol] ?? null : null, count: 0, first: null, last: null, lastRid: rid }))
    it.count++
    const t = timeCol ? r[timeCol] : null
    if (t !== null && t !== undefined) {
      const tk = timeKey(t)
      if (it.first === null || tk < timeKey(it.first)) it.first = t
      if (it.last === null || tk >= timeKey(it.last)) { it.last = t; it.lastRid = rid }
    } else if (!timeCol) it.lastRid = rid
  }
  return [...items.values()].sort((a, b) => String(a.label ?? a.key).localeCompare(String(b.label ?? b.key), undefined, { numeric: true }))
}

/**
 * @param {object[]} rows
 * @param {import('./dataset.js').Column[]} columns
 * @param {{ timeCol?: string|null, force?: string|null }} opts  force: a column name, or '' for "no items"
 */
export function detectShape(rows, columns, { timeCol = null, force } = {}) {
  const candidates = scoreCandidates(rows, columns, timeCol)
  let itemCol = null
  if (force !== undefined && force !== null) itemCol = force || null
  // Automatic grouping needs a time column: an item is one thing measured again and again. Without time,
  // a repeated value (species, common_name, owner, district) is a category, not an item, and grouping by
  // it would hide rows. The "Items by" picker can still force it.
  else if (timeCol && candidates[0]?.score >= 2) itemCol = candidates[0].col
  if (itemCol && !columns.some(c => c.name === itemCol)) itemCol = null
  const labelCol = itemCol ? findLabelColumn(rows, columns, itemCol) : null
  const items = itemCol ? summariseItems(rows, itemCol, labelCol, timeCol) : []
  let kind
  if (items.length > 1) kind = timeCol ? 'multi-series' : 'items'
  else kind = timeCol ? 'single-series' : 'records'
  return {
    kind, itemCol, labelCol, timeCol, items, forced: force !== undefined && force !== null,
    candidates: candidates.map(({ col, score, distinct }) => ({ col, score, distinct })),
    scope: 'loaded', rowsChecked: rows.length,
  }
}

/** Human label of an item. */
export const itemName = it => (it.label !== null && it.label !== undefined && it.label !== '' ? String(it.label) : String(it.key))
