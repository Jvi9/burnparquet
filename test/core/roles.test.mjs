// Coordinates and row ids are numbers but not measures, and never items.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isCoordinateName, columnRoles } from '../../src/core/dataset.js'
import { detectShape } from '../../src/core/shape.js'
import { csvSource } from '../../src/adapters/readers/csv.js'

test('coordinate names in the usual spellings', () => {
  for (const n of ['lat', 'lon', 'lng', 'long', 'latitude', 'Longitude', 'LATITUD', 'longitud', 'gps_lat', 'sensor_lon', 'lat_dd',
    'latitude_wgs84', 'decimalLatitude', 'decimalLongitude', 'x', 'Y', 'utm_x', 'UTM_Y', 'coord_x', 'x_coord', 'easting', 'northing', 'este', 'norte']) {
    assert.equal(isCoordinateName(n), true, n)
  }
  for (const n of ['long_term_mean', 'height', 'xylem_flow', 'max_temp', 'latency_ms', 'relative', 'longevity', 'index_x_value', 'year']) {
    assert.equal(isCoordinateName(n), false, n)
  }
})

test('the tree inventory CSV: lat, lon and ID are not measures, nothing is grouped', async () => {
  // Same layout as temporal_all_las_rozas.csv: lat,lon,ID,…,species
  const lines = ['lat,lon,ID,is_monumental,height,cd,species']
  for (let i = 0; i < 300; i++) lines.push(`${40.5 + i * 1e-4},${-3.9 + i * 1e-4},${172 + i},${i % 3 ? '' : 'True'},${5 + (i % 7)},${2 + (i % 4)},${['Pinus pinea', 'Cedrus', 'Quercus ilex'][i % 3]}`)
  const src = csvSource(lines.join('\n'), 'trees.csv')
  const rows = await src.readRows(0, 300)
  const roles = columnRoles(rows, src.columns)
  assert.deepEqual(roles.coordinates, ['lat', 'lon'])
  assert.deepEqual(roles.rowIds, ['ID'])
  assert.deepEqual(roles.measures, ['height', 'cd'])
  const shape = detectShape(rows, src.columns, {})
  assert.equal(shape.kind, 'records')
  assert.ok(!shape.candidates.some(c => ['lat', 'lon', 'ID'].includes(c.col)))
})

test('rounded coordinates that repeat are still never items', () => {
  // Integer-valued lat/lon repeat across rows, which would otherwise look like a grouping column.
  const t0 = Date.UTC(2026, 0, 1)
  const rows = []
  for (let h = 0; h < 50; h++) for (let k = 0; k < 4; k++) rows.push({ t: new Date(t0 + h * 3600e3), lat: 40 + k, lon: -3 - k, v: h + k })
  const cols = [{ name: 't', type: 'TIMESTAMP' }, { name: 'lat', type: 'INT64' }, { name: 'lon', type: 'INT64' }, { name: 'v', type: 'DOUBLE' }]
  const shape = detectShape(rows, cols, { timeCol: 't' })
  assert.notEqual(shape.itemCol, 'lat')
  assert.notEqual(shape.itemCol, 'lon')
})

test('an id that repeats (one per sensor) is not a row id: it stays a possible item', () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ station_id: i % 4, v: i }))
  const roles = columnRoles(rows, [{ name: 'station_id' }, { name: 'v' }])
  assert.deepEqual(roles.rowIds, [])
})

// Tree inventories (temporal_panevezys.csv, all_guimaraes.csv): no time column, and common_name
// repeats with an id-like word in its name. That is a category, not an item.
test('repeated names without a time column are a category: nothing is grouped, every tree stays on the map', async () => {
  const { createApp } = await import('../../src/core/app.js')
  const lines = ['lat,lon,ID,is_monumental,height,cd,age_years,age_bin,species,common_name,district,neighboorhood']
  const sp = [['Betula', 'Beržas'], ['Picea', 'Eglė'], ['Sorbus', 'Šermukšnis'], ['Quercus', 'Ąžuolas']]
  for (let i = 0; i < 400; i++) lines.push(`${55.73 + i * 1e-4},${24.36 + i * 1e-4},,,${5 + (i % 9)},,,,${sp[i % 4][0]},${sp[i % 4][1]},,`)
  const text = lines.join('\n')
  const app = createApp({ readers: [{ id: 'csv', accepts: () => true, open: async () => csvSource(text, 'trees.csv') }], projection: { make: async () => ({ identity: true, forward: p => p }) } })
  await app.openEntry({ path: 'trees.csv', getFile: async () => ({ name: 'trees.csv' }) })
  let s = app.store.get()
  assert.equal(s.shape.kind, 'records')
  assert.equal(s.shape.itemCol, null)
  assert.equal(s.geo.features.length, 400)
  assert.deepEqual(s.numericColumns, ['height'])
  // Grouping by hand keeps every tree, coloured by group.
  await app.setItemCol('common_name')
  s = app.store.get()
  assert.equal(s.shape.kind, 'items')
  assert.equal(s.geo.features.length, 400)
  assert.match(s.geo.itemNote, /^4 groups by common_name · every row shown/)
})
