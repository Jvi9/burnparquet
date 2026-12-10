import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openParquet } from '../../src/adapters/readers/parquet.js'
import { parseJsonData, jsonReader } from '../../src/adapters/readers/json.js'
import { cleanValue, inferColumns } from '../../src/core/dataset.js'
import { detectLongFormat, pivotLongToWide } from '../../src/core/pivot.js'

const sample = name => new Blob([readFileSync(new URL(`../../samples/${name}`, import.meta.url))])

test('GeoParquet points: geometry decoded to GeoJSON, CRS defaults to lon/lat', async () => {
  const src = await openParquet(sample('wells_points_wgs84.parquet'))
  assert.equal(src.numRows, 1500)
  assert.equal(src.meta.geoMeta.primary_column, 'geometry')
  const geom = src.columns.find(c => c.name === 'geometry')
  assert.equal(geom.isGeo, true)
  const rows = await src.readRows(0, 3)
  assert.equal(rows.length, 3)
  assert.equal(rows[0].geometry.type, 'Point')
  assert.ok(rows[0].measured_at instanceof Date)
})

test('GeoParquet polygons with gzip compression and a projected CRS', async () => {
  const src = await openParquet(sample('concessions_polygons_utm19s.parquet'))
  assert.deepEqual(src.columns.find(c => c.name === 'area_ha').codecs, ['GZIP'])
  assert.equal(src.meta.geoMeta.columns.geometry.crs.id.code, 32719)
  const [row] = await src.readRows(0, 1)
  assert.equal(row.geometry.type, 'Polygon')
  assert.ok(row.geometry.coordinates[0][0][1] > 7_000_000, 'coordinates stay in metres')
})

test('native Parquet GEOMETRY type without geo metadata; INT64 becomes Number', async () => {
  const src = await openParquet(sample('pipelines_lines_native.parquet'))
  assert.equal(src.meta.geoMeta, null)
  assert.equal(src.columns.find(c => c.name === 'geom').geoKind, 'GEOMETRY')
  const [row] = await src.readRows(0, 1)
  assert.equal(row.geom.type, 'LineString')
  assert.equal(typeof row.diameter_mm, 'number')
})

test('rows are read in pages', async () => {
  const src = await openParquet(sample('wells_points_wgs84.parquet'))
  const page = await src.readRows(1000, 1010)
  assert.equal(page.length, 10)
  assert.equal(page[0].well_id, 'W-1001')
})

test('cleanValue keeps unsafe BigInt as text and labels bytes', () => {
  assert.equal(cleanValue(12n), 12)
  assert.equal(cleanValue(2n ** 60n), '1152921504606846976')
  assert.equal(cleanValue(new Uint8Array(5)), '<binary 5 bytes>')
  assert.deepEqual(cleanValue({ a: [1n] }), { a: [1] })
})

test('long format is pivoted on every key column and sorted by time', () => {
  assert.equal(detectLongFormat(['timestamp', 'value']), null)
  const keys = detectLongFormat(['station', 'timestamp', 'variable', 'value'])
  assert.deepEqual(keys, ['station', 'timestamp'])
  const t1 = new Date('2025-01-02'), t0 = new Date('2025-01-01')
  const { rows, variables, timeCol } = pivotLongToWide([
    { station: 'A', timestamp: t1, variable: 'temp', value: 2 },
    { station: 'A', timestamp: t0, variable: 'temp', value: 1 },
    { station: 'B', timestamp: t0, variable: 'temp', value: 5 },
    { station: 'A', timestamp: t0, variable: 'level', value: 9 },
  ], keys)
  assert.equal(timeCol, 'timestamp')
  assert.deepEqual(variables.sort(), ['level', 'temp'])
  assert.equal(rows.length, 3, 'station B is not merged into station A')
  assert.equal(rows[0].timestamp.getTime(), t0.getTime())
  assert.ok(rows.every(r => 'level' in r && 'temp' in r), 'missing variables are filled with null')
})

test('long sample file pivots to 720 hourly rows', async () => {
  const src = await openParquet(sample('telemetry_long.parquet'))
  const raw = await src.readRows(0, src.numRows)
  const { rows, variables } = pivotLongToWide(raw, detectLongFormat(Object.keys(raw[0])))
  assert.equal(rows.length, 720)
  assert.equal(variables.length, 3)
  assert.equal(rows[0].turbidity_ntu, null, 'turbidity starts later')
})

test('JSON: GeoJSON, arrays of objects and anything else', () => {
  const fc = parseJsonData(JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { a: 1 }, geometry: { type: 'Point', coordinates: [1, 2] } }] }))
  assert.equal(fc.kind, 'geojson')
  assert.deepEqual(fc.rows[0], { a: 1, geometry: { type: 'Point', coordinates: [1, 2] } })
  assert.equal(inferColumns(fc.rows).find(c => c.name === 'geometry').isGeo, true)
  assert.equal(parseJsonData('[{"a":1},{"b":2}]').kind, 'json-rows')
  assert.equal(parseJsonData('{"a":1}').rows, null)
})

test('JSON reader: tables become sources, other JSON and text become documents', async () => {
  const file = (text, name) => new File([text], name)
  const table = await jsonReader.open(file('[{"a":1},{"a":2}]', 'x.json'))
  assert.equal(table.kind, 'json-rows')
  assert.deepEqual(await table.readRows(1, 2), [{ a: 2 }])
  assert.equal((await jsonReader.open(file('{"a":1}', 'x.json'))).documentKind, 'json')
  assert.equal((await jsonReader.open(file('not json', 'x.txt'))).documentKind, 'text')
  assert.equal(jsonReader.accepts('a.geojson'), true)
})
