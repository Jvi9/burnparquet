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

/**
 * Bins of a numeric column over the rows in view. Whole numbers with few distinct values get one bin
 * each (counts of 0, 1, 2… read better than ranges); otherwise ceil(log2 n) + 1 bins (Sturges), 6 to 30.
 * @returns {{ edges: number[], counts: number[], integer: boolean } | null}  edges has counts.length + 1 entries
 */
export function histogram(rows, view, name, min, max) {
  if (min === null || max === null || !Number.isFinite(min) || !Number.isFinite(max)) return null
  let n = 0, integer = true
  for (const rid of view) {
    const v = rows[rid][name]
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    n++
    if (integer && !Number.isInteger(v)) integer = false
  }
  if (!n) return null
  let bins, lo = min, width
  if (integer && max - min + 1 <= 30) {
    bins = max - min + 1
    lo = min - 0.5
    width = 1
  } else {
    bins = Math.max(6, Math.min(30, Math.ceil(Math.log2(n)) + 1))
    width = (max - min) / bins || 1
    if (max === min) { bins = 1; lo = min - 0.5; width = 1 }
  }
  const counts = new Array(bins).fill(0)
  for (const rid of view) {
    const v = rows[rid][name]
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    counts[Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / width)))]++
  }
  const edges = Array.from({ length: bins + 1 }, (_, i) => lo + i * width)
  return { edges, counts, integer: integer && width === 1 }
}
