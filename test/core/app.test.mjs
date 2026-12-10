// Use cases run against fake ports: no browser, no files on disk.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../../src/core/app.js'

const identity = { make: async () => ({ identity: true, forward: p => p }) }
const entry = (name) => ({ path: name, getFile: async () => ({ name }) })

function tableReader(rows, columns) {
  return {
    id: 'fake', accepts: n => n.endsWith('.fake'),
    open: async () => ({
      kind: 'fake', numRows: rows.length, columns, meta: {},
      readRows: async (a, b) => rows.slice(a, b),
    }),
  }
}

const cols = [{ name: 'id', type: 'INT32' }, { name: 'v', type: 'DOUBLE' }]
const rows = Array.from({ length: 25 }, (_, i) => ({ id: i, v: 25 - i }))

test('openEntry reads the first page, then loadMore adds the next', async () => {
  const app = createApp({ readers: [tableReader(rows, cols)], projection: identity, pageRows: 10 })
  const seen = []
  app.store.subscribe((s, changes) => seen.push(...changes))
  await app.openEntry(entry('a.fake'))
  let s = app.store.get()
  assert.equal(s.status, 'ready')
  assert.equal(s.rows.length, 10)
  assert.deepEqual(s.view, [...Array(10).keys()])
  assert.ok(seen.includes('dataset'))
  await app.loadMore()
  assert.equal(app.store.get().rows.length, 20)
})

test('sortBy reorders the view without touching rows; select records the origin', async () => {
  const app = createApp({ readers: [tableReader(rows, cols)], projection: identity, pageRows: 5 })
  await app.openEntry(entry('a.fake'))
  app.sortBy('v')
  assert.deepEqual(app.store.get().view, [4, 3, 2, 1, 0])
  app.select(2, 'table')
  assert.deepEqual(app.store.get().selection, { rid: 2, from: 'table' })
})

test('unsupported files and document sources set the right status', async () => {
  const doc = { id: 'doc', accepts: n => n.endsWith('.txt'), open: async () => ({ kind: 'document', documentKind: 'text', data: 'hi' }) }
  const app = createApp({ readers: [doc], projection: identity })
  await app.openEntry(entry('x.bin'))
  assert.equal(app.store.get().status, 'error')
  await app.openEntry(entry('x.txt'))
  assert.equal(app.store.get().status, 'document')
  assert.deepEqual(app.store.get().document, { kind: 'text', data: 'hi' })
})

test('geometry rows become features and the bbox filter subsets the view', async () => {
  const pts = [[0, 0], [10, 10], [20, 20]].map(([x, y], i) => ({ id: i, g: { type: 'Point', coordinates: [x, y] } }))
  const gcols = [{ name: 'id', type: 'INT32' }, { name: 'g', type: 'GEOMETRY', isGeo: true }]
  const app = createApp({ readers: [tableReader(pts, gcols)], projection: identity })
  await app.openEntry(entry('p.fake'))
  assert.equal(app.store.get().geo.features.length, 3)
  app.setBbox([5, 5, 25, 25], true)
  assert.deepEqual(app.store.get().view, [1, 2])
  app.setBbox(null)
  assert.deepEqual(app.store.get().view, [0, 1, 2])
})

test('filters: typed text, items, flagged rows; all narrow the same view', async () => {
  const rows = []
  for (const id of ['A', 'B']) for (let h = 0; h < 40; h++) rows.push({ id, t: new Date(Date.UTC(2026, 0, 1, h)), v: (id === 'A' && h === 20 ? 99 : 10 + Math.sin(h / 5)) })
  const cols = [{ name: 'id', type: 'UTF8' }, { name: 't', type: 'TIMESTAMP' }, { name: 'v', type: 'DOUBLE' }]
  const app = createApp({ readers: [tableReader(rows, cols)], projection: identity })
  await app.openEntry(entry('s.fake'))
  assert.equal(app.store.get().shape.itemCol, 'id')
  assert.equal(app.setFilter('v > 50'), null)
  assert.deepEqual(app.store.get().view, [20])
  assert.match(app.setFilter('w > 50').message, /No column named "w"/)
  assert.deepEqual(app.store.get().view, [20], 'a bad filter keeps the last good one')
  app.setFilter('')
  app.setItemFilter(['B'])
  assert.equal(app.store.get().view.length, 40)
  assert.ok(app.store.get().view.every(rid => rows[rid].id === 'B'))
  app.setItemFilter(null)
  app.setFlagFilter(true)
  assert.deepEqual(app.store.get().view, [20])
  assert.equal(app.store.get().quality.anomalies.count, 1)
  app.setFlagFilter(false)
  assert.equal(app.store.get().view.length, 80)
})
