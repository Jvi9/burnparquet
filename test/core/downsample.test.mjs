import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lttb, thinSeries } from '../../src/core/downsample.js'

/** Hourly moisture with one short spike a day, like the soil sensor samples. */
function spiky(days = 60) {
  const xs = [], ys = []
  for (let h = 0; h < days * 24; h++) {
    xs.push(h * 3600_000)
    ys.push(20 + Math.sin(h / 50) + (h % 24 === 7 ? 15 : 0))
  }
  return { xs, ys }
}

test('lttb keeps the ends, the requested count, increasing indices', () => {
  const { xs, ys } = spiky()
  const idx = lttb(xs, ys, 200)
  assert.equal(idx.length, 200)
  assert.equal(idx[0], 0)
  assert.equal(idx.at(-1), xs.length - 1)
  for (let i = 1; i < idx.length; i++) assert.ok(idx[i] > idx[i - 1])
  assert.deepEqual(lttb(xs.slice(0, 5), ys.slice(0, 5), 10), [0, 1, 2, 3, 4])
})

test('lttb keeps the daily spikes that every n-th row drops', () => {
  const { xs, ys } = spiky(60) // 1,440 points, 60 spikes
  const n = 180
  const spikes = idx => idx.filter(i => ys[i] > 30).length
  const stride = Math.ceil(xs.length / n)
  const everyNth = xs.map((_, i) => i).filter(i => i % stride === 0)
  assert.ok(spikes(everyNth) < 10, `stride kept ${spikes(everyNth)} spikes`)
  assert.ok(spikes(lttb(xs, ys, n)) >= 58, `lttb kept ${spikes(lttb(xs, ys, n))} spikes`)
})

test('thinSeries keeps one null between runs so a gap stays a gap', () => {
  const xs = Array.from({ length: 1000 }, (_, i) => i)
  const ys = xs.map(i => (i >= 400 && i < 500 ? null : Math.sin(i / 10)))
  const idx = thinSeries(xs, ys, 100)
  const nulls = idx.filter(i => ys[i] === null)
  assert.equal(nulls.length, 1)
  assert.ok(idx.length <= 102)
  for (let i = 1; i < idx.length; i++) assert.ok(idx[i] > idx[i - 1])
  // small series come back whole, gap included
  assert.deepEqual(thinSeries([0, 1, 2, 3], [1, null, null, 4], 10), [0, 1, 3])
})
