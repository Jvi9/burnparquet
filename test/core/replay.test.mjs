import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReplay } from '../../src/core/replay.js'

const H = 3_600_000
const rows = [], features = []
for (let h = 0; h < 5; h++) {
  for (const [k, id] of ['a', 'b'].entries()) {
    const rid = rows.length
    rows.push({ id, t: new Date(h * H), v: h })
    // 'a' moves east one step per hour; 'b' stays put; 'b' has no reading at hour 0
    if (id === 'b' && h === 0) continue
    features.push({ type: 'Feature', id: rid, properties: { rid }, geometry: { type: 'Point', coordinates: id === 'a' ? [h, 0] : [9, 9] } })
  }
}
const shape = { timeCol: 't', itemCol: 'id', items: [{ key: 'a' }, { key: 'b' }] }
const geo = { allFeatures: features }
const all = rows.map((_, i) => i)

test('each item at its last reading at or before t; items not yet started are hidden', () => {
  const r = buildReplay(rows, all, shape, geo)
  assert.equal(r.times.length, 5)
  assert.equal(r.moving, true)
  assert.deepEqual(r.at(0).map(f => f.geometry.coordinates), [[0, 0]])
  const mid = r.at(2.5 * H)
  assert.deepEqual(mid.map(f => rows[f.id].id), ['a', 'b'])
  assert.deepEqual(mid[0].geometry.coordinates, [2, 0])
  assert.deepEqual(r.trail(2 * H).map(t => t.geometry.coordinates), [[[0, 0], [1, 0], [2, 0]]], 'only moving items get a trail')
})

test('the replay follows the view and needs items over time', () => {
  const onlyEarly = all.filter(rid => rows[rid].t.getTime() <= H)
  const r = buildReplay(rows, onlyEarly, shape, geo)
  assert.equal(r.times.length, 2)
  assert.deepEqual(r.at(10 * H)[0].geometry.coordinates, [1, 0])
  assert.equal(buildReplay(rows, all, { ...shape, timeCol: null }, geo), null)
  assert.equal(buildReplay(rows, all, { ...shape, items: [{ key: 'a' }] }, geo), null)
})
