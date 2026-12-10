import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dataChecks, timeQuality, timeChecks, flagOutliers, anomalies, assess, describeStep } from '../../src/core/quality.js'
import { detectShape } from '../../src/core/shape.js'
import { readFileSync } from 'node:fs'

const H = 3_600_000
const cols = names => names.map(name => ({ name, isGeo: name === 'geometry' }))

test('data checks: empty, constant, same-list, duplicate columns', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    name: `Pulse-${i % 4}`, sensor_name: `Pulse-${i % 4}`, resistance: 1000, soil_moisture: null,
    variables: ['a', 'b'], v: i,
  }))
  const checks = dataChecks({ rows, columns: cols(Object.keys(rows[0])) })
  const ids = checks.map(c => c.id)
  assert.ok(ids.includes('empty'))
  assert.ok(ids.includes('constant:resistance'))
  assert.match(checks.find(c => c.id === 'constant:variables').title, /same list on every row/)
  assert.ok(ids.includes('duplicate:name,sensor_name'))
  assert.ok(!ids.some(id => id.startsWith('duplicate:') && id.includes('v')))
  // 3 and "3" are different values
  const mixed = [{ a: 1, b: '1' }, { a: 2, b: '2' }]
  assert.ok(!dataChecks({ rows: mixed, columns: cols(['a', 'b']) }).some(c => c.id.startsWith('duplicate')))
})

test('data checks: lon/lat columns that the geometry contradicts are swapped', () => {
  // the pasted soil export: longitude holds 41.44, latitude −8.29, the geometry says the reverse
  const rows = Array.from({ length: 10 }, (_, i) => ({ longitude: 41.44 + i / 1000, latitude: -8.29 - i / 1000 }))
  const geo = { allFeatures: rows.map((r, rid) => ({ properties: { rid }, geometry: { type: 'Point', coordinates: [r.latitude, r.longitude] } })) }
  const checks = dataChecks({ rows, columns: cols(['longitude', 'latitude']), geo })
  assert.ok(checks.some(c => c.id === 'swapped:longitude,latitude' && c.level === 'warn'))
  // straight columns: no warning
  geo.allFeatures.forEach((f, i) => { f.geometry.coordinates = [rows[i].longitude, rows[i].latitude] })
  assert.ok(!dataChecks({ rows, columns: cols(['longitude', 'latitude']), geo }).some(c => c.id.startsWith('swapped')))
  // no geometry: a "latitude" past ±90 while "longitude" fits ±90
  const plain = [{ lon: -33.4, lat: -70.6 }, { lon: -33.5, lat: -120.7 }, { lon: -33.6, lat: -150 }]
  assert.ok(dataChecks({ rows: plain, columns: cols(['lon', 'lat']) }).some(c => c.id === 'swapped:lon,lat'))
})

function sensors() {
  const rows = []
  const t0 = Date.UTC(2026, 5, 22)
  for (const id of ['A', 'B', 'C']) {
    for (let h = 0; h < 72; h++) {
      if (id === 'B' && h >= 20 && h < 30) continue // a 10-hour gap
      if (id === 'C' && h >= 40) break // stopped early
      rows.push({ id, t: new Date(t0 + h * H), v: 20 + Math.sin(h / 6) + (id === 'A' && h === 50 ? 40 : 0) })
    }
  }
  return rows
}

test('time quality: usual step, gaps, items that stopped early', () => {
  const rows = sensors()
  const shape = detectShape(rows, [{ name: 'id', type: 'UTF8' }, { name: 't', type: 'TIMESTAMP' }, { name: 'v', type: 'DOUBLE' }], { timeCol: 't' })
  assert.equal(shape.itemCol, 'id')
  const tq = timeQuality(rows, shape)
  assert.equal(tq.step, H)
  assert.equal(describeStep(tq.step), 'hourly')
  assert.equal(tq.items.get('B').gaps.length, 1)
  assert.equal(tq.items.get('B').gaps[0].to - tq.items.get('B').gaps[0].from, 11 * H)
  assert.equal(tq.items.get('C').behind, 32 * H)
  assert.equal(tq.items.get('A').behind, 0)
  const titles = timeChecks(tq, shape).map(c => c.title).join('\n')
  assert.match(titles, /C stopped reporting at 2026-06-23 15:00, 32 hours before the others/)
  assert.match(titles, /1 gap longer than 3 steps in 1 item \(readings hourly; longest 11 hours\)/)
})

test('anomalies: a spike is flagged, smooth series and steps are not', () => {
  const smooth = Array.from({ length: 200 }, (_, i) => 10 + Math.sin(i / 10))
  assert.deepEqual(flagOutliers(smooth), [])
  const spiky = smooth.slice()
  spiky[120] = 30
  assert.deepEqual(flagOutliers(spiky), [120])
  const withNulls = spiky.map((v, i) => (i % 7 === 0 ? null : v))
  assert.deepEqual(flagOutliers(withNulls), [120])
  const rows = sensors()
  const shape = detectShape(rows, [{ name: 'id', type: 'UTF8' }, { name: 't', type: 'TIMESTAMP' }, { name: 'v', type: 'DOUBLE' }], { timeCol: 't' })
  const a = anomalies(rows, shape, ['v'])
  assert.equal(a.count, 1)
  assert.equal(rows[[...a.flagged][0]].id, 'A')
  assert.equal(a.byItem.get('A'), 1)
})

test('assess on the soil sensor sample stays calm', async () => {
  const { openParquet } = await import('../../src/adapters/readers/parquet.js')
  const buf = readFileSync(new URL('../../samples/soil_sensors_multi.parquet', import.meta.url))
  const src = await openParquet(new Blob([buf]))
  const rows = await src.readRows(0, src.numRows)
  const shape = detectShape(rows, src.columns, { timeCol: 'timestamp' })
  const q = assess({ rows, columns: src.columns, geo: null, shape, numericColumns: ['battery', 'moisture_content', 'temperature'] })
  assert.ok(q.checks.some(c => c.id.startsWith('stale:')), 'Pulse-0005 stops early in the sample')
  assert.ok(q.anomalies.count < rows.length * 0.05, `${q.anomalies.count} flags`)
})
