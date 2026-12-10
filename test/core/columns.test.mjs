// Columnar rows: same values as the plain objects, far less memory, and pages append to one table.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { columnar, createTable, tableOf } from '../../src/core/columns.js'

const t0 = Date.UTC(2026, 5, 22)
const plain = Array.from({ length: 2000 }, (_, i) => ({
  sensor_id: `s${i % 6}`,
  t: new Date(t0 + i * 3_600_000),
  v: i % 7 === 0 ? null : i / 10,
  ok: i % 3 === 0,
  geometry: { type: 'Point', coordinates: [i, -i] },
  note: `row ${i}`,
}))

test('every value reads back as it went in, and storage fits the values', () => {
  const rows = columnar(plain)
  assert.equal(rows.length, plain.length)
  for (const i of [0, 1, 7, 1999]) {
    for (const k of Object.keys(plain[i])) assert.deepEqual(rows[i][k], plain[i][k], `${i}.${k}`)
  }
  assert.ok(rows[5].t instanceof Date)
  const kinds = Object.fromEntries(tableOf(rows[0]).stats().map(c => [c.name, c.kind]))
  assert.deepEqual(kinds, { sensor_id: 'dict', t: 'date', v: 'num', ok: 'bool', geometry: 'any', note: 'any' })
  assert.equal(tableOf(rows[0]).stats()[0].distinct, 6)
})

test('rows behave like objects: for…in, in, JSON', () => {
  const [r] = columnar([{ a: 1, b: 'x', c: null }])
  assert.deepEqual(Object.keys({ ...JSON.parse(JSON.stringify(r)) }), ['a', 'b', 'c'])
  const seen = []
  for (const k in r) seen.push(k)
  assert.deepEqual(seen, ['a', 'b', 'c'])
  assert.ok('b' in r)
  assert.equal(r.c, null)
  assert.equal(tableOf({ a: 1 }), null)
})

test('pages append to the same table; new columns and mixed values are handled', () => {
  const first = columnar([{ n: 1, s: 'a' }, { n: 2, s: 'b' }])
  const next = columnar([{ n: 'three', s: 'a', extra: true }], first)
  const all = first.concat(next)
  assert.equal(tableOf(all[2]), tableOf(all[0]))
  assert.deepEqual(all.map(r => r.n), [1, 2, 'three'], 'number column became a plain array')
  assert.deepEqual(all.map(r => r.extra), [null, null, true], 'a later column is null on earlier rows')
  assert.equal(first[0].n, 1, 'earlier rows stay valid')
})

test('a table grows past its capacity without losing values', () => {
  const table = createTable()
  for (let p = 0; p < 5; p++) table.append(Array.from({ length: 900 }, (_, i) => ({ x: p * 900 + i, d: new Date(i) })))
  assert.equal(table.length, 4500)
  assert.equal(table.rows[4499].x, 4499)
  assert.equal(table.rows[1000].x, 1000)
  assert.equal(table.rows[901].d.getTime(), 1)
})

test('lazy values are computed on read', () => {
  const rows = columnar([{ g: { a: 1 } }, { g: { a: 2 } }])
  let calls = 0
  tableOf(rows[0]).setLazy('g', 1, () => { calls++; return { a: 'computed' } })
  assert.deepEqual(rows[1].g, { a: 'computed' })
  assert.deepEqual(rows[0].g, { a: 1 })
  assert.equal(calls, 1)
})
