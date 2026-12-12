// Burn end to end: a sample opened by the app, burned over the whole file, written as GeoParquet,
// read back with the app's own reader.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createApp } from '../../src/core/app.js'
import { parquetReader, openParquet } from '../../src/adapters/readers/parquet.js'
import { csvReader } from '../../src/adapters/readers/csv.js'
import { gpkgReader } from '../../src/adapters/readers/gpkg.js'
import { createProj4Projection } from '../../src/adapters/projection/proj4.js'
import { burnedParquetWriter } from '../../src/adapters/writers/parquet.js'
import { projjsonForCode, geoParquetCrs } from '../../src/core/projjson.js'

const sampleEntry = name => ({
  path: name,
  getFile: async () => new File([readFileSync(new URL(`../../samples/${name}`, import.meta.url))], name),
})
const offline = createProj4Projection({ fetchDefinition: async () => null })

async function burnSample(name, { pageRows = 40, crs } = {}) {
  const app = createApp({ readers: [parquetReader, csvReader, gpkgReader], projection: offline, pageRows })
  await app.openEntry(sampleEntry(name))
  if (crs) assert.equal(await app.setCrs(crs), null)
  const progress = []
  const burned = await app.burnFile({ onProgress: (d, t) => progress.push([d, t]) })
  const src = await openParquet(await burnedParquetWriter.write(burned))
  return { app, burned, src, progress, rows: await src.readRows(0, src.numRows) }
}

test('a projected GeoParquet burns over every page, keeps its coordinates and its CRS', async () => {
  const { app, burned, src, progress, rows } = await burnSample('concessions_polygons_utm19s.parquet')
  assert.equal(app.store.get().rows.length, 40) // the app still holds one page; burn read them all
  assert.equal(src.numRows, 105)
  assert.deepEqual(progress.at(-1), [105, 105])
  assert.equal(burned.name, 'concessions_polygons_utm19s_burned')
  assert.equal(src.meta.geoMeta.columns.geometry.crs.id.code, 32719)
  const [x] = rows[0].geometry.coordinates[0][0]
  assert.ok(x > 100000, `UTM metres kept, got ${x}`)
  const meta = JSON.parse(src.meta.kv.geostriker)
  assert.equal(meta.crs_source, 'source')
  assert.match(meta.source_sha256, /^[0-9a-f]{64}$/)
  assert.ok(meta.steps.some(s => /not checked or repaired/.test(s)))
  assert.ok(src.columns.every(c => /^[a-z][a-z0-9_]*$/.test(c.name)), src.columns.map(c => c.name).join())
})

test('a CRS BurnParquet cannot write is reprojected to lon/lat, and says so', async () => {
  const { src, rows } = await burnSample('concessions_polygons_utm19s.parquet', { crs: '+proj=utm +zone=19 +south +datum=WGS84 +units=m' })
  assert.equal('crs' in src.meta.geoMeta.columns.geometry, false) // lon/lat, GeoParquet's default
  const [lon, lat] = rows[0].geometry.coordinates[0][0]
  assert.ok(lon > -70 && lon < -67 && lat > -25 && lat < -21, `${lon}, ${lat}`)
  const meta = JSON.parse(src.meta.kv.geostriker)
  assert.equal(meta.crs_source, 'user')
  assert.ok(meta.steps.some(s => /reprojected .* -> OGC:CRS84/.test(s)))
})

test('a GeoPackage and a CSV burn too', async () => {
  const g = await burnSample('parcels_utm19s.gpkg')
  assert.ok(g.src.numRows > 0)
  assert.ok(g.src.meta.geoMeta.columns.geometry.crs?.id?.code, 'gpkg CRS kept')
  const c = await burnSample('river_gauges_daily.csv', { pageRows: 100 })
  assert.equal(c.src.numRows, c.app.store.get().source.numRows)
})

test('PROJJSON: UTM zones by heart, other codes fall back to lon/lat', () => {
  const s = projjsonForCode('EPSG:32719')
  assert.equal(s.conversion.parameters[1].value, -69)
  assert.equal(s.conversion.parameters[4].value, 10000000)
  assert.equal(projjsonForCode('EPSG:25830').base_crs.id.code, 4258)
  assert.equal(projjsonForCode('EPSG:3857'), null)
  assert.deepEqual(geoParquetCrs({ code: 'EPSG:3857', def: null, geographic: false, unknown: false }), { mode: 'lonlat' })
  assert.deepEqual(geoParquetCrs({ code: null, def: null, geographic: false, unknown: true }), { mode: 'native', crs: null })
  assert.deepEqual(geoParquetCrs({ code: 'OGC:CRS84', def: null, geographic: true, unknown: false }), { mode: 'native', crs: undefined })
})
