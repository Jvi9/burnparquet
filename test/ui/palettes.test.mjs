import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PALETTES, getPalette, sequentialFor } from '../../src/ui/palettes.js'

const hex = /^#[0-9a-f]{6}$/i

test('getPalette returns n valid, distinct colours, extending short palettes', () => {
  for (const name of Object.keys(PALETTES)) {
    for (const n of [1, 3, 12]) {
      const p = getPalette(name, n)
      assert.equal(p.length, n, `${name} × ${n}`)
      p.forEach(c => assert.match(c, hex))
    }
  }
  const twelve = getPalette('matte_1', 12)
  assert.equal(new Set(twelve.map(c => c.toLowerCase())).size, 12)
})

test('sequentialFor picks water blues for water-like columns', () => {
  assert.notEqual(sequentialFor('water_level'), sequentialFor('temperature'))
})

test('value ramps change hue along the ramp and grow with the number of values', async () => {
  const { rampColors } = await import('../../src/ui/palettes.js')
  assert.equal(rampColors('temperature', 2).length, 3)
  assert.equal(rampColors('temperature', 5).length, 5)
  assert.equal(rampColors('temperature', 500).length, 9)
  const ends = rampColors('temperature', 9)
  assert.notEqual(ends[0], ends[8])
  assert.notEqual(rampColors('water_level', 9)[0], ends[0])
})
