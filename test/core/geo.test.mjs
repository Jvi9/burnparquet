import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveCrs, builtinDefinition } from '../../src/core/crs.js'
import { buildFeatures, geometryBbox, bboxIntersects, transformBbox, parseBbox, bboxToWkt, geometrySummary } from '../../src/core/geo.js'
import { createProj4Projection } from '../../src/adapters/projection/proj4.js'

const makeProjection = (crs, opts) => createProj4Projection(opts).make(crs)

const near = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) < tol, `${a} ≈ ${b}`)

test('CRS: GeoParquet defaults, null, and PROJJSON', () => {
  const col = { name: 'geometry' }
  assert.equal(resolveCrs(col, { geoMeta: { columns: { geometry: { encoding: 'WKB' } } } }).geographic, true)
  assert.equal(resolveCrs(col, { geoMeta: { columns: { geometry: { encoding: 'WKB', crs: null } } } }).unknown, true)
  const utm = resolveCrs(col, { geoMeta: { columns: { geometry: { crs: { type: 'ProjectedCRS', name: 'WGS 84 / UTM zone 19S', id: { authority: 'EPSG', code: 32719 } } } } } })
  assert.equal(utm.code, 'EPSG:32719')
  assert.equal(utm.geographic, false)
  const geog = resolveCrs(col, { geoMeta: { columns: { geometry: { crs: { type: 'GeographicCRS', name: 'WGS 84', id: { authority: 'EPSG', code: 4326 } } } } } })
  assert.equal(geog.geographic, true)
})

test('CRS: native Parquet GEOMETRY strings', () => {
  assert.equal(resolveCrs({ name: 'g' }).code, 'OGC:CRS84')
  assert.equal(resolveCrs({ name: 'g', crs: 'srid:32719' }).code, 'EPSG:32719')
  assert.equal(resolveCrs({ name: 'g', crs: 'EPSG:4326' }).geographic, true)
  const viaKey = resolveCrs({ name: 'g', crs: 'projjson:my_crs' }, { kv: { my_crs: JSON.stringify({ type: 'ProjectedCRS', id: { authority: 'EPSG', code: 3857 } }) } })
  assert.equal(viaKey.code, 'EPSG:3857')
})

test('built-in definitions cover UTM and Web Mercator without a lookup', () => {
  assert.match(builtinDefinition('EPSG:32719'), /zone=19 \+south/)
  assert.match(builtinDefinition('EPSG:32633'), /zone=33 \+datum/)
  assert.equal(builtinDefinition('EPSG:3857'), 'EPSG:3857')
  assert.equal(builtinDefinition('EPSG:22185'), null)
})

test('UTM 19S reprojects to lon/lat and back', async () => {
  const proj = await makeProjection({ code: 'EPSG:32719', def: null, geographic: false, unknown: false }, { fetchDefinition: async () => null })
  const [lon, lat] = proj.forward([500000, 7400000])
  near(lon, -69)
  near(lat, -23.5102, 1e-3)
  const [x, y] = proj.inverse([lon, lat])
  near(x, 500000, 1e-3)
  near(y, 7400000, 1e-3)
})

test('unknown CRS gives no projection; unknown EPSG code uses the lookup', async () => {
  assert.equal(await makeProjection({ unknown: true }), null)
  let asked = null
  const proj = await makeProjection({ code: 'EPSG:22185', def: null, geographic: false, unknown: false }, {
    fetchDefinition: async code => { asked = code; return '+proj=tmerc +lat_0=-90 +lon_0=-60 +k=1 +x_0=5500000 +y_0=0 +ellps=WGS84 +units=m +no_defs' },
  })
  assert.equal(asked, 'EPSG:22185')
  assert.ok(proj)
})

test('features carry the row index; rows without geometry are skipped', () => {
  const identity = { identity: true, forward: p => p }
  const rows = [
    { g: { type: 'Point', coordinates: [1, 2] } },
    { g: null },
    { g: { type: 'LineString', coordinates: [[0, 0], [3, 4]] } },
  ]
  const { features, bboxes, extent } = buildFeatures(rows, 'g', identity, 10)
  assert.deepEqual(features.map(f => f.id), [10, 12])
  assert.equal(bboxes[1], null)
  assert.deepEqual(extent, [0, 0, 3, 4])
})

test('bbox helpers', () => {
  assert.deepEqual(geometryBbox({ type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 3], [0, 0]]] }), [0, 0, 2, 3])
  assert.deepEqual(geometryBbox({ type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [5, 5] }, { type: 'Point', coordinates: [-1, 2] }] }), [-1, 2, 5, 5])
  assert.equal(bboxIntersects([0, 0, 1, 1], [1, 1, 2, 2]), true)
  assert.equal(bboxIntersects([0, 0, 1, 1], [1.1, 0, 2, 1]), false)
  assert.deepEqual(parseBbox('[-70.5, -24.2, -68.1, -22]'), [-70.5, -24.2, -68.1, -22])
  assert.deepEqual(parseBbox('10 20 0 5'), [0, 5, 10, 20], 'corners are put in order')
  assert.equal(parseBbox('1, 2, 3'), null)
  assert.equal(bboxToWkt([0, 1, 2, 3]), 'POLYGON((0 1, 2 1, 2 3, 0 3, 0 1))')
  assert.deepEqual(transformBbox([0, 0, 1, 1], ([x, y]) => [x * 2, y * 3]), [0, 0, 2, 3])
  assert.equal(geometrySummary({ type: 'LineString', coordinates: [[0, 0], [1, 1], [2, 2]] }), 'LineString · 3 vertices')
})
