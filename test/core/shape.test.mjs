import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectShape, scoreCandidates } from '../../src/core/shape.js'
import { createApp } from '../../src/core/app.js'

const col = (name, type = 'STRING', extra = {}) => ({ name, type, physical: type, nullable: true, isGeo: false, codecs: [], ...extra })
const t0 = Date.UTC(2026, 5, 22, 15)

// Like the user's soil sensor export: sensor_id + name + sensor_name split rows the same way.
function sensors(nSensors = 4, hours = 24) {
  const rows = []
  for (let h = 0; h < hours; h++) {
    for (let s = 0; s < nSensors; s++) {
      rows.push({
        timestamp: new Date(t0 + h * 3600e3), sensor_id: `id${s}abc`, name: `Pulse-000${s}`, sensor_name: `Pulse-000${s}`,
        battery: 3.6 - h * 0.001, temperature: 27 + s + h / 10, resistance: 1000,
        geometry: { type: 'Point', coordinates: [-8.29 + s / 100, 41.44] },
      })
    }
  }
  return rows
}
const sensorCols = [col('timestamp', 'TIMESTAMP'), col('sensor_id'), col('name'), col('sensor_name'), col('battery', 'DOUBLE'), col('temperature', 'DOUBLE'), col('resistance', 'DOUBLE'), col('geometry', 'GEOMETRY', { isGeo: true })]

test('sensor_id is found as the item column, with name as its label', () => {
  const shape = detectShape(sensors(), sensorCols, { timeCol: 'timestamp' })
  assert.equal(shape.kind, 'multi-series')
  assert.equal(shape.itemCol, 'sensor_id')
  assert.equal(shape.labelCol, 'name')
  assert.equal(shape.items.length, 4)
  assert.deepEqual(shape.items.map(i => i.count), [24, 24, 24, 24])
  assert.equal(shape.items[0].label, 'Pulse-0000')
  assert.equal(shape.items[0].last.getTime(), t0 + 23 * 3600e3)
})

test('one sensor over time is a single series', () => {
  const shape = detectShape(sensors(1), sensorCols, { timeCol: 'timestamp' })
  assert.equal(shape.kind, 'single-series')
  assert.equal(shape.items.length, 1)
})

test('plain records: unique ids and low-cardinality categories are not items', () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ well_id: `W-${i}`, basin: ['a', 'b', 'c', 'd'][i % 4], depth: i }))
  const shape = detectShape(rows, [col('well_id'), col('basin'), col('depth', 'DOUBLE')], {})
  assert.equal(shape.kind, 'records')
  assert.equal(shape.itemCol, null)
})

test('points repeated over time are items even without an id column', () => {
  const rows = sensors(3, 10).map(({ timestamp, temperature, geometry }) => ({ timestamp, temperature, geometry }))
  const shape = detectShape(rows, [col('timestamp', 'TIMESTAMP'), col('temperature', 'DOUBLE'), col('geometry', 'GEOMETRY', { isGeo: true })], { timeCol: 'timestamp' })
  assert.equal(shape.kind, 'multi-series')
  assert.equal(shape.itemCol, 'geometry')
  assert.equal(shape.items.length, 3)
})

test('integer measurements are not mistaken for items', () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ t: new Date(t0 + i * 6e4), count: i % 7, station: 'only' }))
  const best = scoreCandidates(rows, [col('t', 'TIMESTAMP'), col('count', 'INT32'), col('station')], 't')[0]
  assert.notEqual(best?.col, 'count')
})

test('a forced choice wins, and "" means no items', () => {
  assert.equal(detectShape(sensors(), sensorCols, { timeCol: 'timestamp', force: 'name' }).itemCol, 'name')
  assert.equal(detectShape(sensors(), sensorCols, { timeCol: 'timestamp', force: '' }).kind, 'single-series')
})

test('the whole-file check finds items the first page does not show', async () => {
  // Sorted by sensor: the first page (24 rows) holds only one sensor.
  const rows = sensors(5, 24).sort((a, b) => a.sensor_id.localeCompare(b.sensor_id) || a.timestamp - b.timestamp)
  const reader = {
    id: 'fake', accepts: () => true,
    open: async () => ({
      kind: 'fake', numRows: rows.length, columns: sensorCols, meta: {},
      readRows: async (a, b) => rows.slice(a, b),
      readColumns: async names => rows.map(r => Object.fromEntries(names.map(n => [n, r[n]]))),
    }),
  }
  const app = createApp({ readers: [reader], projection: { make: async () => ({ identity: true, forward: p => p }) }, pageRows: 24 })
  await app.openEntry({ path: 'x', getFile: async () => ({ name: 'x.fake' }) })
  assert.equal(app.store.get().shape.items.length, 1)
  await new Promise(r => setTimeout(r, 20))
  const shape = app.store.get().shape
  assert.equal(shape.kind, 'multi-series')
  assert.equal(shape.scope, 'file')
  assert.equal(shape.fileItems.length, 5)
  assert.equal(shape.fileItems[0].count, 24)
})

test('map shows one feature per item, at its latest row', async () => {
  const rows = sensors(3, 5)
  const reader = { id: 'f', accepts: () => true, open: async () => ({ kind: 'f', numRows: rows.length, columns: sensorCols, meta: {}, readRows: async (a, b) => rows.slice(a, b) }) }
  const app = createApp({ readers: [reader], projection: { make: async () => ({ identity: true, forward: p => p }) } })
  await app.openEntry({ path: 'x', getFile: async () => ({ name: 'x.f' }) })
  const { geo } = app.store.get()
  assert.equal(geo.features.length, 3)
  assert.deepEqual(geo.features.map(f => f.properties.rid).sort((a, b) => a - b), [12, 13, 14])
  assert.match(geo.itemNote, /3 items by sensor_id · each shown at its latest position/)
  await app.setItemCol('')
  assert.equal(app.store.get().geo.features.length, 15)
})
