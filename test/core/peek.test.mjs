import { test } from 'node:test'
import assert from 'node:assert/strict'
import { peekRows } from '../../src/core/view.js'

test('peekRows takes the first rows of the view, without geometry, as short text', () => {
  const rows = [
    { id: 1, v: 1.23456789, t: new Date('2025-01-01T00:00:00Z'), geometry: { type: 'Point', coordinates: [0, 0] } },
    { id: 2, v: null, t: null, geometry: null },
    { id: 3, v: 'x'.repeat(100), t: null, geometry: null },
  ]
  const columns = [{ name: 'id' }, { name: 'v' }, { name: 't' }, { name: 'geometry', isGeo: true }]
  const p = peekRows({ rows, columns, view: [2, 0, 1] }, 2)
  assert.deepEqual(p.columns, ['id', 'v', 't'])
  assert.equal(p.total, 3)
  assert.deepEqual(p.rows.map(r => r.rid), [2, 0])
  assert.equal(p.rows[0].cells[1].length, 61)
  assert.deepEqual(p.rows[1].cells, ['1', '1.23457', '2025-01-01'])
  assert.deepEqual(peekRows({ rows, columns, view: [1] }).rows[0].cells, ['2', null, null])
})
