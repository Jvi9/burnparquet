import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toWkt, toWkbHex } from '../../src/core/wkt.js'

test('WKT for every geometry type, with rounding and Z', () => {
  assert.equal(toWkt({ type: 'Point', coordinates: [1, 2] }), 'POINT (1 2)')
  assert.equal(toWkt({ type: 'Point', coordinates: [1.23456789, 2, 3] }, 3), 'POINT Z (1.235 2 3)')
  assert.equal(toWkt({ type: 'LineString', coordinates: [[0, 0], [1, 1]] }), 'LINESTRING (0 0, 1 1)')
  assert.equal(toWkt({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }), 'POLYGON ((0 0, 1 0, 1 1, 0 0))')
  assert.equal(toWkt({ type: 'MultiPoint', coordinates: [[0, 0], [1, 1]] }), 'MULTIPOINT ((0 0), (1 1))')
  assert.equal(toWkt({ type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [0, 0]]]] }), 'MULTIPOLYGON (((0 0, 1 0, 0 0)))')
  assert.equal(toWkt({ type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [1, 2] }] }), 'GEOMETRYCOLLECTION (POINT (1 2))')
  assert.equal(toWkt({ type: 'LineString', coordinates: [] }), 'LINESTRING EMPTY')
})

test('WKB is ISO little-endian (checked against PostGIS output)', () => {
  // SELECT ST_AsBinary('POINT(1 2)'::geometry, 'NDR')
  assert.equal(toWkbHex({ type: 'Point', coordinates: [1, 2] }), '0101000000000000000000F03F0000000000000040')
  // SELECT ST_AsBinary('LINESTRING(0 0,1 1)'::geometry, 'NDR')
  assert.equal(toWkbHex({ type: 'LineString', coordinates: [[0, 0], [1, 1]] }),
    '010200000002000000' + '0'.repeat(32) + '000000000000F03F000000000000F03F')
  // ISO Z: type 1001
  assert.ok(toWkbHex({ type: 'Point', coordinates: [1, 2, 3] }).startsWith('01E9030000'))
})

test('WKT and hex WKB parse back to the same GeoJSON', async () => {
  const { parseWkt, parseWkbHex } = await import('../../src/core/wkt.js')
  const shapes = [
    { type: 'Point', coordinates: [1.5, -2] },
    { type: 'Point', coordinates: [1, 2, 3] },
    { type: 'LineString', coordinates: [[0, 0], [1, 1]] },
    { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]], [[0.2, 0.2], [0.3, 0.2], [0.2, 0.3], [0.2, 0.2]]] },
    { type: 'MultiPoint', coordinates: [[0, 0], [1, 1]] },
    { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]] },
    { type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [0, 0]]]] },
    { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [1, 2] }, { type: 'LineString', coordinates: [[0, 0], [1, 1]] }] },
  ]
  for (const g of shapes) {
    assert.deepEqual(parseWkt(toWkt(g)).geometry, g, toWkt(g))
    assert.deepEqual(parseWkbHex(toWkbHex(g)).geometry, g, g.type)
  }
  assert.deepEqual(parseWkt('MULTIPOINT (0 0, 1 1)').geometry.coordinates, [[0, 0], [1, 1]])
  assert.deepEqual(parseWkt('SRID=32719;POINT(500000 7400000)'), { geometry: { type: 'Point', coordinates: [500000, 7400000] }, srid: 32719 })
  assert.deepEqual(parseWkt('POINT M (1 2 9)').geometry.coordinates, [1, 2])
  assert.equal(parseWkt('POINT EMPTY').geometry.coordinates.length, 0)
  assert.equal(parseWkt('hello'), null)
  assert.equal(parseWkt('POINT (1 2) junk'), null)
  // PostGIS EWKB: SELECT 'SRID=4326;POINT(1 2)'::geometry
  assert.deepEqual(parseWkbHex('0101000020E6100000000000000000F03F0000000000000040'), { geometry: { type: 'Point', coordinates: [1, 2] }, srid: 4326 })
  assert.equal(parseWkbHex('deadbeef'), null)
})

test('parseGeometryText reads WKT, EWKT and hex WKB, one or one per line', async () => {
  const { parseGeometryText, toWkbHex } = await import('../../src/core/wkt.js')
  const poly = 'POLYGON((-70 -24, -68 -24, -68 -22, -70 -24))'
  assert.equal(parseGeometryText(poly).shapes[0].geometry.type, 'Polygon')
  assert.equal(parseGeometryText('SRID=32719;POINT(350000 7400000)').shapes[0].srid, 32719)
  const hex = toWkbHex({ type: 'Point', coordinates: [1, 2] })
  assert.deepEqual(parseGeometryText(`  0x${hex.toLowerCase()}\n`).shapes[0].geometry, { type: 'Point', coordinates: [1, 2] })
  const many = parseGeometryText(`POINT(1 2)\n\nnot a shape\nLINESTRING(0 0, 1 1)`)
  assert.equal(many.shapes.length, 2)
  assert.deepEqual(many.bad, ['not a shape'])
  // on one line (an <input> drops newlines): after each other, or hex separated by spaces or commas
  assert.equal(parseGeometryText('POLYGON((0 0, 1 0, 1 1, 0 0)) POINT(1 2), SRID=4326;POINT(3 4)').shapes.length, 3)
  assert.equal(parseGeometryText(`${hex} ${hex}, ${hex}`).shapes.length, 3)
  assert.deepEqual(parseGeometryText('hello').shapes, [])
})
