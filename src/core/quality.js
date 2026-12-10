// What a viewer should point out about a table. Pure, over the loaded rows; cheap enough to run on
// every open and page.
//   dataChecks(state)          swapped coordinates, empty / constant / duplicate columns
//   timeQuality(rows, shape)   per item: usual time step, gaps longer than GAP_STEPS steps, items that
//                              stopped reporting before the others
//   anomalies(rows, shape, measures)  readings far from their neighbours: |x − rolling median| > k·MAD,
//                              per item and measure (no model, explainable)
import { isDate } from './format.js'
import { itemKey, itemName } from './shape.js'

export const GAP_STEPS = 3
export const ANOMALY_WINDOW = 25
export const ANOMALY_K = 6

/**
 * @typedef {object} Check
 * @property {string} id
 * @property {'warn'|'info'} level
 * @property {string} title      one line, plain words
 * @property {string} [detail]
 * @property {string[]} columns
 */

const words = name => String(name).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
const isLonName = n => words(n).some(w => ['lon', 'lng', 'long', 'longitude', 'longitud'].includes(w))
const isLatName = n => words(n).some(w => ['lat', 'latitude', 'latitud'].includes(w))
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Comparable form of a value: dates by time, lists and objects by their JSON. */
function key(v) {
  if (v === null || v === undefined) return null
  if (isDate(v)) return `d${v.getTime()}`
  if (typeof v === 'object') return `j${JSON.stringify(v)}`
  return `${typeof v}${v}`
}

const short = v => {
  const s = isDate(v) ? v.toISOString().slice(0, 19).replace('T', ' ') : typeof v === 'object' ? JSON.stringify(v) : String(v)
  return s.length > 40 ? `${s.slice(0, 40)}…` : s
}

/** @returns {Check[]} */
export function dataChecks({ rows, columns, geo = null }) {
  const out = []
  if (!rows.length) return out
  const plain = columns.filter(c => !c.isGeo)
  const stats = new Map()
  for (const c of plain) {
    let nonNull = 0, first, same = true, firstKey = null
    for (const r of rows) {
      const v = r[c.name]
      if (v === null || v === undefined) continue
      const k = key(v)
      if (nonNull === 0) { first = v; firstKey = k } else if (same && k !== firstKey) same = false
      nonNull++
    }
    stats.set(c.name, { nonNull, first, constant: nonNull >= 2 && same })
  }

  const empty = plain.filter(c => stats.get(c.name).nonNull === 0).map(c => c.name)
  if (empty.length) out.push({ id: 'empty', level: 'warn', title: `${list(empty)} ${empty.length > 1 ? 'are' : 'is'} empty on every row`, columns: empty })

  const constant = plain.filter(c => stats.get(c.name).constant)
  for (const c of constant) {
    const v = stats.get(c.name).first
    const what = Array.isArray(v) ? `the same list on every row (${short(v)})` : `always ${short(v)}`
    out.push({ id: `constant:${c.name}`, level: 'info', title: `${c.name} is ${what}`, columns: [c.name] })
  }

  // Duplicates: columns whose values match row by row (constant and empty ones are reported above).
  const candidates = plain.filter(c => { const s = stats.get(c.name); return s.nonNull > 0 && !s.constant })
  const groups = new Map()
  for (const c of candidates) {
    let h = 2166136261
    for (const r of rows) {
      const s = key(r[c.name]) ?? '∅' // typed: 3 and "3" differ
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
      h ^= 0x1f; h = Math.imul(h, 16777619)
    }
    const g = groups.get(h) ?? []
    g.push(c.name)
    groups.set(h, g)
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue
    const same = g.filter(n => rows.every(r => key(r[n]) === key(r[g[0]])))
    if (same.length > 1) out.push({ id: `duplicate:${same.join(',')}`, level: 'info', title: `${list(same)} hold the same values`, detail: 'One of them is enough.', columns: same })
  }

  out.push(...swappedCoordinates(rows, plain, geo))
  return out
}

function swappedCoordinates(rows, plain, geo) {
  const lons = plain.filter(c => isLonName(c.name)).map(c => c.name)
  const lats = plain.filter(c => isLatName(c.name)).map(c => c.name)
  const out = []
  for (const lon of lons) {
    for (const lat of lats) {
      let straight = 0, swapped = 0, total = 0, latOut = 0, lonOk = 0
      const points = geo?.local ? [] : geo?.allFeatures ?? [] // a local frame is not lon/lat
      if (points.length) {
        for (const f of points) {
          if (f.geometry?.type !== 'Point') continue
          const r = rows[f.properties.rid]
          const x = num(r?.[lon]), y = num(r?.[lat])
          if (x === null || y === null) continue
          const [gx, gy] = f.geometry.coordinates
          total++
          if (Math.abs(x - gx) < 1e-4 && Math.abs(y - gy) < 1e-4) straight++
          else if (Math.abs(x - gy) < 1e-4 && Math.abs(y - gx) < 1e-4) swapped++
        }
        if (total && swapped > total / 2) {
          out.push({ id: `swapped:${lon},${lat}`, level: 'warn', title: `${lon} and ${lat} are swapped`, detail: `${lon} holds latitudes and ${lat} longitudes: the geometry says the reverse on ${pct(swapped, total)} of the points.`, columns: [lon, lat] })
        }
        continue
      }
      for (const r of rows) {
        const x = num(r[lon]), y = num(r[lat])
        if (x === null || y === null) continue
        total++
        if (Math.abs(y) > 90) latOut++
        if (Math.abs(x) <= 90) lonOk++
      }
      if (total && latOut > total / 2 && lonOk === total) {
        out.push({ id: `swapped:${lon},${lat}`, level: 'warn', title: `${lon} and ${lat} look swapped`, detail: `${lat} goes past ±90 on ${pct(latOut, total)} of the rows, which a latitude cannot.`, columns: [lon, lat] })
      }
    }
  }
  return out
}

const pct = (a, b) => `${Math.round((100 * a) / b)} %`
const list = names => (names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`)

// ---- time: steps, gaps, stale items ------------------------------------------------------

/** A time value in ms, or null. */
export function toMs(v) {
  if (isDate(v)) return v.getTime()
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isNaN(t) ? null : t }
  return null
}

function median(sorted) {
  if (!sorted.length) return null
  const m = sorted.length >> 1
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2
}

/**
 * @returns {null | { step: number|null, last: number, gapCount: number,
 *   items: Map<any, { key, name, step: number|null, gaps: {from: number, to: number}[], last: number|null, behind: number }> }}
 *   items is keyed by item key; files without items have one entry keyed null. behind = ms the item's last
 *   reading is before the latest reading of the file, when that is more than GAP_STEPS steps.
 */
export function timeQuality(rows, shape) {
  const timeCol = shape?.timeCol
  if (!timeCol || !rows.length) return null
  const grouped = shape.itemCol && shape.items.length > 1
  const times = new Map()
  for (const r of rows) {
    const t = toMs(r[timeCol])
    if (t === null) continue
    const k = grouped ? itemKey(r[shape.itemCol]) : null
    if (grouped && k === null) continue
    let a = times.get(k)
    if (!a) times.set(k, (a = []))
    a.push(t)
  }
  if (!times.size) return null
  const names = new Map((shape.items ?? []).map(it => [it.key, itemName(it)]))
  const items = new Map()
  let last = -Infinity
  const allSteps = []
  for (const [k, ts] of times) {
    ts.sort((a, b) => a - b)
    const steps = []
    for (let i = 1; i < ts.length; i++) if (ts[i] > ts[i - 1]) steps.push(ts[i] - ts[i - 1])
    const sortedSteps = steps.slice().sort((a, b) => a - b)
    const step = median(sortedSteps)
    const gaps = []
    if (step) for (let i = 1; i < ts.length; i++) if (ts[i] - ts[i - 1] > GAP_STEPS * step) gaps.push({ from: ts[i - 1], to: ts[i] })
    items.set(k, { key: k, name: names.get(k) ?? (k === null ? '' : String(k)), step, gaps, last: ts.at(-1), behind: 0 })
    if (ts.at(-1) > last) last = ts.at(-1)
    if (step) allSteps.push(step)
  }
  const step = median(allSteps.sort((a, b) => a - b))
  let gapCount = 0
  for (const it of items.values()) {
    gapCount += it.gaps.length
    const lag = last - it.last
    if (grouped && step && lag > GAP_STEPS * step) it.behind = lag
  }
  return { step, last, gapCount, items }
}

/** "hourly", "every 15 min", "daily", "every 3 days"… */
export function describeStep(ms) {
  if (!ms) return '—'
  /** @type {[number, string, string][]} */
  const units = [[86_400_000, 'day', 'daily'], [3_600_000, 'hour', 'hourly'], [60_000, 'min', 'every minute'], [1000, 's', 'every second']]
  for (const [size, unit, one] of units) {
    if (ms >= size) {
      const n = Math.round(ms / size)
      return n === 1 ? one : `every ${n} ${unit}${unit === 'min' || unit === 's' ? '' : 's'}`
    }
  }
  return `every ${ms} ms`
}

/** "2 days", "5 hours", "40 min". */
export function describeDuration(ms) {
  if (ms >= 2 * 86_400_000) return `${Math.round(ms / 86_400_000)} days`
  if (ms >= 2 * 3_600_000) return `${Math.round(ms / 3_600_000)} hours`
  if (ms >= 120_000) return `${Math.round(ms / 60_000)} min`
  return `${Math.round(ms / 1000)} s`
}

/** Checks from the time quality: items that stopped early, gaps. @returns {Check[]} */
export function timeChecks(tq, shape) {
  if (!tq) return []
  const out = []
  const iso = t => new Date(t).toISOString().slice(0, 16).replace('T', ' ')
  for (const it of tq.items.values()) {
    if (it.behind) out.push({ id: `stale:${it.key}`, level: 'warn', title: `${it.name} stopped reporting at ${iso(it.last)}, ${describeDuration(it.behind)} before the others`, columns: [shape.itemCol] })
  }
  if (tq.gapCount) {
    const withGaps = [...tq.items.values()].filter(it => it.gaps.length)
    let longest = 0
    for (const it of withGaps) for (const g of it.gaps) if (g.to - g.from > longest) longest = g.to - g.from
    const where = shape.itemCol && shape.items.length > 1 ? ` in ${withGaps.length} item${withGaps.length > 1 ? 's' : ''}` : ''
    out.push({ id: 'gaps', level: 'warn', title: `${tq.gapCount} gap${tq.gapCount > 1 ? 's' : ''} longer than ${GAP_STEPS} steps${where} (readings ${describeStep(tq.step)}; longest ${describeDuration(longest)})`, detail: 'Shaded on the charts.', columns: [shape.timeCol] })
  }
  return out
}

// ---- anomalies -----------------------------------------------------------------------------

/**
 * Indexes of values far from their neighbours: |v − median of the window around it| > k × 1.4826 × MAD
 * of that window. Null values are skipped; windows with no spread (MAD 0) flag nothing.
 * @param {(number|null)[]} values in time order
 */
export function flagOutliers(values, window = ANOMALY_WINDOW, k = ANOMALY_K) {
  const idx = []
  for (let i = 0; i < values.length; i++) if (num(values[i]) !== null) idx.push(i)
  const v = idx.map(i => values[i])
  const half = window >> 1
  const out = []
  if (v.length < 5) return out
  for (let j = 0; j < v.length; j++) {
    const lo = Math.max(0, Math.min(j - half, v.length - window))
    const win = v.slice(lo, Math.min(v.length, lo + window)).sort((a, b) => a - b)
    const med = median(win)
    const mad = median(win.map(x => Math.abs(x - med)).sort((a, b) => a - b))
    if (mad > 0 && Math.abs(v[j] - med) > k * 1.4826 * mad) out.push(idx[j])
  }
  return out
}

/**
 * Per item and measure, in time order (or row order without time).
 * @returns {{ flagged: Set<number>, byMeasure: Map<string, Set<number>>, byItem: Map<any, number>, count: number }}
 */
export function anomalies(rows, shape, measures) {
  const grouped = shape?.itemCol && shape.items.length > 1
  const timeCol = shape?.timeCol
  const groups = new Map()
  for (let rid = 0; rid < rows.length; rid++) {
    const k = grouped ? itemKey(rows[rid][shape.itemCol]) : null
    if (grouped && k === null) continue
    let g = groups.get(k)
    if (!g) groups.set(k, (g = []))
    g.push(rid)
  }
  const flagged = new Set()
  const byMeasure = new Map(measures.map(m => [m, new Set()]))
  const byItem = new Map()
  for (const [k, rids] of groups) {
    if (timeCol) rids.sort((a, b) => (toMs(rows[a][timeCol]) ?? 0) - (toMs(rows[b][timeCol]) ?? 0))
    for (const m of measures) {
      const hits = flagOutliers(rids.map(rid => num(rows[rid][m])))
      for (const i of hits) {
        const rid = rids[i]
        byMeasure.get(m).add(rid)
        if (!flagged.has(rid)) { flagged.add(rid); byItem.set(k, (byItem.get(k) ?? 0) + 1) }
      }
    }
  }
  return { flagged, byMeasure, byItem, count: flagged.size }
}

/**
 * Everything above for a state: { checks, time, anomalies }. Computed in the use cases whenever rows or
 * items change, and kept in state.quality.
 */
export function assess({ rows, columns, geo, shape, numericColumns }) {
  const time = timeQuality(rows, shape)
  const skip = new Set([shape?.itemCol, shape?.labelCol])
  const measures = numericColumns.filter(m => !skip.has(m))
  const flags = anomalies(rows, shape, measures)
  const checks = [...dataChecks({ rows, columns, geo }), ...timeChecks(time, shape)]
  if (flags.count) {
    const top = [...flags.byMeasure].filter(([, s]) => s.size).sort((a, b) => b[1].size - a[1].size).slice(0, 3).map(([m, s]) => `${m} ${s.size}`)
    checks.push({ id: 'anomalies', level: 'info', title: `${flags.count} reading${flags.count > 1 ? 's' : ''} far from their neighbours (${top.join(', ')})`, detail: `More than ${ANOMALY_K} × MAD from the median of the ${ANOMALY_WINDOW} readings around them. Marked on the charts; "Only flagged rows" in the table.`, columns: measures })
  }
  return { checks, time, anomalies: flags }
}
