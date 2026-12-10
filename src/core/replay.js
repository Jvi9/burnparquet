// Replay: where each item was at a given time, for the map's time slider. Built from the rows in view,
// so filters apply. Pure.
import { toMs } from './quality.js'
import { itemKey } from './shape.js'

/**
 * @typedef {object} Replay
 * @property {Float64Array} times   the distinct reading times, sorted (the slider's stops)
 * @property {boolean} moving       some item has more than one position
 * @property {number[]} rids        every row in the replay (for a stable colour range)
 * @property {(t: number) => any[]} at     one feature per item: its last reading at or before t
 * @property {(t: number) => any[]} trail  per moving item, a LineString of its positions up to t
 */

/**
 * @param {object[]} rows
 * @param {number[]} view
 * @param {any} shape  needs timeCol, itemCol and more than one item
 * @param {any} geo    needs allFeatures (one per row with geometry, id = rid, lon/lat)
 * @returns {Replay | null}
 */
export function buildReplay(rows, view, shape, geo) {
  if (!shape?.timeCol || !shape.itemCol || shape.items.length < 2 || !geo?.allFeatures?.length) return null
  const byRid = new Map()
  for (const f of geo.allFeatures) byRid.set(f.id, f)
  const series = new Map()
  const distinct = new Set()
  const rids = []
  for (const rid of view) {
    const f = byRid.get(rid)
    if (!f) continue
    const t = toMs(rows[rid][shape.timeCol])
    const key = itemKey(rows[rid][shape.itemCol])
    if (t === null || key === null) continue
    let s = series.get(key)
    if (!s) series.set(key, (s = []))
    s.push({ t, f })
    distinct.add(t)
    rids.push(rid)
  }
  if (!distinct.size) return null
  const tracks = []
  let moving = false
  for (const list of series.values()) {
    list.sort((a, b) => a.t - b.t)
    const times = Float64Array.from(list, e => e.t)
    const isPoint = list.every(e => e.f.geometry?.type === 'Point')
    let moves = false
    if (isPoint) {
      const [x0, y0] = list[0].f.geometry.coordinates
      for (const e of list) { const [x, y] = e.f.geometry.coordinates; if (x !== x0 || y !== y0) { moves = true; break } }
    }
    if (moves) moving = true
    tracks.push({ list, times, moves })
  }
  /** Index of the last time <= t, or -1. */
  const lastAt = (times, t) => {
    let lo = 0, hi = times.length - 1, ans = -1
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (times[mid] <= t) { ans = mid; lo = mid + 1 } else hi = mid - 1 }
    return ans
  }
  return {
    times: Float64Array.from([...distinct].sort((a, b) => a - b)),
    moving,
    rids,
    at(t) {
      const out = []
      for (const tr of tracks) { const i = lastAt(tr.times, t); if (i >= 0) out.push(tr.list[i].f) }
      return out
    },
    trail(t) {
      const out = []
      for (const tr of tracks) {
        if (!tr.moves) continue
        const i = lastAt(tr.times, t)
        if (i < 1) continue
        const coordinates = []
        for (let k = 0; k <= i; k++) coordinates.push(tr.list[k].f.geometry.coordinates)
        out.push({ type: 'Feature', properties: { rid: tr.list[i].f.id }, geometry: { type: 'LineString', coordinates } })
      }
      return out
    },
  }
}
