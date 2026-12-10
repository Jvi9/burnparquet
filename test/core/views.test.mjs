import { test } from 'node:test'
import assert from 'node:assert/strict'
import { escapeHtml, formatNumber } from '../../src/core/format.js'
import { columnStats } from '../../src/core/stats.js'
import { formatCell } from '../../src/features/table/table-view.js'
import { highlightJson } from '../../src/features/record/json-highlight.js'

test('table cells escape HTML from the data', () => {
  assert.equal(formatCell('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;')
  assert.match(formatCell(null), /class="null"/)
  assert.equal(formatCell(new Date('2025-01-01T00:00:00Z')), '2025-01-01')
  assert.match(formatCell({ type: 'Point', coordinates: [1, 2] }, true), /Point \(1, 2\)/)
  assert.equal(escapeHtml(`"'&`), '&quot;&#39;&amp;')
})

test('column stats handle large columns without Math.min(...array)', () => {
  const rows = Array.from({ length: 300_000 }, (_, i) => ({ v: i % 1000, s: i % 2 ? 'a' : 'b' }))
  const view = rows.map((_, i) => i)
  const s = columnStats(rows, view, { name: 'v' })
  assert.equal(s.min, 0)
  assert.equal(s.max, 999)
  assert.equal(s.mean, 499.5)
  const t = columnStats(rows, view, { name: 's' })
  assert.equal(t.distinct, 2)
})

test('mean ignores non-numeric values in a mixed column', () => {
  const rows = [{ v: 2 }, { v: 'x' }, { v: 4 }, { v: null }]
  const s = columnStats(rows, [0, 1, 2, 3], { name: 'v' })
  assert.equal(s.mean, 3)
  assert.equal(s.nulls, 1)
})

test('JSON viewer highlights and escapes, keeping coordinate pairs on one line', () => {
  const html = highlightJson({ name: '<b>x</b>', geometry: { type: 'Point', coordinates: [1.5, -2] } })
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/)
  assert.match(html, /\[<span class="json-number">1\.5<\/span>, <span class="json-number">-2<\/span>\]/)
})

test('formatNumber', () => {
  assert.equal(formatNumber(1234567), '1,234,567')
  assert.equal(formatNumber(null), '—')
  assert.equal(formatNumber(0.00001), '1.00e-5')
})
