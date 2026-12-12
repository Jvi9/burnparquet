// Parity with GeoStriker: test/fixtures/geostriker-golden.json is GeoStriker's own apply_map / snake /
// match_key on test/fixtures/burn-input.json (scripts/sync-geostriker.mjs writes it).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { burnColumns, snake, matchKey, burnedName } from '../../src/core/burn.js'

const read = f => JSON.parse(readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8'))
const input = read('burn-input.json')
const golden = read('geostriker-golden.json')

test('names and matching keys fold like GeoStriker', () => {
  for (const s of input.names) {
    assert.equal(snake(s), golden.names[s], `snake(${JSON.stringify(s)})`)
    assert.equal(matchKey(s), golden.keys[s], `matchKey(${JSON.stringify(s)})`)
  }
})

test('burnColumns gives GeoStriker apply_map: columns, values, steps, renames', () => {
  const n = Object.values(input.columns)[0].length
  const cols = Object.entries(input.columns).map(([name, values]) => ({ name, values }))
  cols.push({ name: 'geom', values: Array.from({ length: n }, (_, i) => ({ type: 'Point', coordinates: [i, i] })) })
  const { columns, info } = burnColumns(cols, { geometry: 'geom' })
  const plain = columns.filter(c => c.name !== 'geometry')
  assert.deepEqual(plain.map(c => c.name), golden.columns)
  for (const c of plain) assert.deepEqual(c.values, golden.values[c.name], c.name)
  assert.deepEqual(info.steps, golden.steps)
  assert.deepEqual(info.renamed, golden.renamed)
  assert.equal(info.absentRows, golden.absent_rows)
  assert.equal(columns.find(c => c.name === 'geometry').from, 'geom')
})

test('a burned table burned again changes nothing more', () => {
  const cols = Object.entries(input.columns).map(([name, values]) => ({ name, values }))
  const once = burnColumns(cols).columns
  const twice = burnColumns(once.map(c => ({ name: c.name, values: c.values }))).columns
  assert.deepEqual(twice.map(c => c.name), once.map(c => c.name))
  // absent_note names the column as it was then ('especie' now, 'Especie' the first time): GeoStriker
  // also lets the new note win (translate.py: n or o), so only that column may differ.
  for (let i = 0; i < once.length; i++) if (once[i].name !== 'absent_note') assert.deepEqual(twice[i].values, once[i].values, once[i].name)
})

test('burned file name', () => {
  assert.equal(burnedName('folder/Árboles 2024.gpkg'), 'arboles_2024_burned')
  assert.equal(burnedName('soil_sensors_multi.parquet'), 'soil_sensors_multi_burned')
})
