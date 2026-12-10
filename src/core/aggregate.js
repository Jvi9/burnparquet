// Group by period: the visible rows bucketed by hour, day, week, month or year (UTC), optionally per item,
// with count, mean, min, max, sum and last value of each measure. Pure; the summary panel only draws the result.
import { isDate } from './format.js'
import { itemKey } from './shape.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** Periods, shortest first, with their rough length (for picking one) and how to find a bucket's start. */
export const PERIODS = {
  hour: { label: 'Hour', ms: HOUR, start: t => Math.floor(t / HOUR) * HOUR },
  day: { label: 'Day', ms: DAY, start: t => Math.floor(t / DAY) * DAY },
  week: { label: 'Week', ms: 7 * DAY, start: t => { const d = Math.floor(t / DAY); return (d - (((d + 3) % 7) + 7) % 7) * DAY } }, // ISO weeks start on Monday
  month: { label: 'Month', ms: 30.44 * DAY, start: t => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) } },
  year: { label: 'Year', ms: 365.25 * DAY, start: t => Date.UTC(new Date(t).getUTCFullYear(), 0, 1) },
}
/** @typedef {keyof typeof PERIODS} Period */

export const STATS = ['mean', 'min', 'max', 'sum', 'count', 'last']

/** Milliseconds for a time value that is a real date (Date or date text), else null. Numbers are not dates here. */
export function dateMs(v) {
  if (isDate(v)) return v.getTime()
  if (typeof v === 'string' && /^\d{4}-\d{2}/.test(v)) { const t = Date.parse(v); return Number.isNaN(t) ? null : t }
  return null
}

/** True when the time column holds dates (the first non-empty value decides). */
export function hasDates(rows, timeCol) {
  if (!timeCol) return false
  for (const r of rows) {
    const v = r[timeCol]
    if (v === null || v === undefined || v === '') continue
    return dateMs(v) !== null
  }
  return false
}

/**
 * The shortest period that gives at most `max` buckets over the span and is at least twice the data's own
 * step (daily data is not grouped by day: every group would hold one reading).
 */
export function pickPeriod(span, max = 60, step = 0) {
  for (const [name, p] of Object.entries(PERIODS)) if (span / p.ms <= max && p.ms >= 2 * step) return /** @type {Period} */ (name)
  return 'year'
}

export function periodLabel(start, period) {
  const iso = new Date(start).toISOString()
  if (period === 'hour') return `${iso.slice(0, 10)} ${iso.slice(11, 13)}:00`
  if (period === 'day') return iso.slice(0, 10)
  if (period === 'week') return `week of ${iso.slice(0, 10)}`
  if (period === 'month') return iso.slice(0, 7)
  return iso.slice(0, 4)
}

/**
 * @param {object[]} rows
 * @param {number[]} view       rids to include
 * @param {object} opts
 * @param {string} opts.timeCol
 * @param {string[]} opts.measures
 * @param {Period|'auto'} [opts.period]
 * @param {string|null} [opts.itemCol]  one group per item and period when set
 * @param {Map<any, number>} [opts.itemOrder]  item key → position, to list items in a period in this order
 * @returns {{ period: Period, span: number, skipped: number, groups: Array<{ start: number, label: string, item: any, n: number, rids: number[], stats: Record<string, { count: number, sum: number, min: number, max: number, mean: number|null, last: number|null, lastAt: number }> }> }}
 */
export function groupByPeriod(rows, view, { timeCol, measures, period = 'auto', itemCol = null, itemOrder = null }) {
  let lo = Infinity, hi = -Infinity
  const times = new Array(view.length)
  for (let i = 0; i < view.length; i++) {
    const t = dateMs(rows[view[i]][timeCol])
    times[i] = t
    if (t === null) continue
    if (t < lo) lo = t
    if (t > hi) hi = t
  }
  const span = hi >= lo ? hi - lo : 0
  let p = /** @type {Period} */ (period)
  if (period === 'auto') {
    const distinct = new Set()
    for (const t of times) if (t !== null) distinct.add(t)
    p = pickPeriod(span, 60, distinct.size > 1 ? span / (distinct.size - 1) : 0)
  }
  const startOf = PERIODS[p].start
  const groups = new Map()
  let skipped = 0
  for (let i = 0; i < view.length; i++) {
    const t = times[i]
    if (t === null) { skipped++; continue }
    const row = rows[view[i]]
    const start = startOf(t)
    const item = itemCol ? itemKey(row[itemCol]) : null
    const key = itemCol ? `${start}\u0000${item}` : start
    let g = groups.get(key)
    if (!g) {
      g = { start, label: periodLabel(start, p), item, n: 0, rids: [], stats: {} }
      for (const m of measures) g.stats[m] = { count: 0, sum: 0, min: Infinity, max: -Infinity, mean: null, last: null, lastAt: -Infinity }
      groups.set(key, g)
    }
    g.n++
    g.rids.push(view[i])
    for (const m of measures) {
      const v = row[m]
      if (typeof v !== 'number' || !Number.isFinite(v)) continue
      const s = g.stats[m]
      s.count++
      s.sum += v
      if (v < s.min) s.min = v
      if (v > s.max) s.max = v
      if (t >= s.lastAt) { s.last = v; s.lastAt = t }
    }
  }
  const out = [...groups.values()]
  for (const g of out) {
    for (const m of measures) {
      const s = g.stats[m]
      s.mean = s.count ? s.sum / s.count : null
      if (!s.count) { s.min = null; s.max = null; s.sum = null }
    }
  }
  const rank = g => itemOrder?.get(g.item) ?? Infinity
  out.sort((a, b) => a.start - b.start || rank(a) - rank(b) || String(a.item).localeCompare(String(b.item), 'en', { numeric: true }))
  return { period: p, span, skipped, groups: out }
}

// ---- spatial summaries (map) ------------------------------------------------------------

export const TREND_DAYS = 7

/**
 * Per item, the slope of `measure` per day over its last `days` days (least squares), or null with fewer
 * than three readings. The window ends at each item's own last reading, so an item that stopped early
 * still gets the trend of its last week.
 * @returns {Map<any, number|null>} item key → change per day
 */
export function itemTrends(rows, shape, measure, days = TREND_DAYS) {
  const out = new Map()
  if (!shape?.itemCol || !shape.timeCol) return out
  const series = new Map()
  for (const r of rows) {
    const k = itemKey(r[shape.itemCol])
    const t = dateMs(r[shape.timeCol]) ?? (typeof r[shape.timeCol] === 'number' ? r[shape.timeCol] : null)
    const v = r[measure]
    if (k === null || t === null || typeof v !== 'number' || !Number.isFinite(v)) continue
    let s = series.get(k)
    if (!s) series.set(k, (s = { t: [], v: [], last: -Infinity }))
    s.t.push(t)
    s.v.push(v)
    if (t > s.last) s.last = t
  }
  const span = days * DAY
  for (const it of shape.items) {
    const s = series.get(it.key)
    if (!s) { out.set(it.key, null); continue }
    let n = 0, st = 0, sv = 0, stt = 0, stv = 0
    for (let i = 0; i < s.t.length; i++) {
      if (s.t[i] < s.last - span) continue
      const x = (s.t[i] - s.last) / DAY
      n++; st += x; sv += s.v[i]; stt += x * x; stv += x * s.v[i]
    }
    const den = n * stt - st * st
    out.set(it.key, n >= 3 && den > 0 ? (n * stv - st * sv) / den : null)
  }
  return out
}

/**
 * What a bbox holds on the map: the items whose shown (latest) position is inside, or the rows inside
 * when the map shows every row; with the mean, min and max of each measure over those.
 * @param {{ rows: object[], geo: any, shape: any, numericColumns: string[] }} state
 * @param {number[]} bbox  lon/lat
 * @returns {{ count: number, unit: 'items'|'rows', measures: Array<{ name: string, n: number, mean: number|null, min: number|null, max: number|null }> } | null}
 */
export function bboxSummary({ rows, geo, shape, numericColumns }, bbox) {
  if (!bbox || !geo?.features) return null
  const inside = []
  for (const f of geo.features) {
    const b = geo.bboxes[f.id]
    if (b && b[0] <= bbox[2] && b[2] >= bbox[0] && b[1] <= bbox[3] && b[3] >= bbox[1]) inside.push(f.id)
  }
  const unit = geo.itemNote && shape?.timeCol && shape.items.length > 1 ? 'items' : 'rows'
  const measures = numericColumns.map(name => {
    let n = 0, sum = 0, min = Infinity, max = -Infinity
    for (const rid of inside) {
      const v = rows[rid][name]
      if (typeof v !== 'number' || !Number.isFinite(v)) continue
      n++; sum += v
      if (v < min) min = v
      if (v > max) max = v
    }
    return { name, n, mean: n ? sum / n : null, min: n ? min : null, max: n ? max : null }
  })
  return { count: inside.length, unit, measures }
}
