import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileFilter, FilterError } from '../../src/core/filter.js'

const rows = [
  { name: 'Pulse-0001', temperature: 22.5, battery: 3.7, at: new Date('2026-06-24T10:00Z'), ok: true, note: null, 'soil moisture': 0.3 },
  { name: 'Pulse-0004', temperature: 27.1, battery: 3.5, at: new Date('2026-06-26T00:00Z'), ok: false, note: 'battery swap', 'soil moisture': 0.2 },
  { name: 'pulse-0009', temperature: null, battery: 3.6, at: new Date('2026-06-27T12:30Z'), ok: true, note: 'Moved', 'soil moisture': null },
]
const cols = Object.keys(rows[0])
const pick = text => { const f = compileFilter(text, cols); return rows.filter(f).map(r => r.name) }

test('comparisons, and / or / not, parentheses', () => {
  assert.deepEqual(pick('temperature > 25'), ['Pulse-0004'])
  assert.deepEqual(pick('temperature > 25 and name = "Pulse-0004"'), ['Pulse-0004'])
  assert.deepEqual(pick('temperature >= 22.5 or battery < 3.6'), ['Pulse-0001', 'Pulse-0004'])
  assert.deepEqual(pick('not (battery < 3.6 or temperature is null)'), ['Pulse-0001'])
  assert.deepEqual(pick('name = Pulse-0001'), ['Pulse-0001'], 'a bare word is text')
  assert.deepEqual(pick('TEMPERATURE < 25'), ['Pulse-0001'], 'column names match any case')
})

test('nulls: only != and is null match a missing value', () => {
  assert.deepEqual(pick('temperature != 22.5'), ['Pulse-0004', 'pulse-0009'])
  assert.deepEqual(pick('note is null'), ['Pulse-0001'])
  assert.deepEqual(pick('note is not null'), ['Pulse-0004', 'pulse-0009'])
  assert.deepEqual(pick('note = null'), ['Pulse-0001'])
})

test('dates, contains, in, booleans, quoted column names', () => {
  assert.deepEqual(pick('at >= 2026-06-25'), ['Pulse-0004', 'pulse-0009'])
  assert.deepEqual(pick('at < 2026-06-26T00:00'), ['Pulse-0001'])
  assert.deepEqual(pick('at = "2026-06-26T00:00:00Z"'), ['Pulse-0004'])
  assert.deepEqual(pick('name ~ PULSE-000'), ['Pulse-0001', 'Pulse-0004', 'pulse-0009'])
  assert.deepEqual(pick('note !~ battery'), ['Pulse-0001', 'pulse-0009'])
  assert.deepEqual(pick('name in ("Pulse-0001", pulse-0009)'), ['Pulse-0001', 'pulse-0009'])
  assert.deepEqual(pick('name not in ("Pulse-0001")'), ['Pulse-0004', 'pulse-0009'])
  assert.deepEqual(pick('ok = false'), ['Pulse-0004'])
  assert.deepEqual(pick('`soil moisture` > 0.25'), ['Pulse-0001'])
  assert.deepEqual(pick('"soil moisture" > 0.25'), ['Pulse-0001'])
})

test('mistakes are explained with a position', () => {
  const err = text => { try { compileFilter(text, cols); return null } catch (e) { assert.ok(e instanceof FilterError); return e } }
  assert.match(err('temp > 3').message, /No column named "temp"/)
  assert.match(err('temperature 25').message, /Expected an operator/)
  assert.match(err('temperature > 25 battery < 3').message, /join conditions with and \/ or/)
  assert.match(err('name = "open').message, /Missing closing "/)
  assert.equal(err('(temperature > 1').message, 'Expected )')
  assert.equal(err('temperature > 25 and xyz = 1').at, 21)
})
