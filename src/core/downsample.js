// Thinning long series for charts without losing their shape. Pure.
//   lttb(xs, ys, n)         Largest-Triangle-Three-Buckets (Steinarsson 2013): keeps the first and last
//                           point and, from each bucket, the point that makes the largest triangle with
//                           its neighbours, so peaks and dips survive where "every n-th row" drops them
//   thinSeries(xs, ys, n)   the same over a series with missing values (null y): each unbroken run gets
//                           its share of the n points, and one null between runs keeps the gap a gap

/**
 * @param {ArrayLike<number>} xs  increasing x
 * @param {ArrayLike<number>} ys  finite y
 * @param {number} n              points to keep
 * @returns {number[]} indices of the kept points, increasing
 */
export function lttb(xs, ys, n) {
  const len = xs.length
  if (n >= len || len <= 2) return Array.from({ length: len }, (_, i) => i)
  if (n <= 1) return [0]
  if (n === 2) return [0, len - 1]
  const out = [0]
  const every = (len - 2) / (n - 2)
  let a = 0
  for (let i = 0; i < n - 2; i++) {
    // average of the next bucket: the third corner of the triangle
    const nextStart = Math.floor((i + 1) * every) + 1
    const nextEnd = Math.min(Math.floor((i + 2) * every) + 1, len)
    let avgX = 0, avgY = 0
    for (let j = nextStart; j < nextEnd; j++) { avgX += xs[j]; avgY += ys[j] }
    const count = nextEnd - nextStart
    avgX /= count
    avgY /= count
    // the point of this bucket with the largest triangle (a, point, next average)
    const start = Math.floor(i * every) + 1
    const end = Math.floor((i + 1) * every) + 1
    let best = start, bestArea = -1
    for (let j = start; j < end; j++) {
      const area = Math.abs((xs[a] - avgX) * (ys[j] - ys[a]) - (xs[a] - xs[j]) * (avgY - ys[a]))
      if (area > bestArea) { bestArea = area; best = j }
    }
    out.push(best)
    a = best
  }
  out.push(len - 1)
  return out
}

/**
 * @param {ArrayLike<number>} xs        increasing x
 * @param {ArrayLike<number|null>} ys   y, null where there is no value
 * @param {number} n                    about how many points to keep
 * @returns {number[]} indices of the kept points (including one null index per gap), increasing
 */
export function thinSeries(xs, ys, n) {
  const runs = []
  let run = null
  const gapAfter = new Map() // run index → first null index after it
  for (let i = 0; i < ys.length; i++) {
    const y = ys[i]
    if (y === null || y === undefined || !Number.isFinite(y)) {
      if (run) { gapAfter.set(runs.length - 1, i); run = null }
      continue
    }
    if (!run) runs.push((run = []))
    run.push(i)
  }
  const total = runs.reduce((s, r) => s + r.length, 0)
  if (total <= n) {
    const all = []
    runs.forEach((r, k) => { all.push(...r); if (gapAfter.has(k) && k < runs.length - 1) all.push(gapAfter.get(k)) })
    return all
  }
  const out = []
  runs.forEach((r, k) => {
    const share = Math.max(Math.min(r.length, 2), Math.round((n * r.length) / total))
    const rx = r.map(i => xs[i])
    const ry = r.map(i => ys[i])
    for (const j of lttb(rx, ry, share)) out.push(r[j])
    if (gapAfter.has(k) && k < runs.length - 1) out.push(gapAfter.get(k))
  })
  return out
}
