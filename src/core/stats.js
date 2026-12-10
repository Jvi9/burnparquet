// Per-column statistics over the rows in view. Loops instead of Math.min(...array),
// so large columns do not overflow the call stack.
import { isDate } from './format.js'

export function columnStats(rows, view, column) {
  let count = 0, nulls = 0, sum = 0, numCount = 0, min = Infinity, max = -Infinity
  let tmin = Infinity, tmax = -Infinity, dates = 0
  const distinct = new Map()
  for (const rid of view) {
    const v = rows[rid][column.name]
    if (v === null || v === undefined) { nulls++; continue }
    count++
    if (typeof v === 'number' && Number.isFinite(v)) {
      sum += v
      numCount++
      if (v < min) min = v
      if (v > max) max = v
    } else if (isDate(v)) {
      dates++
      const t = v.getTime()
      if (t < tmin) tmin = t
      if (t > tmax) tmax = t
    } else if (!column.isGeo && (typeof v === 'string' || typeof v === 'boolean') && distinct.size <= 10_000) {
      distinct.set(v, (distinct.get(v) ?? 0) + 1)
    }
  }
  const numeric = Number.isFinite(min)
  let top = null
  for (const [v, n] of distinct) if (!top || n > top[1]) top = [v, n]
  return {
    count, nulls,
    numeric, mean: numeric ? sum / numCount : null, min: numeric ? min : null, max: numeric ? max : null,
    dateRange: dates ? [new Date(tmin), new Date(tmax)] : null,
    distinct: distinct.size, distinctCapped: distinct.size > 10_000, top,
  }
}
