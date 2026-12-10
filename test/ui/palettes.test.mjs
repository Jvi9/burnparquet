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
