import { test } from 'node:test'
import assert from 'node:assert/strict'

test('histogram: one bin per whole number when there are few, Sturges bins otherwise', async () => {
  const { histogram } = await import('../../src/core/stats.js')
  const rows = [0, 1, 1, 2, 2, 2].map(v => ({ v }))
  const view = rows.map((_, i) => i)
  const h = histogram(rows, view, 'v', 0, 2)
  assert.deepEqual(h.counts, [1, 2, 3])
  assert.equal(h.integer, true)
  const many = Array.from({ length: 1000 }, (_, i) => ({ v: i / 10 }))
  const h2 = histogram(many, many.map((_, i) => i), 'v', 0, 99.9)
  assert.equal(h2.counts.length, 11)
  assert.equal(h2.counts.reduce((a, b) => a + b, 0), 1000)
  assert.equal(histogram(many, [], 'v', null, null), null)
})
