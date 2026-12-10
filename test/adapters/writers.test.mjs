// Export what you see: the writers' files open again with the app's own readers and keep the view.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createApp } from '../../src/core/app.js'
import { exportTable, kindOf } from '../../src/core/export.js'
import { tableOf } from '../../src/core/columns.js'
import { parquetReader, openParquet } from '../../src/adapters/readers/parquet.js'
import { csvReader, csvSource } from '../../src/adapters/readers/csv.js'
import { createProj4Projection } from '../../src/adapters/projection/proj4.js'
import { csvExporter, toCsv } from '../../src/adapters/writers/csv.js'
import { geojsonExporter } from '../../src/adapters/writers/geojson.js'
import { parquetExporter } from '../../src/adapters/writers/parquet.js'

const sampleEntry = name => ({
  path: name,
  getFile: async () => new File([readFileSync(new URL(`../../samples/${name}`, import.meta.url))], name),
})
const offline = createProj4Projection({ fetchDefinition: async () => null })

async function openSample(name) {
  const app = createApp({ readers: [parquetReader, csvReader], projection: offline })
  await app.openEntry(sampleEntry(name))
  return app
}

test('kindOf: one kind per column, mixed numbers and text become text', () => {
  assert.equal(kindOf([{ a: 1 }, { a: 2 }], 'a'), 'integer')
  assert.equal(kindOf([{ a: 1 }, { a: 2.5 }, { a: null }], 'a'), 'number')
  assert.equal(kindOf([{ a: 1 }, { a: 'x' }], 'a'), 'string')
  assert.equal(kindOf([{ a: [1] }, { a: 'x' }], 'a'), 'json')
  assert.equal(kindOf([{ a: new Date(0) }], 'a'), 'date')
  assert.equal(kindOf([{ a: null }], 'a'), 'string')
})

test('CSV quotes what needs quoting and writes geometry as WKT', () => {
  const table = {
    name: 't', geoColumn: 'g', lonlat: null, crsLabel: '', filtered: false,
    columns: [{ name: 'name', kind: 'string' }, { name: 'when', kind: 'date' }, { name: 'g', kind: 'geometry' }],
    rows: [{ name: 'a, "b"', when: new Date(Date.UTC(2026, 0, 2)), g: { type: 'Point', coordinates: [1, 2] } }, { name: null, when: null, g: null }],
  }
  assert.equal(toCsv(table), 'name,when,g\r\n"a, ""b""",2026-01-02T00:00:00.000Z,POINT (1 2)\r\n,,\r\n')
  const back = csvSource(toCsv(table))
  assert.equal(back.numRows, 2)
})

test('export a filtered GeoParquet in UTM: Parquet back in lon/lat, GeoJSON, CSV in metres', async () => {
  const app = await openSample('concessions_polygons_utm19s.parquet')
  const all = app.store.get().rows.length
  assert.equal(app.setFilter('area_ha > 500'), null)
  const s = app.store.get()
  assert.ok(s.view.length > 0 && s.view.length < all)
  const table = exportTable(s)
  assert.equal(table.filtered, true)
  assert.equal(table.rows.length, s.view.length)

  // Parquet: same rows in view order, geometry reprojected to lon/lat (no crs = OGC:CRS84).
  const pq = await parquetExporter.write(table)
  const src = await openParquet(pq)
  assert.equal(src.numRows, s.view.length)
  const geoMeta = src.meta.geoMeta
  assert.equal(geoMeta.primary_column, 'geometry')
  assert.equal('crs' in geoMeta.columns.geometry, false)
  assert.deepEqual(geoMeta.columns.geometry.geometry_types, ['Polygon'])
  const back = await src.readRows(0, src.numRows)
  assert.equal(back[0].area_ha, s.rows[s.view[0]].area_ha)
  const [lon, lat] = back[0].geometry.coordinates[0][0]
  assert.ok(lon > -80 && lon < -60 && lat > -40 && lat < -10, `lon/lat, got ${lon}, ${lat}`)
  for (const r of back) assert.ok(r.area_ha > 500)

  // GeoJSON: RFC 7946 lon/lat, properties without the geometry column.
  assert.equal(geojsonExporter.supports(table), true)
  const fc = JSON.parse(await (await geojsonExporter.write(table)).text())
  assert.equal(fc.features.length, s.view.length)
  assert.equal('geometry' in fc.features[0].properties, false)
  assert.deepEqual(fc.features[0].geometry.coordinates[0][0], [lon, lat])

  // CSV: geometry stays in the file's own coordinates (metres).
  const csv = await (await csvExporter.write(table)).text()
  assert.match(csv.split('\r\n')[1], /POLYGON \(\(\d{5,}/)
})

test('export keeps timestamps and integers through Parquet', async () => {
  const app = await openSample('wells_points_wgs84.parquet')
  const s = app.store.get()
  const table = exportTable(s)
  const src = await openParquet(await parquetExporter.write(table))
  const [a] = await src.readRows(0, 1)
  const orig = s.rows[s.view[0]]
  assert.ok(a.measured_at instanceof Date)
  assert.equal(a.measured_at.getTime(), orig.measured_at.getTime())
  for (const c of table.columns) if (c.kind === 'integer') assert.equal(Number(a[c.name]), orig[c.name], c.name)
})

test('geometry is stored once: projected rows read it back from the features, loadMore projects only new rows', async () => {
  const app = createApp({ readers: [parquetReader], projection: offline, pageRows: 40 })
  await app.openEntry(sampleEntry('concessions_polygons_utm19s.parquet'))
  let s = app.store.get()
  const raw = await (await openParquet(new File([readFileSync(new URL('../../samples/concessions_polygons_utm19s.parquet', import.meta.url))], 'c.parquet'))).readRows(0, 80)
  const stored = (rid) => tableOf(s.rows[0]).cols.get('geometry').data[rid]
  assert.equal(typeof stored(0)?.fn, 'function', 'computed on read, not a second copy')
  const [x0, y0] = raw[0].geometry.coordinates[0][0]
  const [x1, y1] = s.rows[0].geometry.coordinates[0][0]
  assert.ok(Math.abs(x0 - x1) < 1e-5 && Math.abs(y0 - y1) < 1e-5, `${x0},${y0} vs ${x1},${y1}`)
  const first = s.geo.allFeatures[0]
  await app.loadMore()
  s = app.store.get()
  assert.equal(s.rows.length, 80)
  assert.equal(s.geo.allFeatures[0], first, 'earlier features are kept, not rebuilt')
  assert.equal(s.geo.bboxes.length, 80)
  assert.equal(typeof stored(79)?.fn, 'function')
  // Lon/lat files keep one shared object: no getter needed.
  const wells = await openSample('wells_points_wgs84.parquet')
  const w = wells.store.get()
  assert.equal(w.geo.allFeatures[0].geometry, w.rows[w.geo.allFeatures[0].id].geometry)
})
