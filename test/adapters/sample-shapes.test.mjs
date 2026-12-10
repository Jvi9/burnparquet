// End to end on the real sample files: reader → app → detected shape.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createApp } from '../../src/core/app.js'
import { parquetReader } from '../../src/adapters/readers/parquet.js'
import { csvReader } from '../../src/adapters/readers/csv.js'
import { jsonReader } from '../../src/adapters/readers/json.js'
import { createProj4Projection } from '../../src/adapters/projection/proj4.js'

async function open(name, pageRows) {
  const buf = await readFile(new URL(`../../samples/${name}`, import.meta.url))
  const app = createApp({ readers: [parquetReader, csvReader, jsonReader], projection: createProj4Projection({ fetchDefinition: async () => null }), pageRows })
  await app.openEntry({ path: name, getFile: async () => new File([buf], name) })
  await new Promise(r => setTimeout(r, 50)) // whole-file item check
  return app.store.get()
}

test('soil sensors: 6 items by sensor_id, named by name, one map point each', async () => {
  const s = await open('soil_sensors_multi.parquet')
  assert.equal(s.shape.kind, 'multi-series')
  assert.equal(s.shape.itemCol, 'sensor_id')
  assert.equal(s.shape.labelCol, 'name')
  assert.equal(s.shape.items.length, 6)
  assert.equal(s.geo.features.length, 6)
  assert.match(s.geo.itemNote, /^6 items by sensor_id/)
})

test('soil sensors, first page holds one sensor: the whole-file check still finds all 6', async () => {
  const s = await open('soil_sensors_multi.parquet', 100)
  assert.equal(s.shape.items.length, 1)
  assert.equal(s.shape.scope, 'file')
  assert.equal(s.shape.fileItems.length, 6)
  assert.equal(s.shape.kind, 'multi-series')
  assert.equal(s.shape.fileItems.reduce((n, it) => n + it.count, 0), s.source.numRows)
})

test('long format with stations: pivoted, then 4 items by station', async () => {
  const s = await open('stations_long_multi.parquet')
  assert.deepEqual(s.long.keys, ['station', 'date'])
  assert.equal(s.shape.kind, 'multi-series')
  assert.equal(s.shape.itemCol, 'station')
  assert.deepEqual(s.shape.items.map(i => i.count), [90, 90, 90, 90])
})

test('CSV gauges: points from lon/lat, 5 items by gauge_id over date', async () => {
  const s = await open('river_gauges_daily.csv')
  assert.equal(s.source.kind, 'csv')
  assert.equal(s.timeCol, 'date')
  assert.equal(s.shape.itemCol, 'gauge_id')
  assert.equal(s.shape.items.length, 5)
  assert.equal(s.geo.features.length, 5)
  assert.equal(s.geo.crs.code, 'OGC:CRS84')
})

test('the older samples keep their shapes', async () => {
  assert.equal((await open('wells_points_wgs84.parquet')).shape.kind, 'single-series') // one reading per well: no items
  assert.equal((await open('telemetry_long.parquet')).shape.kind, 'single-series')
  assert.equal((await open('concessions_polygons_utm19s.parquet')).shape.itemCol, null)
})
