import { test } from 'node:test'
import assert from 'node:assert/strict'
// charts-view imports Chart.js, which only needs a DOM when a chart is drawn; the tick maths is pure.
const { timeTicks } = await import('../../src/features/charts/charts-view.js')

test('time ticks fall on whole days for a week of hourly data', () => {
  const t0 = Date.UTC(2026, 5, 22, 15), t1 = Date.UTC(2026, 5, 29, 14)
  const { values, label } = timeTicks(t0, t1)
  assert.ok(values.length >= 3 && values.length <= 7)
  for (const v of values) assert.equal(v % 86400000 === 0 || v % (2 * 86400000) === 0, true)
  assert.match(label(values[0]), /^2026-06-2[34]$/)
})

test('months for long spans, hours for a day', () => {
  const y = timeTicks(Date.UTC(2024, 0, 15), Date.UTC(2025, 6, 1))
  assert.equal(y.label(y.values[0]).length, 7)
  assert.equal(new Date(y.values[0]).getUTCDate(), 1)
  const d = timeTicks(Date.UTC(2026, 0, 1, 0, 10), Date.UTC(2026, 0, 1, 23))
  assert.match(d.label(d.values[0]), /^\d\d:00$/)
})
